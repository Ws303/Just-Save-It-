import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  acceptFolderInvite,
  fetchWorkspace,
  previewFolderInvite,
  resolveFolderCoverUrl,
  type FolderInvitePreview,
} from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { useI18n } from "../../src/useI18n";
import { getPendingInviteToken, setPendingInviteToken } from "../../src/shareIntent";
import { loadSession } from "../../src/storage";

export default function InviteLandingRouteScreen() {
  const { token: rawTokenParam } = useLocalSearchParams<{ token?: string | string[] }>();
  const token = useMemo(() => {
    const first = Array.isArray(rawTokenParam) ? rawTokenParam[0] : rawTokenParam || "";
    return String(first || "").trim();
  }, [rawTokenParam]);

  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { ink, theme, isDark } = useAppColors();
  const { lang, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [loading, setLoading] = useState(true);
  const [joining, setJoining] = useState(false);
  const [hasSession, setHasSession] = useState(false);
  const [preview, setPreview] = useState<FolderInvitePreview | null>(null);
  const [errorText, setErrorText] = useState("");
  const joinLockRef = useRef(false);
  const previewSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadInvite = useCallback(async () => {
    const seq = (previewSeqRef.current += 1);
    setPreview(null);
    if (!token) {
      setLoading(false);
      setErrorText(tr("ลิงก์คำเชิญไม่ถูกต้อง", "Invalid invite link"));
      return;
    }
    setLoading(true);
    setErrorText("");
    const [sess, res] = await Promise.all([
      loadSession().catch(() => null),
      previewFolderInvite(token),
    ]);
    if (!mountedRef.current || seq !== previewSeqRef.current) return;
    const isAuthed = Boolean(sess?.access_token);
    setHasSession(isAuthed);
    if (isAuthed && getPendingInviteToken() === token) {
      setPendingInviteToken("");
    }
    if (res.ok && res.data) {
      setPreview(res.data);
      setErrorText("");
    } else {
      setPreview(null);
      setErrorText(res.error || tr("ไม่พบลิงก์คำเชิญนี้หรือลิงก์หมดอายุแล้ว", "This invite link is invalid or has expired"));
    }
    setLoading(false);
  }, [token, tr]);

  useEffect(() => {
    void loadInvite();
  }, [loadInvite]);

  const isInvalid = Boolean((preview && preview.valid === false) || errorText);
  const invalidReasonText = useMemo(() => {
    if (errorText) return errorText;
    if (preview?.reason === "revoked") {
      return tr("ลิงก์คำเชิญนี้ถูกยกเลิกโดยเจ้าของโฟลเดอร์แล้ว", "This invite link was revoked by the folder owner");
    }
    if (preview?.reason === "expired") {
      return tr("ลิงก์คำเชิญนี้หมดอายุแล้ว", "This invite link has expired");
    }
    if (preview?.reason === "max_uses_reached") {
      return tr("ลิงก์คำเชิญนี้ถูกใช้งานครบตามจำนวนที่กำหนดแล้ว", "This invite link has reached its maximum uses");
    }
    return tr("ลิงก์คำเชิญไม่ถูกต้องหรือหมดอายุแล้ว", "Invite link is invalid or expired");
  }, [errorText, preview?.reason, tr]);

  const isEditor = preview?.role === "editor";
  const roleBadge = isEditor ? tr("ผู้แก้ไข (Editor)", "Editor") : tr("ผู้ดู (Viewer)", "Viewer");
  const coverUrl = resolveFolderCoverUrl(preview?.folder_cover_url || null);

  const expirySummary = useMemo(() => {
    if (!preview) return "";
    const parts: string[] = [];
    if (preview.never_expires || preview.expires_at === null) {
      parts.push(tr("ไม่มีวันหมดอายุ", "No expiration"));
    } else if (preview.expires_at) {
      const dt = new Date(preview.expires_at);
      if (!Number.isNaN(dt.getTime())) {
        const formatted = dt.toLocaleString(lang === "en" ? "en-US" : "th-TH", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
        parts.push(tr(`หมดอายุ ${formatted}`, `Expires ${formatted}`));
      }
    }
    if (preview.max_uses) {
      const left = Math.max(0, Number(preview.max_uses) - Number(preview.use_count || 0));
      parts.push(tr(`ใช้ได้อีก ${left}/${preview.max_uses} ครั้ง`, `${left}/${preview.max_uses} uses left`));
    }
    return parts.join(" · ");
  }, [lang, preview, tr]);

  async function handleJoin() {
    if (!token || isInvalid || joinLockRef.current) return;
    const sess = await loadSession().catch(() => null);
    if (!sess?.access_token) {
      setPendingInviteToken(token);
      router.replace({
        pathname: "/login",
        params: { inviteToken: token },
      });
      return;
    }

    joinLockRef.current = true;
    setJoining(true);
    try {
      const res = await acceptFolderInvite(token);
      if (!res.ok) {
        Alert.alert(
          tr("เข้าร่วมโฟลเดอร์ไม่สำเร็จ", "Failed to join folder"),
          res.error || tr("ลิงก์เชิญอาจหมดอายุหรือถูกยกเลิกแล้ว", "The invite link may have expired or been revoked"),
        );
        return;
      }
      await fetchWorkspace().catch(() => {});
      const joinedFolderId =
        (typeof res.data?.folder_id === "string" && res.data.folder_id.trim()) ||
        (typeof preview?.folder_id === "string" && preview.folder_id.trim()) ||
        "";
      if (joinedFolderId) {
        router.replace(`/folder/${encodeURIComponent(joinedFolderId)}`);
      } else {
        router.replace("/(tabs)/folders");
      }
    } finally {
      joinLockRef.current = false;
      setJoining(false);
    }
  }

  return (
    <View style={[styles.root, { paddingTop: Math.max(12, insets.top), paddingBottom: Math.max(20, insets.bottom + 12) }]}>
      <View style={styles.topbar}>
        <Pressable
          style={styles.backBtn}
          hitSlop={8}
          onPress={() => {
            if (getPendingInviteToken() === token) setPendingInviteToken("");
            router.replace(hasSession ? "/(tabs)/folders" : "/login");
          }}
        >
          <Ionicons name="chevron-back" size={22} color={ink.inkPrimary} />
        </Pressable>
        <Text style={styles.brandTitle}>Sherlink</Text>
        <View style={styles.rolePill}>
          <Ionicons name="folder-outline" size={13} color={ink.inkStrong} />
          <Text style={styles.rolePillText}>{roleBadge}</Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Text style={styles.heading}>{tr("คำเชิญเข้าโฟลเดอร์", "Folder invitation")}</Text>
        {loading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={styles.subText}>
              {tr("กำลังโหลดข้อมูลโฟลเดอร์ที่ได้รับเชิญ...", "Loading invited folder details...")}
            </Text>
          </View>
        ) : isInvalid ? (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle-outline" size={24} color={ink.dangerText} />
            <Text style={styles.errorText}>{invalidReasonText}</Text>
          </View>
        ) : (
          <>
            <Text style={styles.subText}>
              {tr(
                `${preview?.inviter_name || "เพื่อนของคุณ"} ชวนคุณเข้าร่วมโฟลเดอร์ "${preview?.folder_name || "โฟลเดอร์ที่แชร์"}"`,
                `${preview?.inviter_name || "Your friend"} invited you to join "${preview?.folder_name || "Shared folder"}"`,
              )}
            </Text>

            <View style={styles.folderCard}>
              <View style={styles.coverBox}>
                {coverUrl ? (
                  <Image source={{ uri: coverUrl }} style={styles.coverImg} resizeMode="cover" />
                ) : (
                  <Ionicons name="folder-outline" size={40} color={ink.inkSecondary} />
                )}
              </View>
              <View style={styles.folderBody}>
                <Text style={styles.folderName}>{preview?.folder_name || tr("โฟลเดอร์ที่แชร์", "Shared folder")}</Text>
                <Text style={styles.folderMeta}>
                  {tr(
                    `${Number(preview?.item_count || 0)} ลิงก์ · ${Number(preview?.member_count || 0)} สมาชิก`,
                    `${Number(preview?.item_count || 0)} links · ${Number(preview?.member_count || 0)} members`,
                  )}
                </Text>
                {expirySummary ? <Text style={styles.expiryMeta}>{expirySummary}</Text> : null}
              </View>
            </View>

            <View style={styles.permCard}>
              <Text style={styles.permTitle}>
                {tr(`สิทธิ์เมื่อเข้าร่วมโฟลเดอร์ (${roleBadge})`, `Folder permissions (${roleBadge})`)}
              </Text>
              <View style={styles.permRow}>
                <Ionicons name="checkmark-circle-outline" size={18} color={theme.accent} />
                <Text style={styles.permText}>
                  {tr("เปิดดูโพสต์และคำอธิบายที่เก็บไว้ในโฟลเดอร์", "View saved posts and descriptions in this folder")}
                </Text>
              </View>
              <View style={styles.permRow}>
                <Ionicons name="checkmark-circle-outline" size={18} color={theme.accent} />
                <Text style={styles.permText}>
                  {isEditor
                    ? tr("เพิ่ม ย้าย และจัดระเบียบลิงก์ร่วมกับเพื่อนได้", "Add, move, and organize links with others")
                    : tr("ติดตามอัปเดตลิงก์ใหม่ในโฟลเดอร์ได้ (อ่านอย่างเดียว)", "Follow new links in this folder (read-only)")}
                </Text>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          style={[styles.joinBtn, (loading || isInvalid || joining) && styles.joinBtnDisabled]}
          disabled={loading || isInvalid || joining}
          onPress={() => void handleJoin()}
        >
          {joining ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.joinBtnText}>
              {hasSession
                ? tr("เข้าร่วมโฟลเดอร์", "Join folder")
                : tr("เข้าสู่ระบบเพื่อเข้าร่วมโฟลเดอร์นี้", "Sign in to join this folder")}
            </Text>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function createStyles(ink: AppInkPalette, theme: AppTheme, _isDark: boolean) {
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: ink.bgApp,
      paddingHorizontal: 18,
    },
    topbar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 14,
      minHeight: 44,
    },
    backBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    brandTitle: {
      fontSize: 20,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    rolePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    rolePillText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    content: {
      gap: 14,
      paddingBottom: 24,
    },
    heading: {
      fontSize: 24,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    subText: {
      fontSize: 14,
      lineHeight: 20,
      color: ink.inkSecondary,
    },
    loadingCard: {
      backgroundColor: ink.bgCard,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: ink.borderCard,
      padding: 28,
      alignItems: "center",
      gap: 12,
    },
    errorCard: {
      backgroundColor: ink.dangerBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      padding: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    errorText: {
      flex: 1,
      fontSize: 13.5,
      fontWeight: "600",
      color: ink.dangerText,
      lineHeight: 19,
    },
    folderCard: {
      backgroundColor: ink.bgCard,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: ink.borderCard,
      overflow: "hidden",
    },
    coverBox: {
      height: 156,
      backgroundColor: ink.bgThumb,
      alignItems: "center",
      justifyContent: "center",
    },
    coverImg: {
      width: "100%",
      height: "100%",
    },
    folderBody: {
      padding: 14,
      gap: 4,
    },
    folderName: {
      fontSize: 19,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    folderMeta: {
      fontSize: 13,
      color: ink.inkSecondary,
    },
    expiryMeta: {
      fontSize: 12,
      color: ink.inkSubtle,
      marginTop: 2,
    },
    permCard: {
      backgroundColor: ink.bgMuted,
      borderRadius: 14,
      padding: 14,
      gap: 10,
    },
    permTitle: {
      fontSize: 14.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    permRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    permText: {
      flex: 1,
      fontSize: 13,
      color: ink.inkSecondary,
      lineHeight: 18,
    },
    footer: {
      paddingTop: 10,
    },
    joinBtn: {
      minHeight: 50,
      borderRadius: 999,
      backgroundColor: theme.accent,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    joinBtnDisabled: {
      opacity: 0.45,
    },
    joinBtnText: {
      color: "#FFFFFF",
      fontSize: 15.5,
      fontWeight: "700",
    },
  });
}
