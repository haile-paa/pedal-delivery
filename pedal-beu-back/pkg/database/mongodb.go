package database

import (
	"context"
	"errors"
	"fmt"
	"log"
	"time"

	"github.com/haile-paa/pedal-delivery/internal/config"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
	"go.mongodb.org/mongo-driver/mongo/readpref"
)

var (
	client      *mongo.Client
	database    *mongo.Database
	collections = struct {
		Users         *mongo.Collection
		Admins        *mongo.Collection
		Drivers       *mongo.Collection
		Restaurants   *mongo.Collection
		Orders        *mongo.Collection
		MenuItems     *mongo.Collection
		Documents     *mongo.Collection
		Notifications *mongo.Collection
		ChatMessages  *mongo.Collection
	}{}
)

func Connect() error {
	cfg := config.Get()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	clientOptions := options.Client().
		ApplyURI(cfg.Database.URI).
		SetMaxPoolSize(100).
		SetMinPoolSize(10).
		SetMaxConnIdleTime(30 * time.Minute)

	var err error
	client, err = mongo.Connect(ctx, clientOptions)
	if err != nil {
		return fmt.Errorf("failed to connect to MongoDB: %v", err)
	}

	// Ping database
	if err := client.Ping(ctx, readpref.Primary()); err != nil {
		return fmt.Errorf("failed to ping MongoDB: %v", err)
	}

	database = client.Database(cfg.Database.Database)
	initializeCollections()
	createIndexes(ctx)
	createVerificationIndexes(ctx)

	log.Println("✅ MongoDB connected successfully")
	return nil
}

func initializeCollections() {
	collections.Users = database.Collection("users")
	collections.Admins = database.Collection("admins")
	collections.Drivers = database.Collection("drivers")
	collections.Restaurants = database.Collection("restaurants")
	collections.Orders = database.Collection("orders")
	collections.MenuItems = database.Collection("menu_items")
	collections.Documents = database.Collection("documents")
	collections.Notifications = database.Collection("notifications")
	collections.ChatMessages = database.Collection("chat_messages")
}

func createIndexes(ctx context.Context) {
	// Users collection indexes
	collections.Users.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    map[string]interface{}{"phone": 1},
		Options: options.Index().SetUnique(true),
	})

	collections.Users.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"location": "2dsphere"},
	})
	// Admins collection indexes
	collections.Admins.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    map[string]interface{}{"phone": 1},
		Options: options.Index().SetUnique(true),
	})

	collections.Admins.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    map[string]interface{}{"email": 1},
		Options: options.Index().SetUnique(true).SetSparse(true),
	})

	// Drivers collection indexes
	collections.Drivers.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    map[string]interface{}{"user_id": 1},
		Options: options.Index().SetUnique(true),
	})

	collections.Drivers.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"location": "2dsphere"},
	})

	collections.Drivers.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"is_online": 1},
	})

	collections.Drivers.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"status": 1},
	})

	// Restaurants collection indexes
	collections.Restaurants.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"location": "2dsphere"},
	})

	collections.Restaurants.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"is_active": 1},
	})

	collections.Restaurants.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"owner_id": 1},
	})

	// Orders collection indexes
	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"customer_id": 1},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"driver_id": 1},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"restaurant_id": 1},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"status": 1},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"created_at": -1},
	})

	// Required for FindAvailableOrders' $near query against the restaurant's
	// location, which is now denormalized onto each order as
	// "restaurant_location" (see models.Order / order_service.CreateOrder).
	// Without this index MongoDB rejects the $near query entirely
	// (drivers' "available orders nearby" screen would fail every call).
	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"restaurant_location": "2dsphere"},
	})

	// Required for filtering available orders by delivery destination too,
	// in case nearby-to-customer queries are added later.
	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{"delivery_info.address.location": "2dsphere"},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{
			"status":      1,
			"created_at":  -1,
			"customer_id": 1,
		},
	})

	collections.Orders.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys: map[string]interface{}{
			"payment_verification.transaction_reference": 1,
		},
		Options: options.Index().
			SetUnique(true).
			SetPartialFilterExpression(map[string]interface{}{
				"payment_verification.transaction_reference": map[string]interface{}{
					"$exists": true,
					"$type":   "string",
				},
			}),
	})
}

func GetClient() *mongo.Client {
	return client
}

func GetDB() *mongo.Database {
	return database
}

func GetCollections() struct {
	Users         *mongo.Collection
	Admins        *mongo.Collection
	Drivers       *mongo.Collection
	Restaurants   *mongo.Collection
	Orders        *mongo.Collection
	MenuItems     *mongo.Collection
	Documents     *mongo.Collection
	Notifications *mongo.Collection
	ChatMessages  *mongo.Collection
} {
	return collections
}

func Disconnect() {
	if client != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = client.Disconnect(ctx)
		log.Println("MongoDB disconnected")
	}
}

// Coll returns any collection by name. Used by the verification, Telegram and
// push features, which keep their own collections.
func Coll(name string) *mongo.Collection {
	return database.Collection(name)
}

func createVerificationIndexes(ctx context.Context) {
	ensure := func(col *mongo.Collection, label string, model mongo.IndexModel) {
		if _, err := col.Indexes().CreateOne(ctx, model); err != nil {
			log.Printf("⚠️  index %s: %v", label, err)
		}
	}

	// Like ensure, but if an index with the same keys and different options
	// already exists (Mongo error 85/86), drop it and create the new one.
	ensureReplacing := func(col *mongo.Collection, label, name string, model mongo.IndexModel) {
		_, err := col.Indexes().CreateOne(ctx, model)
		if err == nil {
			return
		}
		var cmdErr mongo.CommandError
		if errors.As(err, &cmdErr) && (cmdErr.Code == 85 || cmdErr.Code == 86) {
			_, _ = col.Indexes().DropOne(ctx, name)
			if _, err2 := col.Indexes().CreateOne(ctx, model); err2 != nil {
				log.Printf("⚠️  index %s: %v", label, err2)
			}
			return
		}
		log.Printf("⚠️  index %s: %v", label, err)
	}

	// TTL indexes: Mongo removes expired documents automatically.
	ensure(Coll("otp_codes"), "otp_codes.expires_at", mongo.IndexModel{
		Keys:    bson.D{{Key: "expires_at", Value: 1}},
		Options: options.Index().SetExpireAfterSeconds(0),
	})
	ensure(Coll("pending_registrations"), "pending_registrations.expires_at", mongo.IndexModel{
		Keys:    bson.D{{Key: "expires_at", Value: 1}},
		Options: options.Index().SetExpireAfterSeconds(0),
	})
	// Signups are keyed by phone (email is optional). Earlier versions made
	// the email index unique and the phone index plain, so replace them.
	ensureReplacing(Coll("pending_registrations"), "pending_registrations.phone", "phone_1", mongo.IndexModel{
		Keys:    bson.D{{Key: "phone", Value: 1}},
		Options: options.Index().SetUnique(true),
	})
	ensureReplacing(Coll("pending_registrations"), "pending_registrations.email", "email_1", mongo.IndexModel{
		Keys: bson.D{{Key: "email", Value: 1}},
	})
	ensure(Coll("telegram_link_tokens"), "telegram_link_tokens.expires_at", mongo.IndexModel{
		Keys:    bson.D{{Key: "expires_at", Value: 1}},
		Options: options.Index().SetExpireAfterSeconds(0),
	})
	ensure(Coll("telegram_link_tokens"), "telegram_link_tokens.chat_id", mongo.IndexModel{
		Keys: bson.D{{Key: "chat_id", Value: 1}, {Key: "status", Value: 1}},
	})
	ensure(Coll("device_tokens"), "device_tokens.user_id", mongo.IndexModel{
		Keys: bson.D{{Key: "user_id", Value: 1}},
	})
	ensure(Coll("device_tokens"), "device_tokens.role", mongo.IndexModel{
		Keys: bson.D{{Key: "role", Value: 1}},
	})
	ensure(Coll("push_campaigns"), "push_campaigns.created_at", mongo.IndexModel{
		Keys: bson.D{{Key: "created_at", Value: -1}},
	})
	// Lookups by email were collection scans before.
	ensure(collections.Users, "users.email", mongo.IndexModel{
		Keys: bson.D{{Key: "email", Value: 1}},
	})
	ensure(collections.Drivers, "drivers.is_online", mongo.IndexModel{
		Keys: bson.D{{Key: "is_online", Value: 1}},
	})
}
