// pedal-beu-front/src/screens/auth/PhoneVerificationScreen.tsx
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Alert,
  Linking,
  ActivityIndicator,
  AppState,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../context/ThemeContext";
import { phoneAPI } from "../../../lib/api";

// OPTIONAL step shown right after email verification. The person links their
// phone number to the Pedal Telegram bot (Telegram confirms the number), the
// bot sends a 6-digit code, and they enter it here. It can always be skipped.
//
// Kept free of Reanimated on purpose (see the Fabric notes in WelcomeScreen):
// this screen navigates away as soon as it is done.

type Step = "intro" | "waiting" | "code" | "done";

const POLL_INTERVAL_MS = 3000;
const POLL_MAX_MS = 5 * 60 * 1000;
const RESEND_SECONDS = 30;

const PhoneVerificationScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const router = useRouter();
  const { role } = useLocalSearchParams() as { role?: "customer" | "driver" };

  const [step, setStep] = useState<Step>("intro");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollStartRef = useRef(0);
  const finishedRef = useRef(false);

  const goHome = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    router.replace(role === "driver" ? "/(driver)/dashboard" : "/(customer)/home");
  }, [router, role]);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  useEffect(() => stopPolling, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const checkStatus = useCallback(async () => {
    const status = await phoneAPI.status();
    if (!status) return;
    if (status.verified) {
      stopPolling();
      setStep("done");
    } else if (status.linked) {
      stopPolling();
      setStep("code");
      setResendIn(RESEND_SECONDS); // the bot just sent the first code
    }
  }, []);

  const startPolling = useCallback(() => {
    stopPolling();
    pollStartRef.current = Date.now();
    pollRef.current = setInterval(() => {
      if (Date.now() - pollStartRef.current > POLL_MAX_MS) {
        stopPolling();
        setStep("intro");
        setError("Telegram link timed out. Please try again.");
        return;
      }
      checkStatus();
    }, POLL_INTERVAL_MS);
  }, [checkStatus]);

  // Check immediately when the person comes back from Telegram.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && step === "waiting") checkStatus();
    });
    return () => sub.remove();
  }, [step, checkStatus]);

  const handleStart = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);

    const result = await phoneAPI.start();
    if (!result.success || !result.link) {
      setBusy(false);
      setError(result.error || "Could not start Telegram verification.");
      return;
    }

    try {
      await Linking.openURL(result.link);
      setStep("waiting");
      startPolling();
    } catch {
      setError("Could not open Telegram. Is it installed?");
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    if (busy) return;
    if (code.length !== 6) {
      setError("Enter the 6-digit code from Telegram");
      return;
    }
    setBusy(true);
    setError(null);
    const result = await phoneAPI.verify(code);
    setBusy(false);
    if (result.success) {
      setStep("done");
    } else {
      setError(result.error || "Incorrect code");
    }
  };

  const handleResend = async () => {
    if (busy || resendIn > 0) return;
    setBusy(true);
    const result = await phoneAPI.sendCode();
    setBusy(false);
    if (result.success) {
      setError(null);
      setResendIn(RESEND_SECONDS);
    } else {
      if (result.retryAfter) setResendIn(result.retryAfter);
      setError(result.error || "Could not send the code.");
    }
  };

  const confirmSkip = () => {
    stopPolling();
    goHome();
  };

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <View style={styles.iconCircle}>
          <Ionicons
            name={step === "done" ? "checkmark-circle" : "paper-plane-outline"}
            size={34}
            color={step === "done" ? colors.success ?? colors.primary : colors.primary}
          />
        </View>

        {step === "intro" && (
          <>
            <Text style={styles.title}>Verify your phone</Text>
            <Text style={styles.subtitle}>
              Optional. Confirm your phone number with Telegram so you can
              reset your password there too. You can do this later.
            </Text>
            <TouchableOpacity style={styles.button} onPress={handleStart} disabled={busy}>
              {busy ? (
                <ActivityIndicator color='#fff' />
              ) : (
                <Text style={styles.buttonText}>Verify with Telegram</Text>
              )}
            </TouchableOpacity>
          </>
        )}

        {step === "waiting" && (
          <>
            <Text style={styles.title}>Open Telegram</Text>
            <Text style={styles.subtitle}>
              In the Pedal Delivery bot, tap “Share my phone number”. We'll
              continue automatically.
            </Text>
            <ActivityIndicator color={colors.primary} style={{ marginVertical: 16 }} />
            <TouchableOpacity onPress={handleStart} disabled={busy}>
              <Text style={styles.linkText}>Open Telegram again</Text>
            </TouchableOpacity>
          </>
        )}

        {step === "code" && (
          <>
            <Text style={styles.title}>Enter the code</Text>
            <Text style={styles.subtitle}>
              We sent a 6-digit code to your Telegram chat with the bot.
            </Text>
            <View style={styles.inputWrapper}>
              <TextInput
                style={styles.input}
                placeholder='6-digit code'
                placeholderTextColor={colors.gray400}
                value={code}
                onChangeText={(t) => setCode(t.replace(/[^0-9]/g, ""))}
                keyboardType='number-pad'
                maxLength={6}
                editable={!busy}
                onSubmitEditing={handleVerify}
              />
            </View>
            <TouchableOpacity style={styles.button} onPress={handleVerify} disabled={busy}>
              {busy ? (
                <ActivityIndicator color='#fff' />
              ) : (
                <Text style={styles.buttonText}>Verify</Text>
              )}
            </TouchableOpacity>
            <TouchableOpacity onPress={handleResend} disabled={busy || resendIn > 0}>
              <Text style={[styles.linkText, resendIn > 0 && { opacity: 0.5 }]}>
                {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
              </Text>
            </TouchableOpacity>
          </>
        )}

        {step === "done" && (
          <>
            <Text style={styles.title}>Phone verified</Text>
            <Text style={styles.subtitle}>Thanks! Your phone number is confirmed.</Text>
            <TouchableOpacity style={styles.button} onPress={goHome}>
              <Text style={styles.buttonText}>Continue</Text>
            </TouchableOpacity>
          </>
        )}

        {error && <Text style={styles.error}>{error}</Text>}
      </View>

      {step !== "done" && (
        <TouchableOpacity style={styles.skip} onPress={confirmSkip}>
          <Text style={styles.skipText}>Skip for now</Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const getStyles = (colors: any) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
    iconCircle: {
      alignSelf: "center",
      width: 76,
      height: 76,
      borderRadius: 38,
      backgroundColor: colors.gray50,
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 24,
    },
    title: {
      fontSize: 26,
      fontWeight: "800",
      color: colors.gray900,
      textAlign: "center",
      marginBottom: 12,
    },
    subtitle: {
      fontSize: 14,
      color: colors.gray600,
      textAlign: "center",
      lineHeight: 20,
      marginBottom: 28,
      paddingHorizontal: 8,
    },
    inputWrapper: {
      backgroundColor: colors.white,
      borderRadius: 16,
      paddingHorizontal: 16,
      height: 60,
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.gray200,
      marginBottom: 20,
    },
    input: {
      fontSize: 22,
      letterSpacing: 6,
      textAlign: "center",
      color: colors.gray900,
      padding: 0,
    },
    button: {
      height: 56,
      borderRadius: 16,
      backgroundColor: colors.primary,
      justifyContent: "center",
      alignItems: "center",
      marginBottom: 16,
    },
    buttonText: { color: "#fff", fontSize: 16, fontWeight: "700" },
    linkText: {
      color: colors.primary,
      fontSize: 14,
      fontWeight: "600",
      textAlign: "center",
    },
    error: {
      color: "#d32f2f",
      textAlign: "center",
      marginTop: 16,
      fontSize: 13,
    },
    skip: { paddingVertical: 24, alignItems: "center" },
    skipText: { color: colors.gray600, fontSize: 15, fontWeight: "600" },
  });

export default PhoneVerificationScreen;
