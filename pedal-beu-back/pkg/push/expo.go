// pkg/push/expo.go
package push

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

const expoEndpoint = "https://exp.host/--/api/v2/push/send"

// Android channel the app creates (see pedal-beu-front notifications.service.ts).
// The custom order sound is attached to that channel on the device.
const (
	ChannelOrders = "orders"
	ChannelPromos = "promotions"
)

type Message struct {
	To        string                 `json:"to"`
	Title     string                 `json:"title"`
	Body      string                 `json:"body"`
	Sound     string                 `json:"sound,omitempty"`
	ChannelID string                 `json:"channelId,omitempty"`
	Priority  string                 `json:"priority,omitempty"`
	TTL       int                    `json:"ttl,omitempty"`
	Data      map[string]interface{} `json:"data,omitempty"`
}

type Result struct {
	Sent          int
	Failed        int
	InvalidTokens []string
}

type ticket struct {
	Status  string `json:"status"`
	Message string `json:"message"`
	Details struct {
		Error string `json:"error"`
	} `json:"details"`
}

type response struct {
	Data   []ticket `json:"data"`
	Errors []struct {
		Message string `json:"message"`
	} `json:"errors"`
}

var httpClient = &http.Client{Timeout: 15 * time.Second}

// IsExpoToken reports whether s looks like an Expo push token.
func IsExpoToken(s string) bool {
	return strings.HasPrefix(s, "ExponentPushToken[") || strings.HasPrefix(s, "ExpoPushToken[")
}

// Send delivers messages through Expo's push service in batches of 100.
// Tokens Expo reports as DeviceNotRegistered are returned so callers can prune them.
func Send(ctx context.Context, messages []Message) (*Result, error) {
	result := &Result{}
	if len(messages) == 0 {
		return result, nil
	}

	var firstErr error
	for start := 0; start < len(messages); start += 100 {
		end := start + 100
		if end > len(messages) {
			end = len(messages)
		}
		batch := messages[start:end]

		tickets, err := sendBatch(ctx, batch)
		if err != nil {
			result.Failed += len(batch)
			if firstErr == nil {
				firstErr = err
			}
			continue
		}

		for i, t := range tickets {
			if i >= len(batch) {
				break
			}
			if t.Status == "ok" {
				result.Sent++
				continue
			}
			result.Failed++
			if t.Details.Error == "DeviceNotRegistered" {
				result.InvalidTokens = append(result.InvalidTokens, batch[i].To)
			}
		}
	}

	return result, firstErr
}

func sendBatch(ctx context.Context, batch []Message) ([]ticket, error) {
	body, err := json.Marshal(batch)
	if err != nil {
		return nil, fmt.Errorf("push: encode: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, expoEndpoint, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("push: build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if token := os.Getenv("EXPO_ACCESS_TOKEN"); token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("push: request failed: %w", err)
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("push: expo returned %d: %s", resp.StatusCode, truncate(string(raw), 200))
	}

	var parsed response
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, fmt.Errorf("push: invalid expo response: %w", err)
	}
	if len(parsed.Errors) > 0 {
		return nil, fmt.Errorf("push: expo error: %s", parsed.Errors[0].Message)
	}
	return parsed.Data, nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
