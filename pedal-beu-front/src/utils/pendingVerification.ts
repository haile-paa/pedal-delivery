// pedal-beu-front/src/utils/pendingVerification.ts
import AsyncStorage from "@react-native-async-storage/async-storage";

export type PendingRole = "customer" | "driver";
export type VerifyVia = "email" | "telegram";

export interface PendingVerification {
  email: string; // empty when verifying through Telegram
  phone: string;
  role: PendingRole;
  via: VerifyVia;
  savedAt: number;
}

const KEY = "pendingVerification";
// A code the user never entered should not trap them on this screen forever.
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const savePendingVerification = async (
  data: Omit<PendingVerification, "savedAt">,
): Promise<void> => {
  try {
    const value: PendingVerification = { ...data, savedAt: Date.now() };
    await AsyncStorage.setItem(KEY, JSON.stringify(value));
  } catch (error) {
    console.warn("Could not save pending verification:", error);
  }
};

export const loadPendingVerification =
  async (): Promise<PendingVerification | null> => {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (!raw) return null;

      const parsed: Partial<PendingVerification> = JSON.parse(raw);
      const via: VerifyVia = parsed.via === "telegram" ? "telegram" : "email";
      const isValid =
        typeof parsed.phone === "string" &&
        parsed.phone.length > 0 &&
        (via === "telegram" ||
          (typeof parsed.email === "string" && parsed.email.length > 0)) &&
        (parsed.role === "customer" || parsed.role === "driver") &&
        typeof parsed.savedAt === "number";

      if (!isValid || Date.now() - (parsed.savedAt as number) > MAX_AGE_MS) {
        await AsyncStorage.removeItem(KEY);
        return null;
      }

      return {
        email: parsed.email ?? "",
        phone: parsed.phone as string,
        role: parsed.role as PendingRole,
        via,
        savedAt: parsed.savedAt as number,
      };
    } catch (error) {
      console.warn("Could not read pending verification:", error);
      return null;
    }
  };

export const clearPendingVerification = async (): Promise<void> => {
  try {
    await AsyncStorage.removeItem(KEY);
  } catch (error) {
    console.warn("Could not clear pending verification:", error);
  }
};
