// internal/handlers/auth_flow_handler.go
package handlers

import (
	"context"
	"crypto/subtle"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/haile-paa/pedal-delivery/internal/models"
	"github.com/haile-paa/pedal-delivery/internal/services"
	"github.com/haile-paa/pedal-delivery/pkg/telegram"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

// respondFlowError maps service errors to stable HTTP responses. Every body
// carries both "error" and "message" because the mobile app reads either.
func respondFlowError(c *gin.Context, err error) {
	send := func(status int, code, msg string, extra gin.H) {
		body := gin.H{"error": msg, "message": msg, "code": code}
		for k, v := range extra {
			body[k] = v
		}
		c.JSON(status, body)
	}

	var rate *services.RateLimitError
	var link *services.TelegramLinkRequired

	switch {
	case errors.As(err, &rate):
		secs := int(rate.RetryAfter.Seconds()) + 1
		c.Header("Retry-After", itoa(secs))
		send(http.StatusTooManyRequests, "rate_limited", rate.Error(), gin.H{"retry_after": secs})
	case errors.As(err, &link):
		send(http.StatusConflict, "telegram_not_linked", link.Error(), gin.H{"telegram_link": link.DeepLink})
	case errors.Is(err, services.ErrPhoneTaken):
		send(http.StatusConflict, "phone_taken", err.Error(), nil)
	case errors.Is(err, services.ErrEmailTaken):
		send(http.StatusConflict, "email_taken", err.Error(), nil)
	case errors.Is(err, services.ErrNoPending):
		send(http.StatusNotFound, "no_pending_registration", err.Error(), nil)
	case errors.Is(err, services.ErrOTPInvalid):
		send(http.StatusBadRequest, "otp_invalid", err.Error(), nil)
	case errors.Is(err, services.ErrOTPExpired), errors.Is(err, services.ErrOTPNotFound):
		send(http.StatusBadRequest, "otp_expired", err.Error(), nil)
	case errors.Is(err, services.ErrOTPTooMany):
		send(http.StatusTooManyRequests, "otp_locked", err.Error(), nil)
	case errors.Is(err, services.ErrDeliveryFailed):
		send(http.StatusBadGateway, "delivery_failed", err.Error(), nil)
	case errors.Is(err, services.ErrTelegramOff):
		send(http.StatusServiceUnavailable, "telegram_unavailable", err.Error(), nil)
	case errors.Is(err, services.ErrNotLinked):
		send(http.StatusConflict, "telegram_not_linked", err.Error(), nil)
	case errors.Is(err, services.ErrAlreadyVerified):
		send(http.StatusConflict, "already_verified", err.Error(), nil)
	case errors.Is(err, services.ErrInvalidRole):
		send(http.StatusBadRequest, "invalid_role", err.Error(), nil)
	case errors.Is(err, services.ErrEmailRequired):
		send(http.StatusBadRequest, "email_required", err.Error(), nil)
	case errors.Is(err, services.ErrNoEmail):
		send(http.StatusBadRequest, "no_email", err.Error(), nil)
	case errors.Is(err, services.ErrInvalidMethod):
		send(http.StatusBadRequest, "invalid_method", err.Error(), nil)
	default:
		log.Printf("❌ auth flow error: %v", err)
		send(http.StatusInternalServerError, "server_error", "Something went wrong. Please try again.", nil)
	}
}

func itoa(n int) string {
	if n <= 0 {
		return "1"
	}
	digits := ""
	for n > 0 {
		digits = string(rune('0'+n%10)) + digits
		n /= 10
	}
	return digits
}

func adminSetupAllowed(c *gin.Context) bool {
	want := os.Getenv("ADMIN_SETUP_KEY")
	got := c.GetHeader("X-Admin-Setup-Key")
	if want == "" || got == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(want), []byte(got)) == 1
}

func pendingResponse(start *services.RegistrationStart, codeAlreadySent bool) gin.H {
	p := start.Pending
	body := gin.H{
		"message": "Verification code on its way.",
		"pending": true,
		"user": gin.H{
			"phone":     p.Phone,
			"email":     p.Email,
			"role":      p.Role,
			"username":  p.Username,
			"firstName": p.FirstName,
		},
		"verify_via":        start.VerifyVia,
		"code_already_sent": codeAlreadySent,
	}
	if start.TelegramLink != "" {
		// The phone is not linked to the bot yet: the app opens this link, the
		// user shares the number, and the bot sends the code.
		body["telegram_link"] = start.TelegramLink
	}
	return body
}

// Register starts a signup. Nothing is saved to `users` until the emailed code is verified.
// POST /api/v1/auth/register
func (h *AuthHandler) Register(c *gin.Context) {
	var req models.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	if req.Role == "admin" {
		// Public admin self-registration is a takeover risk: it needs a setup key from the server environment.
		if !adminSetupAllowed(c) {
			c.JSON(http.StatusForbidden, gin.H{"error": "Admin registration is disabled", "message": "Admin registration is disabled"})
			return
		}
		req.Phone = normalizePhone(req.Phone)
		req.Email = strings.ToLower(strings.TrimSpace(req.Email))
		if req.Email == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "email is required for admins", "message": "email is required for admins"})
			return
		}
		user, tokens, err := h.authService.Register(c.Request.Context(), &req)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
			return
		}
		c.JSON(http.StatusCreated, gin.H{
			"message": "Registration successful",
			"user": gin.H{
				"id": user.ID, "phone": user.Phone, "email": user.Email,
				"role": user.Role.Type, "firstName": user.Profile.FirstName,
			},
			"tokens": tokens,
		})
		return
	}

	start, err := h.flow.StartRegistration(c.Request.Context(), services.RegistrationInput{
		Email: req.Email, Phone: req.Phone, FirstName: req.FirstName,
		Password: req.Password, Role: req.Role, VerifyVia: req.VerifyVia,
	})
	h.finishPending(c, start, err)
}

// RegisterDriver starts a driver signup the same way (username + password).
// POST /api/v1/auth/register-driver
func (h *AuthHandler) RegisterDriver(c *gin.Context) {
	var req models.RegisterDriverRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	start, err := h.flow.StartRegistration(c.Request.Context(), services.RegistrationInput{
		Email: req.Email, Phone: req.Phone, FirstName: req.Username, Username: req.Username,
		Password: req.Password, Role: "driver", VerifyVia: "email",
	})
	h.finishPending(c, start, err)
}

func (h *AuthHandler) finishPending(c *gin.Context, start *services.RegistrationStart, err error) {
	if err == nil {
		c.JSON(http.StatusCreated, pendingResponse(start, false))
		return
	}

	// Registering again right after a code was sent: the earlier code is still valid, so continue to the code screen.
	var rate *services.RateLimitError
	if errors.As(err, &rate) && start != nil {
		c.JSON(http.StatusCreated, pendingResponse(start, true))
		return
	}

	respondFlowError(c, err)
}

// SendOTP re-sends the signup code for a pending registration.
// POST /api/v1/auth/send-otp
func (h *AuthHandler) SendOTP(c *gin.Context) {
	var req models.SendOTPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	if strings.TrimSpace(req.Email) == "" && strings.TrimSpace(req.Phone) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "email or phone is required", "message": "email or phone is required"})
		return
	}

	if err := h.flow.ResendSignupCode(c.Request.Context(), req.Email, req.Phone, strings.ToLower(strings.TrimSpace(req.Channel))); err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Verification code sent", "role": req.Role})
}

// VerifyOTPOnly verifies the signup code, creates the account and signs the user in.
// POST /api/v1/auth/verify-otp
func (h *AuthHandler) VerifyOTPOnly(c *gin.Context) {
	var req models.VerifyOTPRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	if strings.TrimSpace(req.Email) == "" && strings.TrimSpace(req.Phone) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "email or phone is required", "message": "email or phone is required"})
		return
	}

	user, tokens, err := h.flow.CompleteRegistration(c.Request.Context(), req.Email, req.Phone, req.Code)
	if err != nil {
		respondFlowError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"message": "Email verified successfully",
		"exists":  true,
		"user": gin.H{
			"id": user.ID, "phone": user.Phone, "username": user.Username,
			"email": user.Email, "firstName": user.Profile.FirstName, "role": user.Role.Type,
			"phoneVerified": user.PhoneVerified,
		},
		"tokens": gin.H{"accessToken": tokens.AccessToken, "refreshToken": tokens.RefreshToken},
		"role":   user.Role.Type,
	})
}

// ForgotPassword sends a reset code by email (default) or Telegram.
// POST /api/v1/auth/forgot-password
func (h *AuthHandler) ForgotPassword(c *gin.Context) {
	var req models.ForgotPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	channel := strings.ToLower(strings.TrimSpace(req.Channel))
	identifier := strings.TrimSpace(req.Email)
	if channel == "telegram" {
		identifier = strings.TrimSpace(req.Phone)
	} else {
		channel = "email"
	}
	if identifier == "" {
		msg := "Please enter your email address"
		if channel == "telegram" {
			msg = "Please enter your phone number"
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": msg, "message": msg})
		return
	}

	if err := h.flow.StartPasswordReset(c.Request.Context(), identifier, channel); err != nil {
		respondFlowError(c, err)
		return
	}

	// Same response whether or not the account exists.
	msg := "If an account exists, a reset code was sent to your email."
	if channel == "telegram" {
		msg = "If an account exists, a reset code was sent to your Telegram."
	}
	c.JSON(http.StatusOK, gin.H{"message": msg, "channel": channel})
}

// ResetPassword verifies the code and sets the new password.
// POST /api/v1/auth/reset-password
func (h *AuthHandler) ResetPassword(c *gin.Context) {
	var req models.ResetPasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error(), "message": err.Error()})
		return
	}

	identifier := strings.TrimSpace(req.Email)
	if identifier == "" {
		identifier = strings.TrimSpace(req.Phone)
	}
	if identifier == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "email or phone is required", "message": "email or phone is required"})
		return
	}

	if err := h.flow.ResetPassword(c.Request.Context(), identifier, req.OTP, req.NewPassword); err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Password reset successfully"})
}

// ---------------------------------------------------------------------------
// Optional phone verification through Telegram (signed-in users)
// ---------------------------------------------------------------------------

func currentUserID(c *gin.Context) primitive.ObjectID {
	return c.MustGet("userID").(primitive.ObjectID)
}

// POST /api/v1/users/phone/telegram/start
func (h *AuthHandler) StartPhoneLink(c *gin.Context) {
	link, err := h.flow.StartPhoneLink(c.Request.Context(), currentUserID(c))
	if err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"telegram_link": link, "expires_in": 900})
}

// GET /api/v1/users/phone/status
func (h *AuthHandler) PhoneStatus(c *gin.Context) {
	status, err := h.flow.PhoneStatus(c.Request.Context(), currentUserID(c))
	if err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, status)
}

// POST /api/v1/users/phone/telegram/send-code
func (h *AuthHandler) SendPhoneCode(c *gin.Context) {
	if err := h.flow.SendPhoneCode(c.Request.Context(), currentUserID(c)); err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Code sent to your Telegram"})
}

// POST /api/v1/users/phone/verify
func (h *AuthHandler) VerifyPhoneCode(c *gin.Context) {
	var req struct {
		Code string `json:"code" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "code is required", "message": "code is required"})
		return
	}
	if err := h.flow.VerifyPhoneCode(c.Request.Context(), currentUserID(c), req.Code); err != nil {
		respondFlowError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "Phone number verified", "verified": true})
}

// TelegramWebhook receives bot updates. Telegram sends the secret in a header
// that we set when registering the webhook.
// POST /api/v1/telegram/webhook
func (h *AuthHandler) TelegramWebhook(c *gin.Context) {
	want := os.Getenv("TELEGRAM_WEBHOOK_SECRET")
	got := c.GetHeader("X-Telegram-Bot-Api-Secret-Token")
	if want == "" || subtle.ConstantTimeCompare([]byte(want), []byte(got)) != 1 {
		if want == "" {
			log.Println("⚠️ telegram webhook called but TELEGRAM_WEBHOOK_SECRET is not set on the server")
		} else {
			log.Println("⚠️ telegram webhook rejected: secret header does not match TELEGRAM_WEBHOOK_SECRET (re-register the webhook by restarting the server)")
		}
		c.Status(http.StatusUnauthorized)
		return
	}

	var upd telegram.Update
	if err := c.ShouldBindJSON(&upd); err != nil {
		c.Status(http.StatusOK)
		return
	}

	// Answer Telegram immediately; do the work in the background.
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		h.flow.HandleTelegramUpdate(ctx, upd)
	}()

	c.Status(http.StatusOK)
}
