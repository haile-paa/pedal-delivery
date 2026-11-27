// internal/services/push_service.go
package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/haile-paa/pedal-delivery/internal/models"
	"github.com/haile-paa/pedal-delivery/pkg/push"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

var ErrInvalidPushToken = errors.New("invalid push token")

const (
	AudienceCustomers     = "customers"
	AudienceDrivers       = "drivers"
	AudienceOnlineDrivers = "online_drivers"
	AudienceAll           = "all"
)

type PushService struct {
	tokens    *mongo.Collection
	campaigns *mongo.Collection
	drivers   *mongo.Collection
}

func NewPushService(tokens, campaigns, drivers *mongo.Collection) *PushService {
	return &PushService{tokens: tokens, campaigns: campaigns, drivers: drivers}
}

// RegisterToken stores (or moves) a device token for the signed-in user.
// The token is the document id, so a device that switches accounts never
// keeps receiving the previous user's notifications.
func (s *PushService) RegisterToken(ctx context.Context, userID primitive.ObjectID, role, token, platform string) error {
	token = strings.TrimSpace(token)
	if !push.IsExpoToken(token) {
		return ErrInvalidPushToken
	}
	doc := models.DeviceToken{
		Token:     token,
		UserID:    userID,
		Role:      role,
		Platform:  platform,
		UpdatedAt: time.Now(),
	}
	_, err := s.tokens.ReplaceOne(ctx, bson.M{"_id": token}, doc, options.Replace().SetUpsert(true))
	return err
}

// UnregisterToken is called on logout so a signed-out device stops receiving pushes.
func (s *PushService) UnregisterToken(ctx context.Context, userID primitive.ObjectID, token string) error {
	_, err := s.tokens.DeleteOne(ctx, bson.M{"_id": strings.TrimSpace(token), "user_id": userID})
	return err
}

func (s *PushService) onlineDriverUserIDs(ctx context.Context) ([]primitive.ObjectID, error) {
	cur, err := s.drivers.Find(ctx,
		bson.M{"is_online": true},
		options.Find().SetProjection(bson.M{"user_id": 1}),
	)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var ids []primitive.ObjectID
	for cur.Next(ctx) {
		var row struct {
			UserID primitive.ObjectID `bson:"user_id"`
		}
		if err := cur.Decode(&row); err == nil && !row.UserID.IsZero() {
			ids = append(ids, row.UserID)
		}
	}
	return ids, cur.Err()
}

func (s *PushService) audienceFilter(ctx context.Context, audience string) (bson.M, error) {
	switch audience {
	case AudienceCustomers:
		return bson.M{"role": "customer"}, nil
	case AudienceDrivers:
		return bson.M{"role": "driver"}, nil
	case AudienceOnlineDrivers:
		ids, err := s.onlineDriverUserIDs(ctx)
		if err != nil {
			return nil, err
		}
		return bson.M{"role": "driver", "user_id": bson.M{"$in": ids}}, nil
	case AudienceAll:
		return bson.M{}, nil
	}
	return nil, fmt.Errorf("unknown audience %q", audience)
}

func (s *PushService) tokensFor(ctx context.Context, filter bson.M) ([]string, error) {
	cur, err := s.tokens.Find(ctx, filter, options.Find().SetProjection(bson.M{"_id": 1}))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var out []string
	for cur.Next(ctx) {
		var row struct {
			Token string `bson:"_id"`
		}
		if err := cur.Decode(&row); err == nil && row.Token != "" {
			out = append(out, row.Token)
		}
	}
	return out, cur.Err()
}

type sendOptions struct {
	channel string
	sound   string
	data    map[string]interface{}
	ttl     int
}

func (s *PushService) deliver(ctx context.Context, tokens []string, title, body string, opt sendOptions) (sent, failed int, err error) {
	msgs := make([]push.Message, 0, len(tokens))
	for _, t := range tokens {
		msgs = append(msgs, push.Message{
			To:        t,
			Title:     title,
			Body:      body,
			Sound:     opt.sound,
			ChannelID: opt.channel,
			Priority:  "high",
			TTL:       opt.ttl,
			Data:      opt.data,
		})
	}

	res, err := push.Send(ctx, msgs)
	if res != nil {
		sent, failed = res.Sent, res.Failed
		if len(res.InvalidTokens) > 0 {
			_, _ = s.tokens.DeleteMany(ctx, bson.M{"_id": bson.M{"$in": res.InvalidTokens}})
		}
	}
	return sent, failed, err
}

// Broadcast sends an admin-authored notification and records it in history.
// kind: "promotion" | "demand" | "announcement".
func (s *PushService) Broadcast(ctx context.Context, adminID primitive.ObjectID, kind, audience, title, body, area string) (*models.PushCampaign, error) {
	title = strings.TrimSpace(title)
	body = strings.TrimSpace(body)
	if title == "" || body == "" {
		return nil, errors.New("title and message are required")
	}
	if len([]rune(title)) > 65 || len([]rune(body)) > 240 {
		return nil, errors.New("title must be 65 characters or less and message 240 or less")
	}

	filter, err := s.audienceFilter(ctx, audience)
	if err != nil {
		return nil, err
	}
	tokens, err := s.tokensFor(ctx, filter)
	if err != nil {
		return nil, err
	}

	channel, sound := push.ChannelPromos, "default"
	if kind == "demand" {
		channel, sound = push.ChannelOrders, "order_alert.wav"
	}

	data := map[string]interface{}{"type": kind}
	if area != "" {
		data["area"] = area
	}

	sent, failed, sendErr := s.deliver(ctx, tokens, title, body, sendOptions{
		channel: channel, sound: sound, data: data, ttl: 3600,
	})

	campaign := &models.PushCampaign{
		Kind: kind, Title: title, Body: body, Audience: audience, Area: area,
		Targeted: len(tokens), Sent: sent, Failed: failed,
		CreatedBy: adminID, CreatedAt: time.Now(),
	}
	if res, err := s.campaigns.InsertOne(ctx, campaign); err == nil {
		if id, ok := res.InsertedID.(primitive.ObjectID); ok {
			campaign.ID = id
		}
	}

	if sendErr != nil && sent == 0 && len(tokens) > 0 {
		return campaign, sendErr
	}
	return campaign, nil
}

// NotifyNewOrder pushes a "new order" alert to every online driver. It runs
// detached from the HTTP request so order creation never waits on Expo.
func (s *PushService) NotifyNewOrder(order *models.Order) {
	if s == nil || order == nil {
		return
	}
	orderID := order.ID.Hex()
	total := order.TotalAmount.Total

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()

		filter, err := s.audienceFilter(ctx, AudienceOnlineDrivers)
		if err != nil {
			log.Printf("⚠️ new-order push: %v", err)
			return
		}
		tokens, err := s.tokensFor(ctx, filter)
		if err != nil || len(tokens) == 0 {
			return
		}

		body := "A new delivery order is waiting for you."
		if total > 0 {
			body = fmt.Sprintf("A new order worth %.0f Birr is waiting for you.", total)
		}

		sent, failed, err := s.deliver(ctx, tokens, "🛵 New order available", body, sendOptions{
			channel: push.ChannelOrders,
			sound:   "order_alert.wav",
			data:    map[string]interface{}{"type": "new_order", "orderId": orderID},
			ttl:     300,
		})
		if err != nil {
			log.Printf("⚠️ new-order push: sent=%d failed=%d err=%v", sent, failed, err)
		}
	}()
}

type PushStats struct {
	Customers int64 `json:"customers"`
	Drivers   int64 `json:"drivers"`
	Online    int   `json:"online_drivers"`
	Total     int64 `json:"total"`
}

// Stats shows how many devices can currently receive notifications.
func (s *PushService) Stats(ctx context.Context) (*PushStats, error) {
	customers, err := s.tokens.CountDocuments(ctx, bson.M{"role": "customer"})
	if err != nil {
		return nil, err
	}
	drivers, err := s.tokens.CountDocuments(ctx, bson.M{"role": "driver"})
	if err != nil {
		return nil, err
	}
	total, err := s.tokens.CountDocuments(ctx, bson.M{})
	if err != nil {
		return nil, err
	}
	filter, err := s.audienceFilter(ctx, AudienceOnlineDrivers)
	if err != nil {
		return nil, err
	}
	online, err := s.tokensFor(ctx, filter)
	if err != nil {
		return nil, err
	}
	return &PushStats{Customers: customers, Drivers: drivers, Online: len(online), Total: total}, nil
}

func (s *PushService) History(ctx context.Context, limit int64) ([]models.PushCampaign, error) {
	cur, err := s.campaigns.Find(ctx, bson.M{}, options.Find().SetSort(bson.D{{Key: "created_at", Value: -1}}).SetLimit(limit))
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	out := []models.PushCampaign{}
	if err := cur.All(ctx, &out); err != nil {
		return nil, err
	}
	return out, nil
}
