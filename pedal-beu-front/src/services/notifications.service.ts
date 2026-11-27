// pedal-beu-front/src/services/notifications.service.ts
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { deviceAPI } from "../../lib/api";

const PUSH_TOKEN_KEY = "pushToken";

// Must match the channel ids the backend sends (pkg/push/expo.go).
export const CHANNEL_ORDERS = "orders";
export const CHANNEL_PROMOS = "promotions";
// Bundled through the expo-notifications plugin in app.json (assets/sounds).
const ORDER_SOUND = "order_alert.wav";

let handlerConfigured = false;

/** Show banners and play sound even while the app is open. Call once at startup. */
export const configureNotificationHandler = (): void => {
  if (handlerConfigured) return;
  handlerConfigured = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
};

const ensureChannels = async (): Promise<void> => {
  if (Platform.OS !== "android") return;

  await Notifications.setNotificationChannelAsync(CHANNEL_ORDERS, {
    name: "New orders",
    description: "Alerts for new delivery orders and high-demand areas",
    importance: Notifications.AndroidImportance.MAX,
    sound: ORDER_SOUND,
    vibrationPattern: [0, 500, 250, 500],
    enableVibrate: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });

  await Notifications.setNotificationChannelAsync(CHANNEL_PROMOS, {
    name: "Offers and news",
    description: "Discounts and announcements",
    importance: Notifications.AndroidImportance.DEFAULT,
    sound: "default",
  });
};

/**
 * Asks for permission, gets the Expo push token and registers it with the
 * backend. Safe to call repeatedly (e.g. after every login).
 */
export const registerForPushNotifications = async (): Promise<string | null> => {
  try {
    if (!Device.isDevice) return null; // push does not work on emulators

    await ensureChannels();

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      status = (await Notifications.requestPermissionsAsync()).status;
    }
    if (status !== "granted") {
      await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
      return null;
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId;
    if (!projectId) {
      console.warn("Push: missing EAS projectId");
      return null;
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });

    const saved = await deviceAPI.register(token, Platform.OS);
    if (saved) {
      await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
    }
    return token;
  } catch (error) {
    // Never block login because push setup failed (e.g. missing FCM credentials).
    console.warn("Push registration failed:", error);
    return null;
  }
};

/** Call on logout so a signed-out phone stops receiving this account's notifications. */
export const unregisterPushNotifications = async (): Promise<void> => {
  try {
    const token = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
    if (token) {
      await deviceAPI.unregister(token);
      await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
    }
  } catch (error) {
    console.warn("Push unregister failed:", error);
  }
};

const recentlyAlerted = new Map<string, number>();

/**
 * Fallback alert for a new order seen over the WebSocket. When the phone has a
 * push token the server already sends a real push (sound + banner), so this
 * only fires if push is unavailable (permission denied, no FCM). Deduplicated
 * so several listening screens do not ring twice.
 */
export const alertNewOrderLocally = async (
  orderId: string,
  amount?: number,
): Promise<void> => {
  try {
    const now = Date.now();
    const last = recentlyAlerted.get(orderId);
    if (last && now - last < 60_000) return;
    recentlyAlerted.set(orderId, now);

    const hasPush = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
    if (hasPush) return;

    await ensureChannels();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "🛵 New order available",
        body:
          amount && amount > 0
            ? `A new order worth ${Math.round(amount)} Birr is waiting for you.`
            : "A new delivery order is waiting for you.",
        sound: ORDER_SOUND,
        data: { type: "new_order", orderId },
      },
      trigger: Platform.OS === "android" ? { channelId: CHANNEL_ORDERS } : null,
    });
  } catch (error) {
    console.warn("Local order alert failed:", error);
  }
};

type RouterLike = { push: (href: any) => void };

/** Opens the right screen when a notification is tapped. Returns an unsubscribe fn. */
export const attachNotificationTapHandler = (router: RouterLike): (() => void) => {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as
      | { type?: string; orderId?: string }
      | undefined;

    switch (data?.type) {
      case "new_order":
        router.push("/(driver)/available-orders");
        break;
      case "demand":
        router.push("/(driver)/dashboard");
        break;
      case "promotion":
        router.push("/(customer)/home");
        break;
      default:
        break;
    }
  });
  return () => sub.remove();
};
