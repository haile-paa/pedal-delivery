// internal/services/auth_flow.go
package services

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/haile-paa/pedal-delivery/internal/models"
	"github.com/haile-paa/pedal-delivery/internal/repositories"
	"github.com/haile-paa/pedal-delivery/pkg/auth"
	"github.com/haile-paa/pedal-delivery/pkg/email"
	"github.com/haile-paa/pedal-delivery/pkg/telegram"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

const (
	pendingTTL   = 24 * time.Hour
	linkTokenTTL = 15 * time.Minute

	purposeSignup = "signup"
	purposeReset  = "reset"
	purposePhone  = "phone"
)

var (
	ErrPhoneTaken      = errors.New("phone number already registered")
	ErrEmailTaken      = errors.New("email already registered")
	ErrNoPending       = errors.New("no pending registration found for this email. Please register again")
	ErrDeliveryFailed  = errors.New("we could not send the code right now. Please try again in a moment")
	ErrTelegramOff     = errors.New("telegram verification is not available right now")
	ErrNotLinked       = errors.New("telegram is not linked to this account yet")
	ErrAlreadyVerified = errors.New("phone number is already verified")
	ErrInvalidRole     = errors.New("invalid role")
	ErrEmailRequired   = errors.New("email is required when verifying by email")
	ErrNoEmail         = errors.New("this signup has no email address. Use Telegram to verify")
	ErrInvalidMethod   = errors.New("verification method must be email or telegram")
)

// TelegramLinkRequired is returned when a code must go through Telegram but the
// phone has not been linked to the bot yet. DeepLink opens the bot in Telegram.
type TelegramLinkRequired struct {
	DeepLink string
}

func (e *TelegramLinkRequired) Error() string {
	return "link your phone to the Pedal Telegram bot first"
}

type RegistrationInput struct {
	Email     string
	Phone     string
	FirstName string
	Username  string
	Password  string
	Role      string
	// VerifyVia is "email" (default, email required) or "telegram" (no email needed).
	VerifyVia string
}

// RegistrationStart is what the app needs after the first registration step.
type RegistrationStart struct {
	Pending   *models.PendingRegistration
	VerifyVia string
	// TelegramLink is set when the phone must first be shared with the bot;
	// the bot sends the code right after.
	TelegramLink string
}

// AuthFlow owns the multi-step flows: signup verification, password reset and
// optional Telegram phone verification.
type AuthFlow struct {
	otp         *OTPService
	users       repositories.UserRepository
	admins      repositories.AdminRepository
	pending     *mongo.Collection
	links       *mongo.Collection
	linkTokens  *mongo.Collection
	emailClient *email.Client
	tg          *telegram.Client
}

func NewAuthFlow(
	otp *OTPService,
	users repositories.UserRepository,
	admins repositories.AdminRepository,
	pending, links, linkTokens *mongo.Collection,
	emailClient *email.Client,
	tg *telegram.Client,
) *AuthFlow {
	return &AuthFlow{
		otp: otp, users: users, admins: admins,
		pending: pending, links: links, linkTokens: linkTokens,
		emailClient: emailClient, tg: tg,
	}
}

func cleanEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

// ---------------------------------------------------------------------------
// Signup: nothing is written to `users` until the code is verified. The person
// verifies with ONE method: email (needs an email) or the Telegram bot (no
// email needed). Pending signups, and their codes, are keyed by phone number.
// ---------------------------------------------------------------------------

func (f *AuthFlow) StartRegistration(ctx context.Context, in RegistrationInput) (*RegistrationStart, error) {
	if in.Role != "customer" && in.Role != "driver" {
		return nil, ErrInvalidRole
	}

	via := strings.ToLower(strings.TrimSpace(in.VerifyVia))
	if via == "" {
		via = "email"
	}
	if via != "email" && via != "telegram" {
		return nil, ErrInvalidMethod
	}

	mail := cleanEmail(in.Email)
	phone := normalizePhone(in.Phone)

	if via == "email" && mail == "" {
		return nil, ErrEmailRequired
	}
	if via == "telegram" {
		mail = "" // Telegram signups do not need an email
	}

	if err := f.ensureFree(ctx, phone, mail); err != nil {
		return nil, err
	}

	hash, err := auth.HashPassword(in.Password)
	if err != nil {
		return nil, fmt.Errorf("failed to process password: %w", err)
	}

	now := time.Now()
	doc := models.PendingRegistration{
		Email:        mail,
		Phone:        phone,
		FirstName:    strings.TrimSpace(in.FirstName),
		Username:     strings.TrimSpace(in.Username),
		PasswordHash: hash,
		Role:         in.Role,
		CreatedAt:    now,
		ExpiresAt:    now.Add(pendingTTL),
	}

	// One pending signup per phone, and one per email.
	if mail != "" {
		if _, err := f.pending.DeleteMany(ctx, bson.M{"email": mail, "phone": bson.M{"$ne": phone}}); err != nil {
			return nil, err
		}
	}
	if _, err := f.pending.ReplaceOne(ctx, bson.M{"phone": phone}, doc, options.Replace().SetUpsert(true)); err != nil {
		return nil, err
	}

	start := &RegistrationStart{Pending: &doc, VerifyVia: via}

	if via == "telegram" {
		err := f.sendSignupCodeViaTelegram(ctx, &doc)
		var need *TelegramLinkRequired
		if errors.As(err, &need) {
			start.TelegramLink = need.DeepLink
			return start, nil
		}
		return start, err
	}

	return start, f.sendSignupCode(ctx, &doc)
}

// ensureFree rejects real (verified) accounts and silently clears leftovers
// from the old flow that never verified, which is what blocked re-registration.
func (f *AuthFlow) ensureFree(ctx context.Context, phone, mail string) error {
	if u, err := f.users.FindByPhone(ctx, phone); err == nil && u != nil {
		if u.IsVerified {
			return ErrPhoneTaken
		}
		_ = f.users.DeleteUnverified(ctx, u.ID)
	}
	if a, err := f.admins.FindByPhone(ctx, phone); err == nil && a != nil {
		return ErrPhoneTaken
	}

	if mail == "" {
		return nil
	}
	if u, err := f.users.FindByEmail(ctx, mail); err == nil && u != nil {
		if u.IsVerified {
			return ErrEmailTaken
		}
		_ = f.users.DeleteUnverified(ctx, u.ID)
	}
	if a, err := f.admins.FindByEmail(ctx, mail); err == nil && a != nil {
		return ErrEmailTaken
	}
	return nil
}

// findPending locates the pending signup by phone (preferred) or email.
func (f *AuthFlow) findPending(ctx context.Context, mail, phone string) (*models.PendingRegistration, error) {
	filter := bson.M{}
	switch {
	case strings.TrimSpace(phone) != "":
		filter["phone"] = normalizePhone(phone)
	case strings.TrimSpace(mail) != "":
		filter["email"] = cleanEmail(mail)
	default:
		return nil, ErrNoPending
	}

	var p models.PendingRegistration
	if err := f.pending.FindOne(ctx, filter).Decode(&p); err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return nil, ErrNoPending
		}
		return nil, err
	}
	return &p, nil
}

func (f *AuthFlow) sendSignupCode(ctx context.Context, p *models.PendingRegistration) error {
	if p.Email == "" {
		return ErrNoEmail
	}

	code, err := f.otp.Issue(ctx, purposeSignup, p.Phone)
	if err != nil {
		return err
	}
	if f.emailClient == nil {
		f.otp.Cancel(ctx, purposeSignup, p.Phone)
		log.Println("⚠️ email client not configured; cannot send signup code")
		return ErrDeliveryFailed
	}
	if _, err := f.emailClient.SendOTPEmail(p.Email, code); err != nil {
		f.otp.Cancel(ctx, purposeSignup, p.Phone)
		log.Printf("❌ signup email failed for %s: %v", p.Email, err)
		return ErrDeliveryFailed
	}
	f.markPendingChannel(ctx, p.Phone, false)
	return nil
}

// ResendSignupCode re-sends the code for a signup that is still pending.
// channel is "email" (default) or "telegram".
func (f *AuthFlow) ResendSignupCode(ctx context.Context, mail, phone, channel string) error {
	p, err := f.findPending(ctx, mail, phone)
	if err != nil {
		return err
	}

	if channel == "telegram" {
		return f.sendSignupCodeViaTelegram(ctx, p)
	}
	return f.sendSignupCode(ctx, p)
}

// markPendingChannel records which channel delivered the currently valid code.
func (f *AuthFlow) markPendingChannel(ctx context.Context, phone string, viaTelegram bool) {
	_, _ = f.pending.UpdateOne(ctx, bson.M{"phone": phone}, bson.M{"$set": bson.M{"code_via_telegram": viaTelegram}})
}

func (f *AuthFlow) sendSignupCodeViaTelegram(ctx context.Context, p *models.PendingRegistration) error {
	if !f.tg.Enabled() || f.tg.Username() == "" {
		return ErrTelegramOff
	}

	var link models.TelegramLink
	if err := f.links.FindOne(ctx, bson.M{"_id": p.Phone}).Decode(&link); err != nil {
		if !errors.Is(err, mongo.ErrNoDocuments) {
			return err
		}
		// First time: the phone must be shared with the bot; the bot then sends the code.
		return f.newLinkRequired(ctx, p.Phone, models.LinkPurposeSignup, nil, p.Phone)
	}

	code, err := f.otp.Issue(ctx, purposeSignup, p.Phone)
	if err != nil {
		return err
	}

	msg := fmt.Sprintf("Your Pedal Delivery registration code is <code>%s</code>. It is valid for 10 minutes. Never share this code.", code)
	if err := f.tg.SendHTML(ctx, link.ChatID, msg, nil); err != nil {
		f.otp.Cancel(ctx, purposeSignup, p.Phone)
		if errors.Is(err, telegram.ErrBlocked) {
			_, _ = f.links.DeleteOne(ctx, bson.M{"_id": p.Phone})
			return f.newLinkRequired(ctx, p.Phone, models.LinkPurposeSignup, nil, p.Phone)
		}
		log.Printf("❌ telegram signup code failed: %v", err)
		return ErrDeliveryFailed
	}

	f.markPendingChannel(ctx, p.Phone, true)
	return nil
}

// CompleteRegistration verifies the code, creates the user and returns tokens.
func (f *AuthFlow) CompleteRegistration(ctx context.Context, mail, phone, code string) (*models.User, *auth.TokenPair, error) {
	p, err := f.findPending(ctx, mail, phone)
	if err != nil {
		return nil, nil, err
	}

	if err := f.otp.Verify(ctx, purposeSignup, p.Phone, code); err != nil {
		return nil, nil, err
	}

	permissions := []string{"order:create", "order:read", "profile:update"}
	firstName := p.FirstName
	if p.Role == "driver" {
		permissions = []string{"order:accept", "order:update", "location:update", "profile:update"}
		if firstName == "" {
			firstName = p.Username
		}
	}

	user := &models.User{
		Phone:      p.Phone,
		Email:      p.Email,
		Username:   p.Username,
		Password:   p.PasswordHash,
		IsVerified: true,
		Role:       models.UserRole{Type: p.Role, Permissions: permissions},
		Profile:    models.UserProfile{FirstName: firstName},
	}

	// The valid code came through the Telegram bot, which only talks to the
	// owner of this phone number, so the phone counts as verified too.
	if p.CodeViaTelegram {
		var link models.TelegramLink
		if err := f.links.FindOne(ctx, bson.M{"_id": p.Phone}).Decode(&link); err == nil {
			linkedAt := time.Now()
			user.PhoneVerified = true
			user.TelegramChatID = link.ChatID
			user.TelegramLinkedAt = &linkedAt
		}
	}

	if err := f.users.Create(ctx, user); err != nil {
		// Someone verified the same phone first, or a stale unverified record appeared.
		if strings.Contains(err.Error(), "already registered") {
			return nil, nil, ErrPhoneTaken
		}
		return nil, nil, err
	}

	_, _ = f.pending.DeleteOne(ctx, bson.M{"phone": p.Phone})

	tokens, err := auth.GenerateToken(user)
	if err != nil {
		return nil, nil, err
	}
	_ = f.users.UpdateLastLogin(ctx, user.ID)
	return user, tokens, nil
}

// ---------------------------------------------------------------------------
// Password reset (email or Telegram)
// ---------------------------------------------------------------------------

type account struct {
	id      primitive.ObjectID
	email   string
	phone   string
	isAdmin bool
	found   bool
}

func (f *AuthFlow) resolveAccount(ctx context.Context, identifier string) account {
	identifier = strings.TrimSpace(identifier)
	if identifier == "" {
		return account{}
	}

	if strings.Contains(identifier, "@") {
		mail := cleanEmail(identifier)
		if u, err := f.users.FindByEmail(ctx, mail); err == nil && u != nil && u.IsVerified {
			return account{id: u.ID, email: u.Email, phone: u.Phone, found: true}
		}
		if a, err := f.admins.FindByEmail(ctx, mail); err == nil && a != nil && a.IsActive {
			return account{id: a.ID, email: a.Email, phone: a.Phone, isAdmin: true, found: true}
		}
		return account{}
	}

	phone := normalizePhone(identifier)
	if u, err := f.users.FindByPhone(ctx, phone); err == nil && u != nil && u.IsVerified {
		return account{id: u.ID, email: u.Email, phone: u.Phone, found: true}
	}
	if a, err := f.admins.FindByPhone(ctx, phone); err == nil && a != nil && a.IsActive {
		return account{id: a.ID, email: a.Email, phone: a.Phone, isAdmin: true, found: true}
	}
	return account{}
}

// StartPasswordReset sends a reset code. For unknown accounts it returns nil
// without sending, so the endpoint does not reveal which emails/phones exist.
func (f *AuthFlow) StartPasswordReset(ctx context.Context, identifier, channel string) error {
	acc := f.resolveAccount(ctx, identifier)

	if channel == "telegram" {
		return f.resetViaTelegram(ctx, identifier, acc)
	}

	if !acc.found {
		return nil
	}
	if acc.email == "" {
		return ErrDeliveryFailed
	}

	code, err := f.otp.Issue(ctx, purposeReset, acc.id.Hex())
	if err != nil {
		return err
	}
	if f.emailClient == nil {
		f.otp.Cancel(ctx, purposeReset, acc.id.Hex())
		return ErrDeliveryFailed
	}
	if _, err := f.emailClient.SendOTPEmail(acc.email, code); err != nil {
		f.otp.Cancel(ctx, purposeReset, acc.id.Hex())
		log.Printf("❌ reset email failed: %v", err)
		return ErrDeliveryFailed
	}
	return nil
}

func (f *AuthFlow) resetViaTelegram(ctx context.Context, identifier string, acc account) error {
	if !f.tg.Enabled() || f.tg.Username() == "" {
		return ErrTelegramOff
	}

	phone := normalizePhone(identifier)

	var link models.TelegramLink
	linkErr := f.links.FindOne(ctx, bson.M{"_id": phone}).Decode(&link)
	hasLink := linkErr == nil

	if !hasLink {
		// Same answer whether or not the account exists.
		return f.newLinkRequired(ctx, phone, models.LinkPurposeResetPassword, nil, acc.id.Hex())
	}
	if !acc.found {
		return nil
	}

	code, err := f.otp.Issue(ctx, purposeReset, acc.id.Hex())
	if err != nil {
		return err
	}

	msg := fmt.Sprintf("Your Pedal Delivery password reset code is <code>%s</code>. It is valid for 10 minutes. Never share this code.", code)
	if err := f.tg.SendHTML(ctx, link.ChatID, msg, nil); err != nil {
		f.otp.Cancel(ctx, purposeReset, acc.id.Hex())
		if errors.Is(err, telegram.ErrBlocked) {
			_, _ = f.links.DeleteOne(ctx, bson.M{"_id": phone})
			return f.newLinkRequired(ctx, phone, models.LinkPurposeResetPassword, nil, acc.id.Hex())
		}
		log.Printf("❌ telegram reset send failed: %v", err)
		return ErrDeliveryFailed
	}
	return nil
}

// ResetPassword verifies the code and sets the new password.
func (f *AuthFlow) ResetPassword(ctx context.Context, identifier, code, newPassword string) error {
	acc := f.resolveAccount(ctx, identifier)
	if !acc.found {
		return ErrOTPInvalid
	}

	if err := f.otp.Verify(ctx, purposeReset, acc.id.Hex(), code); err != nil {
		return err
	}

	hash, err := auth.HashPassword(newPassword)
	if err != nil {
		return fmt.Errorf("failed to process password: %w", err)
	}

	if acc.isAdmin {
		return f.admins.Update(ctx, acc.id, bson.M{"password": hash})
	}
	return f.users.Update(ctx, acc.id, bson.M{"password": hash, "otp": nil})
}

// ---------------------------------------------------------------------------
// Optional phone verification through Telegram
// ---------------------------------------------------------------------------

func (f *AuthFlow) newLinkRequired(ctx context.Context, phone, purpose string, userID *primitive.ObjectID, accountID string) error {
	raw := make([]byte, 18)
	if _, err := rand.Read(raw); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(raw)

	now := time.Now()
	doc := models.TelegramLinkToken{
		Token:     token,
		Phone:     phone,
		Purpose:   purpose,
		UserID:    userID,
		AccountID: accountID,
		Status:    models.LinkStatusPending,
		CreatedAt: now,
		ExpiresAt: now.Add(linkTokenTTL),
	}
	if _, err := f.linkTokens.InsertOne(ctx, doc); err != nil {
		return err
	}
	return &TelegramLinkRequired{DeepLink: fmt.Sprintf("https://t.me/%s?start=%s", f.tg.Username(), token)}
}

// StartPhoneLink returns the deep link the user opens to verify their phone.
func (f *AuthFlow) StartPhoneLink(ctx context.Context, userID primitive.ObjectID) (string, error) {
	if !f.tg.Enabled() || f.tg.Username() == "" {
		return "", ErrTelegramOff
	}
	user, err := f.users.FindByID(ctx, userID)
	if err != nil {
		return "", err
	}
	if user.PhoneVerified {
		return "", ErrAlreadyVerified
	}

	err = f.newLinkRequired(ctx, user.Phone, models.LinkPurposeVerifyPhone, &userID, "")
	var need *TelegramLinkRequired
	if errors.As(err, &need) {
		return need.DeepLink, nil
	}
	return "", err
}

type PhoneStatus struct {
	Linked   bool `json:"linked"`
	Verified bool `json:"verified"`
}

func (f *AuthFlow) PhoneStatus(ctx context.Context, userID primitive.ObjectID) (*PhoneStatus, error) {
	user, err := f.users.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &PhoneStatus{Linked: user.TelegramChatID != 0, Verified: user.PhoneVerified}, nil
}

// SendPhoneCode (re)sends the verification code to the linked Telegram chat.
func (f *AuthFlow) SendPhoneCode(ctx context.Context, userID primitive.ObjectID) error {
	if !f.tg.Enabled() {
		return ErrTelegramOff
	}
	user, err := f.users.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	if user.PhoneVerified {
		return ErrAlreadyVerified
	}
	if user.TelegramChatID == 0 {
		return ErrNotLinked
	}

	code, err := f.otp.Issue(ctx, purposePhone, userID.Hex())
	if err != nil {
		return err
	}
	msg := fmt.Sprintf("Your Pedal Delivery phone verification code is <code>%s</code>. It is valid for 10 minutes. Never share this code.", code)
	if err := f.tg.SendHTML(ctx, user.TelegramChatID, msg, nil); err != nil {
		f.otp.Cancel(ctx, purposePhone, userID.Hex())
		if errors.Is(err, telegram.ErrBlocked) {
			_ = f.users.Update(ctx, userID, bson.M{"telegram_chat_id": int64(0)})
			return ErrNotLinked
		}
		log.Printf("❌ telegram phone code failed: %v", err)
		return ErrDeliveryFailed
	}
	return nil
}

func (f *AuthFlow) VerifyPhoneCode(ctx context.Context, userID primitive.ObjectID, code string) error {
	if err := f.otp.Verify(ctx, purposePhone, userID.Hex(), code); err != nil {
		return err
	}
	return f.users.Update(ctx, userID, bson.M{"phone_verified": true})
}

// ---------------------------------------------------------------------------
// Telegram bot webhook
// ---------------------------------------------------------------------------

// say sends a bot message and logs failures instead of dropping them silently.
func (f *AuthFlow) say(ctx context.Context, chatID int64, text string, markup interface{}) {
	if err := f.tg.SendMessage(ctx, chatID, text, markup); err != nil {
		log.Printf("❌ telegram reply to chat %d failed: %v", chatID, err)
	}
}

func (f *AuthFlow) HandleTelegramUpdate(ctx context.Context, upd telegram.Update) {
	msg := upd.Message
	if msg == nil || msg.Chat.Type != "private" {
		return
	}
	log.Printf("📩 telegram update: chat=%d contact=%t text_len=%d", msg.Chat.ID, msg.Contact != nil, len(msg.Text))

	switch {
	case msg.Contact != nil:
		f.handleContact(ctx, msg)
	case strings.HasPrefix(msg.Text, "/start"):
		f.handleStart(ctx, msg)
	default:
		f.say(ctx, msg.Chat.ID,
			"I only send Pedal Delivery verification codes. Open the Pedal app and choose “Verify with Telegram” to begin.", nil)
	}
}

func (f *AuthFlow) handleStart(ctx context.Context, msg *telegram.Message) {
	parts := strings.Fields(msg.Text)
	if len(parts) < 2 {
		f.say(ctx, msg.Chat.ID,
			"Welcome to Pedal Delivery! Open the Pedal app and choose “Verify with Telegram” (or “Forgot password”) to connect your phone number.", nil)
		return
	}

	var tok models.TelegramLinkToken
	err := f.linkTokens.FindOne(ctx, bson.M{
		"_id": parts[1], "status": models.LinkStatusPending, "expires_at": bson.M{"$gt": time.Now()},
	}).Decode(&tok)
	if err != nil {
		f.say(ctx, msg.Chat.ID,
			"This link has expired. Please go back to the Pedal app and try again.", nil)
		return
	}

	_, _ = f.linkTokens.UpdateOne(ctx, bson.M{"_id": tok.Token}, bson.M{"$set": bson.M{"chat_id": msg.Chat.ID}})

	f.say(ctx, msg.Chat.ID,
		"Tap the button below to share your phone number. We use it only to confirm it matches your Pedal account.",
		telegram.ShareContactKeyboard("📱 Share my phone number"))
}

func (f *AuthFlow) handleContact(ctx context.Context, msg *telegram.Message) {
	chatID := msg.Chat.ID

	// Only accept the sender's own contact, never a forwarded one.
	if msg.From == nil || msg.Contact.UserID != msg.From.ID {
		f.say(ctx, chatID, "Please share your own number using the button.", nil)
		return
	}

	var tok models.TelegramLinkToken
	err := f.linkTokens.FindOne(ctx,
		bson.M{"chat_id": chatID, "status": models.LinkStatusPending, "expires_at": bson.M{"$gt": time.Now()}},
		options.FindOne().SetSort(bson.D{{Key: "created_at", Value: -1}}),
	).Decode(&tok)
	if err != nil {
		f.say(ctx, chatID,
			"This request has expired. Please go back to the Pedal app and try again.", telegram.RemoveKeyboard())
		return
	}

	shared := normalizePhone(msg.Contact.PhoneNumber)
	if shared != tok.Phone {
		f.say(ctx, chatID,
			"That number does not match the phone number on your Pedal account. Please use the Telegram account that has the same number.",
			telegram.RemoveKeyboard())
		return
	}

	now := time.Now()
	link := models.TelegramLink{Phone: tok.Phone, ChatID: chatID, TelegramUserID: msg.From.ID, LinkedAt: now}
	if _, err := f.links.ReplaceOne(ctx, bson.M{"_id": tok.Phone}, link, options.Replace().SetUpsert(true)); err != nil {
		log.Printf("❌ telegram link save failed: %v", err)
		f.say(ctx, chatID, "Something went wrong. Please try again.", telegram.RemoveKeyboard())
		return
	}
	_, _ = f.linkTokens.UpdateOne(ctx, bson.M{"_id": tok.Token}, bson.M{"$set": bson.M{"status": models.LinkStatusLinked}})

	switch tok.Purpose {
	case models.LinkPurposeVerifyPhone:
		if tok.UserID != nil {
			_ = f.users.Update(ctx, *tok.UserID, bson.M{"telegram_chat_id": chatID, "telegram_linked_at": now})
			f.sendLinkedCode(ctx, chatID, purposePhone, tok.UserID.Hex(), "phone verification")
		}
	case models.LinkPurposeSignup:
		f.sendLinkedCode(ctx, chatID, purposeSignup, tok.AccountID, "registration")
	case models.LinkPurposeResetPassword:
		if tok.AccountID != "" {
			f.sendLinkedCode(ctx, chatID, purposeReset, tok.AccountID, "password reset")
		} else {
			f.say(ctx, chatID, "✅ Phone linked.", telegram.RemoveKeyboard())
		}
	}
}

func (f *AuthFlow) sendLinkedCode(ctx context.Context, chatID int64, purpose, ident, label string) {
	code, err := f.otp.Issue(ctx, purpose, ident)
	if err != nil {
		var rl *RateLimitError
		if errors.As(err, &rl) {
			f.say(ctx, chatID, "✅ Phone linked. Go back to the app, wait a few seconds and tap “Resend OTP via Telegram”.", telegram.RemoveKeyboard())
			return
		}
		log.Printf("❌ issuing %s code failed: %v", label, err)
		f.say(ctx, chatID, "✅ Phone linked. Go back to the app and request the code again.", telegram.RemoveKeyboard())
		return
	}
	msg := fmt.Sprintf("✅ Phone linked.\n\nYour Pedal Delivery %s code is <code>%s</code>. It is valid for 10 minutes. Never share this code.", label, code)
	if err := f.tg.SendHTML(ctx, chatID, msg, telegram.RemoveKeyboard()); err != nil {
		f.otp.Cancel(ctx, purpose, ident)
		log.Printf("❌ sending %s code failed: %v", label, err)
		return
	}
	if purpose == purposeSignup {
		f.markPendingChannel(ctx, ident, true)
	}
}
