import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  completeOAuthWithTokens,
  exchangeOAuthCode,
  isOAuthExchangeInFlight,
  loginWithPassword,
  prepareGoogleOAuthUrl,
  sendPasswordResetEmail,
  signupWithPassword,
} from "../src/api";
import { ShareSheetLoginModal } from "../src/components/ShareSheetLoginModal";
import type { AppInkPalette, AppTheme } from "../src/figmaTheme";
import { useAppColors } from "../src/useAppColors";
import { useI18n } from "../src/useI18n";
import {
  getPendingInviteToken,
  parseOAuthCallbackUrl,
  setPendingInviteToken,
  setShareSheetLoginFlowActive,
} from "../src/shareIntent";
import {
  getDebugBannerEnabled,
  loadSession,
  recordAuthDebugEvent,
  setDebugBannerEnabled,
  subscribeDebugBanner,
} from "../src/storage";

WebBrowser.maybeCompleteAuthSession();

type AuthViewMode = "landing" | "email" | "signup" | "forgot";

export default function LoginScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { oauthError, sharedUrl, sharedTitle, inviteToken } = useLocalSearchParams<{
    oauthError?: string;
    sharedUrl?: string;
    sharedTitle?: string;
    inviteToken?: string;
  }>();
  const pendingInviteToken = typeof inviteToken === "string" ? inviteToken.trim() : "";
  useEffect(() => {
    if (pendingInviteToken) {
      setPendingInviteToken(pendingInviteToken);
    }
  }, [pendingInviteToken]);

  const navigateAfterLogin = () => {
    const resolvedInvite = pendingInviteToken || getPendingInviteToken();
    if (resolvedInvite) {
      router.replace(`/invite/${encodeURIComponent(resolvedInvite)}`);
    } else {
      router.replace("/(tabs)");
    }
  };
  const [shareDismissed, setShareDismissed] = useState(false);
  const { ink, theme, isDark } = useAppColors();
  const { lang, setLang, t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);
  const [viewMode, setViewMode] = useState<AuthViewMode>("landing");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorText, setErrorText] = useState("");
  const [infoText, setInfoText] = useState("");
  const [debugOn, setDebugOn] = useState<boolean>(getDebugBannerEnabled);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const unsubDbg = subscribeDebugBanner((next) => setDebugOn(next));
    return () => {
      mountedRef.current = false;
      unsubDbg();
    };
  }, []);

  const activeSharedUrl = !shareDismissed && typeof sharedUrl === "string" ? sharedUrl.trim() : "";

  useEffect(() => {
    setShareSheetLoginFlowActive(Boolean(activeSharedUrl));
    return () => {
      setShareSheetLoginFlowActive(false);
    };
  }, [activeSharedUrl]);

  useEffect(() => {
    if (oauthError) {
      setErrorText(String(oauthError));
    }
  }, [oauthError]);

  if (activeSharedUrl) {
    return (
      <ShareSheetLoginModal
        sharedUrl={activeSharedUrl}
        sharedTitle={typeof sharedTitle === "string" ? sharedTitle : undefined}
        initialError={typeof oauthError === "string" ? oauthError : undefined}
        onClose={() => {
          setShareSheetLoginFlowActive(false);
          setShareDismissed(true);
        }}
        onOpenApp={() => {
          setShareSheetLoginFlowActive(false);
          router.replace("/(tabs)");
        }}
        onReturnToSourceApp={() => {
          setShareSheetLoginFlowActive(false);
          if (Platform.OS === "android") {
            BackHandler.exitApp();
          } else {
            router.replace("/(tabs)");
          }
        }}
      />
    );
  }

  function switchView(nextMode: AuthViewMode) {
    setViewMode(nextMode);
    setErrorText("");
    setInfoText("");
  }

  async function handleSubmit() {
    if (viewMode === "forgot") {
      if (!email.trim()) {
        setErrorText(tr("กรุณากรอกอีเมลที่ใช้สมัคร", "Please enter your registered email"));
        return;
      }
      setBusy(true);
      setErrorText("");
      setInfoText("");
      const res = await sendPasswordResetEmail(email);
      if (!mountedRef.current) return;
      setBusy(false);
      if (!res.ok) {
        setErrorText(res.error || tr("ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านได้", "Unable to send password reset link"));
        return;
      }
      setInfoText(
        tr(
          "ส่งลิงก์ตั้งรหัสผ่านใหม่ไปยังอีเมลของคุณแล้ว กรุณาตรวจสอบกล่องจดหมายหรือโฟลเดอร์สแปม",
          "Password reset link sent to your email. Please check your inbox or spam folder.",
        ),
      );
      return;
    }

    if (!email.trim() || !password) {
      setErrorText(tr("กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน", "Please enter both email and password"));
      return;
    }

    if (viewMode === "signup") {
      if (password.length < 8) {
        setErrorText(tr("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร", "Password must be at least 8 characters"));
        return;
      }
      if (password !== confirmPassword) {
        setErrorText(tr("รหัสผ่านและยืนยันรหัสผ่านไม่ตรงกัน", "Passwords do not match"));
        return;
      }
      setBusy(true);
      setErrorText("");
      setInfoText("");
      const res = await signupWithPassword(email, password, displayName);
      if (!mountedRef.current) return;
      setBusy(false);
      if (!res.ok) {
        setErrorText(res.error || tr("สมัครสมาชิกไม่สำเร็จ", "Sign-up failed"));
        return;
      }
      if (typeof res.data?.access_token === "string" && res.data.access_token.trim().length > 0) {
        navigateAfterLogin();
      } else {
        Alert.alert(
          tr("สมัครสมาชิกสำเร็จ", "Sign-up successful"),
          tr("กรุณายืนยันอีเมลแล้วเข้าสู่ระบบ", "Please verify your email and sign in"),
        );
        setViewMode("email");
      }
      return;
    }

    setBusy(true);
    setErrorText("");
    setInfoText("");
    const res = await loginWithPassword(email, password);
    if (!mountedRef.current) return;
    setBusy(false);
    if (!res.ok) {
      setErrorText(res.error || tr("เข้าสู่ระบบไม่สำเร็จ", "Sign-in failed"));
      return;
    }
    navigateAfterLogin();
  }

  async function handleGoogleLogin() {
    setBusy(true);
    setErrorText("");
    setInfoText("");
    try {
      const redirectUri = Linking.createURL("auth-callback");
      const authUrl = await prepareGoogleOAuthUrl(redirectUri);
      recordAuthDebugEvent("oauth_start", redirectUri);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (!mountedRef.current) return;
      recordAuthDebugEvent("oauth_browser_result", result.type);

      if (result.type === "success" && result.url) {
        const parsed = parseOAuthCallbackUrl(result.url);
        if (parsed.error || parsed.errorDescription) {
          const msg = parsed.errorDescription || parsed.error;
          recordAuthDebugEvent("oauth_result_error", msg);
          setBusy(false);
          setErrorText(tr(`เข้าสู่ระบบด้วย Google ไม่สำเร็จ: ${msg}`, `Google sign-in failed: ${msg}`));
          return;
        }
        if (parsed.accessToken) {
          const res = await completeOAuthWithTokens(parsed.accessToken, parsed.refreshToken);
          if (!mountedRef.current) return;
          setBusy(false);
          if (res.ok) {
            navigateAfterLogin();
          } else {
            setErrorText(res.error || tr("บันทึกเซสชัน Google ไม่สำเร็จ", "Failed to save Google session"));
          }
          return;
        }
        if (parsed.code) {
          const res = await exchangeOAuthCode(parsed.code);
          if (!mountedRef.current) return;
          setBusy(false);
          if (res.ok) {
            navigateAfterLogin();
          } else {
            setErrorText(res.error || tr("แลกรหัสเข้าสู่ระบบ Google ไม่สำเร็จ (PKCE)", "Failed to exchange Google sign-in code (PKCE)"));
          }
          return;
        }
        setBusy(false);
        setErrorText(tr("ไม่พบ Token หรือ Code จากหน้าต่าง Google กรุณาลองใหม่อีกครั้ง", "Token or Code not found from Google window. Please try again."));
        return;
      }

      // On Android Chrome Custom Tabs, OS Intent may deliver the token/code directly to auth-callback
      const maxChecks = 16;
      for (let i = 0; i < maxChecks; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        if (!mountedRef.current) return;
        const existing = await loadSession().catch(() => null);
        if (!mountedRef.current) return;
        if (existing?.access_token) {
          setBusy(false);
          navigateAfterLogin();
          return;
        }
        if (!isOAuthExchangeInFlight() && i >= 1) {
          break;
        }
      }

      if (!mountedRef.current) return;
      setBusy(false);
      setErrorText(tr("ยกเลิกการเข้าสู่ระบบด้วย Google หรือหน้าต่างถูกปิดก่อนเสร็จสิ้น", "Google sign-in was cancelled or closed before completion"));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "unknown error";
      recordAuthDebugEvent("oauth_open_exception", msg);
      if (!mountedRef.current) return;
      setBusy(false);
      setErrorText(tr("ไม่สามารถเปิดหน้าต่างเข้าสู่ระบบ Google ได้", "Unable to open Google sign-in window"));
    }
  }

  if (viewMode === "landing") {
    return (
      <View style={[styles.landingRoot, { backgroundColor: ink.bgCreamLogin }]}>
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image
            source={require("../assets/figma/login-red-corner.png")}
            style={styles.waveRedCorner}
            resizeMode="cover"
          />
          <Image
            source={require("../assets/figma/login-lavender-wave.png")}
            style={styles.waveLavenderBottom}
            resizeMode="stretch"
          />
        </View>

        <View
          style={[
            styles.landingStage,
            {
              paddingTop: Math.max(16, insets.top + 8),
              paddingBottom: Math.max(32, insets.bottom + 20),
            },
          ]}
        >
          <View style={styles.langPillRow}>
            <View style={styles.langPill}>
              <Pressable
                style={[styles.langOpt, lang === "th" && { backgroundColor: theme.accent }]}
                onPress={() => void setLang("th")}
              >
                <Text style={[styles.langOptText, lang === "th" && { color: "#FFFFFF" }]}>TH</Text>
              </Pressable>
              <Pressable
                style={[styles.langOpt, lang === "en" && { backgroundColor: theme.accent }]}
                onPress={() => void setLang("en")}
              >
                <Text style={[styles.langOptText, lang === "en" && { color: "#FFFFFF" }]}>EN</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.landingHero}>
            <Image
              source={require("../assets/figma/login-cherry-illustration.png")}
              style={styles.heroCherries}
              resizeMode="contain"
            />
            <Pressable
              onLongPress={() => setDebugBannerEnabled(!debugOn)}
              delayLongPress={700}
              style={styles.wordmarkWrap}
            >
              <Text style={styles.wordmarkHero}>Sherlink</Text>
              <Image
                source={require("../assets/figma/login-wordmark-accent.png")}
                style={styles.wordmarkRays}
                resizeMode="contain"
              />
            </Pressable>
            <Text style={styles.landingSubtitle}>{t("brandSlogan")}</Text>
          </View>

          <View style={styles.landingBottom}>
            {errorText ? <Text style={styles.errorBanner}>{errorText}</Text> : null}

            <View style={styles.landingActions}>
              <Pressable
                style={[styles.redPillTall, busy && styles.disabledBtn]}
                disabled={busy}
                onPress={() => switchView("email")}
              >
                <Ionicons name="mail-outline" size={20} color="#FFFFFF" />
                <Text style={styles.redPillText}>{t("signInWithEmail")}</Text>
              </Pressable>

              <Pressable
                style={[styles.googlePillTall, busy && styles.disabledBtn]}
                disabled={busy}
                onPress={() => void handleGoogleLogin()}
              >
                {busy ? (
                  <ActivityIndicator color={ink.inkStrong} />
                ) : (
                  <>
                    <Image
                      source={require("../assets/figma/google-logo.png")}
                      style={styles.googleIcon}
                      resizeMode="contain"
                    />
                    <Text style={styles.googlePillText}>{t("continueWithGoogle")}</Text>
                  </>
                )}
              </Pressable>
            </View>

            <View style={styles.footerRow}>
              <Text style={styles.footerHint}>{t("noAccountYet")}</Text>
              <Pressable onPress={() => switchView("signup")}>
                <Text style={styles.footerLink}>{t("signUp")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.formRoot}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.formScroll,
          {
            paddingTop: Math.max(16, insets.top + 8),
            paddingBottom: Math.max(32, insets.bottom + 16),
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.topbar}>
          <Pressable
            style={styles.backBtn}
            hitSlop={10}
            onPress={() => switchView(viewMode === "forgot" ? "email" : "landing")}
          >
            <Ionicons name="chevron-back" size={20} color={ink.inkPrimary} />
            <Text style={styles.backText}>{t("back")}</Text>
          </Pressable>
        </View>

        <View style={styles.subhead}>
          <Image
            source={require("../assets/figma/cherry-selected.png")}
            style={styles.smCherry}
            resizeMode="contain"
          />
          <Text style={styles.smWordmark}>Sherlink</Text>
          <Text style={styles.formTitle}>
            {viewMode === "signup"
              ? t("signUp")
              : viewMode === "forgot"
                ? tr("ลืมรหัสผ่าน?", "Forgot password?")
                : t("signInWithEmail")}
          </Text>
          <Text style={styles.formSub}>
            {viewMode === "signup"
              ? tr("สร้างบัญชีเพื่อเริ่มบันทึกลิงก์และแชร์กับเพื่อน", "Create an account to save and share links.")
              : viewMode === "forgot"
                ? tr("กรอกอีเมลที่ใช้สมัคร ระบบจะส่งลิงก์ตั้งรหัสผ่านใหม่ให้คุณ", "Enter your email and we'll send a password reset link.")
                : tr("กรอกอีเมลและรหัสผ่านของคุณเพื่อใช้งานต่อ", "Enter your email and password to continue.")}
          </Text>
        </View>

        {errorText ? <Text style={styles.errorBanner}>{errorText}</Text> : null}
        {infoText ? <Text style={styles.infoBanner}>{infoText}</Text> : null}

        {viewMode === "signup" ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{tr("ชื่อเล่น", "Nickname")}</Text>
            <TextInput
              style={styles.inputSoft}
              placeholder={tr("เช่น มิน, แพรว", "e.g. Alex, Sam")}
              placeholderTextColor={ink.inkSecondary}
              value={displayName}
              onChangeText={setDisplayName}
              autoCapitalize="words"
            />
          </View>
        ) : null}

        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>{tr("อีเมล", "Email")}</Text>
          <TextInput
            style={styles.inputSoft}
            placeholder="name@email.com"
            placeholderTextColor={ink.inkSecondary}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            value={email}
            onChangeText={setEmail}
          />
        </View>

        {viewMode !== "forgot" ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{tr("รหัสผ่าน", "Password")}</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                style={styles.passwordInput}
                placeholder={viewMode === "signup" ? tr("อย่างน้อย 8 ตัวอักษร", "At least 8 characters") : "••••••••"}
                placeholderTextColor={ink.inkSecondary}
                secureTextEntry={!showPw}
                value={password}
                onChangeText={setPassword}
              />
              <Pressable hitSlop={8} onPress={() => setShowPw((v) => !v)}>
                <Text style={styles.pwToggleText}>{showPw ? tr("ซ่อน", "Hide") : tr("แสดง", "Show")}</Text>
              </Pressable>
            </View>
            {viewMode === "email" ? (
              <View style={styles.forgotWrap}>
                <Pressable onPress={() => switchView("forgot")}>
                  <Text style={styles.forgotLink}>{tr("ลืมรหัสผ่าน?", "Forgot password?")}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : null}

        {viewMode === "signup" ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{tr("ยืนยันรหัสผ่าน", "Confirm password")}</Text>
            <View style={styles.passwordWrap}>
              <TextInput
                style={styles.passwordInput}
                placeholder={tr("กรอกรหัสผ่านอีกครั้ง", "Re-enter password")}
                placeholderTextColor={ink.inkSecondary}
                secureTextEntry={!showPw}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
            </View>
          </View>
        ) : null}

        <Pressable
          style={[styles.redPillTall, styles.formSubmitBtn, busy && styles.disabledBtn]}
          disabled={busy}
          onPress={() => void handleSubmit()}
        >
          {busy ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.redPillText}>
              {viewMode === "signup"
                ? tr("สร้างบัญชี", "Create account")
                : viewMode === "forgot"
                  ? tr("ส่งลิงก์รีเซ็ตรหัสผ่าน", "Send reset link")
                  : t("signIn")}
            </Text>
          )}
        </Pressable>

        <View style={styles.footerRow}>
          {viewMode === "email" ? (
            <>
              <Text style={styles.footerHint}>{t("noAccountYet")}</Text>
              <Pressable onPress={() => switchView("signup")}>
                <Text style={styles.footerLink}>{t("signUp")}</Text>
              </Pressable>
            </>
          ) : viewMode === "signup" ? (
            <>
              <Text style={styles.footerHint}>{tr("มีบัญชีอยู่แล้ว?", "Already have an account?")}</Text>
              <Pressable onPress={() => switchView("email")}>
                <Text style={styles.footerLink}>{t("signIn")}</Text>
              </Pressable>
            </>
          ) : (
            <Pressable onPress={() => switchView("email")}>
              <Text style={styles.footerLink}>{tr("กลับไปหน้าเข้าสู่ระบบ", "Back to Sign In")}</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (ink: AppInkPalette, theme: AppTheme, isDark: boolean) =>
  StyleSheet.create({
    landingRoot: {
      flex: 1,
      backgroundColor: ink.bgCreamLogin,
      position: "relative",
    },
    waveRedCorner: {
      position: "absolute",
      top: 0,
      right: 0,
      width: 221,
      height: 152,
      zIndex: 0,
    },
    waveLavenderBottom: {
      position: "absolute",
      left: 0,
      right: 0,
      bottom: 0,
      width: "100%",
      height: 147,
      opacity: isDark ? 0.24 : 1,
      zIndex: 0,
    },
    landingStage: {
      flex: 1,
      zIndex: 1,
      paddingHorizontal: 24,
      justifyContent: "space-between",
    },
    landingHero: {
      alignItems: "center",
      marginTop: 22,
      gap: 10,
    },
    heroCherries: {
      width: 205,
      height: 168,
    },
    wordmarkWrap: {
      position: "relative",
      alignItems: "center",
      justifyContent: "center",
    },
    wordmarkHero: {
      fontSize: 54,
      fontWeight: "800",
      letterSpacing: -2,
      color: ink.inkNavy,
      lineHeight: 60,
    },
    wordmarkRays: {
      position: "absolute",
      top: -10,
      right: -30,
      width: 28,
      height: 32,
    },
    landingSubtitle: {
      fontSize: 14.5,
      fontWeight: "500",
      color: ink.inkNavy,
      textAlign: "center",
    },
    landingBottom: {
      width: "100%",
      gap: 12,
    },
    landingActions: {
      gap: 12,
    },
    redPillTall: {
      height: 54,
      borderRadius: 999,
      backgroundColor: isDark ? theme.accentStrong : "#B80E23",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      shadowColor: "#B80E23",
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.22,
      shadowRadius: 16,
      elevation: 6,
    },
    redPillText: {
      color: "#FFFFFF",
      fontSize: 15.5,
      fontWeight: "700",
    },
    googlePillTall: {
      height: 54,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1.5,
      borderColor: isDark ? ink.borderCard : "#E5D8C8",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    googleIcon: {
      width: 20,
      height: 20,
    },
    googlePillText: {
      color: ink.inkStrong,
      fontSize: 15.5,
      fontWeight: "600",
    },
    disabledBtn: {
      opacity: 0.7,
    },
    footerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      marginTop: 10,
    },
    footerHint: {
      fontSize: 14,
      color: ink.inkSecondary,
    },
    footerLink: {
      fontSize: 14,
      fontWeight: "700",
      color: isDark ? theme.accentText : "#B80E23",
    },
    formRoot: {
      flex: 1,
      backgroundColor: ink.bgApp,
    },
    formScroll: {
      flexGrow: 1,
      paddingHorizontal: 24,
    },
    topbar: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: 14,
    },
    backBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      paddingVertical: 6,
      paddingRight: 10,
    },
    backText: {
      fontSize: 15,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    subhead: {
      alignItems: "center",
      marginBottom: 22,
      gap: 4,
    },
    smCherry: {
      width: 28,
      height: 28,
      marginBottom: 2,
    },
    smWordmark: {
      fontSize: 30,
      fontWeight: "800",
      letterSpacing: -1,
      color: isDark ? theme.accent : "#C8102E",
    },
    formTitle: {
      fontSize: 22,
      fontWeight: "800",
      color: ink.inkPrimary,
      marginTop: 6,
    },
    formSub: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      textAlign: "center",
      lineHeight: 20,
    },
    fieldGroup: {
      marginBottom: 14,
    },
    fieldLabel: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkPrimary,
      marginBottom: 6,
    },
    inputSoft: {
      height: 48,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 15,
      color: ink.inkStrong,
    },
    passwordWrap: {
      height: 48,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    passwordInput: {
      flex: 1,
      height: 46,
      fontSize: 15,
      color: ink.inkStrong,
    },
    pwToggleText: {
      fontSize: 13,
      fontWeight: "700",
      color: isDark ? theme.accentText : "#B80E23",
      paddingLeft: 10,
    },
    forgotWrap: {
      alignItems: "flex-end",
      marginTop: 8,
    },
    forgotLink: {
      fontSize: 13,
      fontWeight: "600",
      color: isDark ? theme.accentText : "#B80E23",
    },
    errorBanner: {
      backgroundColor: ink.dangerBg,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      color: ink.dangerText,
      borderRadius: 12,
      padding: 10,
      fontSize: 13,
      fontWeight: "600",
      marginBottom: 12,
      textAlign: "center",
    },
    infoBanner: {
      backgroundColor: ink.successBg,
      borderWidth: 1,
      borderColor: isDark ? "#22543D" : "#BBF7D0",
      color: ink.successText,
      borderRadius: 12,
      padding: 10,
      fontSize: 13,
      fontWeight: "600",
      marginBottom: 12,
      textAlign: "center",
      lineHeight: 19,
    },
    formSubmitBtn: {
      marginTop: 6,
    },
    langPillRow: {
      alignSelf: "flex-end",
      marginBottom: 8,
    },
    langPill: {
      flexDirection: "row",
      alignItems: "center",
      padding: 3,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      gap: 2,
    },
    langOpt: {
      minWidth: 38,
      minHeight: 30,
      paddingHorizontal: 10,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    langOptText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.inkSecondary,
    },
  });
