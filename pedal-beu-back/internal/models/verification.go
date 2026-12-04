// internal/models/verification.go
package models

import (
	"time"

	"go.mongodb.org/mongo-driver/bson/primitive"
)

// OTPCode is a hashed, expiring one-time code. One document per (purpose, identifier).
// Stored in MongoDB (not memory) so codes survive server restarts and sleeping instances.
type OTPCode struct {
	Key           string    `bson:"_id"`
	CodeHash      string    `bson:"code_hash"`
	ExpiresAt     time.Time `bson:"expires_at"`
	Attempts      int       `bson:"attempts"`
	LastSentAt    time.Time `bson:"last_sent_at"`
	WindowStart   time.Time `bson:"window_start"`
	SendsInWindow int       `bson:"sends_in_window"`
}

// PendingRegistration holds a signup that has not yet proven ownership of its
// email. The real user document is only created once the code is verified.
type PendingRegistration struct {
	ID           primitive.ObjectID `bson:"_id,omitempty"`
	Email        string             `bson:"email,omitempty"`
	Phone        string             `bson:"phone"`
	FirstName    string             `bson:"first_name"`
	Username     string             `bson:"username,omitempty"`
	PasswordHash string             `bson:"password_hash"`
	Role         string             `bson:"role"`
	// CodeViaTelegram is true when the currently valid signup code was
	// delivered through the Telegram bot, which also proves the phone number.
	CodeViaTelegram bool      `bson:"code_via_telegram"`
	CreatedAt       time.Time `bson:"created_at"`
	ExpiresAt       time.Time `bson:"expires_at"`
}

// TelegramLink connects a phone number to the Telegram chat that shared it.
type TelegramLink struct {
	Phone          string    `bson:"_id"`
	ChatID         int64     `bson:"chat_id"`
	TelegramUserID int64     `bson:"telegram_user_id"`
	LinkedAt       time.Time `bson:"linked_at"`
}

const (
	LinkPurposeVerifyPhone   = "verify_phone"
	LinkPurposeResetPassword = "reset_password"
	LinkPurposeSignup        = "signup"

	LinkStatusPending = "pending"
	LinkStatusLinked  = "linked"
)

// TelegramLinkToken is the one-time value carried in the t.me deep link
// (https://t.me/<bot>?start=<token>).
type TelegramLinkToken struct {
	Token     string              `bson:"_id"`
	Phone     string              `bson:"phone"`
	Purpose   string              `bson:"purpose"`
	UserID    *primitive.ObjectID `bson:"user_id,omitempty"`
	AccountID string              `bson:"account_id,omitempty"`
	Status    string              `bson:"status"`
	ChatID    int64               `bson:"chat_id,omitempty"`
	CreatedAt time.Time           `bson:"created_at"`
	ExpiresAt time.Time           `bson:"expires_at"`
}

// DeviceToken is an Expo push token registered by a signed-in device.
type DeviceToken struct {
	Token     string             `bson:"_id"`
	UserID    primitive.ObjectID `bson:"user_id"`
	Role      string             `bson:"role"`
	Platform  string             `bson:"platform"`
	UpdatedAt time.Time          `bson:"updated_at"`
}

// PushCampaign is the history row for an admin-sent notification.
type PushCampaign struct {
	ID        primitive.ObjectID `bson:"_id,omitempty" json:"id"`
	Kind      string             `bson:"kind" json:"kind"` // "promotion" | "demand" | "announcement"
	Title     string             `bson:"title" json:"title"`
	Body      string             `bson:"body" json:"body"`
	Audience  string             `bson:"audience" json:"audience"` // "customers" | "drivers" | "online_drivers" | "all"
	Area      string             `bson:"area,omitempty" json:"area,omitempty"`
	Targeted  int                `bson:"targeted" json:"targeted"`
	Sent      int                `bson:"sent" json:"sent"`
	Failed    int                `bson:"failed" json:"failed"`
	CreatedBy primitive.ObjectID `bson:"created_by" json:"created_by"`
	CreatedAt time.Time          `bson:"created_at" json:"created_at"`
}
