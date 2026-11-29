// pkg/telegram/client.go
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

var (
	ErrNotConfigured = errors.New("telegram bot is not configured")
	// ErrBlocked means the user blocked the bot or deleted the chat, so the
	// stored chat id can no longer receive messages.
	ErrBlocked = errors.New("telegram chat is unavailable (bot blocked or chat deleted)")
)

// Client is a minimal Telegram Bot API client (sendMessage, getMe, setWebhook).
type Client struct {
	token    string
	username string
	http     *http.Client
}

func NewClient(token string) *Client {
	return &Client{token: token, http: &http.Client{Timeout: 8 * time.Second}}
}

func (c *Client) Enabled() bool {
	return c != nil && c.token != ""
}

func (c *Client) Username() string {
	if c == nil {
		return ""
	}
	return c.username
}

type apiResponse struct {
	OK          bool            `json:"ok"`
	Result      json.RawMessage `json:"result"`
	ErrorCode   int             `json:"error_code"`
	Description string          `json:"description"`
}

func (c *Client) call(ctx context.Context, method string, payload interface{}, out interface{}) error {
	if !c.Enabled() {
		return ErrNotConfigured
	}

	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("telegram: encode %s: %w", method, err)
	}

	url := fmt.Sprintf("https://api.telegram.org/bot%s/%s", c.token, method)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("telegram: build %s request: %w", method, err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("telegram: %s request failed: %w", method, err)
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)

	var parsed apiResponse
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return fmt.Errorf("telegram: %s returned invalid JSON (status %d)", method, resp.StatusCode)
	}

	if !parsed.OK {
		if parsed.ErrorCode == http.StatusForbidden || parsed.ErrorCode == http.StatusBadRequest && isChatGone(parsed.Description) {
			return ErrBlocked
		}
		return fmt.Errorf("telegram: %s failed (%d): %s", method, parsed.ErrorCode, parsed.Description)
	}

	if out != nil {
		if err := json.Unmarshal(parsed.Result, out); err != nil {
			return fmt.Errorf("telegram: decode %s result: %w", method, err)
		}
	}
	return nil
}

func isChatGone(description string) bool {
	return bytes.Contains([]byte(description), []byte("chat not found"))
}

type botUser struct {
	Username string `json:"username"`
}

// LoadIdentity fetches the bot's @username (needed to build t.me deep links).
func (c *Client) LoadIdentity(ctx context.Context) error {
	var me botUser
	if err := c.call(ctx, "getMe", map[string]interface{}{}, &me); err != nil {
		return err
	}
	c.username = me.Username
	return nil
}

// SendMessage sends plain text. markup may be nil.
func (c *Client) SendMessage(ctx context.Context, chatID int64, text string, markup interface{}) error {
	return c.send(ctx, chatID, text, "", markup)
}

// SendHTML sends text with Telegram's HTML formatting. Wrapping a code in
// <code>…</code> makes it tap-to-copy in the Telegram app. The caller must only
// pass trusted text (no user input), since < > & are interpreted as markup.
func (c *Client) SendHTML(ctx context.Context, chatID int64, html string, markup interface{}) error {
	return c.send(ctx, chatID, html, "HTML", markup)
}

func (c *Client) send(ctx context.Context, chatID int64, text, parseMode string, markup interface{}) error {
	payload := map[string]interface{}{
		"chat_id": chatID,
		"text":    text,
	}
	if parseMode != "" {
		payload["parse_mode"] = parseMode
	}
	if markup != nil {
		payload["reply_markup"] = markup
	}
	return c.call(ctx, "sendMessage", payload, nil)
}

// SetWebhook registers the HTTPS endpoint Telegram should deliver updates to.
func (c *Client) SetWebhook(ctx context.Context, url, secret string) error {
	return c.call(ctx, "setWebhook", map[string]interface{}{
		"url":                  url,
		"secret_token":         secret,
		"allowed_updates":      []string{"message"},
		"drop_pending_updates": true,
	}, nil)
}

// ---- Update payload types (only the fields we use) ----

type Update struct {
	UpdateID int64    `json:"update_id"`
	Message  *Message `json:"message"`
}

type Message struct {
	MessageID int64    `json:"message_id"`
	From      *User    `json:"from"`
	Chat      Chat     `json:"chat"`
	Text      string   `json:"text"`
	Contact   *Contact `json:"contact"`
}

type User struct {
	ID int64 `json:"id"`
}

type Chat struct {
	ID   int64  `json:"id"`
	Type string `json:"type"`
}

type Contact struct {
	PhoneNumber string `json:"phone_number"`
	UserID      int64  `json:"user_id"`
}

// ---- Keyboards ----

func ShareContactKeyboard(label string) interface{} {
	return map[string]interface{}{
		"keyboard": [][]map[string]interface{}{
			{{"text": label, "request_contact": true}},
		},
		"resize_keyboard":   true,
		"one_time_keyboard": true,
	}
}

func RemoveKeyboard() interface{} {
	return map[string]interface{}{"remove_keyboard": true}
}
