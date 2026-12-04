import React, { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Dimensions,
  StatusBar,
  Alert,
  Image,
  InteractionManager,
  ActivityIndicator,
  KeyboardAvoidingView,
  ScrollView,
  Keyboard,
  Linking,
} from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useTheme } from "../../context/ThemeContext";
import { useAppState } from "../../context/AppStateContext";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { API_BASE_URL } from "../../utils/constants";
import {
  clearPendingVerification,
  loadPendingVerification,
} from "../../utils/pendingVerification";

const { width: screenWidth } = Dimensions.get("window");

// EMAIL VERIFICATION — the code goes to the email by default; "Resend OTP via
// Telegram" sends it through the Pedal bot instead (same screen, same Verify
// button, then straight to home).
const EmailVerificationScreen: React.FC = () => {
  const { colors, isDark } = useTheme();
  const styles = getStyles(colors);
  const router = useRouter();
  const params = useLocalSearchParams();
  const routeParams = params as {
    role?: "customer" | "driver";
    phone?: string;
    email?: string;
    via?: "email" | "telegram";
    telegramLink?: string;
  };
  // Route params vanish if the OS kills the app while the user checks their
  // inbox; the stored copy (see pendingVerification.ts) restores them.
  const [restored, setRestored] = useState<{
    role: "customer" | "driver";
    phone: string;
    email: string;
    via: "email" | "telegram";
  } | null>(null);
  const hasRouteParams = Boolean(routeParams.email || routeParams.phone);
  const [restoreDone, setRestoreDone] = useState(hasRouteParams);
  const role = (routeParams.role || restored?.role || "customer") as
    | "customer"
    | "driver";
  const phone = routeParams.phone || restored?.phone || "";
  const email = routeParams.email || restored?.email || "";
  // How this signup is verified: the code goes to the email, or through the Telegram bot.
  const via: "email" | "telegram" =
    (routeParams.via || restored?.via) === "telegram" ? "telegram" : "email";

  useEffect(() => {
    if (hasRouteParams) return;
    let cancelled = false;
    loadPendingVerification().then((value) => {
      if (cancelled) return;
      if (value) {
        setRestored({ role: value.role, phone: value.phone, email: value.email, via: value.via });
        setRestoreDone(true);
      } else {
        router.replace("/(auth)/welcome");
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const { dispatch } = useAppState();

  const [otp, setOtp] = useState<string[]>(new Array(6).fill(""));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendTimer, setResendTimer] = useState(0);
  const [telegramTimer, setTelegramTimer] = useState(0);
  const [telegramBusy, setTelegramBusy] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setKeyboardVisible(true));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (telegramTimer <= 0) return;
    const t = setTimeout(() => setTelegramTimer((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [telegramTimer]);
  const inputRefs = useRef<TextInput[]>([]);
  const shakeAnimation = useSharedValue(0);

  useEffect(() => {
    let interval: number | null = null;
    if (resendTimer > 0) {
      interval = setInterval(() => {
        setResendTimer((prev) => prev - 1);
      }, 1000);
    }
    return () => {
      if (interval !== null) clearInterval(interval);
    };
  }, [resendTimer]);

  const triggerShake = () => {
    shakeAnimation.value = withSequence(
      withTiming(10, { duration: 50 }),
      withTiming(-10, { duration: 50 }),
      withTiming(10, { duration: 50 }),
      withTiming(0, { duration: 50 }),
    );
  };

  const handleOtpChange = (text: string, index: number) => {
    const digitsOnly = text.replace(/[^0-9]/g, "");

    if (digitsOnly.length > 1) {
      const pastedOtp = digitsOnly.split("").slice(0, 6 - index);
      const newOtp = [...otp];
      pastedOtp.forEach((char, idx) => {
        if (index + idx < 6) newOtp[index + idx] = char;
      });
      setOtp(newOtp);
      const nextIndex = Math.min(index + pastedOtp.length, 5);
      inputRefs.current[nextIndex]?.focus();
      return;
    }

    const newOtp = [...otp];
    newOtp[index] = digitsOnly;
    setOtp(newOtp);
    if (digitsOnly && index < 5) inputRefs.current[index + 1]?.focus();
  };

  const handleKeyPress = (e: any, index: number) => {
    if (e.nativeEvent.key === "Backspace" && !otp[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleVerifyOtp = async () => {
    const otpString = otp.join("");
    if (otpString.length !== 6) {
      setError("Please enter the 6-digit OTP");
      triggerShake();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE_URL}/auth/verify-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          email: email || undefined,
          code: otpString,
          role: role,
        }),
      });

      const data = await res.json();

      if (res.ok) {
        console.log("OTP verified successfully. exists:", data.exists);

        if (data.exists) {
          console.log("User exists, logging in automatically...");

          // ✅ Use camelCase property names as returned by backend
          const { accessToken, refreshToken } = data.tokens || {};

          if (!accessToken) {
            console.error("No access token received from server");
            setError("Authentication failed. Please try again.");
            return;
          }

          // Store tokens
          await AsyncStorage.setItem("accessToken", accessToken);
          if (refreshToken) {
            await AsyncStorage.setItem("refreshToken", refreshToken);
          }
          await AsyncStorage.setItem("user", JSON.stringify(data.user));
          await clearPendingVerification();

          dispatch({
            type: "LOGIN_SUCCESS",
            payload: {
              user: data.user,
              token: accessToken,
              role: data.user.role || role,
            },
          });

          // Same Fabric mounting-race class fixed via InteractionManager
          // elsewhere in this app (WelcomeScreen.handleSignIn,
          // AppStateContext.logout): dispatch(LOGIN_SUCCESS) re-renders
          // this screen's tree, so the navigator-stack swap below is
          // deferred until that's settled instead of firing in the same
          // tick.
          InteractionManager.runAfterInteractions(() => {
            if (data.user.role === "driver" || role === "driver") {
              router.replace(`/(driver)/dashboard`);
            } else {
              router.replace(`/(customer)/home`);
            }
          });
        } else {
          console.log("User doesn't exist, navigating to registration...");
          router.push({
            pathname: "/(auth)/register",
            params: { phone, email, role },
          });
        }
      } else {
        setError(data.message || data.error || "Invalid OTP");
        triggerShake();
      }
    } catch (err: any) {
      console.error("Fetch error during OTP verification:", err);
      setError("Verification failed. Please try again.");
      triggerShake();
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (resendTimer > 0) return;

    try {
      const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          email: email || undefined,
          role,
          channel: "email",
        }),
      });

      const data = await res.json();
      if (res.ok) {
        // The backend no longer returns the raw OTP in the response (it's
        // actually delivered by email now), so there's nothing to show here.
        Alert.alert("Success", "A new code was sent to your email!");
        setResendTimer(30);
      } else {
        Alert.alert(
          "Error",
          data.message || data.error || "Failed to resend OTP",
        );
      }
    } catch (err) {
      Alert.alert("Error", "Server error. Please try again.");
    }
  };

  // Sends the code through the Pedal Telegram bot. The first time, the phone
  // number must be shared with the bot; the bot then sends the code itself.
  const handleResendViaTelegram = async () => {
    if (telegramBusy || telegramTimer > 0) return;
    setTelegramBusy(true);

    try {
      const res = await fetch(`${API_BASE_URL}/auth/send-otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, email: email || undefined, role, channel: "telegram" }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        Alert.alert(
          "Code sent",
          "Open Telegram and enter the newest code from the Pedal Delivery bot.",
        );
        setTelegramTimer(30);
      } else if (data.code === "telegram_not_linked" && data.telegram_link) {
        Alert.alert(
          "Connect Telegram",
          "Open the Pedal Delivery bot and tap “Share my phone number”. Your code will be sent there, then come back and enter it here.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Open Telegram",
              onPress: async () => {
                try {
                  await Linking.openURL(data.telegram_link);
                } catch {
                  Alert.alert("Error", "Could not open Telegram. Is it installed?");
                }
              },
            },
          ],
        );
      } else if (data.code === "rate_limited" && data.retry_after) {
        setTelegramTimer(Number(data.retry_after));
        Alert.alert("Please wait", data.error || "Try again in a moment.");
      } else {
        Alert.alert("Error", data.message || data.error || "Could not send the code via Telegram.");
      }
    } catch {
      Alert.alert("Error", "Server error. Please try again.");
    } finally {
      setTelegramBusy(false);
    }
  };

  // Telegram signups: the first time, the phone number must be shared with the
  // bot. Registration returns a link for that; open it once on arrival.
  const openedLinkRef = useRef(false);
  useEffect(() => {
    if (via !== "telegram" || !routeParams.telegramLink || openedLinkRef.current) return;
    openedLinkRef.current = true;
    const link = routeParams.telegramLink;
    const timer = setTimeout(() => {
      Linking.openURL(link).catch(() =>
        Alert.alert("Error", "Could not open Telegram. Is it installed?"),
      );
    }, 500);
    return () => clearTimeout(timer);
  }, [via, routeParams.telegramLink]);

  const handleOpenTelegramBot = () => {
    if (routeParams.telegramLink) {
      Linking.openURL(routeParams.telegramLink).catch(() =>
        Alert.alert("Error", "Could not open Telegram. Is it installed?"),
      );
    } else {
      handleResendViaTelegram();
    }
  };

  const handleShowOtpAgain = () => {
    Alert.alert(
      "Resend Code",
      "We'll send a new verification code to your email.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Resend", onPress: handleResendOtp },
      ],
    );
  };

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: shakeAnimation.value }],
  }));

  const handleUseDifferentEmail = async () => {
    await clearPendingVerification();
    router.replace("/(auth)/welcome");
  };

  if (!restoreDone) {
    return (
      <View style={[styles.container, { justifyContent: "center" }]}>
        <ActivityIndicator size='large' color={colors.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.container} behavior='padding'>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      <ScrollView
        keyboardShouldPersistTaps='handled'
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
      <View style={styles.header}>
        {!keyboardVisible && (
          <Image
            source={require("../../../assets/images/otp-verification.png")}
            style={styles.animation}
          />
        )}
        <Text style={styles.title}>
          {via === "telegram" ? "Verify Your Phone" : "Verify Your Email"}
        </Text>
        <Text style={styles.subtitle}>
          {via === "telegram"
            ? "Enter the 6-digit code sent by the Pedal Delivery Telegram bot"
            : "We've sent a 6-digit OTP to your email address"}
        </Text>
        <Text style={styles.emailText}>
          {via === "telegram" ? `Phone: ${phone}` : `Email: ${email}`}
        </Text>
        <Text style={styles.roleText}>
          {role === "driver" ? "Driver" : "Customer"}
        </Text>

        {via === "email" ? (
          <TouchableOpacity onPress={handleShowOtpAgain}>
            <Text style={styles.helpText}>
              If you didn't get the OTP, click here
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={handleOpenTelegramBot}>
            <Text style={styles.helpText}>Open the Telegram bot</Text>
          </TouchableOpacity>
        )}
      </View>

      <Animated.View style={[styles.otpContainer, animatedStyle]}>
        {otp.map((digit, index) => (
          <TextInput
            key={index}
            ref={(ref) => {
              if (ref) inputRefs.current[index] = ref;
            }}
            style={[
              styles.otpInput,
              digit && styles.otpInputFilled,
              error && styles.otpInputError,
            ]}
            value={digit}
            onChangeText={(text) => handleOtpChange(text, index)}
            onKeyPress={(e) => handleKeyPress(e, index)}
            keyboardType='number-pad'
            maxLength={6}
            textContentType='oneTimeCode'
            selectTextOnFocus
            autoFocus={index === 0}
          />
        ))}
      </Animated.View>

      {error && <Text style={styles.errorText}>{error}</Text>}

      <TouchableOpacity
        style={[
          styles.verifyButton,
          (loading || otp.join("").length !== 6) && styles.verifyButtonDisabled,
        ]}
        onPress={handleVerifyOtp}
        disabled={loading || otp.join("").length !== 6}
      >
        <Text style={styles.verifyButtonText}>
          {loading ? "Verifying..." : "Verify OTP"}
        </Text>
      </TouchableOpacity>

      {via === "telegram" ? (
        <TouchableOpacity
          style={styles.resendButton}
          onPress={handleResendViaTelegram}
          disabled={telegramBusy || telegramTimer > 0}
        >
          {telegramBusy ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Text style={styles.resendText}>
              {telegramTimer > 0
                ? `Resend OTP via Telegram in ${telegramTimer}s`
                : "Didn't receive code? "}
              {telegramTimer === 0 && (
                <Text style={styles.resendLink}>Resend OTP via Telegram</Text>
              )}
            </Text>
          )}
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          style={styles.resendButton}
          onPress={handleResendOtp}
          disabled={resendTimer > 0}
        >
          <Text style={styles.resendText}>
            {resendTimer > 0
              ? `Resend OTP in ${resendTimer}s`
              : "Didn't receive code? "}
            {resendTimer === 0 && (
              <Text style={styles.resendLink}>Resend OTP</Text>
            )}
          </Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        style={styles.resendButton}
        onPress={handleUseDifferentEmail}
      >
        <Text style={styles.resendText}>
          {via === "telegram" ? "Wrong number? " : "Wrong email? "}
          <Text style={styles.resendLink}>Start over</Text>
        </Text>
      </TouchableOpacity>

      <Text style={styles.registrationNote}>
        {role === "customer"
          ? "If this is your first time, you'll complete registration after verification"
          : "Drivers must be registered by manager before using this app"}
      </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const getStyles = (colors: any) =>
  StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: 24,
    paddingTop: 60,
  },
  header: {
    alignItems: "center",
    marginBottom: 40,
  },
  animation: {
    width: 150,
    height: 150,
    marginBottom: 20,
  },
  title: {
    fontSize: 24,
    fontWeight: "bold",
    color: colors.gray900,
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: colors.gray600,
    textAlign: "center",
    lineHeight: 24,
    marginBottom: 8,
  },
  emailText: {
    fontSize: 16,
    fontWeight: "600",
    color: colors.primary,
    marginTop: 8,
  },
  roleText: {
    fontSize: 14,
    color: colors.gray500,
    marginTop: 4,
  },
  helpText: {
    fontSize: 14,
    color: colors.primary,
    marginTop: 12,
    textDecorationLine: "underline",
    padding: 8,
    backgroundColor: colors.primary + "10",
    borderRadius: 8,
  },
  otpContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  otpInput: {
    width: 50,
    height: 50,
    borderWidth: 2,
    borderColor: colors.gray300,
    borderRadius: 12,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "bold",
    color: colors.gray900,
    backgroundColor: colors.white,
  },
  otpInputFilled: {
    borderColor: colors.primary,
    backgroundColor: colors.primary + "10",
  },
  otpInputError: {
    borderColor: colors.error,
  },
  errorText: {
    color: colors.error,
    fontSize: 14,
    textAlign: "center",
    marginBottom: 16,
  },
  verifyButton: {
    backgroundColor: colors.primary,
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: "center",
    marginBottom: 16,
  },
  verifyButtonDisabled: {
    opacity: 0.6,
  },
  verifyButtonText: {
    color: colors.white,
    fontSize: 16,
    fontWeight: "600",
  },
  resendButton: {
    alignItems: "center",
    marginBottom: 20,
  },
  resendText: {
    color: colors.gray600,
    fontSize: 14,
  },
  resendLink: {
    color: colors.primary,
    fontWeight: "600",
  },
  registrationNote: {
    fontSize: 14,
    color: colors.gray500,
    textAlign: "center",
    fontStyle: "italic",
    marginTop: 20,
  },
});

export default EmailVerificationScreen;
