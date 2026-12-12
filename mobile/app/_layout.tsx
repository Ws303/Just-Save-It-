import React, { Component, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Platform, Pressable, StyleSheet, Text, View, useColorScheme } from "react-native";
import { getRandomValues as expoGetRandomValues } from "expo-crypto";
import { Stack, useRootNavigationState, useRouter, useSegments } from "expo-router";

const globalWithCrypto = globalThis as unknown as {
  crypto?: { getRandomValues?: <T extends ArrayBufferView | null>(array: T) => T };
};
if (!globalWithCrypto.crypto) {
  globalWithCrypto.crypto = {
    getRandomValues: expoGetRandomValues as <T extends ArrayBufferView | null>(array: T) => T,
  };
} else if (typeof globalWithCrypto.crypto.getRandomValues !== "function") {
  globalWithCrypto.crypto.getRandomValues = expoGetRandomValues as <T extends ArrayBufferView | null>(array: T) => T;
}
import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import { getCachedLanguage, pickMobileLang } from "../src/i18n";
import { useI18n } from "../src/useI18n";
import {
  completeOAuthWithTokens,
  ensureFreshSession,
  exchangeOAuthCode,
  fetchWorkspace,
  flushOfflineQueue,
  subscribeSessionExpired,
  syncRemindersFromServer,
} from "../src/api";
import {
  extractInviteTokenFromUrl,
  extractSharedUrlFromIntent,
  getPendingInviteToken,
  isShareSheetLoginFlowActive,
  parseOAuthCallbackUrl,
} from "../src/shareIntent";
import {
  AppThemeMode,
  AuthDebugEvent,
  clearAuthDebugEvents,
  getAuthDebugEvents,
  getDebugBannerEnabled,
  getThemePageBg,
  loadSession,
  loadThemeMode,
  recordAuthDebugEvent,
  setDebugBannerEnabled,
  subscribeAuthDebugEvents,
  subscribeDebugBanner,
  subscribeThemeMode,
  syncSessionFromSharedAuth,
} from "../src/storage";

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg =
      error instanceof Error
        ? error.message
        : String(error || pickMobileLang(getCachedLanguage(), "เกิดข้อผิดพลาดที่ไม่คาดคิด", "An unexpected error occurred"));
    return { hasError: true, message: msg };
  }

  componentDidCatch(error: unknown) {
    const msg = error instanceof Error ? error.message : String(error || "unknown error");
    recordAuthDebugEvent("root_error_boundary", msg);
  }

  render() {
    if (this.state.hasError) {
      const lang = getCachedLanguage();
      return (
        <View style={debugStyles.crashRoot}>
          <View style={debugStyles.crashCard}>
            <Text style={debugStyles.crashTitle}>
              {pickMobileLang(lang, "แอปพบข้อผิดพลาดชั่วคราว", "Temporary app error")}
            </Text>
            <Text style={debugStyles.crashMsg}>{this.state.message}</Text>
            <Pressable
              style={debugStyles.crashBtn}
              onPress={() => this.setState({ hasError: false, message: "" })}
            >
              <Text style={debugStyles.crashBtnText}>
                {pickMobileLang(lang, "ลองเปิดหน้าจออีกครั้ง", "Try reloading screen")}
              </Text>
            </Pressable>
          </View>
        </View>
      );
    }
    return this.props.children;
  }
}

function RootLayoutContent() {
  const { tr } = useI18n();
  const router = useRouter();
  const rootNavState = useRootNavigationState();
  const segments = useSegments();
  const incomingUrl = Linking.useURL();
  const hydratedUserRef = useRef<string>("");
  const pendingDeepLinkRef = useRef<string | null>(null);
  const pendingColdShareRef = useRef<{ url: string; title: string } | null>(null);
  const handledInviteUrlRef = useRef<string>("");
  const systemScheme = useColorScheme();
  const [themeMode, setThemeMode] = useState<AppThemeMode>("light");
  const [bootState, setBootState] = useState<{ ready: boolean; hasSession: boolean }>({
    ready: false,
    hasSession: false,
  });
  const [debugEnabled, setDebugEnabled] = useState<boolean>(getDebugBannerEnabled);
  const [debugEvents, setDebugEvents] = useState<AuthDebugEvent[]>(getAuthDebugEvents);
  const navReady = Boolean(rootNavState?.key);
  const navReadyRef = useRef(false);
  navReadyRef.current = navReady;
  const bootReadyRef = useRef(false);
  bootReadyRef.current = bootState.ready;
  const routeHead = String(segments[0] || "");
  const routeHeadRef = useRef("");
  routeHeadRef.current = routeHead;
  const inAuthRouteRef = useRef(false);
  inAuthRouteRef.current = routeHead === "login" || routeHead === "auth-callback" || routeHead === "invite";

  useEffect(() => {
    if (routeHead !== "invite") {
      handledInviteUrlRef.current = "";
    }
  }, [routeHead]);

  useEffect(() => {
    void loadThemeMode().then((mode) => setThemeMode(mode)).catch(() => {});
    const unsubTheme = subscribeThemeMode((mode) => setThemeMode(mode));
    const unsubBanner = subscribeDebugBanner((next) => setDebugEnabled(next));
    const unsubLog = subscribeAuthDebugEvents((evts) => setDebugEvents([...evts]));
    const unsubExpired = subscribeSessionExpired(() => {
      hydratedUserRef.current = "";
      setBootState((prev) => (prev.hasSession ? { ...prev, hasSession: false } : prev));
      if (navReadyRef.current && !inAuthRouteRef.current) {
        router.replace("/login");
      }
    });
    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "active" || !bootReadyRef.current || !navReadyRef.current) return;
      void syncSessionFromSharedAuth()
        .then(async (syncRes) => {
          if (syncRes.signedOut) {
            hydratedUserRef.current = "";
            if (!inAuthRouteRef.current) {
              router.replace("/login");
            }
            return;
          }
          if (!syncRes.session?.access_token) return;
          await ensureFreshSession().catch(() => {});
          const sessionKey = syncRes.session.user?.id || syncRes.session.access_token;
          if (routeHeadRef.current === "login" && !isShareSheetLoginFlowActive()) {
            const pendingInvite = getPendingInviteToken();
            router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
            return;
          }
          if (syncRes.switchedAccount) {
            hydratedUserRef.current = "";
            router.replace("/(tabs)");
            return;
          }
          if (hydratedUserRef.current !== sessionKey) {
            hydratedUserRef.current = sessionKey;
            await flushOfflineQueue().catch(() => {});
            const ws = await fetchWorkspace().catch(() => ({ items: [], folders: [], reminders: [] }));
            await syncRemindersFromServer(Array.isArray(ws.reminders) ? ws.reminders : []).catch(() => {});
          }
        })
        .catch(() => {});
    });
    return () => {
      unsubTheme();
      unsubBanner();
      unsubLog();
      unsubExpired();
      appStateSub.remove();
    };
  }, [router]);

  useEffect(() => {
    let active = true;
    async function initColdBootGate() {
      try {
        const [session, initialUrl] = await Promise.all([
          loadSession().catch(() => null),
          Linking.getInitialURL().catch(() => null),
        ]);
        if (!active) return;
        const hasSession = Boolean(session?.access_token);
        recordAuthDebugEvent("boot_gate", `hasSession=${hasSession}`);
        if (initialUrl) {
          recordAuthDebugEvent("initial_url", initialUrl.split("?")[0].split("#")[0]);
          if (!hasSession) {
            const extracted = extractSharedUrlFromIntent(initialUrl);
            if (extracted?.url) {
              pendingColdShareRef.current = { url: extracted.url, title: extracted.title || "" };
            }
          }
        }
        setBootState({ ready: true, hasSession });
      } catch {
        if (active) setBootState({ ready: true, hasSession: false });
      }
    }
    void initColdBootGate();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!bootState.ready || !navReady) return;
    let active = true;
    async function processDeepLink(rawUrl: string) {
      try {
        const inviteToken = extractInviteTokenFromUrl(rawUrl);
        if (inviteToken) {
          handledInviteUrlRef.current = rawUrl;
          router.replace(`/invite/${encodeURIComponent(inviteToken)}`);
          return;
        }

        const extracted = extractSharedUrlFromIntent(rawUrl);
        if (extracted?.url) {
          router.replace({
            pathname: "/(tabs)",
            params: {
              sharedUrl: extracted.url,
              sharedTitle: extracted.title || "",
            },
          });
        }
      } catch {
        // Ignore malformed or transient deep link errors during cold start
      }
    }

    async function bootstrap() {
      try {
        const session = await loadSession();
        if (!active) return;
        const inLogin = routeHead === "login";
        const inAuthCallback = routeHead === "auth-callback";
        const inShare = routeHead === "share";
        const inInvite = routeHead === "invite";

        if (!session?.access_token) {
          hydratedUserRef.current = "";
          setBootState((prev) => (prev.hasSession ? { ...prev, hasSession: false } : prev));
          if (!inLogin && !inAuthCallback && !inShare && !inInvite) {
            const coldShare = pendingColdShareRef.current;
            pendingColdShareRef.current = null;
            if (coldShare) {
              router.replace({
                pathname: "/login",
                params: { sharedUrl: coldShare.url, sharedTitle: coldShare.title },
              });
            } else {
              router.replace("/login");
            }
          }
          return;
        }

        setBootState((prev) => (prev.hasSession ? prev : { ...prev, hasSession: true }));

        if (inLogin && !isShareSheetLoginFlowActive()) {
          const pendingInvite = getPendingInviteToken();
          router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
        }

        await ensureFreshSession().catch(() => {});
        const sessionKey = session.user?.id || session.access_token;
        if (hydratedUserRef.current !== sessionKey) {
          hydratedUserRef.current = sessionKey;
          await flushOfflineQueue().catch(() => {});
          const ws = await fetchWorkspace().catch(() => ({ items: [], folders: [], reminders: [] }));
          const liveSess = await loadSession().catch(() => null);
          if (active && !liveSess?.access_token) {
            hydratedUserRef.current = "";
            if (!inLogin && !inAuthCallback && !inInvite) {
              router.replace("/login");
            }
            return;
          }
          if (active) {
            await syncRemindersFromServer(Array.isArray(ws.reminders) ? ws.reminders : []).catch(() => {});
          }
        }

        if (active && pendingDeepLinkRef.current) {
          const queuedUrl = pendingDeepLinkRef.current;
          pendingDeepLinkRef.current = null;
          await processDeepLink(queuedUrl);
        }
      } catch {
        // Never allow boot hydration failures to crash RootLayout
      }
    }
    void bootstrap();
    return () => {
      active = false;
    };
  }, [bootState.ready, navReady, routeHead, router]);

  useEffect(() => {
    if (!incomingUrl || !bootState.ready || !navReady) return;
    let active = true;
    async function handleDeepLink(rawUrl: string) {
      try {
        recordAuthDebugEvent("incoming_url", rawUrl.split("#")[0]);

        const oauth = parseOAuthCallbackUrl(rawUrl);
        if (oauth.isAuthCallback) {
          if (oauth.error || oauth.errorDescription) {
            const msg = oauth.errorDescription || oauth.error;
            recordAuthDebugEvent("oauth_deeplink_error", msg);
            const existing = await loadSession().catch(() => null);
            if (!existing?.access_token && active) {
              router.replace({ pathname: "/login", params: { oauthError: msg } });
            }
            return;
          }
          if (oauth.accessToken) {
            const res = await completeOAuthWithTokens(oauth.accessToken, oauth.refreshToken);
            if (active) {
              if (res.ok) {
                const pendingInvite = getPendingInviteToken();
                router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
              } else {
                const existing = await loadSession().catch(() => null);
                if (existing?.access_token) {
                  const pendingInvite = getPendingInviteToken();
                  router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
                } else {
                  router.replace({
                    pathname: "/login",
                    params: { oauthError: res.error || tr("OAuth ล้มเหลว", "OAuth failed") },
                  });
                }
              }
            }
            return;
          }
          if (oauth.code) {
            const res = await exchangeOAuthCode(oauth.code);
            if (active) {
              if (res.ok) {
                const pendingInvite = getPendingInviteToken();
                router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
              } else {
                const existing = await loadSession().catch(() => null);
                if (existing?.access_token) {
                  const pendingInvite = getPendingInviteToken();
                  router.replace(pendingInvite ? `/invite/${encodeURIComponent(pendingInvite)}` : "/(tabs)");
                } else {
                  router.replace({
                    pathname: "/login",
                    params: { oauthError: res.error || tr("PKCE ล้มเหลว", "PKCE failed") },
                  });
                }
              }
            }
            return;
          }
        }

        const inviteToken = extractInviteTokenFromUrl(rawUrl);
        if (inviteToken) {
          if (handledInviteUrlRef.current === rawUrl) return;
          handledInviteUrlRef.current = rawUrl;
          router.replace(`/invite/${encodeURIComponent(inviteToken)}`);
          return;
        }

        const session = await loadSession();
        if (!active) return;
        if (!session?.access_token) {
          const extracted = extractSharedUrlFromIntent(rawUrl);
          if (extracted?.url && active) {
            router.replace({
              pathname: "/login",
              params: {
                sharedUrl: extracted.url,
                sharedTitle: extracted.title || "",
              },
            });
            return;
          }
          pendingDeepLinkRef.current = rawUrl;
          return;
        }

        const extracted = extractSharedUrlFromIntent(rawUrl);
        if (extracted?.url) {
          router.replace({
            pathname: "/(tabs)",
            params: {
              sharedUrl: extracted.url,
              sharedTitle: extracted.title || "",
            },
          });
        }
      } catch {
        // Guard runtime deep link handler from uncaught promise rejection
      }
    }
    void handleDeepLink(incomingUrl);
    return () => {
      active = false;
    };
  }, [incomingUrl, bootState.ready, navReady, router]);

  const showWebAuthGuard =
    Platform.OS === "web" &&
    bootState.ready &&
    !bootState.hasSession &&
    routeHead !== "login" &&
    routeHead !== "auth-callback" &&
    routeHead !== "invite";

  useEffect(() => {
    if (!showWebAuthGuard) return;
    let cancelled = false;
    void loadSession()
      .then((sess) => {
        if (cancelled) return;
        if (sess?.access_token) {
          setBootState((prev) => (prev.hasSession ? prev : { ...prev, hasSession: true }));
          return;
        }
        if (navReady) {
          router.replace("/login");
        }
      })
      .catch(() => {
        if (!cancelled && navReady) {
          router.replace("/login");
        }
      });

    const fallbackTimer = setTimeout(() => {
      if (cancelled) return;
      void loadSession()
        .then((sess) => {
          if (cancelled || sess?.access_token) return;
          if (typeof window !== "undefined" && window.location.pathname !== "/login") {
            window.location.replace("/login");
          }
        })
        .catch(() => {});
    }, 1200);

    return () => {
      cancelled = true;
      clearTimeout(fallbackTimer);
    };
  }, [showWebAuthGuard, navReady, router]);

  const isDark = themeMode === "dark" || (themeMode === "system" && systemScheme === "dark");
  const bgColor = getThemePageBg(themeMode, systemScheme);
  const statusBarStyle = isDark ? "light" : "dark";

  if (!bootState.ready) {
    return (
      <View style={[debugStyles.bootGate, { backgroundColor: bgColor }]}>
        <StatusBar style={statusBarStyle} backgroundColor={bgColor} />
        <ActivityIndicator size="large" color="#C72D2D" />
        <Text style={[debugStyles.bootText, isDark && { color: "#F4F6FA" }]}>
          {tr("กำลังเตรียม Sherlink...", "Preparing Sherlink...")}
        </Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: bgColor }}>
      <StatusBar style={statusBarStyle} backgroundColor={bgColor} />
      <Stack
        initialRouteName={bootState.hasSession ? "(tabs)" : "login"}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: bgColor },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="login" options={{ headerShown: false }} />
        <Stack.Screen name="auth-callback" options={{ headerShown: false }} />
        <Stack.Screen name="share" options={{ headerShown: false }} />
        <Stack.Screen name="invite/[token]" options={{ headerShown: false }} />
        <Stack.Screen name="item/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="folder/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="mcp-integrations" options={{ headerShown: false }} />
      </Stack>

      {showWebAuthGuard ? (
        <View style={[StyleSheet.absoluteFill, debugStyles.bootGate, { backgroundColor: bgColor }]}>
          <ActivityIndicator size="large" color="#C72D2D" />
          <Text style={[debugStyles.bootText, isDark && { color: "#F4F6FA" }]}>
            {tr("กำลังพาไปหน้าเข้าสู่ระบบ...", "Redirecting to Sign In...")}
          </Text>
        </View>
      ) : null}

      {debugEnabled ? (
        <View style={debugStyles.bannerWrap} pointerEvents="box-none">
          <View style={debugStyles.bannerBox}>
            <View style={debugStyles.bannerHead}>
              <Text style={debugStyles.bannerTitle}>
                Debug · route=/{segments.join("/") || ""} · auth={hydratedUserRef.current ? "yes" : "no"}
              </Text>
              <View style={debugStyles.bannerActions}>
                <Pressable onPress={() => clearAuthDebugEvents()} style={debugStyles.bannerBtn}>
                  <Text style={debugStyles.bannerBtnText}>{tr("ล้าง", "Clear")}</Text>
                </Pressable>
                <Pressable onPress={() => setDebugBannerEnabled(false)} style={debugStyles.bannerBtn}>
                  <Text style={debugStyles.bannerBtnText}>{tr("ปิด", "Close")}</Text>
                </Pressable>
              </View>
            </View>
            {debugEvents.slice(0, 3).map((ev, idx) => (
              <Text key={`${ev.at}-${idx}`} style={debugStyles.bannerLine} numberOfLines={1}>
                [{ev.at}] {ev.stage}: {ev.detail}
              </Text>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export default function RootLayout() {
  return (
    <RootErrorBoundary>
      <RootLayoutContent />
    </RootErrorBoundary>
  );
}

const debugStyles = StyleSheet.create({
  bootGate: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  bootText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#57534E",
  },
  crashRoot: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  crashCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 18,
    padding: 22,
    width: "100%",
    maxWidth: 360,
    gap: 10,
    borderWidth: 1,
    borderColor: "#E7E5E4",
  },
  crashTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: "#C72D2D",
  },
  crashMsg: {
    fontSize: 13,
    color: "#233642",
    lineHeight: 19,
  },
  crashBtn: {
    backgroundColor: "#C72D2D",
    borderRadius: 999,
    paddingVertical: 11,
    alignItems: "center",
    marginTop: 6,
  },
  crashBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
  bannerWrap: {
    position: "absolute",
    top: 38,
    left: 12,
    right: 12,
    zIndex: 99,
  },
  bannerBox: {
    backgroundColor: "rgba(28, 25, 23, 0.94)",
    borderRadius: 12,
    padding: 10,
    gap: 3,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
  },
  bannerHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 2,
  },
  bannerTitle: {
    color: "#FDE68A",
    fontSize: 11,
    fontWeight: "700",
    flex: 1,
  },
  bannerActions: {
    flexDirection: "row",
    gap: 6,
  },
  bannerBtn: {
    backgroundColor: "rgba(255,255,255,0.16)",
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  bannerBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
  },
  bannerLine: {
    color: "#E7E5E4",
    fontSize: 11,
  },
});
