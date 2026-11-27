package handlers

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/haile-paa/pedal-delivery/internal/models"
	"github.com/haile-paa/pedal-delivery/internal/repositories"
	"github.com/haile-paa/pedal-delivery/internal/services"
	"github.com/haile-paa/pedal-delivery/pkg/auth"
	"github.com/haile-paa/pedal-delivery/pkg/email"
	// "github.com/haile-paa/pedal-delivery/pkg/sms" // PHONE VERIFICATION (commented out — switched to email verification)
	"go.mongodb.org/mongo-driver/bson/primitive"
)

var userRepo repositories.UserRepository
var adminRepo repositories.AdminRepository

// ===============================
// ✅ AUTH HANDLER STRUCT
// ===============================

type AuthHandler struct {
	authService services.AuthService
	// smsClient   *sms.Client // PHONE VERIFICATION (commented out — switched to email verification)
	emailClient *email.Client
	flow        *services.AuthFlow
}

func SetAdminRepository(repo repositories.AdminRepository) {
	adminRepo = repo
}

func NewAuthHandler(authService services.AuthService, emailClient *email.Client, flow *services.AuthFlow) *AuthHandler {
	return &AuthHandler{
		authService: authService,
		emailClient: emailClient,
		flow:        flow,
	}
}

// ===============================
// ✅ HELPER FUNCTIONS
// ===============================

// SetUserRepository sets the user repository for OTP handlers
func SetUserRepository(repo repositories.UserRepository) {
	userRepo = repo
}


// normalizePhone normalizes phone number to +251 format
func normalizePhone(phone string) string {
	// Remove any spaces or special characters
	phone = strings.TrimSpace(phone)
	phone = strings.ReplaceAll(phone, " ", "")

	// If phone starts with 0, replace with +251 (Ethiopia)
	if strings.HasPrefix(phone, "0") && len(phone) == 10 {
		return "+251" + phone[1:]
	}

	// If phone starts with 9 and is 9 digits, add +251
	if strings.HasPrefix(phone, "9") && len(phone) == 9 {
		return "+251" + phone
	}

	// If phone doesn't start with +, add it
	if !strings.HasPrefix(phone, "+") {
		phone = "+" + phone
	}

	return phone
}

// ===============================
// ✅ OTP HANDLERS (methods)
// ===============================

// @Summary Login with phone and password
// @Description Login using phone number and password. Works for customers, drivers, and admins.
// @Tags authentication
// @Accept json
// @Produce json
// @Param request body models.LoginRequest true "Phone and password"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} map[string]interface{}
// @Router /api/v1/auth/login [post]
func (h *AuthHandler) Login(c *gin.Context) {
	var req models.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	user, tokens, err := h.authService.Login(c.Request.Context(), &req)
	if err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Login successful",
		"user": gin.H{
			"id":        user.ID,
			"phone":     user.Phone,
			"email":     user.Email,
			"username":  user.Username,
			"firstName": user.Profile.FirstName,
			"role":      user.Role.Type,
		},
		"tokens": gin.H{
			"accessToken":  tokens.AccessToken,
			"refreshToken": tokens.RefreshToken,
		},
	})
}




// ===============================
// ✅ AUTH HANDLER METHODS (unchanged)
// ===============================



// @Summary Verify OTP
// @Description Verify email address with OTP
// @Tags authentication
// @Accept json
// @Produce json
// @Param request body models.VerifyOTPRequest true "OTP verification data"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} map[string]interface{}
// @Router /api/v1/auth/verify-otp [post]
func (h *AuthHandler) VerifyOTP(c *gin.Context) {
	var req models.VerifyOTPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	// PHONE VERIFICATION (commented out — switched to email verification)
	// err := h.authService.VerifyOTP(c.Request.Context(), req.Phone, req.Code)
	err := h.authService.VerifyOTPByEmail(c.Request.Context(), req.Email, req.Code)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Email address verified successfully"})
}

// @Summary Refresh access token
// @Description Get new access token using refresh token
// @Tags authentication
// @Accept json
// @Produce json
// @Param request body models.RefreshTokenRequest true "Refresh token"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} map[string]interface{}
// @Router /api/v1/auth/refresh [post]
func (h *AuthHandler) RefreshToken(c *gin.Context) {
	var req models.RefreshTokenRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	tokens, err := h.authService.RefreshToken(c.Request.Context(), req.RefreshToken)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"tokens": tokens})
}

// @Summary Get user profile
// @Description Get current user's profile
// @Tags authentication
// @Accept json
// @Produce json
// @Security BearerAuth
// @Success 200 {object} models.User
// @Failure 401 {object} map[string]interface{}
// @Failure 404 {object} map[string]interface{}
// @Router /api/v1/auth/profile [get]
func (h *AuthHandler) GetProfile(c *gin.Context) {
	userID := c.MustGet("userID").(primitive.ObjectID)

	user, err := h.authService.GetProfile(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, user)
}

// @Summary Update user profile
// @Description Update current user's profile
// @Tags authentication
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param request body models.UpdateProfileRequest true "Profile update data"
// @Success 200 {object} map[string]interface{}
// @Failure 400 {object} map[string]interface{}
// @Failure 401 {object} map[string]interface{}
// @Router /api/v1/auth/profile [put]
func (h *AuthHandler) UpdateProfile(c *gin.Context) {
	userID := c.MustGet("userID").(primitive.ObjectID)

	var req models.UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	err := h.authService.UpdateProfile(c.Request.Context(), userID, &req)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Profile updated successfully"})
}



// @Summary Logout user
// @Description Logout current user
// @Tags authentication
// @Accept json
// @Produce json
// @Security BearerAuth
// @Success 200 {object} map[string]interface{}
// @Failure 401 {object} map[string]interface{}
// @Router /api/v1/auth/logout [post]
func (h *AuthHandler) Logout(c *gin.Context) {
	userID := c.MustGet("userID").(primitive.ObjectID)

	err := h.authService.Logout(c.Request.Context(), userID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "Logged out successfully"})
}

// @Summary Check if phone exists
// @Description Check if a phone number is already registered
// @Tags authentication
// @Accept json
// @Produce json
// @Param phone query string true "Phone number"
// @Success 200 {object} map[string]interface{}
// @Router /api/v1/auth/check-phone [get]
func CheckPhoneExists(c *gin.Context) {
	phone := c.Query("phone")
	if phone == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Phone parameter is required"})
		return
	}

	// Normalize phone
	normalizedPhone := normalizePhone(phone)

	ctx := c.Request.Context()

	// Try normalized phone first
	user, err := userRepo.FindByPhone(ctx, normalizedPhone)
	if err != nil {
		// Try original phone
		user, err = userRepo.FindByPhone(ctx, phone)
	}

	if err != nil {
		c.JSON(http.StatusOK, gin.H{"exists": false})
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"exists": true,
		"phone":  user.Phone,
		"user": gin.H{
			"id":         user.ID,
			"role":       user.Role.Type,
			"firstName":  user.Profile.FirstName,
			"isVerified": user.IsVerified,
		},
	})
}

// DriverLogin handles login for drivers created by admin.
// Accepts either username or phone number together with password.
// POST /api/v1/auth/driver-login
func (h *AuthHandler) DriverLogin(c *gin.Context) {
	var req struct {
		// Driver can log in with either their username or phone number
		Login    string `json:"login"    binding:"required"` // username OR phone
		Password string `json:"password" binding:"required"`
	}

	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	ctx := c.Request.Context()
	login := strings.TrimSpace(req.Login)

	// Try username first, then fall back to phone lookup
	var user *models.User
	var err error

	user, err = userRepo.FindByUsername(ctx, login)
	if err != nil || user == nil {
		// Not found by username — try as phone number
		normalized := normalizePhone(login)
		user, err = userRepo.FindByPhone(ctx, normalized)
		if err != nil || user == nil {
			// Last attempt with original value
			user, err = userRepo.FindByPhone(ctx, login)
		}
	}

	if err != nil || user == nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid username/phone or password"})
		return
	}

	if user.Role.Type != "driver" {
		c.JSON(http.StatusForbidden, gin.H{"error": "Access denied. This login is for drivers only."})
		return
	}

	if !auth.CheckPasswordHash(req.Password, user.Password) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "Invalid username/phone or password"})
		return
	}

	tokenPair, err := auth.GenerateToken(user)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "Failed to generate token"})
		return
	}

	_ = userRepo.UpdateLastLogin(ctx, user.ID)

	c.JSON(http.StatusOK, gin.H{
		"message": "Login successful",
		"user": gin.H{
			"id":        user.ID,
			"username":  user.Username,
			"phone":     user.Phone,
			"role":      user.Role.Type,
			"firstName": user.Profile.FirstName,
		},
		"tokens": gin.H{
			"accessToken":  tokenPair.AccessToken,
			"refreshToken": tokenPair.RefreshToken,
		},
	})
}