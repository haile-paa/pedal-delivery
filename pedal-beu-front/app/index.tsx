import React, { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { View, ActivityIndicator } from "react-native";
import {
  loadPendingVerification,
  PendingVerification,
} from "../src/utils/pendingVerification";
import { useAppState } from "../src/context/AppStateContext";

export default function Index() {
  const { state } = useAppState();
  const [pending, setPending] = useState<PendingVerification | null>(null);
  const [pendingChecked, setPendingChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadPendingVerification().then((value) => {
      if (cancelled) return;
      setPending(value);
      setPendingChecked(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // AppStateContext's loadUser() effect restores the persisted session
  // (token + role + user) from AsyncStorage/backend on launch, and that
  // network round trip can take a few seconds. auth.isLoading starts
  // `true` and only flips to `false` once that restore finishes (see
  // LOGIN_SUCCESS / LOGOUT in the reducer).
  //
  // This screen used to decide where to go based on `state.auth.token`
  // alone, which is still `null` at the very first render — so on every
  // cold launch with a saved session it redirected to /(auth)/welcome
  // immediately, then had to redirect AGAIN to /(customer)/home or
  // /(driver)/dashboard once the slow restore resolved a few seconds
  // later. That second redirect could land while the first screen's
  // mount/animations were still settling, which is what caused the
  // "addViewAt: failed to insert view ... already has a parent" crash.
  //
  // Waiting for isLoading to settle means we only ever issue ONE redirect.
  if (state.auth.isLoading || !pendingChecked) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: "#fff",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <ActivityIndicator size='large' color='#2f6a3f' />
      </View>
    );
  }

  if (!state.auth.token) {
    // The user registered but has not entered the email code yet: land on
    // the verification page again rather than restarting from welcome.
    if (pending) {
      return (
        <Redirect
          href={{
            pathname: "/(auth)/email-verification",
            params: {
              email: pending.email,
              phone: pending.phone,
              role: pending.role,
              via: pending.via,
            },
          }}
        />
      );
    }
    return <Redirect href='/(auth)/welcome' />;
  }

  if (state.auth.role === "customer") {
    return <Redirect href='/(customer)/home' />;
  } else if (state.auth.role === "driver") {
    return <Redirect href='/(driver)/dashboard' />;
  }

  return <Redirect href='/(auth)/welcome' />;
}
