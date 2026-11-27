// internal/services/otp_service.go
package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/haile-paa/pedal-delivery/internal/models"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	otpTTL            = 10 * time.Minute
	otpResendCooldown = 30 * time.Second
	otpMaxAttempts    = 5
	otpMaxSendsPerHr  = 5
)

var (
	ErrOTPNotFound = errors.New("code expired or was never requested. Please request a new one")
	ErrOTPExpired  = errors.New("code expired. Please request a new one")
	ErrOTPTooMany  = errors.New("too many wrong attempts. Please request a new code")
	ErrOTPInvalid  = errors.New("incorrect code")
)

// RateLimitError is returned by Issue when a code was requested too soon or too often.
type RateLimitError struct {
	RetryAfter time.Duration
}

func (e *RateLimitError) Error() string {
	secs := int(e.RetryAfter.Seconds())
	if secs < 1 {
		secs = 1
	}
	return fmt.Sprintf("please wait %d seconds before requesting another code", secs)
}

// OTPService issues and verifies hashed one-time codes stored in MongoDB.
type OTPService struct {
	col    *mongo.Collection
	secret []byte
}

func NewOTPService(col *mongo.Collection, secret string) *OTPService {
	return &OTPService{col: col, secret: []byte(secret)}
}

func otpKey(purpose, ident string) string {
	return purpose + "|" + strings.ToLower(strings.TrimSpace(ident))
}

func (s *OTPService) hash(key, code string) string {
	sum := sha256.Sum256(append(append([]byte{}, s.secret...), []byte(key+"|"+code)...))
	return hex.EncodeToString(sum[:])
}

func newCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// Issue creates a fresh 6-digit code, replacing any earlier one for the same
// purpose+identifier. It enforces a 30s resend cooldown and 5 sends per hour.
func (s *OTPService) Issue(ctx context.Context, purpose, ident string) (string, error) {
	key := otpKey(purpose, ident)
	now := time.Now()

	windowStart := now
	sends := 0

	var existing models.OTPCode
	err := s.col.FindOne(ctx, bson.M{"_id": key}).Decode(&existing)
	switch {
	case err == nil:
		if wait := otpResendCooldown - now.Sub(existing.LastSentAt); wait > 0 {
			return "", &RateLimitError{RetryAfter: wait}
		}
		if now.Sub(existing.WindowStart) < time.Hour {
			windowStart = existing.WindowStart
			sends = existing.SendsInWindow
			if sends >= otpMaxSendsPerHr {
				return "", &RateLimitError{RetryAfter: time.Hour - now.Sub(existing.WindowStart)}
			}
		}
	case errors.Is(err, mongo.ErrNoDocuments):
		// first request for this key
	default:
		return "", fmt.Errorf("otp lookup failed: %w", err)
	}

	code, err := newCode()
	if err != nil {
		return "", fmt.Errorf("could not generate code: %w", err)
	}

	doc := models.OTPCode{
		Key:           key,
		CodeHash:      s.hash(key, code),
		ExpiresAt:     now.Add(otpTTL),
		Attempts:      0,
		LastSentAt:    now,
		WindowStart:   windowStart,
		SendsInWindow: sends + 1,
	}

	_, err = s.col.ReplaceOne(ctx, bson.M{"_id": key}, doc, options.Replace().SetUpsert(true))
	if err != nil {
		return "", fmt.Errorf("could not store code: %w", err)
	}
	return code, nil
}

// Cancel removes a code, used when delivery failed so the user can retry immediately.
func (s *OTPService) Cancel(ctx context.Context, purpose, ident string) {
	_, _ = s.col.DeleteOne(ctx, bson.M{"_id": otpKey(purpose, ident)})
}

// Verify checks a code and consumes it on success (a code works exactly once).
func (s *OTPService) Verify(ctx context.Context, purpose, ident, code string) error {
	key := otpKey(purpose, ident)
	code = strings.TrimSpace(code)

	var doc models.OTPCode
	err := s.col.FindOneAndUpdate(
		ctx,
		bson.M{"_id": key},
		bson.M{"$inc": bson.M{"attempts": 1}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&doc)
	if errors.Is(err, mongo.ErrNoDocuments) {
		return ErrOTPNotFound
	}
	if err != nil {
		return fmt.Errorf("otp lookup failed: %w", err)
	}

	if time.Now().After(doc.ExpiresAt) {
		_, _ = s.col.DeleteOne(ctx, bson.M{"_id": key})
		return ErrOTPExpired
	}

	if doc.Attempts > otpMaxAttempts {
		_, _ = s.col.DeleteOne(ctx, bson.M{"_id": key})
		return ErrOTPTooMany
	}

	if subtle.ConstantTimeCompare([]byte(doc.CodeHash), []byte(s.hash(key, code))) != 1 {
		if doc.Attempts >= otpMaxAttempts {
			_, _ = s.col.DeleteOne(ctx, bson.M{"_id": key})
			return ErrOTPTooMany
		}
		return ErrOTPInvalid
	}

	_, _ = s.col.DeleteOne(ctx, bson.M{"_id": key})
	return nil
}
