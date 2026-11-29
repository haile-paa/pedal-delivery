package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"os"
	"strings"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/cloudinary/cloudinary-go/v2"
	"github.com/cloudinary/cloudinary-go/v2/api/uploader"
	"github.com/google/uuid"
	"github.com/haile-paa/pedal-delivery/internal/config"
	"github.com/haile-paa/pedal-delivery/internal/handlers"
	"github.com/haile-paa/pedal-delivery/internal/middleware"
	"github.com/haile-paa/pedal-delivery/internal/repositories"
	"github.com/haile-paa/pedal-delivery/internal/services"
	"github.com/haile-paa/pedal-delivery/internal/websocket"
	"github.com/haile-paa/pedal-delivery/pkg/database"
	"github.com/haile-paa/pedal-delivery/pkg/email"
	"github.com/haile-paa/pedal-delivery/pkg/telegram"

	// "github.com/haile-paa/pedal-delivery/pkg/sms" // PHONE VERIFICATION (commented out — switched to email verification)

	"github.com/gin-gonic/gin"
	swaggerFiles "github.com/swaggo/files"
	ginSwagger "github.com/swaggo/gin-swagger"
)

var cld *cloudinary.Cloudinary

// startStaleOrderSweep runs forever (until the process exits), cancelling
// any order that's sat unassigned for more than 30 minutes and
// broadcasting order:cancelled for each one — see the call site in main()
// for the full reasoning. It's a plain ticker rather than a proper cron
// library since this is the only scheduled job the service needs right
// now; reach for something heavier if a second one ever gets added.
func startStaleOrderSweep(orderService services.OrderService) {
	const sweepInterval = 1 * time.Minute
	const staleAfter = 30 * time.Minute

	ticker := time.NewTicker(sweepInterval)
	defer ticker.Stop()

	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		cancelledOrders, err := orderService.AutoCancelStaleOrders(ctx, staleAfter)
		cancel()

		if err != nil {
			log.Printf("⚠️  Stale-order sweep failed: %v", err)
			continue
		}

		for _, order := range cancelledOrders {
			log.Printf("⏱️  Auto-cancelled stale order %s (unassigned for over %s)", order.ID.Hex(), staleAfter)
			if websocket.GlobalHub == nil {
				continue
			}
			event := websocket.WebSocketEvent{
				Type: "order:cancelled",
				Data: gin.H{"orderId": order.ID.Hex()},
			}
			websocket.GlobalHub.BroadcastToRoom("drivers", event)
			websocket.GlobalHub.BroadcastToRoom("order:"+order.ID.Hex(), event)
			websocket.GlobalHub.BroadcastToRoom("user:"+order.CustomerID.Hex(), event)
		}
	}
}

func initCloudinary() error {
	cloudName := os.Getenv("CLOUDINARY_CLOUD_NAME")
	apiKey := os.Getenv("CLOUDINARY_API_KEY")
	apiSecret := os.Getenv("CLOUDINARY_API_SECRET")
	if cloudName == "" || apiKey == "" || apiSecret == "" {
		log.Println("⚠️  Cloudinary credentials not found. Using local storage fallback.")
		return fmt.Errorf("cloudinary credentials not configured")
	}
	cldInstance, err := cloudinary.NewFromParams(cloudName, apiKey, apiSecret)
	if err != nil {
		log.Printf("⚠️  Failed to initialize Cloudinary: %v", err)
		return err
	}
	cld = cldInstance
	log.Println("✅ Cloudinary initialized successfully")
	return nil
}

func uploadToCloudinary(file multipart.File, fileType, publicID string) (*uploader.UploadResult, error) {
	if cld == nil {
		return nil, fmt.Errorf("cloudinary not initialized")
	}
	folder := fileType
	if fileType == "menu" {
		folder = "menu_items"
	}
	ctx := context.Background()
	uploadResult, err := cld.Upload.Upload(ctx, file, uploader.UploadParams{
		PublicID:       publicID,
		Folder:         folder,
		Transformation: "q_auto,f_auto",
		ResourceType:   "image",
	})
	return uploadResult, err
}

func uploadFileToCloudinary(filePath, fileType, publicID string) (*uploader.UploadResult, error) {
	file, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return uploadToCloudinary(file, fileType, publicID)
}

func getImageURL(cfg *config.Config, fileType, filename string) string {
	if cld != nil {
		folder := fileType
		if fileType == "menu" {
			folder = "menu_items"
		}
		return fmt.Sprintf("https://res.cloudinary.com/%s/image/upload/%s/%s",
			os.Getenv("CLOUDINARY_CLOUD_NAME"), folder, filename)
	}
	serverURL := "https://pedal-delivery-back.onrender.com"
	if cfg.Server.Environment == "development" {
		serverURL = "http://localhost:8080"
	}
	return fmt.Sprintf("%s/uploads/%s/%s", serverURL, fileType, filename)
}

func main() {
	cfg := config.Load()

	log.Printf("Config loaded (environment=%s, port=%s)", cfg.Server.Environment, cfg.Server.Port)

	if cfg.Server.Environment == "production" {
		gin.SetMode(gin.ReleaseMode)
	} else {
		gin.SetMode(gin.DebugMode)
	}

	cloudinaryErr := initCloudinary()
	if cloudinaryErr != nil {
		log.Printf("⚠️  Cloudinary initialization failed: %v", cloudinaryErr)
		log.Println("⚠️  Falling back to local file storage")
	}

	if err := database.Connect(); err != nil {
		log.Fatalf("Failed to connect to MongoDB: %v", err)
	}
	defer database.Disconnect()

	if err := database.ConnectRedis(); err != nil {
		log.Fatalf("Failed to connect to Redis: %v", err)
	}
	defer database.CloseRedis()

	uploadsDir := "./uploads"
	if err := os.MkdirAll(uploadsDir, 0755); err != nil {
		log.Printf("Warning: Failed to create uploads directory: %v", err)
	}
	subdirs := []string{"restaurants", "menu", "users", "documents"}
	for _, subdir := range subdirs {
		dirPath := filepath.Join(uploadsDir, subdir)
		if err := os.MkdirAll(dirPath, 0755); err != nil {
			log.Printf("Warning: Failed to create %s directory: %v", subdir, err)
		}
	}

	// Initialize repositories
	userRepo := repositories.NewUserRepository()
	adminRepo := repositories.NewAdminRepository()
	orderRepo := repositories.NewOrderRepository()
	restaurantRepo := repositories.NewRestaurantRepository()
	driverRepo := repositories.NewDriverRepository()

	// PHONE VERIFICATION (commented out — switched to email verification, see below)
	// var smsClient *sms.Client
	// if cfg.Twilio.AccountSID != "" && cfg.Twilio.AuthToken != "" && cfg.Twilio.PhoneNumber != "" {
	// 	smsClient = sms.NewClient(
	// 		cfg.Twilio.AccountSID,
	// 		cfg.Twilio.AuthToken,
	// 		cfg.Twilio.PhoneNumber,
	// 	)
	// 	log.Println("✅ SMS client initialized (Twilio)")
	// } else {
	// 	log.Println("⚠️ Twilio credentials not configured – SMS will fail")
	// }

	// Raw-SMTP client construction — kept for reference/revert. Render's free
	// tier blocks outbound SMTP ports (25/465/587), so this will time out
	// there even with correct credentials. See pkg/email/client.go.
	// var emailClient *email.Client
	// if cfg.SMTP.Host != "" && cfg.SMTP.Username != "" && cfg.SMTP.Password != "" {
	// 	emailClient = email.NewSMTPClient(
	// 		cfg.SMTP.Host,
	// 		cfg.SMTP.Port,
	// 		cfg.SMTP.Username,
	// 		cfg.SMTP.Password,
	// 		cfg.SMTP.From,
	// 	)
	// 	log.Println("✅ Email client initialized (SMTP)")
	// } else {
	// 	log.Println("⚠️ SMTP credentials not configured – verification emails will fail")
	// }

	var emailClient *email.Client
	if cfg.Brevo.APIKey != "" && cfg.Brevo.FromEmail != "" {
		emailClient = email.NewClient(
			cfg.Brevo.APIKey,
			cfg.Brevo.FromEmail,
			cfg.Brevo.FromName,
		)
		log.Println("✅ Email client initialized (Brevo API)")
	} else {
		log.Println("⚠️ Brevo credentials not configured – verification emails will fail")
	}

	// Telegram bot (optional): phone verification and password-reset codes.
	tgClient := telegram.NewClient(os.Getenv("TELEGRAM_BOT_TOKEN"))
	if tgClient.Enabled() {
		go setupTelegram(tgClient)
	} else {
		log.Println("⚠️ TELEGRAM_BOT_TOKEN not set – Telegram verification is disabled")
	}

	otpService := services.NewOTPService(database.Coll("otp_codes"), cfg.JWT.Secret)
	authFlow := services.NewAuthFlow(
		otpService, userRepo, adminRepo,
		database.Coll("pending_registrations"),
		database.Coll("telegram_links"),
		database.Coll("telegram_link_tokens"),
		emailClient, tgClient,
	)
	pushService := services.NewPushService(
		database.Coll("device_tokens"),
		database.Coll("push_campaigns"),
		database.Coll("drivers"),
	)

	// Initialize services
	authService := services.NewAuthService(userRepo, adminRepo)
	orderService := services.NewOrderService(orderRepo, restaurantRepo, userRepo, driverRepo)
	restaurantService := services.NewRestaurantService(restaurantRepo)

	// Initialize handlers
	authHandler := handlers.NewAuthHandler(authService, emailClient, authFlow)
	orderHandler := handlers.NewOrderHandler(orderService)
	orderHandler.SetPushService(pushService)
	notificationHandler := handlers.NewNotificationHandler(pushService)
	restaurantHandler := handlers.NewRestaurantHandler(restaurantService)
	adminHandler := handlers.NewAdminHandler(orderRepo, restaurantRepo, driverRepo, adminRepo)
	driverHandler := handlers.NewDriverHandler(driverRepo, userRepo) // NEW

	handlers.SetUserRepository(userRepo)
	handlers.SetAdminRepository(adminRepo)
	userHandler := handlers.NewUserHandler(userRepo, restaurantRepo)

	router := gin.New()

	router.Use(middleware.CORSMiddleware())
	router.Use(middleware.LoggingMiddleware())
	router.Use(gin.Recovery())

	router.GET("/health", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{
			"status":     "healthy",
			"timestamp":  time.Now().Unix(),
			"cloudinary": cld != nil,
			// "sms_enabled": smsClient != nil, // PHONE VERIFICATION (commented out — switched to email verification)
			"email_enabled": emailClient != nil,
			"environment":   cfg.Server.Environment,
		})
	})

	router.Static("/uploads", uploadsDir)

	api := router.Group("/api/v1")
	{
		auth := api.Group("/auth")
		{
			auth.POST("/send-otp", authHandler.SendOTP)
			auth.POST("/verify-otp", authHandler.VerifyOTPOnly)
			auth.POST("/register-driver", authHandler.RegisterDriver)
			auth.POST("/register", authHandler.Register)
			auth.POST("/login", authHandler.Login) // phone + password login (customers, drivers, admins)
			auth.POST("/driver-login", authHandler.DriverLogin) // username+password login for drivers
			auth.POST("/refresh", authHandler.RefreshToken)
			auth.POST("/forgot-password", authHandler.ForgotPassword)
			auth.POST("/reset-password", authHandler.ResetPassword)
			auth.GET("/check-phone", handlers.CheckPhoneExists)
		}

		// Telegram bot webhook (protected by TELEGRAM_WEBHOOK_SECRET header)
		api.POST("/telegram/webhook", authHandler.TelegramWebhook)

		upload := api.Group("/upload")
		{
			upload.POST("", func(c *gin.Context) {
				file, err := c.FormFile("image")
				if err != nil {
					c.JSON(http.StatusBadRequest, gin.H{"error": "No file uploaded", "details": err.Error()})
					return
				}
				fileType := c.PostForm("type")
				if fileType == "" {
					fileType = "restaurants"
				}
				src, err := file.Open()
				if err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open file", "details": err.Error()})
					return
				}
				defer src.Close()
				ext := filepath.Ext(file.Filename)
				filename := uuid.New().String() + ext
				if cld != nil {
					publicID := filename[:len(filename)-len(ext)]
					uploadResult, err := uploadToCloudinary(src, fileType, publicID)
					if err != nil {
						log.Printf("Cloudinary upload failed: %v", err)
					} else {
						c.JSON(http.StatusOK, gin.H{
							"url":        uploadResult.SecureURL,
							"public_id":  uploadResult.PublicID,
							"asset_id":   uploadResult.AssetID,
							"filename":   filename,
							"size":       file.Size,
							"type":       fileType,
							"mime_type":  file.Header.Get("Content-Type"),
							"cloudinary": true,
						})
						return
					}
				}
				src.Seek(0, 0)
				uploadDir := filepath.Join(uploadsDir, fileType)
				if err := os.MkdirAll(uploadDir, 0755); err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create upload directory", "details": err.Error()})
					return
				}
				filePath := filepath.Join(uploadDir, filename)
				dst, err := os.Create(filePath)
				if err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save file", "details": err.Error()})
					return
				}
				defer dst.Close()
				if _, err := io.Copy(dst, src); err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to copy file", "details": err.Error()})
					return
				}
				fileURL := getImageURL(cfg, fileType, filename)
				c.JSON(http.StatusOK, gin.H{
					"url":        fileURL,
					"filename":   filename,
					"size":       file.Size,
					"type":       fileType,
					"mime_type":  file.Header.Get("Content-Type"),
					"cloudinary": false,
				})
			})

			upload.POST("/multiple", func(c *gin.Context) {
				form, err := c.MultipartForm()
				if err != nil {
					c.JSON(http.StatusBadRequest, gin.H{"error": "Failed to parse form", "details": err.Error()})
					return
				}
				files := form.File["images"]
				if len(files) == 0 {
					c.JSON(http.StatusBadRequest, gin.H{"error": "No images uploaded"})
					return
				}
				fileType := c.PostForm("type")
				if fileType == "" {
					fileType = "restaurants"
				}
				var uploadedFiles []gin.H
				var uploadErrors []string
				for _, file := range files {
					src, err := file.Open()
					if err != nil {
						uploadErrors = append(uploadErrors, fmt.Sprintf("Failed to open %s: %v", file.Filename, err))
						continue
					}
					ext := filepath.Ext(file.Filename)
					filename := uuid.New().String() + ext
					publicID := filename[:len(filename)-len(ext)]
					if cld != nil {
						uploadResult, err := uploadToCloudinary(src, fileType, publicID)
						if err != nil {
							log.Printf("Cloudinary upload failed for %s: %v", filename, err)
						} else {
							uploadedFiles = append(uploadedFiles, gin.H{
								"url":        uploadResult.SecureURL,
								"public_id":  uploadResult.PublicID,
								"filename":   filename,
								"size":       file.Size,
								"type":       fileType,
								"mime_type":  file.Header.Get("Content-Type"),
								"cloudinary": true,
							})
							src.Close()
							continue
						}
					}
					src.Seek(0, 0)
					uploadDir := filepath.Join(uploadsDir, fileType)
					if err := os.MkdirAll(uploadDir, 0755); err != nil {
						uploadErrors = append(uploadErrors, fmt.Sprintf("Failed to create directory for %s: %v", filename, err))
						src.Close()
						continue
					}
					filePath := filepath.Join(uploadDir, filename)
					dst, err := os.Create(filePath)
					if err != nil {
						uploadErrors = append(uploadErrors, fmt.Sprintf("Failed to save %s: %v", filename, err))
						src.Close()
						continue
					}
					if _, err := io.Copy(dst, src); err != nil {
						uploadErrors = append(uploadErrors, fmt.Sprintf("Failed to copy %s: %v", filename, err))
						src.Close()
						dst.Close()
						continue
					}
					src.Close()
					dst.Close()
					fileURL := getImageURL(cfg, fileType, filename)
					uploadedFiles = append(uploadedFiles, gin.H{
						"url":        fileURL,
						"filename":   filename,
						"size":       file.Size,
						"type":       fileType,
						"mime_type":  file.Header.Get("Content-Type"),
						"cloudinary": false,
					})
				}
				response := gin.H{
					"message": "Files uploaded successfully",
					"count":   len(uploadedFiles),
					"files":   uploadedFiles,
				}
				if len(uploadErrors) > 0 {
					response["errors"] = uploadErrors
					response["message"] = fmt.Sprintf("%d files uploaded, %d failed", len(uploadedFiles), len(uploadErrors))
				}
				c.JSON(http.StatusOK, response)
			})

			upload.DELETE("", func(c *gin.Context) {
				publicID := c.Query("public_id")
				if publicID == "" {
					c.JSON(http.StatusBadRequest, gin.H{"error": "public_id is required"})
					return
				}
				if cld == nil {
					c.JSON(http.StatusBadRequest, gin.H{"error": "Cloudinary not configured"})
					return
				}
				ctx := context.Background()
				result, err := cld.Upload.Destroy(ctx, uploader.DestroyParams{
					PublicID: publicID,
				})
				if err != nil {
					c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to delete image", "details": err.Error()})
					return
				}
				c.JSON(http.StatusOK, gin.H{
					"message": result.Result,
					"deleted": true,
				})
			})
		}

		restaurants := api.Group("/restaurants")
		{
			restaurants.GET("", restaurantHandler.GetRestaurants)
			restaurants.GET("/nearby", restaurantHandler.GetNearbyRestaurants)
			restaurants.GET("/search", restaurantHandler.SearchRestaurants)
			restaurants.GET("/:id", restaurantHandler.GetRestaurantByID)
			restaurants.GET("/:id/menu", restaurantHandler.GetRestaurantMenu)
		}

		protected := api.Group("")
		protected.Use(middleware.AuthMiddleware())
		{
			admin := protected.Group("/admin")
			admin.Use(middleware.AdminOnly())
			{
				admin.GET("/dashboard/stats", adminHandler.GetDashboardStats)
				admin.GET("/profile", adminHandler.GetProfile)
				admin.PUT("/profile", adminHandler.UpdateProfile)
				admin.GET("/orders", orderHandler.GetAllOrders)
				admin.POST("/orders/:id/payment-review", orderHandler.ReviewPaymentProof)

				// ── Driver management routes (admin only) ──────────────────
				admin.GET("/drivers", driverHandler.GetAllDrivers)
				admin.GET("/drivers/:id", driverHandler.GetDriverByID)
				admin.POST("/drivers", driverHandler.CreateDriver)
				admin.PUT("/drivers/:id", driverHandler.UpdateDriver)
				admin.PUT("/drivers/:id/status", driverHandler.UpdateDriverStatus)

				// ── Push notifications (promotions, demand alerts) ─────────
				admin.POST("/notifications/send", notificationHandler.Send)
				admin.GET("/notifications", notificationHandler.History)
				admin.GET("/notifications/stats", notificationHandler.Stats)
			}

			user := protected.Group("/users")
			{
				user.GET("/me", authHandler.GetProfile)
				user.PUT("/profile", authHandler.UpdateProfile)
				user.POST("/logout", authHandler.Logout)

				// Push notification device token
				user.POST("/device-token", notificationHandler.RegisterDeviceToken)
				user.DELETE("/device-token", notificationHandler.UnregisterDeviceToken)

				// Optional phone verification through Telegram
				user.POST("/phone/telegram/start", authHandler.StartPhoneLink)
				user.POST("/phone/telegram/send-code", authHandler.SendPhoneCode)
				user.GET("/phone/status", authHandler.PhoneStatus)
				user.POST("/phone/verify", authHandler.VerifyPhoneCode)

				user.POST("/addresses", userHandler.AddAddress)
				user.GET("/addresses", userHandler.GetAddresses)
				user.DELETE("/addresses/:addressId", userHandler.DeleteAddress)

				user.POST("/favorites/:restaurantId", userHandler.AddFavoriteRestaurant)
				user.DELETE("/favorites/:restaurantId", userHandler.RemoveFavoriteRestaurant)
				user.GET("/favorites", userHandler.GetFavoriteRestaurants)

				user.POST("/upload", func(c *gin.Context) {
					file, err := c.FormFile("image")
					if err != nil {
						c.JSON(http.StatusBadRequest, gin.H{"error": "No file uploaded", "details": err.Error()})
						return
					}
					fileType := "users"
					src, err := file.Open()
					if err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to open file", "details": err.Error()})
						return
					}
					defer src.Close()
					ext := filepath.Ext(file.Filename)
					filename := uuid.New().String() + ext
					if cld != nil {
						publicID := filename[:len(filename)-len(ext)]
						uploadResult, err := uploadToCloudinary(src, fileType, publicID)
						if err != nil {
							log.Printf("Cloudinary upload failed: %v", err)
						} else {
							c.JSON(http.StatusOK, gin.H{
								"url":        uploadResult.SecureURL,
								"public_id":  uploadResult.PublicID,
								"filename":   filename,
								"size":       file.Size,
								"type":       fileType,
								"mime_type":  file.Header.Get("Content-Type"),
								"cloudinary": true,
							})
							return
						}
					}
					src.Seek(0, 0)
					uploadDir := filepath.Join(uploadsDir, fileType)
					if err := os.MkdirAll(uploadDir, 0755); err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to create upload directory", "details": err.Error()})
						return
					}
					filePath := filepath.Join(uploadDir, filename)
					dst, err := os.Create(filePath)
					if err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to save file", "details": err.Error()})
						return
					}
					defer dst.Close()
					if _, err := io.Copy(dst, src); err != nil {
						c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to copy file", "details": err.Error()})
						return
					}
					fileURL := getImageURL(cfg, fileType, filename)
					c.JSON(http.StatusOK, gin.H{
						"url":        fileURL,
						"filename":   filename,
						"size":       file.Size,
						"type":       fileType,
						"mime_type":  file.Header.Get("Content-Type"),
						"cloudinary": false,
					})
				})
			}

			orders := protected.Group("/orders")
			{
				orders.POST("", orderHandler.CreateOrder)
				orders.GET("", orderHandler.GetCustomerOrders)
				orders.GET("/health/payment-verification", orderHandler.GetPaymentVerificationHealth)
				orders.GET("/driver", orderHandler.GetDriverOrders) // must be before /:id
				orders.GET("/:id", orderHandler.GetOrderByID)
				orders.POST("/:id/verify-payment", orderHandler.VerifyOrderPayment)
				orders.POST("/:id/payment-proof", orderHandler.SubmitPaymentProof)
				orders.POST("/:id/cancel", orderHandler.CancelOrder)
				orders.POST("/:id/rate", orderHandler.RateOrder)
				orders.PUT("/:id/status", orderHandler.UpdateOrderStatus)
			}

			driver := protected.Group("/driver")
			driver.Use(middleware.DriverOnly())
			{
				driver.GET("/orders/available", orderHandler.GetAvailableOrders)
				driver.POST("/orders/:id/accept", orderHandler.AcceptOrder)
				driver.POST("/orders/:id/reject", orderHandler.RejectOrder)
				driver.GET("/stats", orderHandler.GetDriverStats)
				driver.GET("/earnings/chart", orderHandler.GetDriverEarningsChart)
				driver.GET("/earnings/transactions", orderHandler.GetDriverEarningsTransactions)
			}

			restaurantAdmin := protected.Group("/restaurants")
			restaurantAdmin.Use(middleware.AdminOnly())
			{
				restaurantAdmin.POST("", restaurantHandler.CreateRestaurant)
				restaurantAdmin.GET("/all", restaurantHandler.GetAllRestaurantsAdmin)
				restaurantAdmin.PUT("/:id", restaurantHandler.UpdateRestaurant)
				restaurantAdmin.PATCH("/:id/verify", restaurantHandler.VerifyRestaurant)
				restaurantAdmin.DELETE("/:id", restaurantHandler.DeleteRestaurant)
				restaurantAdmin.POST("/:id/menu", restaurantHandler.AddMenuItem)
				restaurantAdmin.PUT("/:id/menu/:itemId", restaurantHandler.UpdateMenuItem)
			}
		}
	}

	// Inject driver repository so WebSocket handlers can persist online
	// status and GPS location when the driver toggles or moves.
	websocket.SetDriverRepository(driverRepo)
	websocket.SetupWebSocketRoutes(router.Group(""), middleware.AuthMiddleware())

	// Auto-cancel sweep: nothing previously expired an order that no
	// driver ever accepted — FindAvailableOrders had no time cutoff, so a
	// stale order would sit visible (and, sorted oldest-first, pinned to
	// the very top) indefinitely. Every minute, cancel anything unassigned
	// for more than 30 minutes and broadcast it the same way a manual
	// cancel is broadcast, so it disappears from drivers' lists live
	// instead of only after their next pull-to-refresh.
	go startStaleOrderSweep(orderService)

	if cfg.Server.Environment != "production" {
		router.GET("/swagger/*any", ginSwagger.WrapHandler(swaggerFiles.Handler))
	}

	srv := &http.Server{
		Addr:         ":" + cfg.Server.Port,
		Handler:      router,
		ReadTimeout:  cfg.Server.ReadTimeout,
		WriteTimeout: cfg.Server.WriteTimeout,
	}

	go func() {
		log.Printf("Server starting on port %s in %s mode", cfg.Server.Port, cfg.Server.Environment)
		log.Printf("Cloudinary enabled: %v", cld != nil)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("Failed to start server: %v", err)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	log.Println("Shutting down server...")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := srv.Shutdown(ctx); err != nil {
		log.Fatalf("Server forced to shutdown: %v", err)
	}
	log.Println("Server exited properly")
}

// setupTelegram loads the bot username (for t.me links) and registers the
// webhook. It retries because the server may start before the network is ready.
func setupTelegram(tg *telegram.Client) {
	baseURL := strings.TrimRight(os.Getenv("PUBLIC_BASE_URL"), "/")
	secret := os.Getenv("TELEGRAM_WEBHOOK_SECRET")
	if baseURL == "" || secret == "" {
		log.Println("⚠️ PUBLIC_BASE_URL or TELEGRAM_WEBHOOK_SECRET missing – Telegram webhook not registered")
		return
	}

	for attempt := 1; attempt <= 5; attempt++ {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		err := tg.LoadIdentity(ctx)
		if err == nil {
			err = tg.SetWebhook(ctx, baseURL+"/api/v1/telegram/webhook", secret)
		}
		cancel()

		if err == nil {
			log.Printf("✅ Telegram bot ready (@%s), webhook set to %s/api/v1/telegram/webhook", tg.Username(), baseURL)
			return
		}
		log.Printf("⚠️ Telegram setup attempt %d failed: %v", attempt, err)
		time.Sleep(time.Duration(attempt) * 3 * time.Second)
	}
	log.Println("❌ Telegram setup failed – Telegram verification will be unavailable until restart")
}
