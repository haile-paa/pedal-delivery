// internal/handlers/notification_handler.go
package handlers

import (
	"errors"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/haile-paa/pedal-delivery/internal/services"
)

type NotificationHandler struct {
	push *services.PushService
}

func NewNotificationHandler(push *services.PushService) *NotificationHandler {
	return &NotificationHandler{push: push}
}

// POST /api/v1/users/device-token  { "token": "ExponentPushToken[...]", "platform": "android" }
func (h *NotificationHandler) RegisterDeviceToken(c *gin.Context) {
	var req struct {
		Token    string `json:"token" binding:"required"`
		Platform string `json:"platform"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "token is required"})
		return
	}

	role := c.GetString("userRole")
	if err := h.push.RegisterToken(c.Request.Context(), currentUserID(c), role, req.Token, req.Platform); err != nil {
		if errors.Is(err, services.ErrInvalidPushToken) {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid push token"})
			return
		}
		log.Printf("❌ register device token: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save device token"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "device registered"})
}

// DELETE /api/v1/users/device-token  { "token": "..." }  (called on logout)
func (h *NotificationHandler) UnregisterDeviceToken(c *gin.Context) {
	var req struct {
		Token string `json:"token" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "token is required"})
		return
	}
	_ = h.push.UnregisterToken(c.Request.Context(), currentUserID(c), req.Token)
	c.JSON(http.StatusOK, gin.H{"message": "device removed"})
}

type broadcastRequest struct {
	Kind     string `json:"kind"`     // promotion | demand | announcement
	Audience string `json:"audience"` // customers | drivers | online_drivers | all
	Title    string `json:"title" binding:"required"`
	Body     string `json:"body" binding:"required"`
	Area     string `json:"area"`
}

// POST /api/v1/admin/notifications/send
func (h *NotificationHandler) Send(c *gin.Context) {
	var req broadcastRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "title and body are required"})
		return
	}

	switch req.Kind {
	case "promotion", "demand", "announcement":
	case "":
		req.Kind = "announcement"
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "kind must be promotion, demand or announcement"})
		return
	}

	switch req.Audience {
	case services.AudienceCustomers, services.AudienceDrivers, services.AudienceOnlineDrivers, services.AudienceAll:
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "audience must be customers, drivers, online_drivers or all"})
		return
	}

	// Demand alerts only make sense for drivers.
	if req.Kind == "demand" && (req.Audience == services.AudienceCustomers || req.Audience == services.AudienceAll) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "demand alerts can only be sent to drivers"})
		return
	}

	campaign, err := h.push.Broadcast(c.Request.Context(), currentUserID(c), req.Kind, req.Audience, req.Title, req.Body, req.Area)
	if err != nil {
		if campaign != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "the push service rejected the request", "campaign": campaign})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "notification sent", "campaign": campaign})
}

// GET /api/v1/admin/notifications
func (h *NotificationHandler) History(c *gin.Context) {
	rows, err := h.push.History(c.Request.Context(), 50)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load history"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"notifications": rows})
}

// GET /api/v1/admin/notifications/stats
func (h *NotificationHandler) Stats(c *gin.Context) {
	stats, err := h.push.Stats(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load stats"})
		return
	}
	c.JSON(http.StatusOK, stats)
}
