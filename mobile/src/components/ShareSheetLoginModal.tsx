import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Image,
  Keyboard,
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
import {
  completeOAuthWithTokens,
  exchangeOAuthCode,
  isOAuthExchangeInFlight,
  loginWithPassword,
  prepareGoogleOAuthUrl,
  previewLinkUrl,
  saveLinkItem,
  sendPasswordResetEmail,
} from "../api";
import type { AppInkPalette, AppTheme } from "../figmaTheme";
import { parseOAuthCallbackUrl } from "../shareIntent";
import { loadSession, recordAuthDebugEvent } from "../storage";
import { useAppColors } from "../useAppColors";

export type ShareSheetLoginStep = "login" | "success" | "forgot" | "forgot_sent";

interface ShareSheetLoginModalProps {
  sharedUrl: string;
  sharedTitle?: string;
  initialError?: string;
  onClose: () => void;
  onOpenApp: () => void;
  onReturnToSourceApp: () => void;
}

function extractDisplayDomain(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.hostname.replace(/^www\./i, "") || rawUrl;
  } catch {
    return rawUrl || "ลิงก์ที่แชร์";
  }
}

export function ShareSheetLoginModal({
  sharedUrl,
  sharedTitle,
  initialError,
  onClose,
  onOpenApp,
  onReturnToSourceApp,
}: ShareSheetLoginModalProps) {
  const insets = useSafeAreaInsets();
  const { ink, theme, isDark } = useAppColors();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);
  const mountedRef = useRef(true);

  const [step, setStep] = useState<ShareSheetLoginStep>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [forgotEmail, setForgotEmail] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<"email" | "password" | "forgot" | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [errorTitle, setErrorTitle] = useState("");
  const [errorBody, setErrorBody] = useState("");
  const [fieldError, setFieldError] = useState<{ email?: boolean; password?: boolean; forgot?: boolean }>({});

  const [savedThumbUrl, setSavedThumbUrl] = useState<string | null>(null);
  const [savedTitle, setSavedTitle] = useState<string>(sharedTitle?.trim() || "");

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (initialError) {
      setErrorTitle("เข้าสู่ระบบไม่สำเร็จ");
      setErrorBody(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    const showEvent = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const subShow = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const subHide = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  const displayDomain = useMemo(() => extractDisplayDomain(sharedUrl), [sharedUrl]);
  const displayTitle = savedTitle || sharedTitle?.trim() || displayDomain;
  const platformInitial = useMemo(
    () => (displayDomain.slice(0, 1) || "L").toUpperCase(),
    [displayDomain],
  );

  async function saveSharedLinkAfterAuth() {
    const cleanUrl = sharedUrl.trim();
    if (!cleanUrl) return;
    let previewThumb: string | null = null;
    let previewTitle = sharedTitle?.trim() || "";
    let previewPlatform: string | undefined;
    let previewEmbedUrl: string | null | undefined;
    let previewEmbedType: string | null | undefined;
    let previewMediaItems: string[] | undefined;

    try {
      const prevRes = await previewLinkUrl(cleanUrl);
      if (prevRes.ok && prevRes.data) {
        previewThumb = prevRes.data.image_url || prevRes.data.media_items?.[0] || null;
        if (!previewTitle && prevRes.data.title) {
          previewTitle = prevRes.data.title;
        }
        previewPlatform = prevRes.data.platform || undefined;
        previewEmbedUrl = prevRes.data.embed_url;
        previewEmbedType = prevRes.data.embed_type;
        previewMediaItems = prevRes.data.media_items;
      }
    } catch {
      // Preview is best-effort; still save the link even if preview fails
    }

    const saveRes = await saveLinkItem({
      url: cleanUrl,
      title: previewTitle || undefined,
      platform: previewPlatform,
      image_url: previewThumb,
      thumbnail_url: previewThumb,
      media_items: previewMediaItems,
      embed_url: previewEmbedUrl,
      embed_type: previewEmbedType,
      status: "inbox",
    });

    if (!mountedRef.current) return;
    if (previewThumb) setSavedThumbUrl(previewThumb);
    if (previewTitle) setSavedTitle(previewTitle);

    if (!saveRes.ok) {
      setErrorTitle("บันทึกลิงก์ไม่สำเร็จ");
      setErrorBody(saveRes.error || "กรุณาลองใหม่อีกครั้ง");
      return;
    }

    setStep("success");
  }

  async function handleEmailSignIn() {
    if (busy || googleBusy) return;
    Keyboard.dismiss();

    const cleanEmail = email.trim();
    const missingEmail = !cleanEmail;
    const missingPassword = !password;

    if (missingEmail || missingPassword) {
      setFieldError({ email: missingEmail, password: missingPassword });
      setErrorTitle("ข้อมูลเข้าสู่ระบบไม่ครบถ้วน");
      setErrorBody("กรุณากรอกอีเมลและรหัสผ่านให้ครบถ้วน\nก่อนดำเนินการต่อ");
      return;
    }

    setFieldError({});
    setErrorTitle("");
    setErrorBody("");
    setBusy(true);

    const res = await loginWithPassword(cleanEmail, password);
    if (!mountedRef.current) return;

    if (!res.ok) {
      setBusy(false);
      setFieldError({ email: true, password: true });
      setErrorTitle("เข้าสู่ระบบไม่สำเร็จ");
      setErrorBody(res.error || "อีเมลหรือรหัสผ่านไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง");
      return;
    }

    await saveSharedLinkAfterAuth();
    if (!mountedRef.current) return;
    setBusy(false);
  }

  async function handleGoogleSignIn() {
    if (busy || googleBusy) return;
    Keyboard.dismiss();
    setFieldError({});
    setErrorTitle("");
    setErrorBody("");
    setGoogleBusy(true);

    try {
      const redirectUri = Linking.createURL("auth-callback");
      const authUrl = await prepareGoogleOAuthUrl(redirectUri);
      recordAuthDebugEvent("share_oauth_start", redirectUri);
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);
      if (!mountedRef.current) return;

      if (result.type === "success" && result.url) {
        const parsed = parseOAuthCallbackUrl(result.url);
        if (parsed.error || parsed.errorDescription) {
          setGoogleBusy(false);
          setErrorTitle("เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
          setErrorBody(parsed.errorDescription || parsed.error);
          return;
        }
        if (parsed.accessToken) {
          const res = await completeOAuthWithTokens(parsed.accessToken, parsed.refreshToken);
          if (!mountedRef.current) return;
          if (res.ok) {
            await saveSharedLinkAfterAuth();
            if (mountedRef.current) setGoogleBusy(false);
            return;
          }
          setGoogleBusy(false);
          setErrorTitle("เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
          setErrorBody(res.error || "บันทึกเซสชัน Google ไม่สำเร็จ");
          return;
        }
        if (parsed.code) {
          const res = await exchangeOAuthCode(parsed.code);
          if (!mountedRef.current) return;
          if (res.ok) {
            await saveSharedLinkAfterAuth();
            if (mountedRef.current) setGoogleBusy(false);
            return;
          }
          setGoogleBusy(false);
          setErrorTitle("เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
          setErrorBody(res.error || "แลกรหัสเข้าสู่ระบบ Google ไม่สำเร็จ (PKCE)");
          return;
        }
      }

      for (let i = 0; i < 16; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        if (!mountedRef.current) return;
        const existing = await loadSession().catch(() => null);
        if (!mountedRef.current) return;
        if (existing?.access_token) {
          await saveSharedLinkAfterAuth();
          if (mountedRef.current) setGoogleBusy(false);
          return;
        }
        if (!isOAuthExchangeInFlight() && i >= 1) break;
      }

      if (!mountedRef.current) return;
      setGoogleBusy(false);
      setErrorTitle("เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
      setErrorBody("ยกเลิกการเข้าสู่ระบบหรือหน้าต่างถูกปิดก่อนเสร็จสิ้น");
    } catch {
      if (!mountedRef.current) return;
      setGoogleBusy(false);
      setErrorTitle("เข้าสู่ระบบด้วย Google ไม่สำเร็จ");
      setErrorBody("ไม่สามารถเปิดหน้าต่างเข้าสู่ระบบ Google ได้");
    }
  }

  async function handleRequestPasswordReset() {
    if (busy) return;
    Keyboard.dismiss();
    const targetEmail = forgotEmail.trim();
    if (!targetEmail) {
      setFieldError({ forgot: true });
      setErrorTitle("กรุณากรอกอีเมล");
      setErrorBody("กรอกอีเมลที่ใช้ลงทะเบียนเพื่อรับลิงก์สำหรับตั้งรหัสผ่านใหม่");
      return;
    }

    setFieldError({});
    setErrorTitle("");
    setErrorBody("");
    setBusy(true);
    const res = await sendPasswordResetEmail(targetEmail);
    if (!mountedRef.current) return;
    setBusy(false);

    if (!res.ok) {
      setFieldError({ forgot: true });
      setErrorTitle("ส่งลิงก์ตั้งรหัสผ่านไม่สำเร็จ");
      setErrorBody(res.error || "ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านได้");
      return;
    }

    setStep("forgot_sent");
  }

  function renderLinkPreviewCard() {
    return (
      <View style={styles.linkCard}>
        <View style={styles.linkThumbWrap}>
          {savedThumbUrl ? (
            <Image source={{ uri: savedThumbUrl }} style={styles.linkThumbImg} resizeMode="cover" />
          ) : (
            <Text style={styles.linkThumbInitial}>{platformInitial}</Text>
          )}
        </View>
        <View style={styles.linkTextWrap}>
          <Text style={styles.linkTitle} numberOfLines={1}>
            {displayTitle}
          </Text>
          <Text style={styles.linkMeta} numberOfLines={1}>
            {displayDomain} · ลิงก์ที่แชร์
          </Text>
        </View>
      </View>
    );
  }

  function renderErrorBanner() {
    if (!errorTitle && !errorBody) return null;
    return (
      <View style={styles.errorBanner}>
        {errorTitle ? <Text style={styles.errorBannerTitle}>{errorTitle}</Text> : null}
        {errorBody ? <Text style={styles.errorBannerBody}>{errorBody}</Text> : null}
      </View>
    );
  }

  const anyBusy = busy || googleBusy;

  return (
    <View style={styles.root}>
      {/* Dimmed backdrop matching SS1-SS7 */}
      <Pressable style={styles.backdropArea} onPress={anyBusy ? undefined : onClose}>
        <View style={[styles.backdropHeader, { paddingTop: Math.max(16, insets.top + 8) }]}>
          <Text style={styles.backdropHeaderText}>โพสต์ที่กำลังแชร์</Text>
          <View style={styles.backdropMockCard}>
            <Text style={styles.backdropMockTitle} numberOfLines={1}>
              {displayTitle}
            </Text>
            <Text style={styles.backdropMockSub} numberOfLines={1}>
              {displayDomain}
            </Text>
          </View>
        </View>
      </Pressable>

      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.sheetOuter}
      >
        <View style={[styles.sheetCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
          <View style={styles.dragHandle} />

          {step === "login" && (
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {/* Header */}
              <View style={styles.headerRow}>
                <Text style={styles.headerTitle}>เข้าสู่ระบบ Sherlink</Text>
                <Pressable hitSlop={10} onPress={anyBusy ? undefined : onClose} style={styles.closeBtn}>
                  <Ionicons name="close" size={22} color={ink.inkSubtle} />
                </Pressable>
              </View>
              <Text style={styles.subtitle}>
                กรุณาเข้าสู่ระบบเพื่อบันทึกลิงก์ที่แชร์{"\n"}ลงในบัญชีของคุณ
              </Text>

              {/* SS3 Error Banner */}
              {renderErrorBanner()}

              {/* SS2 collapses preview card & Google login when keyboard is open */}
              {!keyboardVisible && (
                <>
                  {renderLinkPreviewCard()}

                  <Pressable
                    style={[styles.googleBtn, anyBusy && styles.disabledBtn]}
                    disabled={anyBusy}
                    onPress={() => void handleGoogleSignIn()}
                  >
                    <Image
                      source={require("../../assets/figma/google-logo.png")}
                      style={styles.googleLogo}
                      resizeMode="contain"
                    />
                    <Text style={styles.googleBtnText}>
                      {googleBusy ? "กำลังเชื่อมต่อ Google..." : "ดำเนินการต่อด้วย Google"}
                    </Text>
                  </Pressable>

                  <View style={styles.dividerRow}>
                    <View style={styles.dividerLine} />
                    <Text style={styles.dividerText}>หรือเข้าสู่ระบบด้วยอีเมล</Text>
                    <View style={styles.dividerLine} />
                  </View>
                </>
              )}

              {/* Email Field */}
              <Text style={styles.fieldLabel}>อีเมล</Text>
              <TextInput
                style={[
                  styles.input,
                  (focusedField === "email" || fieldError.email) && styles.inputHighlighted,
                ]}
                placeholder="name@example.com"
                placeholderTextColor={ink.inkSecondary}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!anyBusy}
                value={email}
                onFocus={() => setFocusedField("email")}
                onBlur={() => setFocusedField((f) => (f === "email" ? null : f))}
                onChangeText={(next) => {
                  setEmail(next);
                  if (fieldError.email) setFieldError((prev) => ({ ...prev, email: false }));
                }}
              />

              {/* Password Field */}
              <Text style={styles.fieldLabel}>รหัสผ่าน</Text>
              <View
                style={[
                  styles.passwordWrap,
                  (focusedField === "password" || fieldError.password) && styles.inputHighlighted,
                ]}
              >
                <TextInput
                  style={styles.passwordInput}
                  placeholder="กรอกรหัสผ่าน"
                  placeholderTextColor={ink.inkSecondary}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!anyBusy}
                  value={password}
                  onFocus={() => setFocusedField("password")}
                  onBlur={() => setFocusedField((f) => (f === "password" ? null : f))}
                  onChangeText={(next) => {
                    setPassword(next);
                    if (fieldError.password) setFieldError((prev) => ({ ...prev, password: false }));
                  }}
                />
                <Pressable
                  hitSlop={10}
                  onPress={() => setShowPassword((prev) => !prev)}
                  style={styles.eyeBtn}
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={20}
                    color={ink.inkSubtle}
                  />
                </Pressable>
              </View>

              <View style={styles.forgotRow}>
                <Pressable
                  hitSlop={8}
                  disabled={anyBusy}
                  onPress={() => {
                    setErrorTitle("");
                    setErrorBody("");
                    setFieldError({});
                    setForgotEmail(email.trim());
                    setStep("forgot");
                  }}
                >
                  <Text style={styles.forgotText}>ลืมรหัสผ่าน</Text>
                </Pressable>
              </View>

              {/* SS1/SS4 Primary CTA */}
              <Pressable
                style={[styles.primaryPillBtn, anyBusy && styles.primaryPillBtnBusy]}
                disabled={anyBusy}
                onPress={() => void handleEmailSignIn()}
              >
                <Text style={styles.primaryPillBtnText}>
                  {busy ? "กำลังเข้าสู่ระบบและบันทึกลิงก์..." : "เข้าสู่ระบบและบันทึกลิงก์"}
                </Text>
              </Pressable>

              {!keyboardVisible && (
                <Text style={styles.footerCaption}>ระบบจะบันทึกลิงก์เมื่อเข้าสู่ระบบสำเร็จ</Text>
              )}
            </ScrollView>
          )}

          {step === "success" && (
            <View style={styles.centeredStepWrap}>
              <View style={styles.successCircle}>
                <Ionicons name="checkmark" size={26} color={ink.successText} />
              </View>
              <Text style={styles.centeredTitle}>บันทึกลิงก์สำเร็จ</Text>
              <Text style={styles.centeredSubtitle}>
                คุณสามารถเปิดดูลิงก์ได้จากบัญชี Sherlink
              </Text>

              <View style={styles.fullWidthBlock}>{renderLinkPreviewCard()}</View>

              <Pressable style={[styles.primaryPillBtn, styles.fullWidthBtn]} onPress={onOpenApp}>
                <Text style={styles.primaryPillBtnText}>เปิด Sherlink</Text>
              </Pressable>

              <Pressable
                style={[styles.secondaryPillBtn, styles.fullWidthBtn]}
                onPress={onReturnToSourceApp}
              >
                <Text style={styles.secondaryPillBtnText}>กลับไปยังแอปต้นทาง</Text>
              </Pressable>
            </View>
          )}

          {step === "forgot" && (
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.headerRow}>
                <Text style={styles.headerTitle}>ตั้งรหัสผ่านใหม่</Text>
                <Pressable hitSlop={10} onPress={busy ? undefined : onClose} style={styles.closeBtn}>
                  <Ionicons name="close" size={22} color={ink.inkSubtle} />
                </Pressable>
              </View>
              <Text style={styles.subtitle}>
                กรอกอีเมลที่ใช้ลงทะเบียน{"\n"}เพื่อรับลิงก์สำหรับตั้งรหัสผ่านใหม่
              </Text>

              {renderErrorBanner()}

              <Text style={styles.fieldLabel}>อีเมล</Text>
              <TextInput
                style={[
                  styles.input,
                  (focusedField === "forgot" || fieldError.forgot) && styles.inputHighlighted,
                ]}
                placeholder="name@example.com"
                placeholderTextColor={ink.inkSecondary}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                value={forgotEmail}
                onFocus={() => setFocusedField("forgot")}
                onBlur={() => setFocusedField((f) => (f === "forgot" ? null : f))}
                onChangeText={(next) => {
                  setForgotEmail(next);
                  if (fieldError.forgot) setFieldError({});
                }}
              />

              <Pressable
                style={[styles.primaryPillBtn, styles.forgotSubmitBtn, busy && styles.primaryPillBtnBusy]}
                disabled={busy}
                onPress={() => void handleRequestPasswordReset()}
              >
                <Text style={styles.primaryPillBtnText}>
                  {busy ? "กำลังส่งลิงก์..." : "ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่"}
                </Text>
              </Pressable>

              <Pressable
                style={styles.secondaryPillBtn}
                disabled={busy}
                onPress={() => {
                  setErrorTitle("");
                  setErrorBody("");
                  setFieldError({});
                  setStep("login");
                }}
              >
                <Text style={styles.secondaryPillBtnText}>กลับสู่หน้าเข้าสู่ระบบ</Text>
              </Pressable>
            </ScrollView>
          )}

          {step === "forgot_sent" && (
            <View style={styles.centeredStepWrap}>
              <View style={styles.mailIconWrap}>
                <Ionicons name="paper-plane-outline" size={32} color={ink.inkStrong} />
              </View>
              <Text style={styles.centeredTitle}>ส่งลิงก์ตั้งรหัสผ่านแล้ว</Text>
              <Text style={styles.centeredSubtitle}>
                กรุณาตรวจสอบอีเมลและตั้งรหัสผ่านใหม่{"\n"}จากนั้นกลับมาเข้าสู่ระบบเพื่อบันทึกลิงก์
              </Text>
              <Text style={styles.sentEmailText}>{forgotEmail.trim()}</Text>

              <Pressable
                style={[styles.primaryPillBtn, styles.fullWidthBtn]}
                onPress={() => {
                  setEmail(forgotEmail.trim());
                  setErrorTitle("");
                  setErrorBody("");
                  setFieldError({});
                  setStep("login");
                }}
              >
                <Text style={styles.primaryPillBtnText}>กลับสู่หน้าเข้าสู่ระบบ</Text>
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const createStyles = (ink: AppInkPalette, theme: AppTheme, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.72)" : "rgba(31, 36, 48, 0.56)",
      justifyContent: "flex-end",
    },
    backdropArea: {
      flex: 1,
      paddingHorizontal: 18,
    },
    backdropHeader: {
      gap: 12,
    },
    backdropHeaderText: {
      color: "#FFFFFF",
      fontSize: 16,
      fontWeight: "700",
      opacity: 0.78,
    },
    backdropMockCard: {
      backgroundColor: "rgba(255,255,255,0.16)",
      borderRadius: 14,
      padding: 14,
      gap: 4,
    },
    backdropMockTitle: {
      color: "#FFFFFF",
      fontSize: 15,
      fontWeight: "700",
      opacity: 0.88,
    },
    backdropMockSub: {
      color: "#FFFFFF",
      fontSize: 12,
      opacity: 0.65,
    },
    sheetOuter: {
      width: "100%",
    },
    sheetCard: {
      backgroundColor: ink.bgApp,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      maxHeight: "92%",
      shadowColor: "#000000",
      shadowOpacity: 0.16,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: -4 },
      elevation: 14,
    },
    dragHandle: {
      alignSelf: "center",
      width: 38,
      height: 4,
      borderRadius: 2,
      backgroundColor: ink.borderCard,
      marginBottom: 14,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    headerTitle: {
      fontSize: 21,
      fontWeight: "800",
      color: ink.inkStrong,
    },
    closeBtn: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
    },
    subtitle: {
      marginTop: 6,
      marginBottom: 14,
      fontSize: 13.5,
      lineHeight: 20,
      color: ink.inkSecondary,
    },
    errorBanner: {
      backgroundColor: theme.soft,
      borderWidth: 1,
      borderColor: theme.softBorder,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      marginBottom: 14,
      gap: 4,
    },
    errorBannerTitle: {
      fontSize: 13.5,
      fontWeight: "700",
      color: theme.accentText,
    },
    errorBannerBody: {
      fontSize: 12.5,
      lineHeight: 18,
      color: ink.inkSecondary,
    },
    linkCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: ink.bgMuted,
      borderRadius: 14,
      padding: 10,
      marginBottom: 14,
      gap: 12,
    },
    linkThumbWrap: {
      width: 44,
      height: 44,
      borderRadius: 10,
      backgroundColor: ink.bgThumb,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    linkThumbImg: {
      width: "100%",
      height: "100%",
    },
    linkThumbInitial: {
      fontSize: 18,
      fontWeight: "700",
      color: ink.inkSecondary,
    },
    linkTextWrap: {
      flex: 1,
      gap: 2,
    },
    linkTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    linkMeta: {
      fontSize: 12,
      color: ink.inkSubtle,
    },
    googleBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      height: 46,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      gap: 10,
    },
    googleLogo: {
      width: 18,
      height: 18,
    },
    googleBtnText: {
      fontSize: 15,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    disabledBtn: {
      opacity: 0.55,
    },
    dividerRow: {
      flexDirection: "row",
      alignItems: "center",
      marginVertical: 14,
      gap: 10,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: ink.borderLight,
    },
    dividerText: {
      fontSize: 12,
      color: ink.inkSubtle,
    },
    fieldLabel: {
      fontSize: 13.5,
      fontWeight: "600",
      color: ink.inkStrong,
      marginBottom: 6,
    },
    input: {
      height: 46,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderLight,
      backgroundColor: ink.bgInput,
      paddingHorizontal: 14,
      fontSize: 15,
      color: ink.inkStrong,
      marginBottom: 12,
    },
    passwordWrap: {
      flexDirection: "row",
      alignItems: "center",
      height: 46,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderLight,
      backgroundColor: ink.bgInput,
      paddingLeft: 14,
      paddingRight: 10,
    },
    passwordInput: {
      flex: 1,
      height: "100%",
      fontSize: 15,
      color: ink.inkStrong,
    },
    eyeBtn: {
      padding: 4,
    },
    inputHighlighted: {
      borderColor: theme.accent,
      borderWidth: 1.4,
    },
    forgotRow: {
      alignItems: "flex-end",
      marginTop: 8,
      marginBottom: 16,
    },
    forgotText: {
      fontSize: 13,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
    primaryPillBtn: {
      height: 48,
      borderRadius: 999,
      backgroundColor: theme.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    primaryPillBtnBusy: {
      opacity: 0.55,
    },
    primaryPillBtnText: {
      fontSize: 15.5,
      fontWeight: "700",
      color: "#FFFFFF",
    },
    secondaryPillBtn: {
      height: 46,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 10,
    },
    secondaryPillBtnText: {
      fontSize: 15,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    footerCaption: {
      marginTop: 10,
      textAlign: "center",
      fontSize: 11.5,
      color: ink.inkSubtle,
    },
    forgotSubmitBtn: {
      marginTop: 8,
    },
    centeredStepWrap: {
      alignItems: "center",
      paddingTop: 10,
      paddingBottom: 6,
    },
    successCircle: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: ink.successBg,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 14,
    },
    mailIconWrap: {
      marginBottom: 14,
    },
    centeredTitle: {
      fontSize: 20,
      fontWeight: "800",
      color: ink.inkStrong,
      textAlign: "center",
    },
    centeredSubtitle: {
      marginTop: 8,
      marginBottom: 16,
      fontSize: 13.5,
      lineHeight: 20,
      color: ink.inkSecondary,
      textAlign: "center",
    },
    sentEmailText: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
      marginBottom: 20,
    },
    fullWidthBlock: {
      width: "100%",
    },
    fullWidthBtn: {
      width: "100%",
    },
  });
