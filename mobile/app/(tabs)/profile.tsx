import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import {
  isPostClearSafeToNavigate,
  runGuardedBusyAction,
  shouldNavigateAfterLogout,
} from "../../src/actionGuards";
import {
  buildMcpClientConfigJson,
  createMcpToken,
  deactivatePushDevice,
  deleteMyAccount,
  exportWorkspaceJson,
  fetchWorkspace,
  flushOfflineQueue,
  getOfflineQueueCount,
  listMcpTokens,
  logoutAccount,
  registerPushDevice,
  revokeMcpToken,
  sendPasswordResetEmail,
  submitBetaFeedback,
  syncRemindersFromServer,
  updateAccountEmail,
  updateProfileDisplayName,
  type McpTokenRecord,
} from "../../src/api";
import {
  APPEARANCE_MODE_OPTIONS,
  type AppInkPalette,
  type AppTheme,
} from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { getAvatarInitial } from "../../src/i18n";
import { useI18n } from "../../src/useI18n";
import { cancelAllLocalRemindersSafe, registerMobilePushToken, syncLocalRemindersWithOs } from "../../src/notifications";
import {
  buildBoundedCsvExport,
  clearRegisteredPushDevice,
  getAuthGeneration,
  getDebugBannerEnabled,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadRegisteredPushDevice,
  loadSession,
  loadVideoPreviewMode,
  saveThemeMode,
  saveVideoPreviewMode,
  setDebugBannerEnabled,
  buildBoundedExportPayloadJson,
  subscribeDebugBanner,
  subscribeVideoPreviewMode,
  type MobileFolderItem,
  type MobileLinkItem,
  type VideoPreviewMode,
} from "../../src/storage";

const VIDEO_PREVIEW_MODE_OPTIONS: Array<{
  id: VideoPreviewMode;
  nameTh: string;
  nameEn: string;
  subtitleTh: string;
  subtitleEn: string;
  icon: "play-circle-outline" | "browsers-outline";
}> = [
  {
    id: "inline",
    nameTh: "เล่นในแอป (ค่าเริ่มต้น)",
    nameEn: "Play in-app (default)",
    subtitleTh: "ดูคลิปในหน้ารายละเอียด พร้อมอ่านคำอธิบายและจดโน้ตต่อเนื่องได้ทันที",
    subtitleEn: "Watch clips inline on the detail screen while reading descriptions and taking notes.",
    icon: "play-circle-outline",
  },
  {
    id: "sheet",
    nameTh: "เด้งหน้าต่าง Safari Sheet",
    nameEn: "Open Safari Sheet",
    subtitleTh: "เปิดผ่าน Safari เต็มจอ เสถียรกับคลิปห้ามฝัง และใช้บัญชีที่ล็อกอินไว้ได้",
    subtitleEn: "Open full-screen in Safari for embed-restricted clips and logged-in playback.",
    icon: "browsers-outline",
  },
];

export default function ProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ openSecurity?: string }>();
  const insets = useSafeAreaInsets();
  const initialCache = getMemoryCachedWorkspace();

  const { themeMode, isDark, ink, theme } = useAppColors();
  const { lang, setLang, t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);
  const [videoPreviewMode, setVideoPreviewMode] = useState<VideoPreviewMode>("inline");

  const [name, setName] = useState(() => tr("ผู้ใช้งาน", "User"));
  const [email, setEmail] = useState("");
  const [cachedItems, setCachedItems] = useState<MobileLinkItem[]>(() => initialCache?.items || []);
  const [cachedFolders, setCachedFolders] = useState<MobileFolderItem[]>(() => initialCache?.folders || []);
  const [queueCount, setQueueCount] = useState(0);
  const [debugBannerOn, setDebugBannerOn] = useState<boolean>(getDebugBannerEnabled);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushStatus, setPushStatus] = useState(() => tr("รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้", "Receive reminders at scheduled times"));

  const [nicknameOpen, setNicknameOpen] = useState(false);
  const [nicknameDraft, setNicknameDraft] = useState("");
  const [displayModalOpen, setDisplayModalOpen] = useState(false);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [newEmailDraft, setNewEmailDraft] = useState("");
  const [mcpTokens, setMcpTokens] = useState<McpTokenRecord[]>([]);
  const [mcpTokenName, setMcpTokenName] = useState("");
  const [latestMcpRawToken, setLatestMcpRawToken] = useState("");
  const [loadingMcpTokens, setLoadingMcpTokens] = useState(false);
  const [helpModalOpen, setHelpModalOpen] = useState(false);
  const [supportTopic, setSupportTopic] = useState("");
  const [supportDetail, setSupportDetail] = useState("");
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportFolderId, setExportFolderId] = useState<string>("all");
  const [exportUnreadOnly, setExportUnreadOnly] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [creatingMcp, setCreatingMcp] = useState(false);
  const [revokingTokenIds, setRevokingTokenIds] = useState<string[]>([]);
  const actionSeqRef = useRef(0);
  const emailSeqRef = useRef(0);
  const mcpCreateSeqRef = useRef(0);
  const mcpLoadSeqRef = useRef(0);
  const revokeInFlightRef = useRef<Set<string>>(new Set());
  const lastAuthGenRef = useRef(getAuthGeneration());
  const deleteInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const exportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (exportTimerRef.current) {
        clearTimeout(exportTimerRef.current);
        exportTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    void loadVideoPreviewMode().then(setVideoPreviewMode).catch(() => {});
    const unsubPreview = subscribeVideoPreviewMode((next) => setVideoPreviewMode(next));
    return () => {
      unsubPreview();
    };
  }, []);

  const resetSecurityStateForAuthChange = useCallback(() => {
    const currGen = getAuthGeneration();
    if (lastAuthGenRef.current === currGen) return;
    lastAuthGenRef.current = currGen;
    emailSeqRef.current += 1;
    mcpCreateSeqRef.current += 1;
    mcpLoadSeqRef.current += 1;
    revokeInFlightRef.current.clear();
    setEmailBusy(false);
    setCreatingMcp(false);
    setLoadingMcpTokens(false);
    setRevokingTokenIds([]);
    setSecurityModalOpen(false);
    setMcpTokens([]);
    setLatestMcpRawToken("");
    setMcpTokenName("");
    setNewEmailDraft("");
  }, []);

  useEffect(() => {
    if (params.openSecurity === "1") {
      resetSecurityStateForAuthChange();
      setSecurityModalOpen(true);
      router.setParams({ openSecurity: undefined });
    }
  }, [params.openSecurity, router, resetSecurityStateForAuthChange]);

  const loadMcpTokens = useCallback(async () => {
    const startGen = getAuthGeneration();
    const loadSeq = (mcpLoadSeqRef.current += 1);
    setLoadingMcpTokens(true);
    try {
      const res = await listMcpTokens();
      if (
        getAuthGeneration() !== startGen ||
        mcpLoadSeqRef.current !== loadSeq ||
        !mountedRef.current
      ) {
        return;
      }
      if (res.ok && Array.isArray(res.data?.tokens)) {
        setMcpTokens(res.data.tokens);
      } else if (res.status === 401) {
        setMcpTokens([]);
      }
    } finally {
      if (
        getAuthGeneration() === startGen &&
        mcpLoadSeqRef.current === loadSeq &&
        mountedRef.current
      ) {
        setLoadingMcpTokens(false);
      }
    }
  }, []);

  useEffect(() => {
    if (securityModalOpen) {
      void loadMcpTokens();
    }
  }, [securityModalOpen, loadMcpTokens]);

  const loadProfile = useCallback(async () => {
    resetSecurityStateForAuthChange();
    const startGen = getAuthGeneration();
    setDebugBannerOn(getDebugBannerEnabled());
    const sess = await loadSession();
    if (getAuthGeneration() !== startGen) {
      resetSecurityStateForAuthChange();
      return;
    }
    if (!sess?.access_token) return;
    if (sess.user?.email) setEmail(sess.user.email);
    if (sess.user?.display_name) setName(sess.user.display_name);

    const cached = await loadCachedWorkspace();
    if (getAuthGeneration() !== startGen) return;
    if (cached.items.length > 0) {
      setCachedItems((prev) => (prev.length ? prev : cached.items));
    }
    if (cached.folders.length > 0) {
      setCachedFolders((prev) => (prev.length ? prev : cached.folders));
    }

    const [ws, qCount, savedPreviewMode, savedPush] = await Promise.all([
      fetchWorkspace(),
      getOfflineQueueCount(),
      loadVideoPreviewMode(),
      loadRegisteredPushDevice().catch(() => null),
    ]);
    if (getAuthGeneration() !== startGen) return;
    setVideoPreviewMode(savedPreviewMode);
    setQueueCount(qCount);
    setCachedItems(ws.items);
    setCachedFolders(ws.folders);
    setPushEnabled(Boolean(savedPush));
    setPushStatus(
      savedPush
        ? savedPush.delivery_mode === "remote"
          ? tr(`เปิดใช้แจ้งเตือน (${savedPush.platform}) แล้ว`, `Notifications enabled (${savedPush.platform})`)
          : tr("เปิดใช้ซิงก์แจ้งเตือนบนเครื่องนี้แล้ว", "Local reminder sync enabled")
        : tr("รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้", "Receive reminders at scheduled times"),
    );
    setName(
      (typeof ws.me?.display_name === "string" && ws.me.display_name) ||
        (typeof ws.me?.email === "string" && ws.me.email.split("@")[0]) ||
        sess.user?.display_name ||
        tr("ผู้ใช้งาน Sherlink", "Sherlink User"),
    );
    setEmail(typeof ws.me?.email === "string" ? ws.me.email : sess.user?.email || "");
  }, []);

  useFocusEffect(
    useCallback(() => {
      const unsub = subscribeDebugBanner((next) => setDebugBannerOn(next));
      void loadProfile();
      return () => unsub();
    }, [loadProfile]),
  );

  async function handleEnablePush() {
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "push" : ""),
      async (isStale) => {
        const reg = await registerMobilePushToken();
        if (isStale()) return;
        if (!reg.granted) {
          setPushEnabled(false);
          setPushStatus(tr("ไม่ได้รับสิทธิ์แจ้งเตือนจากระบบ", "Notification permission not granted"));
          Alert.alert(tr("แจ้งเตือนถูกปิดไว้", "Notifications disabled"), tr("กรุณาอนุญาตการแจ้งเตือนในการตั้งค่าโทรศัพท์", "Please enable notifications in device settings"));
          return;
        }
        setPushEnabled(true);
        const apiRes = await registerPushDevice({
          platform: reg.platform,
          delivery_mode: reg.delivery_mode,
          push_token: reg.push_token,
        });
        if (isStale()) return;
        const ws = await fetchWorkspace();
        if (isStale()) return;
        const syncRes = await syncRemindersFromServer(ws.reminders);
        if (isStale()) return;
        const synced = syncRes.syncedCount;
        if (apiRes.ok) {
          setPushStatus(
            reg.delivery_mode === "remote"
              ? tr(`เปิดใช้แจ้งเตือน (${reg.platform}) แล้ว`, `Notifications enabled (${reg.platform})`)
              : tr(`ซิงก์ปฏิทินแจ้งเตือนบนเครื่องแล้ว (${synced} รายการ)`, `Synced local reminders (${synced})`),
          );
        } else {
          setPushStatus(tr(`ซิงก์ออฟไลน์แล้ว (${synced} รายการ)`, `Synced offline (${synced})`));
        }
      },
    );
  }

  async function handleDisablePush() {
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "push" : ""),
      async (isStale) => {
        const registered = await loadRegisteredPushDevice().catch(() => null);
        if (registered) {
          await deactivatePushDevice({
            platform: registered.platform,
            push_token: registered.push_token,
          }).catch(() => {});
        }
        if (isStale()) return;
        await Promise.allSettled([
          clearRegisteredPushDevice(),
          cancelAllLocalRemindersSafe(),
        ]);
        if (isStale()) return;
        setPushEnabled(false);
        setPushStatus(tr("ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว", "Notifications turned off on this device"));
      },
    );
  }

  async function handleFlushQueue() {
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "queue" : ""),
      async (isStale) => {
        const res = await flushOfflineQueue();
        if (isStale()) return;
        setQueueCount(res.remaining);
        Alert.alert(tr("ซิงก์คิวออฟไลน์", "Offline Queue Sync"), tr(`อัปโหลดสำเร็จ ${res.flushed} รายการ (เหลือ ${res.remaining})`, `Uploaded ${res.flushed} items (${res.remaining} remaining)`));
        void loadProfile();
      },
    );
  }

  async function handleSaveNickname() {
    const clean = nicknameDraft.trim();
    if (!clean) {
      Alert.alert(tr("กรุณากรอกชื่อเล่น", "Please enter a nickname"));
      return;
    }
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "nickname" : ""),
      async (isStale) => {
        const res = await updateProfileDisplayName(clean);
        if (isStale()) return;
        if (!res.ok) {
          Alert.alert(tr("แก้ไขชื่อไม่สำเร็จ", "Failed to update name"), res.error || tr("กรุณาลองใหม่", "Please try again"));
          return;
        }
        setName(clean);
        setNicknameOpen(false);
      },
    );
  }

  function closeSecurityModal() {
    mcpCreateSeqRef.current += 1;
    setSecurityModalOpen(false);
    setLatestMcpRawToken("");
    setNewEmailDraft("");
  }

  async function handleUpdateEmail() {
    const cleanEmail = newEmailDraft.trim();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      Alert.alert(
        tr("อีเมลไม่ถูกต้อง", "Invalid email"),
        tr("กรุณาระบุอีเมลใหม่ที่ถูกต้อง", "Please enter a valid new email address."),
      );
      return;
    }
    await runGuardedBusyAction(
      emailSeqRef,
      setEmailBusy,
      async (isStale) => {
        const res = await updateAccountEmail(cleanEmail);
        if (isStale()) return;
        if (!res.ok) {
          Alert.alert(
            tr("เปลี่ยนอีเมลไม่สำเร็จ", "Could not update email"),
            res.error || tr("กรุณาลองใหม่", "Please try again."),
          );
          return;
        }
        setNewEmailDraft("");
        Alert.alert(
          tr("ส่งคำขอยืนยันอีเมลแล้ว", "Confirmation email sent"),
          tr(
            tr("กรุณาตรวจสอบกล่องจดหมายของอีเมลเดิมและอีเมลใหม่เพื่อยืนยันการเปลี่ยนแปลง", "Please check both your old and new email inboxes to confirm the change"),
            "Please check both your current and new email inboxes to confirm the change.",
          ),
        );
      },
    );
  }

  async function handleCreateMcpToken() {
    await runGuardedBusyAction(
      mcpCreateSeqRef,
      setCreatingMcp,
      async (isStale) => {
        const res = await createMcpToken(mcpTokenName);
        if (isStale()) return;
        if (!res.ok || !res.data) {
          Alert.alert(
            tr("สร้าง Token ไม่สำเร็จ", "Could not create token"),
            res.error || tr("กรุณาลองใหม่", "Please try again."),
          );
          return;
        }
        const rawTok = String(res.data.token || "").trim();
        setLatestMcpRawToken(rawTok);
        setMcpTokenName("");
        void loadMcpTokens();
      },
    );
  }

  async function handleCopyOrShareMcp(text: string, title: string, webSuccessMsg: string) {
    if (!text) return;
    if (
      Platform.OS === "web" &&
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      try {
        await navigator.clipboard.writeText(text);
        Alert.alert(webSuccessMsg);
        return;
      } catch {
        // fallback to Share
      }
    }
    try {
      await Share.share({ title, message: text });
    } catch {
      Alert.alert(tr("แชร์ไม่สำเร็จ", "Share failed"));
    }
  }

  function handleRevokeMcpToken(tok: McpTokenRecord) {
    const startGen = getAuthGeneration();
    if (!tok.id || revokeInFlightRef.current.has(tok.id)) return;
    Alert.alert(
      tr("เพิกถอน Token?", "Revoke token?"),
      tr(
        tr(`ต้องการเพิกถอน "${tok.name || "MCP Token"}" ใช่ไหม? AI Client ที่ใช้ Token นี้จะเชื่อมต่อไม่ได้อีก`, `Revoke "${tok.name || "MCP Token"}"? AI clients using this token will lose access.`),
        `Revoke "${tok.name || "MCP Token"}"? Clients using this token will lose access.`,
      ),
      [
        { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
        {
          text: tr("เพิกถอน", "Revoke"),
          style: "destructive",
          onPress: () => {
            if (getAuthGeneration() !== startGen || revokeInFlightRef.current.has(tok.id)) return;
            revokeInFlightRef.current.add(tok.id);
            setRevokingTokenIds((prev) => (prev.includes(tok.id) ? prev : [...prev, tok.id]));
            void revokeMcpToken(tok.id)
              .then((res) => {
                if (getAuthGeneration() !== startGen || !mountedRef.current) return;
                if (!res.ok) {
                  Alert.alert(
                    tr("เพิกถอนไม่สำเร็จ", "Could not revoke token"),
                    res.error || tr("กรุณาลองใหม่", "Please try again."),
                  );
                  return;
                }
                setMcpTokens((prev) => prev.filter((item) => item.id !== tok.id));
              })
              .finally(() => {
                revokeInFlightRef.current.delete(tok.id);
                if (mountedRef.current) {
                  setRevokingTokenIds((prev) => prev.filter((id) => id !== tok.id));
                }
              });
          },
        },
      ],
    );
  }

  const exportFilteredItems = useMemo(() => {
    return cachedItems.filter((it) => {
      if (exportFolderId !== "all" && it.folder_id !== exportFolderId) return false;
      if (exportUnreadOnly) {
        const s = String(it.status || "inbox").toLowerCase();
        if (s === "done" || s === "read" || s === "archived") return false;
      }
      return true;
    });
  }, [cachedItems, exportFolderId, exportUnreadOnly]);

  async function runCsvShare(csv: string) {
    try {
      await Share.share({
        title: "sherlink-links-export.csv",
        message: csv,
      });
    } catch {
      Alert.alert(tr("ส่งออกไม่สำเร็จ", "Export failed"), tr("ไม่สามารถเปิดหน้าต่างแชร์ไฟล์ CSV ได้", "Unable to open CSV share sheet"));
    }
  }

  function handleExportCsv() {
    if (busyAction) return;
    if (exportFilteredItems.length === 0) {
      Alert.alert(tr("ไม่มีรายการที่จะส่งออก", "No items to export"), tr("ลองเปลี่ยนโฟลเดอร์หรือปิดตัวกรองเฉพาะที่ยังไม่ได้ดู", "Try another folder or turn off the Unviewed filter"));
      return;
    }
    const { csv, truncated, exportedCount, totalCount } = buildBoundedCsvExport(exportFilteredItems);
    setExportModalOpen(false);
    const presentExport = () => {
      if (!mountedRef.current) return;
      if (truncated) {
        Alert.alert(
          tr("ตัดทอนข้อมูลบางส่วน", "Data partially truncated"),
          tr(`ส่งออกได้ ${exportedCount} จาก ${totalCount} รายการ เพื่อไม่ให้เกินขีดจำกัดขนาดแชร์ของ Android`, `Exported ${exportedCount} of ${totalCount} items to stay within Android share size limit`),
          [
            { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
            {
              text: tr("ส่งออกต่อ", "Continue export"),
              onPress: () => {
                void runCsvShare(csv);
              },
            },
          ],
        );
        return;
      }
      void runCsvShare(csv);
    };

    if (Platform.OS === "ios") {
      if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
      exportTimerRef.current = setTimeout(() => {
        exportTimerRef.current = null;
        presentExport();
      }, 320);
      return;
    }
    presentExport();
  }

  async function handleExportJson() {
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "export_json" : ""),
      async (isStale) => {
        const res = await exportWorkspaceJson();
        if (isStale()) return;
        if (!res.ok || !res.data) {
          Alert.alert(tr("ส่งออก JSON ไม่สำเร็จ", "JSON export failed"), res.error || tr("กรุณาลองใหม่", "Please try again"));
          return;
        }
        const bounded = buildBoundedExportPayloadJson(res.data as Record<string, unknown>);
        const message = bounded.jsonString;
        setExportModalOpen(false);
        const presentJsonShare = () => {
          if (!mountedRef.current) return;
          void Share.share({
            title: "sherlink-export.json",
            message,
          }).catch(() => {
            Alert.alert(tr("ส่งออกไม่สำเร็จ", "Export failed"), tr("ไม่สามารถเปิดหน้าต่างแชร์ไฟล์ JSON ได้", "Unable to open JSON share sheet"));
          });
        };
        if (Platform.OS === "ios") {
          if (exportTimerRef.current) clearTimeout(exportTimerRef.current);
          exportTimerRef.current = setTimeout(() => {
            exportTimerRef.current = null;
            presentJsonShare();
          }, 320);
          return;
        }
        presentJsonShare();
      },
    );
  }

  async function handleSendPasswordReset() {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      Alert.alert(tr("ไม่พบอีเมลบัญชี", "Account email not found"), tr("กรุณาตรวจสอบว่าเข้าสู่ระบบด้วยอีเมลแล้ว", "Please make sure you signed in with email"));
      return;
    }
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "reset" : ""),
      async (isStale) => {
        const res = await sendPasswordResetEmail(cleanEmail);
        if (isStale()) return;
        if (!res.ok) {
          Alert.alert(tr("ส่งลิงก์ไม่สำเร็จ", "Failed to send link"), res.error || tr("กรุณาลองใหม่", "Please try again"));
          return;
        }
        Alert.alert(tr("ส่งลิงก์แล้ว", "Link sent"), tr(`กรุณาตรวจสอบกล่องจดหมายของ ${cleanEmail} เพื่อตั้งหรือเปลี่ยนรหัสผ่าน`, `Please check ${cleanEmail}'s inbox to set or change your password`));
      },
    );
  }

  async function handleSubmitFeedback() {
    const topic = supportTopic.trim();
    const detail = supportDetail.trim();
    if ([topic, detail].filter(Boolean).join(" ").trim().length < 3) {
      Alert.alert(tr("กรุณากรอกรายละเอียด", "Please enter details"), tr("โปรดระบุหัวข้อหรือรายละเอียดอย่างน้อย 3 ตัวอักษร", "Please provide a subject or details of at least 3 characters"));
      return;
    }
    await runGuardedBusyAction(
      actionSeqRef,
      (busy) => setBusyAction(busy ? "feedback" : ""),
      async (isStale) => {
        const res = await submitBetaFeedback({
          topic,
          detail,
          category: "bug",
          pageContext: "mobile_profile",
          contactEmail: email.trim() || null,
        });
        if (isStale()) return;
        if (!res.ok) {
          Alert.alert(tr("ส่งรายงานไม่สำเร็จ", "Failed to send report"), res.error || tr("กรุณาลองใหม่", "Please try again"));
          return;
        }
        setSupportTopic("");
        setSupportDetail("");
        setHelpModalOpen(false);
        Alert.alert(tr("ส่งรายงานแล้ว", "Report sent"), tr("ขอบคุณสำหรับข้อเสนอแนะ ทีมงานได้รับข้อมูลเรียบร้อยแล้ว", "Thank you for your feedback. Our team has received it."));
      },
    );
  }

  async function handleDeleteAccount() {
    if (deleteInFlightRef.current || busyAction === "delete") return;
    if (deletePhrase.trim().toUpperCase() !== "DELETE") {
      Alert.alert(tr("กรุณาพิมพ์คำว่า DELETE เพื่อยืนยัน", "Please type DELETE to confirm"));
      return;
    }
    const startGen = getAuthGeneration();
    const seq = (actionSeqRef.current += 1);
    deleteInFlightRef.current = true;
    setBusyAction("delete");
    try {
      const res = await deleteMyAccount();
      if (!res.ok) {
        if (getAuthGeneration() !== startGen) return;
        Alert.alert(tr("ลบบัญชีไม่สำเร็จ", "Failed to delete account"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      if (!(await isPostClearSafeToNavigate())) return;
      setDeleteOpen(false);
      router.replace("/login");
    } finally {
      deleteInFlightRef.current = false;
      if (actionSeqRef.current === seq) {
        setBusyAction("");
      }
    }
  }

  async function handleLogout() {
    if (!(await shouldNavigateAfterLogout(logoutAccount))) return;
    router.replace("/login");
  }

  return (
    <View style={[styles.root, { paddingTop: Math.max(10, insets.top), backgroundColor: ink.bgApp }]}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 112 + insets.bottom },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Text style={[styles.pageHeading, { color: ink.inkPrimary }]}>{t("navProfile")}</Text>

        {/* Horizontal Profile Card */}
        <View style={styles.settingsCard}>
          <Pressable
            style={styles.profileRow}
            onPress={() => {
              setNicknameDraft(name);
              setNicknameOpen(true);
            }}
          >
            <View style={styles.profileLeft}>
              <View style={[styles.avatarLg, { backgroundColor: theme.accent }]}>
                <Text style={styles.avatarLgText}>{getAvatarInitial(name, email)}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.profileName} numberOfLines={1}>
                  {name}
                </Text>
                <Text style={styles.profileEmail} numberOfLines={1}>
                  {email || "Cloud Authenticated"}
                </Text>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
          </Pressable>
        </View>

        {/* Settings Group */}
        <View style={styles.groupBlock}>
          <Text style={styles.groupTitle}>{t("settings")}</Text>
          <View style={styles.settingsCard}>
            <View style={[styles.settingsRow, styles.rowDivider]}>
              <View style={styles.rowLeft}>
                <Ionicons name="notifications-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("notifications")}</Text>
                  <Text style={styles.rowHint}>
                    {pushStatus === "รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้" || pushStatus === "Receive reminders at scheduled times"
                      ? tr("รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้", "Get notified at the time you set.")
                      : pushStatus}
                  </Text>
                </View>
              </View>
              {busyAction === "push" ? (
                <ActivityIndicator color={theme.accent} />
              ) : (
                <Switch
                  value={pushEnabled}
                  onValueChange={(nextValue) =>
                    void (nextValue ? handleEnablePush() : handleDisablePush())
                  }
                  trackColor={{ false: ink.borderInput, true: theme.accent }}
                  thumbColor="#FFFFFF"
                />
              )}
            </View>

            <Pressable
              style={[styles.settingsRow, styles.rowDivider]}
              onPress={() => router.push("/(tabs)/ai")}
            >
              <View style={styles.rowLeft}>
                <MaterialCommunityIcons
                  name="robot-outline"
                  size={20}
                  color={ink.inkSecondary}
                />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("aiConnection")}</Text>
                  <Text style={styles.rowHint}>{tr("จัดการผู้ให้บริการ โมเดล และ API Key", "Manage providers, models, and API keys.")}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
            </Pressable>

            <Pressable
              style={[styles.settingsRow, styles.rowDivider]}
              onPress={() => setDisplayModalOpen(true)}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="color-palette-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("appearance")}</Text>
                  <Text style={styles.rowHint}>
                    {isDark ? "Dark Mode" : "Light Mode"} · {videoPreviewMode === "sheet" ? "Safari Sheet" : tr("เล่นในแอป", "In-app")}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
            </Pressable>

            <View style={[styles.settingsRow, styles.rowDivider]}>
              <View style={styles.rowLeft}>
                <Ionicons name="language-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("language")}</Text>
                  <Text style={styles.rowHint}>{t("languageSub")}</Text>
                </View>
              </View>
              <View
                style={{
                  flexDirection: "row",
                  padding: 3,
                  borderRadius: 999,
                  backgroundColor: ink.bgMuted,
                  borderWidth: 1,
                  borderColor: ink.borderCard,
                  gap: 2,
                }}
              >
                <Pressable
                  style={{
                    minWidth: 36,
                    minHeight: 28,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: lang === "th" ? theme.accent : "transparent",
                  }}
                  onPress={() => {
                    void (async () => {
                      await setLang("th");
                      const ws = getMemoryCachedWorkspace() || (await loadCachedWorkspace().catch(() => null));
                      if (ws?.reminders?.length) {
                        await syncLocalRemindersWithOs(ws.reminders).catch(() => {});
                      }
                    })();
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: lang === "th" ? "#FFFFFF" : ink.inkSecondary }}>
                    TH
                  </Text>
                </Pressable>
                <Pressable
                  style={{
                    minWidth: 36,
                    minHeight: 28,
                    paddingHorizontal: 10,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: lang === "en" ? theme.accent : "transparent",
                  }}
                  onPress={() => {
                    void (async () => {
                      await setLang("en");
                      const ws = getMemoryCachedWorkspace() || (await loadCachedWorkspace().catch(() => null));
                      if (ws?.reminders?.length) {
                        await syncLocalRemindersWithOs(ws.reminders).catch(() => {});
                      }
                    })();
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: lang === "en" ? "#FFFFFF" : ink.inkSecondary }}>
                    EN
                  </Text>
                </Pressable>
              </View>
            </View>

            <Pressable style={styles.settingsRow} onPress={() => setSecurityModalOpen(true)}>
              <View style={styles.rowLeft}>
                <Ionicons name="shield-checkmark-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("accountSecurity")}</Text>
                  <Text style={styles.rowHint}>{tr("ซิงก์คิวออฟไลน์และการจัดการบัญชี", "Offline queue sync and account security")}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
            </Pressable>
          </View>
        </View>

        {/* Other Group */}
        <View style={styles.groupBlock}>
          <Text style={styles.groupTitle}>{tr("อื่น ๆ", "Other")}</Text>
          <View style={styles.settingsCard}>
            <Pressable
              style={[styles.settingsRow, styles.rowDivider]}
              onPress={() => setHelpModalOpen(true)}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="help-circle-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("helpFeedback")}</Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
            </Pressable>

            <Pressable style={styles.settingsRow} onPress={() => setExportModalOpen(true)}>
              <View style={styles.rowLeft}>
                <Ionicons name="download-outline" size={20} color={ink.inkSecondary} />
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{t("exportData")}</Text>
                  <Text style={styles.rowHint}>
                    {tr(`รายการลิงก์ทั้งหมดเป็นไฟล์ CSV (${cachedItems.length} รายการ)`, `Export links as CSV or JSON (${cachedItems.length} items)`)}
                  </Text>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
            </Pressable>
          </View>
        </View>

        {/* Logout Pill */}
        <Pressable style={styles.logoutBtn} onPress={() => setLogoutConfirmOpen(true)}>
          <Ionicons name="log-out-outline" size={18} color={ink.dangerText} />
          <Text style={styles.logoutBtnText}>{t("signOut")}</Text>
        </Pressable>
      </ScrollView>

      {/* Edit Nickname Sheet */}
      <Modal
        visible={nicknameOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setNicknameOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{tr("แก้ไขชื่อเล่น", "Edit nickname")}</Text>
            <TextInput
              style={styles.input}
              placeholder={tr("กรอกชื่อที่ต้องการแสดง", "Enter display name")}
              placeholderTextColor={ink.inkSecondary}
              value={nicknameDraft}
              onChangeText={setNicknameDraft}
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.cancelBtn} onPress={() => setNicknameOpen(false)}>
                <Text style={styles.cancelBtnText}>{t("cancel")}</Text>
              </Pressable>
              <Pressable
                style={[styles.primaryModalBtn, { backgroundColor: theme.accent }]}
                disabled={busyAction === "nickname"}
                onPress={() => void handleSaveNickname()}
              >
                <Text style={styles.primaryModalBtnText}>
                  {busyAction === "nickname" ? tr("กำลังบันทึก...", "Saving...") : tr("บันทึก", "Save")}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Display / Theme Modal (128:360) */}
      <Modal
        visible={displayModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setDisplayModalOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { maxHeight: "88%", paddingBottom: Math.max(20, insets.bottom + 12), backgroundColor: ink.bgApp }]}>
            <View style={styles.sheetDragBar} />
            <View style={styles.sheetHead}>
              <Text style={[styles.modalTitle, { color: ink.inkPrimary }]}>{t("appearance")}</Text>
              <Pressable hitSlop={8} onPress={() => setDisplayModalOpen(false)}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
              <Text style={styles.subLabel}>{tr("โหมดพรีวิววิดีโอ", "Video preview mode")}</Text>
              <View style={{ gap: 8 }}>
                {VIDEO_PREVIEW_MODE_OPTIONS.map((opt) => {
                  const active = videoPreviewMode === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      style={[
                        styles.themeOptionCard,
                        active && { borderColor: theme.accent, backgroundColor: theme.soft },
                      ]}
                      onPress={() => {
                        setVideoPreviewMode(opt.id);
                        void saveVideoPreviewMode(opt.id);
                      }}
                    >
                      <View style={[styles.themeSwatchBadge, { backgroundColor: active ? ink.bgCard : ink.bgMuted }]}>
                        <Ionicons
                          name={opt.icon}
                          size={20}
                          color={active ? theme.accent : ink.inkSecondary}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.themeOptionName}>{tr(opt.nameTh, opt.nameEn)}</Text>
                        <Text style={styles.rowHint}>{tr(opt.subtitleTh, opt.subtitleEn)}</Text>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={theme.accent} /> : null}
                    </Pressable>
                  );
                })}
              </View>

              <Text style={[styles.subLabel, { marginTop: 4, color: ink.inkSecondary }]}>{tr("ธีมสี", "Color theme")}</Text>
              <View style={{ gap: 8 }}>
                {APPEARANCE_MODE_OPTIONS.map((opt) => {
                  const active = opt.id === "dark" ? isDark : !isDark;
                  return (
                    <Pressable
                      key={opt.id}
                      style={[
                        styles.themeOptionCard,
                        { backgroundColor: ink.bgMuted, borderColor: ink.borderLight },
                        active && { borderColor: theme.accent, backgroundColor: theme.soft },
                      ]}
                      onPress={() => {
                        void saveThemeMode(opt.id);
                      }}
                    >
                      <View style={[styles.themeSwatchBadge, { backgroundColor: opt.softBg }]}>
                        <View style={[styles.themeSwatchDot, { backgroundColor: opt.swatch }]} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.themeOptionName, { color: ink.inkPrimary }]}>{opt.name}</Text>
                        <Text style={[styles.rowHint, { color: ink.inkSecondary }]}>
                          {opt.id === "dark"
                            ? tr(opt.subtitle, "Best for low-light viewing")
                            : tr(opt.subtitle, "Best for daytime viewing")}
                        </Text>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={theme.accent} /> : null}
                    </Pressable>
                  );
                })}
              </View>
              <View style={[styles.themePreviewBox, { backgroundColor: theme.previewBg }]}>
                <Text style={[styles.themePreviewHeading, { color: ink.inkPrimary }]}>{tr("ตัวอย่างการแสดงผล", "Display preview")}</Text>
                <Text style={[styles.rowHint, { color: ink.inkSecondary }]}>
                  {isDark ? "Dark Mode" : "Light Mode"}
                </Text>
                <Text style={[styles.themePreviewSample, { color: theme.swatch }]}>
                  {t("revisitTitle")}
                </Text>
              </View>
            </ScrollView>
            <Pressable
              style={[styles.fullDoneBtn, { backgroundColor: theme.accent }]}
              onPress={() => setDisplayModalOpen(false)}
            >
              <Text style={styles.primaryModalBtnText}>{t("done")}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Account & Security Modal (128:407) */}
      <Modal
        visible={securityModalOpen}
        animationType="slide"
        transparent
        onRequestClose={closeSecurityModal}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View
            style={[
              styles.sheetCard,
              { maxHeight: "88%", paddingBottom: Math.max(20, insets.bottom + 12) },
            ]}
          >
            <View style={styles.sheetDragBar} />
            <View style={styles.sheetHead}>
              <Text style={styles.modalTitle}>{t("accountSecurity")}</Text>
              <Pressable hitSlop={8} onPress={closeSecurityModal}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>

            <ScrollView
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.securityScrollBody}
            >
              {/* Change Account Email */}
              <View style={styles.securitySection}>
                <Text style={styles.subLabel}>{tr("เปลี่ยนอีเมลบัญชี", "Change account email")}</Text>
                <Text style={styles.rowHint}>
                  {tr("อีเมลปัจจุบัน:", "Current email:")} {email || tr("ไม่ระบุ", "None")}
                </Text>
                <View style={styles.inlineInputRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={newEmailDraft}
                    onChangeText={setNewEmailDraft}
                    placeholder={tr("อีเมลใหม่ (เช่น you@example.com)", "New email (e.g. you@example.com)")}
                    placeholderTextColor={ink.inkSecondary}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <Pressable
                    style={[
                      styles.primaryModalBtn,
                      {
                        backgroundColor: theme.accent,
                        minHeight: 46,
                        justifyContent: "center",
                        opacity: emailBusy ? 0.65 : 1,
                      },
                    ]}
                    disabled={emailBusy}
                    onPress={() => void handleUpdateEmail()}
                  >
                    <Text style={styles.primaryModalBtnText}>
                      {emailBusy
                        ? tr("กำลังบันทึก...", "Saving...")
                        : tr("บันทึกอีเมลใหม่", "Save new email")}
                    </Text>
                  </Pressable>
                </View>
              </View>

              <Pressable
                style={[styles.actionTile, { minHeight: 46 }]}
                disabled={busyAction === "reset"}
                onPress={() => void handleSendPasswordReset()}
              >
                <Ionicons name="key-outline" size={18} color={ink.inkPrimary} />
                <Text style={styles.actionTileText}>
                  {busyAction === "reset"
                    ? tr("กำลังส่งลิงก์...", "Sending link...")
                    : tr("ส่งลิงก์ตั้งหรือเปลี่ยนรหัสผ่าน", "Send password reset email")}
                </Text>
              </Pressable>

              {/* MCP Tokens Section */}
              <View style={styles.securitySection}>
                <View style={styles.sheetHead}>
                  <Text style={styles.subLabel}>
                    {tr("เชื่อมต่อ AI ภายนอก (MCP Tokens)", "External AI Integrations (MCP Tokens)")}
                  </Text>
                  <Pressable
                    style={styles.smallRefreshPill}
                    hitSlop={8}
                    disabled={loadingMcpTokens}
                    onPress={() => void loadMcpTokens()}
                  >
                    <Text style={[styles.smallRefreshText, { color: theme.accentText }]}>
                      {loadingMcpTokens ? tr("กำลังโหลด...", "Loading...") : tr("รีเฟรช", "Refresh")}
                    </Text>
                  </Pressable>
                </View>
                <Text style={styles.rowHint}>
                  {tr(
                    tr("สร้าง Personal Access Token สำหรับเชื่อมต่อ Sherlink เข้ากับ Claude Desktop, Cursor หรือ AI Client อื่น ๆ", "Create a Personal Access Token to connect Sherlink with Claude Desktop, Cursor, or other AI clients"),
                    "Create a Personal Access Token to connect Sherlink to Claude Desktop, Cursor, or other MCP clients.",
                  )}
                </Text>

                <View style={styles.inlineInputRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={mcpTokenName}
                    onChangeText={setMcpTokenName}
                    placeholder={tr("เช่น Claude Desktop", "e.g. Claude Desktop")}
                    placeholderTextColor={ink.inkSecondary}
                    autoCapitalize="none"
                  />
                  <Pressable
                    style={[
                      styles.primaryModalBtn,
                      {
                        backgroundColor: theme.accent,
                        minHeight: 46,
                        justifyContent: "center",
                        opacity: creatingMcp ? 0.65 : 1,
                      },
                    ]}
                    disabled={creatingMcp}
                    onPress={() => void handleCreateMcpToken()}
                  >
                    <Text style={styles.primaryModalBtnText}>
                      {creatingMcp
                        ? tr("กำลังสร้าง...", "Creating...")
                        : tr("สร้าง Token", "Create Token")}
                    </Text>
                  </Pressable>
                </View>

                {latestMcpRawToken ? (
                  <View style={[styles.mcpRawBanner, { borderColor: theme.softBorder, backgroundColor: theme.soft }]}>
                    <Text style={[styles.mcpRawTitle, { color: theme.accentText }]}>
                      {tr("บันทึก Token นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this token now (shown once):")}
                    </Text>
                    <Text selectable style={styles.mcpRawCode}>
                      {latestMcpRawToken}
                    </Text>
                    <View style={styles.mcpActionRow}>
                      <Pressable
                        style={styles.mcpOutlineBtn}
                        hitSlop={6}
                        onPress={() =>
                          void handleCopyOrShareMcp(
                            latestMcpRawToken,
                            "Sherlink MCP Token",
                            tr("คัดลอก MCP Token แล้ว", "MCP Token copied"),
                          )
                        }
                      >
                        <Text style={styles.mcpOutlineBtnText}>
                          {tr("คัดลอก / แชร์ Token", "Copy / Share Token")}
                        </Text>
                      </Pressable>
                      <Pressable
                        style={styles.mcpOutlineBtn}
                        hitSlop={6}
                        onPress={() =>
                          void handleCopyOrShareMcp(
                            buildMcpClientConfigJson(latestMcpRawToken),
                            "sherlink-mcp-config.json",
                            tr("คัดลอก Config (JSON) แล้ว", "MCP Config (JSON) copied"),
                          )
                        }
                      >
                        <Text style={styles.mcpOutlineBtnText}>
                          {tr("คัดลอก / แชร์ Config (JSON)", "Copy / Share Config (JSON)")}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {mcpTokens.filter((tok) => !tok.revoked_at).length === 0 ? (
                  <Text style={styles.rowHint}>
                    {loadingMcpTokens
                      ? tr("กำลังโหลดรายการ Token...", "Loading active tokens...")
                      : tr("ยังไม่มี Token ที่ใช้งานอยู่", "No active tokens yet")}
                  </Text>
                ) : (
                  <View style={styles.mcpTokenList}>
                    {mcpTokens
                      .filter((tok) => !tok.revoked_at)
                      .map((tok) => (
                        <View key={tok.id} style={styles.mcpTokenRow}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.mcpTokenName} numberOfLines={1}>
                              {tok.name || "MCP Token"}
                            </Text>
                            <Text style={styles.rowHint} numberOfLines={1}>
                              {tok.token_prefix || tok.prefix || "jsi_live_"}…
                            </Text>
                          </View>
                          <Pressable
                            style={[
                              styles.mcpRevokeBtn,
                              revokingTokenIds.includes(tok.id) && { opacity: 0.55 },
                            ]}
                            hitSlop={6}
                            disabled={revokingTokenIds.includes(tok.id)}
                            onPress={() => handleRevokeMcpToken(tok)}
                          >
                            <Text style={[styles.mcpRevokeBtnText, { color: theme.accentText }]}>
                              {revokingTokenIds.includes(tok.id)
                                ? tr("กำลังเพิกถอน...", "Revoking...")
                                : tr("เพิกถอน", "Revoke")}
                            </Text>
                          </Pressable>
                        </View>
                      ))}
                  </View>
                )}
              </View>

              <Pressable
                style={[styles.actionTile, { minHeight: 46 }]}
                disabled={busyAction === "queue"}
                onPress={() => void handleFlushQueue()}
              >
                <Ionicons name="sync-outline" size={18} color={ink.inkPrimary} />
                <Text style={styles.actionTileText}>
                  {busyAction === "queue"
                    ? tr("กำลังซิงก์...", "Syncing...")
                    : `${tr("ซิงก์ Offline Queue ตอนนี้", "Sync Offline Queue now")} (${queueCount})`}
                </Text>
              </Pressable>

              <Pressable
                style={[styles.actionTile, { minHeight: 46 }]}
                onPress={() => setDebugBannerEnabled(!debugBannerOn)}
              >
                <Ionicons name="bug-outline" size={18} color={ink.inkPrimary} />
                <Text style={styles.actionTileText}>
                  {debugBannerOn
                    ? tr("ปิด Deep Link / Auth Debug Banner", "Disable Deep Link / Auth Debug Banner")
                    : tr("เปิด Deep Link / Auth Debug Banner", "Enable Deep Link / Auth Debug Banner")}
                </Text>
              </Pressable>

              <Text style={styles.monoMeta}>
                user={email || "anonymous"} · items={cachedItems.length}
              </Text>

              <Pressable
                style={[styles.actionTile, styles.dangerTile, { minHeight: 46 }]}
                onPress={() => {
                  closeSecurityModal();
                  setDeletePhrase("");
                  setDeleteOpen(true);
                }}
              >
                <Ionicons name="trash-outline" size={18} color={ink.dangerText} />
                <Text style={[styles.actionTileText, { color: ink.dangerText }]}>
                  {tr("ลบบัญชีผู้ใช้อย่างถาวร", "Delete account permanently")}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Help Center & Feedback Modal (128:429) */}
      <Modal
        visible={helpModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setHelpModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.modalCard, { maxHeight: "86%" }]}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.sheetHead}>
                <Text style={styles.modalTitle}>{t("helpFeedback")}</Text>
                <Pressable hitSlop={8} onPress={() => setHelpModalOpen(false)}>
                  <Ionicons name="close" size={20} color={ink.inkSecondary} />
                </Pressable>
              </View>
              <Text style={[styles.modalBody, { marginTop: 8 }]}>
                {tr(
                  tr("1. แชร์ลิงก์จาก Instagram, TikTok, YouTube หรือเบราว์เซอร์เข้ามาที่ Sherlink ผ่านเมนู Share ของ Android ได้ทันที", "1. Share links from Instagram, TikTok, YouTube, or browsers directly into Sherlink via the Share menu."),
                  "1. Share links from Instagram, TikTok, YouTube, or any browser directly to Sherlink via the system Share menu.",
                )}
              </Text>
              <Text style={[styles.modalBody, { marginTop: 6 }]}>
                {tr(
                  tr("2. หากลิงก์แสดงผลไม่ครบ กดเข้าไปหน้ารายละเอียดแล้วดึงรีเฟรช หรือตรวจสอบว่าเป็นโพสต์สาธารณะ", "2. If a link preview is incomplete, open its detail page and pull/tap refresh, or verify the post is public."),
                  "2. If a link preview looks incomplete, open its detail view to refresh or verify that the post is public.",
                )}
              </Text>

              <Text style={[styles.subLabel, { marginTop: 14, marginBottom: 6 }]}>{tr("แจ้งปัญหา / ข้อเสนอแนะ", "Report an issue / Feedback")}</Text>
              <TextInput
                style={styles.input}
                placeholder={tr("หัวข้อปัญหาสั้น ๆ", "Short summary")}
                placeholderTextColor={ink.inkSecondary}
                value={supportTopic}
                onChangeText={setSupportTopic}
              />
              <TextInput
                style={[styles.input, styles.feedbackArea, { marginTop: 8 }]}
                placeholder={tr("เล่าว่าเกิดอะไรขึ้น และเกิดในหน้าไหน...", "Describe what happened and on which screen...")}
                placeholderTextColor={ink.inkSecondary}
                multiline
                value={supportDetail}
                onChangeText={setSupportDetail}
              />
              <View style={[styles.modalActions, { marginTop: 12 }]}>
                <Pressable style={styles.cancelBtn} onPress={() => setHelpModalOpen(false)}>
                  <Text style={styles.cancelBtnText}>{tr("ปิด", "Close")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.primaryModalBtn, { backgroundColor: theme.accent }, busyAction === "feedback" && { opacity: 0.7 }]}
                  disabled={busyAction === "feedback"}
                  onPress={() => void handleSubmitFeedback()}
                >
                  <Text style={styles.primaryModalBtnText}>
                    {busyAction === "feedback" ? tr("กำลังส่ง...", "Sending...") : tr("ส่งรายงาน", "Send report")}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Filtered CSV Export Sheet (128:465) */}
      <Modal
        visible={exportModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setExportModalOpen(false)}
      >
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheetCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.sheetDragBar} />
            <View style={styles.sheetHead}>
              <Text style={styles.modalTitle}>{t("exportData")}</Text>
              <Pressable hitSlop={8} onPress={() => setExportModalOpen(false)}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>
            <Text style={styles.subLabel}>{tr("เลือกโฟลเดอร์", "Select folder")}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.exportChipRow}>
                <Pressable
                  style={[
                    styles.exportChip,
                    exportFolderId === "all" && { backgroundColor: theme.soft, borderColor: theme.accent },
                  ]}
                  onPress={() => setExportFolderId("all")}
                >
                  <Text
                    style={[
                      styles.exportChipText,
                      exportFolderId === "all" && { color: theme.accentText, fontWeight: "700" },
                    ]}
                  >
                    {t("allFolders")}
                  </Text>
                </Pressable>
                {cachedFolders.map((f) => {
                  const active = exportFolderId === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      style={[
                        styles.exportChip,
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => setExportFolderId(f.id)}
                    >
                      <Text
                        style={[
                          styles.exportChipText,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {f.name === "ยังไม่จัดหมวด" ? tr("รวมไว้ดูทีหลัง", "Watch Later") : f.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.exportToggleRow}>
              <Text style={styles.rowTitle}>{tr("เฉพาะรายการที่ยังไม่ได้ดู", "Unviewed links only")}</Text>
              <Switch
                value={exportUnreadOnly}
                onValueChange={setExportUnreadOnly}
                trackColor={{ false: ink.borderInput, true: theme.accent }}
                thumbColor="#FFFFFF"
              />
            </View>

            <Text style={styles.modalBody}>
              {tr(
                tr(`จำนวนที่จะส่งออก (${exportFilteredItems.length} รายการ) · ไฟล์ CSV รวมชื่อโพสต์ URL โฟลเดอร์ แท็ก โน้ต และสรุป`, `Items to export (${exportFilteredItems.length}) · CSV includes title, URL, folder, tags, note, and summary`),
                `Ready to export (${exportFilteredItems.length} items) · CSV includes title, URL, folder, tags, notes, and summary.`,
              )}
            </Text>

            <View style={styles.exportBtnRow}>
              <Pressable
                style={[
                  styles.fullDoneBtn,
                  { flex: 1, backgroundColor: theme.accent },
                  exportFilteredItems.length === 0 && { opacity: 0.45 },
                ]}
                disabled={exportFilteredItems.length === 0}
                onPress={handleExportCsv}
              >
                <Text style={styles.primaryModalBtnText}>{t("exportCsv")}</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.fullDoneBtn,
                  {
                    flex: 1,
                    backgroundColor: ink.bgCard,
                    borderWidth: 1,
                    borderColor: theme.accent,
                  },
                  Boolean(busyAction) && { opacity: 0.55 },
                ]}
                disabled={Boolean(busyAction)}
                onPress={() => void handleExportJson()}
              >
                <Text style={[styles.primaryModalBtnText, { color: theme.accentText }]}>
                  {busyAction === "export_json" ? tr("กำลังส่งออก...", "Exporting...") : t("exportJson")}
                </Text>
              </Pressable>
            </View>
            <Pressable
              style={[styles.cancelBtn, { alignItems: "center", paddingVertical: 12 }]}
              onPress={() => setExportModalOpen(false)}
            >
              <Text style={styles.cancelBtnText}>{t("cancel")}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Logout Confirm Dialog (124:433) */}
      <Modal
        visible={logoutConfirmOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setLogoutConfirmOpen(false)}
      >
        <View style={styles.backdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{tr("ออกจากระบบใช่ไหม?", "Sign out?")}</Text>
            <Text style={styles.modalBody}>
              {tr(
                tr(`คุณสามารถเข้าสู่ระบบใหม่ด้วย ${email || "บัญชีของคุณ"} ได้ทุกเมื่อ`, `You can sign back in anytime with ${email || "your account"}`),
                `You can sign back in with ${email || "your account"} anytime.`,
              )}
            </Text>
            <View style={styles.modalActions}>
              <Pressable style={styles.cancelBtn} onPress={() => setLogoutConfirmOpen(false)}>
                <Text style={styles.cancelBtnText}>{t("cancel")}</Text>
              </Pressable>
              <Pressable
                style={styles.deleteConfirmBtn}
                onPress={() => {
                  setLogoutConfirmOpen(false);
                  void handleLogout();
                }}
              >
                <Text style={styles.primaryModalBtnText}>{t("signOut")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Permanent Delete Confirm Modal */}
      <Modal
        visible={deleteOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setDeleteOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>{tr("ยืนยันการลบบัญชีถาวร", "Confirm permanent account deletion")}</Text>
            <Text style={styles.modalBody}>
              {tr(
                tr("ข้อมูลลิงก์ โฟลเดอร์ และการแจ้งเตือนทั้งหมดจะถูกลบอย่างถาวร พิมพ์คำว่า DELETE ด้านล่างเพื่อยืนยัน:", "All links, folders, and reminders will be permanently deleted. Type DELETE below to confirm:"),
                "All saved links, folders, and reminders will be permanently deleted. Type DELETE below to confirm:",
              )}
            </Text>
            <TextInput
              style={styles.deleteInput}
              placeholder={tr("พิมพ์ DELETE", "Type DELETE")}
              placeholderTextColor={ink.inkSecondary}
              autoCapitalize="characters"
              value={deletePhrase}
              onChangeText={setDeletePhrase}
            />
            <View style={styles.modalActions}>
              <Pressable style={styles.cancelBtn} onPress={() => setDeleteOpen(false)}>
                <Text style={styles.cancelBtnText}>{t("cancel")}</Text>
              </Pressable>
              <Pressable
                style={[styles.deleteConfirmBtn, busyAction === "delete" ? { opacity: 0.6 } : null]}
                disabled={busyAction === "delete"}
                onPress={() => void handleDeleteAccount()}
              >
                <Text style={styles.primaryModalBtnText}>
                  {busyAction === "delete"
                    ? tr("กำลังลบ...", "Deleting...")
                    : tr("ลบบัญชีถาวร", "Delete permanently")}
                </Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const createStyles = (ink: AppInkPalette, theme: AppTheme, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: ink.bgApp,
    },
    content: {
      paddingHorizontal: 16,
      paddingTop: 6,
      gap: 16,
    },
    pageHeading: {
      fontSize: 26,
      fontWeight: "800",
      color: ink.inkPrimary,
      letterSpacing: -0.4,
    },
    settingsCard: {
      backgroundColor: ink.bgCard,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: ink.borderCard,
      overflow: "hidden",
    },
    profileRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      padding: 16,
      gap: 12,
    },
    profileLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
    },
    avatarLg: {
      width: 54,
      height: 54,
      borderRadius: 27,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarLgText: {
      color: "#FFFFFF",
      fontSize: 22,
      fontWeight: "800",
    },
    profileName: {
      fontSize: 19,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    profileEmail: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      marginTop: 2,
    },
    groupBlock: {
      gap: 8,
    },
    groupTitle: {
      fontSize: 15.5,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    settingsRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 10,
    },
    rowDivider: {
      borderBottomWidth: 1,
      borderBottomColor: ink.borderLight,
    },
    rowLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    rowTexts: {
      flex: 1,
      gap: 2,
    },
    rowTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    rowHint: {
      fontSize: 12,
      color: ink.inkSecondary,
    },
    logoutBtn: {
      height: 48,
      borderRadius: 24,
      backgroundColor: ink.dangerBg,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    logoutBtnText: {
      color: ink.dangerText,
      fontWeight: "700",
      fontSize: 15,
    },
    backdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.45)",
      justifyContent: "center",
      padding: 20,
    },
    modalCard: {
      backgroundColor: ink.bgElevated,
      borderRadius: 20,
      borderWidth: isDark ? 1 : 0,
      borderColor: ink.borderCard,
      padding: 20,
      gap: 12,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    modalBody: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      lineHeight: 20,
    },
    input: {
      height: 46,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      paddingHorizontal: 12,
      fontSize: 15,
      color: ink.inkStrong,
    },
    deleteInput: {
      height: 46,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      fontSize: 15,
      color: ink.inkStrong,
    },
    modalActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 10,
      marginTop: 4,
    },
    cancelBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: ink.bgChip,
    },
    cancelBtnText: {
      color: ink.inkPrimary,
      fontWeight: "600",
    },
    primaryModalBtn: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 999,
      alignItems: "center",
    },
    primaryModalBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 14,
    },
    deleteConfirmBtn: {
      backgroundColor: theme.accentStrong,
      borderRadius: 999,
      paddingHorizontal: 18,
      paddingVertical: 10,
      alignItems: "center",
    },
    sheetBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.43)",
      justifyContent: "flex-end",
    },
    sheetCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      gap: 12,
    },
    sheetDragBar: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: ink.borderInput,
    },
    sheetHead: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    subLabel: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    themeOptionCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
    },
    themeSwatchBadge: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    themeSwatchDot: {
      width: 18,
      height: 18,
      borderRadius: 9,
    },
    themeOptionName: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    themePreviewBox: {
      borderRadius: 14,
      padding: 14,
      gap: 3,
    },
    themePreviewHeading: {
      fontSize: 14.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    themePreviewSample: {
      fontSize: 14,
      fontWeight: "700",
      marginTop: 4,
    },
    fullDoneBtn: {
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
    },
    actionTile: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      backgroundColor: ink.bgMuted,
      padding: 13,
      borderRadius: 12,
    },
    dangerTile: {
      backgroundColor: ink.dangerBg,
    },
    actionTileText: {
      fontSize: 14,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    monoMeta: {
      fontSize: 11.5,
      color: ink.inkSecondary,
      fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    },
    feedbackArea: {
      height: 88,
      paddingTop: 10,
      textAlignVertical: "top",
    },
    exportChipRow: {
      flexDirection: "row",
      gap: 8,
      paddingVertical: 2,
    },
    exportChip: {
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 999,
    },
    exportChipText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    exportToggleRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingVertical: 4,
    },
    exportBtnRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 4,
    },
    securityScrollBody: {
      gap: 12,
      paddingBottom: 12,
    },
    securitySection: {
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      padding: 12,
      gap: 8,
    },
    inlineInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    smallRefreshPill: {
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      minHeight: 32,
      justifyContent: "center",
    },
    smallRefreshText: {
      fontSize: 12,
      fontWeight: "700",
    },
    mcpRawBanner: {
      borderWidth: 1,
      borderRadius: 12,
      padding: 10,
      gap: 8,
    },
    mcpRawTitle: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    mcpRawCode: {
      fontSize: 12,
      color: ink.inkPrimary,
      backgroundColor: ink.bgCard,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    },
    mcpActionRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    mcpOutlineBtn: {
      minHeight: 38,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      justifyContent: "center",
    },
    mcpOutlineBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    mcpTokenList: {
      gap: 6,
    },
    mcpTokenRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgMuted,
    },
    mcpTokenName: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    mcpRevokeBtn: {
      minHeight: 36,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      justifyContent: "center",
    },
    mcpRevokeBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
    },
  });
