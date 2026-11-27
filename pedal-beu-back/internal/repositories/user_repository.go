package repositories

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/haile-paa/pedal-delivery/internal/models"
	"github.com/haile-paa/pedal-delivery/pkg/database"

	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
	"go.mongodb.org/mongo-driver/mongo"
	"go.mongodb.org/mongo-driver/mongo/options"
)

type UserRepository interface {
	Create(ctx context.Context, user *models.User) error
	FindByID(ctx context.Context, id primitive.ObjectID) (*models.User, error)
	FindByPhone(ctx context.Context, phone string) (*models.User, error)
	FindByEmail(ctx context.Context, email string) (*models.User, error)
	FindByUsername(ctx context.Context, username string) (*models.User, error)
	Update(ctx context.Context, id primitive.ObjectID, update interface{}) error
	UpdateOTP(ctx context.Context, phone, otpCode string) error // PHONE VERIFICATION (commented out of use — kept for reference/revert)
	UpdateOTPByEmail(ctx context.Context, email, otpCode string) error
	VerifyPhone(ctx context.Context, phone string) error // PHONE VERIFICATION (commented out of use — kept for reference/revert)
	VerifyEmail(ctx context.Context, email string) error
	AddAddress(ctx context.Context, userID primitive.ObjectID, address *models.Address) error
	UpdateAddress(ctx context.Context, userID, addressID primitive.ObjectID, update interface{}) error
	DeleteAddress(ctx context.Context, userID, addressID primitive.ObjectID) error
	GetAddresses(ctx context.Context, userID primitive.ObjectID) ([]models.Address, error)
	UpdateFCMToken(ctx context.Context, userID primitive.ObjectID, token string) error
	// DeleteUnverified removes a user only if they never verified (stale signup left by the old flow).
	DeleteUnverified(ctx context.Context, id primitive.ObjectID) error
	UpdateLastLogin(ctx context.Context, userID primitive.ObjectID) error
	AddFavoriteRestaurant(ctx context.Context, userID, restaurantID primitive.ObjectID) error
	RemoveFavoriteRestaurant(ctx context.Context, userID, restaurantID primitive.ObjectID) error
	GetFavoriteRestaurants(ctx context.Context, userID primitive.ObjectID) ([]primitive.ObjectID, error)
}

type userRepository struct {
	collection *mongo.Collection
}

func NewUserRepository() UserRepository {
	collections := database.GetCollections()
	return &userRepository{
		collection: collections.Users,
	}
}

func (r *userRepository) Create(ctx context.Context, user *models.User) error {
	user.CreatedAt = time.Now()
	user.UpdatedAt = time.Now()

	result, err := r.collection.InsertOne(ctx, user)
	if err != nil {
		if mongo.IsDuplicateKeyError(err) {
			return errors.New("phone number already registered")
		}
		return err
	}

	user.ID = result.InsertedID.(primitive.ObjectID)
	return nil
}

func (r *userRepository) FindByID(ctx context.Context, id primitive.ObjectID) (*models.User, error) {
	var user models.User
	err := r.collection.FindOne(ctx, bson.M{"_id": id}).Decode(&user)
	if err != nil {
		if err == mongo.ErrNoDocuments {
			return nil, errors.New("user not found")
		}
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByPhone(ctx context.Context, phone string) (*models.User, error) {
	var user models.User

	// Try the exact phone first
	err := r.collection.FindOne(ctx, bson.M{"phone": phone}).Decode(&user)
	if err == nil {
		return &user, nil
	}

	// If not found, try to normalize and search with different formats
	if strings.HasPrefix(phone, "+251") && len(phone) == 13 {
		withoutPlus := phone[4:]
		withZero := "0" + withoutPlus

		err = r.collection.FindOne(ctx, bson.M{"phone": withZero}).Decode(&user)
		if err == nil {
			return &user, nil
		}

		err = r.collection.FindOne(ctx, bson.M{"phone": withoutPlus}).Decode(&user)
		if err == nil {
			return &user, nil
		}
	}

	if strings.HasPrefix(phone, "0") && len(phone) == 10 {
		withPlus := "+251" + phone[1:]
		err = r.collection.FindOne(ctx, bson.M{"phone": withPlus}).Decode(&user)
		if err == nil {
			return &user, nil
		}
	}

	if strings.HasPrefix(phone, "9") && len(phone) == 9 {
		withPlus := "+251" + phone
		err = r.collection.FindOne(ctx, bson.M{"phone": withPlus}).Decode(&user)
		if err == nil {
			return &user, nil
		}

		withZero := "0" + phone
		err = r.collection.FindOne(ctx, bson.M{"phone": withZero}).Decode(&user)
		if err == nil {
			return &user, nil
		}
	}

	return nil, errors.New("user not found")
}

func (r *userRepository) FindByEmail(ctx context.Context, email string) (*models.User, error) {
	var user models.User
	err := r.collection.FindOne(ctx, bson.M{"email": email}).Decode(&user)
	if err != nil {
		if err == mongo.ErrNoDocuments {
			return nil, errors.New("user not found")
		}
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByUsername(ctx context.Context, username string) (*models.User, error) {
	var user models.User
	err := r.collection.FindOne(ctx, bson.M{"username": username}).Decode(&user)
	if err != nil {
		if err == mongo.ErrNoDocuments {
			return nil, errors.New("user not found")
		}
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) Update(ctx context.Context, id primitive.ObjectID, update interface{}) error {
	updateDoc := bson.M{
		"$set": bson.M{
			"updated_at": time.Now(),
		},
	}

	if updateMap, ok := update.(bson.M); ok {
		for k, v := range updateMap {
			updateDoc["$set"].(bson.M)[k] = v
		}
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": id}, updateDoc)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) UpdateOTP(ctx context.Context, phone, otpCode string) error {
	expiresAt := time.Now().Add(10 * time.Minute)
	otp := models.OTP{
		Code:      otpCode,
		ExpiresAt: expiresAt,
		Attempts:  0,
	}

	update := bson.M{
		"$set": bson.M{
			"otp":        otp,
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"phone": phone}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) UpdateOTPByEmail(ctx context.Context, email, otpCode string) error {
	expiresAt := time.Now().Add(10 * time.Minute)
	otp := models.OTP{
		Code:      otpCode,
		ExpiresAt: expiresAt,
		Attempts:  0,
	}

	update := bson.M{
		"$set": bson.M{
			"otp":        otp,
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"email": email}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) VerifyEmail(ctx context.Context, email string) error {
	update := bson.M{
		"$set": bson.M{
			"is_verified": true,
			"otp":         nil,
			"updated_at":  time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"email": email}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) VerifyPhone(ctx context.Context, phone string) error {
	update := bson.M{
		"$set": bson.M{
			"is_verified": true,
			"otp":         nil,
			"updated_at":  time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"phone": phone}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) AddAddress(ctx context.Context, userID primitive.ObjectID, address *models.Address) error {
	address.ID = primitive.NewObjectID()
	address.CreatedAt = time.Now()

	// If this is default address, unset other defaults
	if address.IsDefault {
		_, err := r.collection.UpdateOne(ctx,
			bson.M{"_id": userID, "profile.addresses.is_default": true},
			bson.M{"$set": bson.M{"profile.addresses.$.is_default": false}},
		)
		if err != nil && err != mongo.ErrNoDocuments {
			return err
		}
	}

	update := bson.M{
		"$push": bson.M{
			"profile.addresses": address,
		},
		"$set": bson.M{
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) UpdateAddress(ctx context.Context, userID, addressID primitive.ObjectID, update interface{}) error {
	updateFields := bson.M{}
	if updateMap, ok := update.(bson.M); ok {
		for k, v := range updateMap {
			updateFields["profile.addresses.$."+k] = v
		}
	}

	updateFields["updated_at"] = time.Now()

	updateDoc := bson.M{
		"$set": updateFields,
	}

	filter := bson.M{
		"_id":                   userID,
		"profile.addresses._id": addressID,
	}

	result, err := r.collection.UpdateOne(ctx, filter, updateDoc)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("address not found")
	}

	return nil
}

func (r *userRepository) DeleteAddress(ctx context.Context, userID, addressID primitive.ObjectID) error {
	update := bson.M{
		"$pull": bson.M{
			"profile.addresses": bson.M{"_id": addressID},
		},
		"$set": bson.M{
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) GetAddresses(ctx context.Context, userID primitive.ObjectID) ([]models.Address, error) {
	var user models.User
	projection := bson.M{"profile.addresses": 1}

	err := r.collection.FindOne(ctx, bson.M{"_id": userID}, options.FindOne().SetProjection(projection)).Decode(&user)
	if err != nil {
		if err == mongo.ErrNoDocuments {
			return nil, errors.New("user not found")
		}
		return nil, err
	}

	return user.Profile.Addresses, nil
}

func (r *userRepository) UpdateFCMToken(ctx context.Context, userID primitive.ObjectID, token string) error {
	update := bson.M{
		"$set": bson.M{
			"fcm_token":  token,
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

func (r *userRepository) UpdateLastLogin(ctx context.Context, userID primitive.ObjectID) error {
	now := time.Now()
	update := bson.M{
		"$set": bson.M{
			"last_login_at": now,
			"updated_at":    now,
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

// AddFavoriteRestaurant adds a restaurant to the user's favorites list.
// $addToSet avoids duplicate entries if the same restaurant is favorited
// twice (e.g. a double-tap on the heart icon).
func (r *userRepository) AddFavoriteRestaurant(ctx context.Context, userID, restaurantID primitive.ObjectID) error {
	update := bson.M{
		"$addToSet": bson.M{
			"favorite_restaurants": restaurantID,
		},
		"$set": bson.M{
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

// RemoveFavoriteRestaurant removes a restaurant from the user's favorites list.
func (r *userRepository) RemoveFavoriteRestaurant(ctx context.Context, userID, restaurantID primitive.ObjectID) error {
	update := bson.M{
		"$pull": bson.M{
			"favorite_restaurants": restaurantID,
		},
		"$set": bson.M{
			"updated_at": time.Now(),
		},
	}

	result, err := r.collection.UpdateOne(ctx, bson.M{"_id": userID}, update)
	if err != nil {
		return err
	}

	if result.MatchedCount == 0 {
		return errors.New("user not found")
	}

	return nil
}

// GetFavoriteRestaurants returns the IDs of restaurants this user has favorited.
func (r *userRepository) GetFavoriteRestaurants(ctx context.Context, userID primitive.ObjectID) ([]primitive.ObjectID, error) {
	var user models.User
	projection := bson.M{"favorite_restaurants": 1}

	err := r.collection.FindOne(ctx, bson.M{"_id": userID}, options.FindOne().SetProjection(projection)).Decode(&user)
	if err != nil {
		if err == mongo.ErrNoDocuments {
			return nil, errors.New("user not found")
		}
		return nil, err
	}

	return user.FavoriteRestaurants, nil
}

func (r *userRepository) DeleteUnverified(ctx context.Context, id primitive.ObjectID) error {
	_, err := r.collection.DeleteOne(ctx, bson.M{"_id": id, "is_verified": false})
	return err
}
