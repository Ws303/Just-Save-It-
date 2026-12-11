import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { runGuardedBusyAction } from "../../src/actionGuards";
import { setDetailNavContext } from "../../src/detailNavContext";
import { subscribeWorkspaceRealtime } from "../../src/realtimeWorkspace";
import {
  createFolder,
  deleteLinkItem,
  fetchWorkspace,
  flushOfflineQueue,
  getOfflineQueueCount,
  patchLinkItem,
  previewLinkUrl,
  resolveFolderCoverUrl,
  saveLinkItem,
  saveReminder,
  syncRemindersFromServer,
  type PreviewUrlResponsePayload,
} from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { getCachedLanguage, pickMobileLang } from "../../src/i18n";
import { useI18n } from "../../src/useI18n";
import {
  MOBILE_CONTENT_TYPE_FILTERS,
  MOBILE_PLATFORM_FILTERS,
  filterMobileLinkItems,
  findDuplicateLinkItems,
  formatCardDisplayTitle,
  formatRemindTimeAndZone,
  getSocialPostLinkWarning,
  formatMobilePlatformLabel,
  inferMobileDomain,
  inferMobilePlatform,
  isGenericOrNoisyTitle,
  isOwnedWatchLaterFolder,
  resolveMobileThumbUrl,
  scrubGenericPlatformTitle,
  canDeleteMobileItem,
  canEditMobileItemContent,
} from "../../src/itemHelpers";
import {
  getAuthGeneration,
  resolveSessionUserId,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadSession,
  type MobileFolderItem,
  type MobileLinkItem,
  type MobileReminderItem,
  type WorkflowStatus,
} from "../../src/storage";

const CHERRY_SELECTED_IMG = require("../../assets/figma/cherry-selected.png");
const CHERRY_UNSELECTED_IMG = require("../../assets/figma/cherry-unselected.png");
const HOME_MASCOT_IMG = require("../../assets/figma/home-cherry-mascot.png");
const QUICK_SAVE_TAGS_TH = ["#คาเฟ่", "#ไอเดีย", "#เที่ยว", "#อาหาร", "#อ่านทีหลัง"];
const QUICK_SAVE_TAGS_EN = ["#cafe", "#ideas", "#travel", "#food", "#readlater"];
type QuickReminderPreset = "none" | "2h" | "tomorrow18" | "3d";

function isReadStatus(raw?: string): boolean {
  const s = String(raw || "inbox").toLowerCase();
  return s === "done" || s === "read" || s === "archived";
}

function inferDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function formatReminderWhen(raw?: string | null, lang: string = "th"): string {
  if (!raw) return pickMobileLang(getCachedLanguage(), "เตือนความจำตามกำหนด", "Scheduled reminder");
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return pickMobileLang(getCachedLanguage(), "เตือนความจำตามกำหนด", "Scheduled reminder");
  return d.toLocaleString(lang === "en" ? "en-GB" : "th-TH", { dateStyle: "short", timeStyle: "short", hour12: false });
}

export default function HomeFeedScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{
    sharedUrl?: string;
    sharedTitle?: string;
    addToFolderId?: string;
    openQuickSave?: string;
  }>();
  const initialCache = getMemoryCachedWorkspace();

  const { ink, theme, isDark } = useAppColors();
  const { t, tr, lang } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [items, setItems] = useState<MobileLinkItem[]>(() => initialCache?.items || []);
  const [folders, setFolders] = useState<MobileFolderItem[]>(() => initialCache?.folders || []);
  const [reminders, setReminders] = useState<MobileReminderItem[]>(() => initialCache?.reminders || []);
  const [loading, setLoading] = useState<boolean>(() => !(initialCache?.items?.length || initialCache?.folders?.length));
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [queueCount, setQueueCount] = useState(0);

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "unread" | "read" | "favorite">("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [contentTypeFilter, setContentTypeFilter] = useState<string>("all");
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);

  // Notifications Modal & Post Action Sheet
  const [notifOpen, setNotifOpen] = useState(false);
  const [menuItem, setMenuItem] = useState<MobileLinkItem | null>(null);
  const [moveFolderItem, setMoveFolderItem] = useState<MobileLinkItem | null>(null);

  // Quick Save Modal (319:541)
  const [modalOpen, setModalOpen] = useState(false);
  const [saveUrl, setSaveUrl] = useState("");
  const [saveTitle, setSaveTitle] = useState("");
  const [saveNote, setSaveNote] = useState("");
  const [saveTags, setSaveTags] = useState("");
  const [saveFolderId, setSaveFolderId] = useState<string | null>(null);
  const [selfUserId, setSelfUserId] = useState<string>("");
  const [saveStatus, setSaveStatus] = useState<WorkflowStatus>("inbox");
  const [saveReminderPreset, setSaveReminderPreset] = useState<QuickReminderPreset>("none");
  const [saving, setSaving] = useState(false);
  const [inlineFolderOpen, setInlineFolderOpen] = useState(false);
  const [inlineFolderName, setInlineFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewUrlResponsePayload | null>(null);
  const saveSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const favInFlightRef = useRef<Set<string>>(new Set());
  const seenInFlightRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const postModalAlertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const socialWarning = useMemo(() => getSocialPostLinkWarning(saveUrl), [saveUrl]);
  const duplicateMatch = useMemo(() => {
    const local = findDuplicateLinkItems(saveUrl, items);
    const previewItems = Array.isArray(previewData?.existing_items) ? previewData.existing_items : [];
    const previewCount = Number(previewData?.existing_count || previewItems.length || 0);
    const seenIds = new Set<string>();
    for (const item of local.items) {
      if (item?.id) seenIds.add(item.id);
    }
    for (const item of previewItems) {
      if (item?.id) seenIds.add(item.id);
    }
    const count = Math.max(seenIds.size, local.count, previewCount);
    if (count <= 0) return null;
    const primaryLocal = local.items[0] || null;
    const primaryPreview = previewItems[0] || null;
    const primaryTitle = primaryLocal
      ? formatCardDisplayTitle(primaryLocal) || primaryLocal.url
      : String(primaryPreview?.title || saveUrl.trim());
    const primaryFolderId = primaryLocal?.folder_id ?? primaryPreview?.folder_id ?? null;
    const primaryFolderName =
      primaryPreview?.folder_name ||
      folders.find((f) => f.id === primaryFolderId)?.name ||
      tr("รวมไว้ดูทีหลัง", "Watch Later");
    return { count, primaryTitle, primaryFolderName };
  }, [saveUrl, items, previewData, folders, tr]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      saveSeqRef.current += 1;
      previewSeqRef.current += 1;
      if (postModalAlertTimerRef.current) {
        clearTimeout(postModalAlertTimerRef.current);
        postModalAlertTimerRef.current = null;
      }
    };
  }, []);

  function showPostModalAlert(title: string, message: string) {
    if (!mountedRef.current) return;
    if (Platform.OS === "ios") {
      if (postModalAlertTimerRef.current) clearTimeout(postModalAlertTimerRef.current);
      postModalAlertTimerRef.current = setTimeout(() => {
        postModalAlertTimerRef.current = null;
        if (mountedRef.current) Alert.alert(title, message);
      }, 320);
      return;
    }
    Alert.alert(title, message);
  }

  // theme managed via useAppColors

  const loadAll = useCallback(async () => {
    const startGen = getAuthGeneration();
    const sess = await loadSession();
    if (getAuthGeneration() === startGen) setSelfUserId(resolveSessionUserId(sess));
    if (getAuthGeneration() !== startGen || !sess?.access_token) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const cached = await loadCachedWorkspace();
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    if (cached.items.length > 0 || cached.folders.length > 0) {
      setItems((prev) => (prev.length ? prev : cached.items));
      setFolders((prev) => (prev.length ? prev : cached.folders));
      setReminders((prev) => (prev.length ? prev : cached.reminders));
      setLoading(false);
    }

    const flushed = await flushOfflineQueue();
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    const pendingCount = flushed.remaining || (await getOfflineQueueCount());
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setQueueCount(pendingCount);

    const ws = await fetchWorkspace();
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setOffline(ws.offline);
    setItems(ws.items);
    setFolders(ws.folders);
    setReminders(ws.reminders);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let cleanupSocket: (() => void) | null = null;
      const startGen = getAuthGeneration();
      void loadAll();

      const connectRealtime = () => {
        void loadSession()
          .then((sess) => {
            if (!active || getAuthGeneration() !== startGen) return;
            if (cleanupSocket) {
              cleanupSocket();
              cleanupSocket = null;
            }
            const token = String(sess?.access_token || "").trim();
            if (!token) return;
            cleanupSocket = subscribeWorkspaceRealtime({
              accessToken: token,
              getAccessToken: async () =>
                String((await loadSession().catch(() => null))?.access_token || "").trim() || null,
              onEvent: () => {
                if (active && getAuthGeneration() === startGen) {
                  void loadAll();
                }
              },
            });
          })
          .catch(() => {});
      };

      connectRealtime();
      let prevState = AppState.currentState;
      const appSub = AppState.addEventListener("change", (nextState) => {
        const wasBg = prevState === "background" || prevState === "inactive";
        prevState = nextState;
        if (wasBg && nextState === "active" && active) {
          connectRealtime();
          void loadAll();
        }
      });

      return () => {
        active = false;
        appSub.remove();
        if (cleanupSocket) {
          cleanupSocket();
          cleanupSocket = null;
        }
      };
    }, [loadAll]),
  );

  const handleFetchPreview = useCallback(async (rawTargetUrl: string) => {
    const cleanUrl = rawTargetUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl) || getSocialPostLinkWarning(cleanUrl)) return;
    await runGuardedBusyAction(previewSeqRef, setPreviewing, async (isStale) => {
      const res = await previewLinkUrl(cleanUrl);
      if (isStale() || !res.ok || !res.data) return;
      setPreviewData(res.data);
      const pvTitle = formatCardDisplayTitle(res.data);
      setSaveTitle((prev) => {
        if (!prev.trim() || isGenericOrNoisyTitle(prev, res.data?.platform || "", cleanUrl)) {
          return scrubGenericPlatformTitle(pvTitle, res.data?.platform || "", cleanUrl) || pvTitle;
        }
        return prev;
      });
    });
  }, []);

  useEffect(() => {
    if (typeof params.sharedUrl === "string" && params.sharedUrl.trim()) {
      const sharedClean = params.sharedUrl.trim();
      const rawSharedTitle = typeof params.sharedTitle === "string" ? params.sharedTitle : "";
      const cleanSharedTitle = scrubGenericPlatformTitle(rawSharedTitle, "", sharedClean);
      setSaveUrl(sharedClean);
      setSaveTitle(cleanSharedTitle);
      setPreviewData(null);
      setModalOpen(true);
      void handleFetchPreview(sharedClean);
      router.setParams({ sharedUrl: undefined, sharedTitle: undefined });
    }
  }, [params.sharedUrl, params.sharedTitle, handleFetchPreview, router]);

  useEffect(() => {
    if (typeof params.addToFolderId === "string" && params.addToFolderId.trim()) {
      const targetId = params.addToFolderId.trim();
      setSaveFolderId(targetId === "virtual-inbox" ? null : targetId);
      setModalOpen(true);
      router.setParams({ addToFolderId: undefined });
    }
  }, [params.addToFolderId, router]);

  useEffect(() => {
    if (params.openQuickSave === "1") {
      setSaveFolderId(null);
      setModalOpen(true);
      router.setParams({ openQuickSave: undefined });
    }
  }, [params.openQuickSave, router]);

  const folderNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) {
      if (f?.id) map.set(f.id, f.name || "");
    }
    return map;
  }, [folders]);

  const itemById = useMemo(() => {
    const map = new Map<string, MobileLinkItem>();
    for (const it of items) {
      if (it?.id) map.set(it.id, it);
    }
    return map;
  }, [items]);

  const activeReminders = useMemo(
    () =>
      reminders.filter(
        (r) => r && r.enabled !== false && r.is_enabled !== false && String(r.status || "").toLowerCase() !== "cancelled",
      ),
    [reminders],
  );

  const hasActiveFilters =
    statusFilter !== "all" ||
    Boolean(searchText.trim()) ||
    platformFilter !== "all" ||
    contentTypeFilter !== "all";
  const advancedFilterCount =
    (platformFilter !== "all" ? 1 : 0) + (contentTypeFilter !== "all" ? 1 : 0);

  const filteredItems = useMemo(() => {
    return filterMobileLinkItems(items, {
      statusFilter,
      searchText,
      platformFilter,
      contentTypeFilter,
      getFolderName: (item) => (item.folder_id ? folderNameById.get(item.folder_id) || "" : ""),
    });
  }, [items, folderNameById, searchText, statusFilter, platformFilter, contentTypeFilter]);

  const displayedItems = filteredItems;

  function closeQuickSaveModal() {
    saveSeqRef.current += 1;
    previewSeqRef.current += 1;
    setSaving(false);
    setPreviewing(false);
    setModalOpen(false);
    setInlineFolderOpen(false);
    setInlineFolderName("");
    setSaveUrl("");
    setSaveTitle("");
    setSaveNote("");
    setSaveTags("");
    setSaveFolderId(null);
    setSaveStatus("inbox");
    setSaveReminderPreset("none");
    setPreviewData(null);
  }

  function hasQuickTag(tagWithHash: string): boolean {
    const needle = tagWithHash.replace(/^#/, "").trim().toLowerCase();
    return saveTags
      .split(/[\s,]+/)
      .some((t) => t.replace(/^#/, "").trim().toLowerCase() === needle);
  }

  function toggleQuickSaveTag(tagWithHash: string) {
    const needle = tagWithHash.replace(/^#/, "").trim().toLowerCase();
    const parts = saveTags
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const exists = parts.some((t) => t.replace(/^#/, "").toLowerCase() === needle);
    const next = exists
      ? parts.filter((t) => t.replace(/^#/, "").toLowerCase() !== needle)
      : [...parts, tagWithHash];
    setSaveTags(next.join(" "));
  }

  async function handleInlineCreateFolder() {
    const name = inlineFolderName.trim();
    if (!name) {
      Alert.alert(tr("กรุณาระบุชื่อโฟลเดอร์", "Please enter a folder name"));
      return;
    }
    const startGen = getAuthGeneration();
    setCreatingFolder(true);
    try {
      const res = await createFolder(name, "");
      if (getAuthGeneration() !== startGen) return;
      if (!res.ok || !res.data) {
        Alert.alert(tr("สร้างโฟลเดอร์ไม่สำเร็จ", "Failed to create folder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      const created = res.data;
      setFolders((prev) => [...prev.filter((f) => f.id !== created.id), created]);
      setSaveFolderId(created.id);
      setInlineFolderName("");
      setInlineFolderOpen(false);
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleQuickSave() {
    const cleanUrl = saveUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      Alert.alert(tr("URL ไม่ถูกต้อง", "Invalid URL"), tr("กรุณาระบุลิงก์ที่ขึ้นต้นด้วย http:// หรือ https://", "Please enter a URL starting with http:// or https://"));
      return;
    }
    await runGuardedBusyAction(saveSeqRef, setSaving, async (isStale) => {
      const startGen = getAuthGeneration();
      const chosenPreset = saveReminderPreset;
      const chosenStatus = saveStatus;
      const parsedTags = saveTags
        .split(/[\s,]+/)
        .map((t) => t.replace(/^#/, "").trim())
        .filter(Boolean);

      const cleanedTitle = scrubGenericPlatformTitle(
        saveTitle.trim(),
        previewData?.platform || "",
        cleanUrl,
      );
      const matchedPv = previewData && previewData.url === cleanUrl ? previewData : null;
      const pvThumb = matchedPv ? resolveMobileThumbUrl(matchedPv) : "";

      const res = await saveLinkItem({
        url: cleanUrl,
        title: cleanedTitle || (matchedPv?.title ? formatCardDisplayTitle(matchedPv) : undefined),
        description: matchedPv?.description ?? undefined,
        thumbnail_url: pvThumb || undefined,
        image_url: matchedPv?.image_url ?? undefined,
        media_items: Array.isArray(matchedPv?.media_items) ? matchedPv.media_items : undefined,
        embed_url: matchedPv?.embed_url ?? undefined,
        embed_type: matchedPv?.embed_type ?? undefined,
        platform: matchedPv?.platform ?? undefined,
        note: saveNote.trim() || undefined,
        tags: parsedTags.length ? parsedTags : undefined,
        folder_id: saveFolderId,
        status: saveStatus,
      });
      if (isStale() || getAuthGeneration() !== startGen) return;
      if (!res.ok) {
        Alert.alert(tr("บันทึกไม่สำเร็จ", "Failed to save"), res.error || tr("กรุณาลองใหม่อีกครั้ง", "Please try again"));
        return;
      }
      const createdId = typeof res.data?.id === "string" ? res.data.id : "";
      const resRecord =
        res.data && typeof res.data === "object" ? (res.data as Record<string, unknown>) : null;
      const wasDuplicate = Boolean(resRecord?.is_duplicate ?? resRecord?.deduplicated);
      const totalCopies = Number(
        resRecord?.total_copies ?? (Number(resRecord?.duplicate_count ?? 1) + 1),
      );
      let reminderWarning = "";
      if (!res.queued && createdId && chosenPreset !== "none" && chosenStatus !== "done") {
        const now = new Date();
        const remDt =
          chosenPreset === "2h"
            ? new Date(now.getTime() + 2 * 3600 * 1000)
            : chosenPreset === "tomorrow18"
              ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 18, 0, 0, 0)
              : new Date(now.getTime() + 72 * 3600 * 1000);
        const { remind_time, timezone } = formatRemindTimeAndZone(remDt);
        const remRes = await saveReminder(createdId, {
          schedule_type: "once",
          remind_at: remDt.toISOString(),
          remind_time,
          timezone,
          repeat_every_days: null,
        });
        if (isStale() || getAuthGeneration() !== startGen) return;
        if (!remRes.ok) {
          reminderWarning = remRes.error || tr("สามารถเข้าไปตั้งเตือนภายหลังได้ที่หน้ารายละเอียดลิงก์", "You can set a reminder later on the link detail screen");
        } else {
          await syncRemindersFromServer().catch(() => {});
          if (isStale() || getAuthGeneration() !== startGen) return;
        }
      }
      closeQuickSaveModal();
      if (wasDuplicate) {
        showPostModalAlert(
          tr("บันทึกซ้ำเป็นรายการใหม่แล้ว", "Saved as a separate copy"),
          reminderWarning
            ? tr(
                `สร้างรายการแยกใหม่แล้ว (รวม ${totalCopies} รายการ) แต่ตั้งเตือนไม่สำเร็จ: ${reminderWarning}`,
                `Created a separate copy (${totalCopies} total), but reminder failed: ${reminderWarning}`,
              )
            : tr(
                `สร้างรายการแยกใหม่ในคลังแล้ว (รวม ${totalCopies} รายการ)`,
                `Created a separate copy in your library (${totalCopies} total)`,
              ),
        );
      } else if (reminderWarning) {
        showPostModalAlert(tr("บันทึกลิงก์แล้ว แต่ตั้งเตือนไม่สำเร็จ", "Link saved, but reminder failed"), reminderWarning);
      } else if (res.queued) {
        showPostModalAlert(tr("บันทึกเข้า Offline Queue แล้ว", "Saved to Offline Queue"), tr("ระบบจะอัปโหลดขึ้น Cloud อัตโนมัติเมื่อออนไลน์", "Will upload to Cloud automatically when online"));
      }
      void loadAll();
    });
  }

  const flipFav = (list: MobileLinkItem[], id: string, v: boolean) =>
    list.map((it) => (it.id === id ? { ...it, is_favorite: v } : it));

  async function toggleFavorite(item: MobileLinkItem) {
    const startGen = getAuthGeneration(), q = favInFlightRef.current;
    if (!item.id || q.has(item.id) || !canEditMobileItemContent(item, folders, selfUserId)) return;
    q.add(item.id);
    const v = !item.is_favorite;
    setItems((p) => flipFav(p, item.id, v));
    const res = await patchLinkItem(item.id, { is_favorite: v }).finally(() => q.delete(item.id));
    if (getAuthGeneration() !== startGen) return;
    if (!res.ok) setItems((p) => flipFav(p, item.id, !v));
  }

  async function handleToggleSeenMenu(item: MobileLinkItem) {
    const startGen = getAuthGeneration();
    if (!item.id || seenInFlightRef.current.has(item.id)) return;
    seenInFlightRef.current.add(item.id);
    const prevStatus = item.status;
    const nextStatus: WorkflowStatus = isReadStatus(prevStatus) ? "inbox" : "done";
    setMenuItem(null);
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: nextStatus } : it)));
    try {
      const res = await patchLinkItem(item.id, { status: nextStatus });
      if (getAuthGeneration() !== startGen) return;
      if (!res.ok) {
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, status: prevStatus } : it)));
      }
    } finally {
      seenInFlightRef.current.delete(item.id);
    }
  }

  function handleOpenUrlFromMenu(item: MobileLinkItem) {
    setMenuItem(null);
    const raw = String(item.url || "").trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(raw)) {
      Alert.alert(tr("ลิงก์ไม่ปลอดภัย", "Unsafe URL"), tr("อนุญาตเปิดเฉพาะลิงก์ http หรือ https เท่านั้น", "Only http or https links are allowed"));
      return;
    }
    void Linking.openURL(raw).catch(() => {
      Alert.alert(tr("ไม่สามารถเปิดลิงก์ได้", "Unable to open link"), tr("กรุณาตรวจสอบแอปเบราว์เซอร์ในเครื่อง", "Please check your device browser"));
    });
  }

  async function handleMoveToFolder(item: MobileLinkItem, nextFolderId: string | null) {
    const startGen = getAuthGeneration();
    setMoveFolderItem(null);
    const prevFolderId = item.folder_id ?? null;
    const prevPinned = item.is_pinned;
    const prevPinnedAt = item.pinned_at ?? null;
    if (prevFolderId === nextFolderId) return;
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? { ...it, folder_id: nextFolderId, is_pinned: false, pinned_at: null }
          : it,
      ),
    );
    const res = await patchLinkItem(item.id, { folder_id: nextFolderId });
    if (getAuthGeneration() !== startGen) return;
    if (!res.ok) {
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? { ...it, folder_id: prevFolderId, is_pinned: prevPinned, pinned_at: prevPinnedAt }
            : it,
        ),
      );
      Alert.alert(tr("ย้ายโฟลเดอร์ไม่สำเร็จ", "Failed to move folder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      return;
    }
    if (res.data) {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, ...res.data } : it)));
    }
  }

  function handleDeleteFromMenu(item: MobileLinkItem) {
    const startGen = getAuthGeneration();
    setMenuItem(null);
    Alert.alert(tr("ลบลิงก์นี้?", "Delete this link?"), tr("ลิงก์จะถูกลบออกจากพื้นที่ทำงานของคุณ", "This link will be removed from your workspace"), [
      { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
      {
        text: tr("ลบ", "Delete"),
        style: "destructive",
        onPress: () => {
          if (getAuthGeneration() !== startGen) return;
          void deleteLinkItem(item.id).then((res) => {
            if (getAuthGeneration() !== startGen) return;
            if (res.ok) {
              setItems((prev) => prev.filter((it) => it.id !== item.id));
            } else {
              Alert.alert(tr("ลบไม่สำเร็จ", "Failed to delete"), res.error || tr("กรุณาลองใหม่", "Please try again"));
            }
          });
        },
      },
    ]);
  }

  const handleResumeUnread = useCallback(() => {
    const unreadItems = items.filter((it) => !isReadStatus(it.status));
    if (unreadItems[0]?.id) {
      setDetailNavContext({
        ids: unreadItems.map((it) => it.id),
        label: t("filterUnviewed"),
        authGeneration: getAuthGeneration(),
      });
      router.push(`/item/${encodeURIComponent(unreadItems[0].id)}`);
    } else {
      setStatusFilter("unread");
    }
  }, [items, router, t]);

  function resetAllFilters() {
    setSearchText("");
    setStatusFilter("all");
    setPlatformFilter("all");
    setContentTypeFilter("all");
    setFilterDrawerOpen(false);
  }

  const homeHeaderElement = useMemo(() => {
    const primaryWatchLater = folders.find((f) => isOwnedWatchLaterFolder(f));
    const homeFolders = folders
      .filter((f) => !primaryWatchLater || f.id !== primaryWatchLater.id)
      .slice(0, 6);
    const unreadCount = items.filter((it) => !isReadStatus(it.status)).length;
    const showBanner = !hasActiveFilters && items.length > 0 && unreadCount > 0;

    return (
      <View style={styles.feedHeaderBlock}>
        {showBanner ? (
          <View style={styles.resumeBanner}>
            <View style={styles.resumeCopy}>
              <Text style={styles.resumeTitle}>{tr("กลับมาดู\nสิ่งที่บันทึกไว้กันเถอะ", "Revisit your\nsaved links")}</Text>
              <Pressable style={styles.resumeCta} onPress={handleResumeUnread}>
                <Text style={styles.resumeCtaText}>{t("seeUnviewedLinks")}</Text>
                <Ionicons name="chevron-forward" size={14} color={ink.inkPrimary} />
              </Pressable>
            </View>
            <Image source={HOME_MASCOT_IMG} style={styles.resumeMascot} resizeMode="contain" />
          </View>
        ) : null}

        <View style={styles.sectionBlock}>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>{tr("โฟลเดอร์ของฉัน", "My folders")}</Text>
            <Pressable hitSlop={8} onPress={() => router.push("/(tabs)/folders")}>
              <Text style={styles.sectionActionLink}>{t("viewAll")}</Text>
            </Pressable>
          </View>

          {homeFolders.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.folderStripRow}
            >
              {homeFolders.map((f) => {
                const folderItems = items.filter((it) => it.folder_id === f.id);
                const customCover = resolveFolderCoverUrl(f.cover_url);
                const thumbs = folderItems.map((it) => resolveMobileThumbUrl(it)).filter(Boolean).slice(0, 4);
                const cnt = typeof f.item_count === "number" ? f.item_count : folderItems.length;

                return (
                  <Pressable
                    key={f.id}
                    style={styles.homeFolderCard}
                    onPress={() => router.push(`/folder/${encodeURIComponent(f.id)}`)}
                  >
                    <View style={styles.homeFolderThumbWrap}>
                      {customCover ? (
                        <Image source={{ uri: customCover }} style={styles.fullImg} resizeMode="cover" />
                      ) : thumbs.length >= 2 ? (
                        <View style={styles.collageGrid}>
                          {[0, 1, 2, 3].map((idx) => (
                            <View key={`c-${f.id}-${idx}`} style={styles.collageCell}>
                              {thumbs[idx] ? (
                                <Image source={{ uri: thumbs[idx] }} style={styles.fullImg} resizeMode="cover" />
                              ) : (
                                <Ionicons name="image-outline" size={11} color={ink.inkSecondary} />
                              )}
                            </View>
                          ))}
                        </View>
                      ) : thumbs[0] ? (
                        <Image source={{ uri: thumbs[0] }} style={styles.fullImg} resizeMode="cover" />
                      ) : (
                        <Ionicons name="folder-outline" size={22} color={ink.inkSecondary} />
                      )}
                    </View>
                    <Text style={styles.homeFolderName} numberOfLines={1}>
                      {f.name}
                    </Text>
                    <Text style={styles.homeFolderCount}>{t("itemsCount", { n: cnt })}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <Pressable
              style={styles.emptyFolderCard}
              onPress={() => router.push("/(tabs)/folders")}
            >
              <Ionicons name="add" size={20} color={theme.accentText} />
              <Text style={styles.emptyFolderCardText}>{t("createFirstFolder")}</Text>
            </Pressable>
          )}
        </View>

        <View style={[styles.sectionHead, { marginTop: 4 }]}>
          <Text style={styles.sectionTitle}>{t("recentlySaved")}</Text>
          <Text style={styles.sectionHint}>{filteredItems.length} {tr("รายการ", "items")}</Text>
        </View>
      </View>
    );
  }, [folders, items, hasActiveFilters, styles, ink, theme, filteredItems.length, tr, t, router, handleResumeUnread]);

  return (
    <View style={[styles.root, { paddingTop: Math.max(10, insets.top), backgroundColor: ink.bgApp }]}>
      <View style={styles.homeHeader}>
        <View style={styles.brandCol}>
          <Text style={styles.brandHeading}>Sherlink</Text>
          {offline || queueCount > 0 ? (
            <Text style={styles.syncHint}>
              {offline ? tr("โหมดออฟไลน์", "Offline mode") : tr("กำลังเชื่อมต่อ", "Syncing")}
              {queueCount > 0 ? ` · ${tr(`ค้างซิงก์ ${queueCount}`, `${queueCount} pending`)}` : ""}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerActions}>
          <Pressable
            style={[styles.addPillBtn, { backgroundColor: theme.accent }]}
            onPress={() => setModalOpen(true)}
          >
            <Ionicons name="add" size={16} color="#FFFFFF" />
            <Text style={styles.addPillText}>{tr("เพิ่มลิงก์", "Add link")}</Text>
          </Pressable>
          <Pressable style={styles.bellBtn} onPress={() => setNotifOpen(true)}>
            <Ionicons name="notifications-outline" size={19} color={ink.inkPrimary} />
            {activeReminders.length > 0 ? (
              <View style={[styles.bellDot, { backgroundColor: theme.accent }]} />
            ) : null}
          </Pressable>
        </View>
      </View>

      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={ink.inkPrimary} />
          <TextInput
            style={styles.searchInput}
            placeholder={t("searchLinksPlaceholder")}
            placeholderTextColor={ink.inkSecondary}
            value={searchText}
            onChangeText={setSearchText}
          />
          {searchText ? (
            <Pressable hitSlop={8} onPress={() => setSearchText("")}>
              <Ionicons name="close-circle" size={17} color={ink.inkSecondary} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          {(
            [
              { id: "all", label: t("filterAll") },
              { id: "unread", label: t("filterUnviewed") },
              { id: "read", label: t("filterViewed") },
              { id: "favorite", label: tr("ชื่นชอบ", "Favorites"), hasCherry: true },
            ] as const
          ).map((st) => {
            const active = statusFilter === st.id;
            return (
              <Pressable
                key={st.id}
                style={[
                  styles.filterPill,
                  active && {
                    backgroundColor: theme.soft,
                    borderWidth: 1,
                    borderColor: theme.softBorder,
                  },
                ]}
                onPress={() => setStatusFilter(st.id)}
              >
                {"hasCherry" in st && st.hasCherry ? (
                  <Image source={CHERRY_SELECTED_IMG} style={styles.chipCherry} resizeMode="contain" />
                ) : null}
                <Text
                  style={[
                    styles.filterPillText,
                    active && { color: theme.accentText, fontWeight: "700" },
                  ]}
                >
                  {st.label}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            style={[
              styles.filterPill,
              styles.filterTogglePill,
              (filterDrawerOpen || advancedFilterCount > 0) && {
                backgroundColor: theme.soft,
                borderWidth: 1,
                borderColor: theme.softBorder,
              },
            ]}
            hitSlop={6}
            onPress={() => setFilterDrawerOpen((v) => !v)}
          >
            <Ionicons
              name="options-outline"
              size={14}
              color={filterDrawerOpen || advancedFilterCount > 0 ? theme.accentText : ink.inkNav}
            />
            <Text
              style={[
                styles.filterPillText,
                (filterDrawerOpen || advancedFilterCount > 0) && {
                  color: theme.accentText,
                  fontWeight: "700",
                },
              ]}
            >
              {t("filters")}
              {advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ""}
            </Text>
          </Pressable>
        </ScrollView>

        {filterDrawerOpen ? (
          <View style={styles.advancedFilterDrawer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {MOBILE_PLATFORM_FILTERS.map((platId) => {
                const active = platformFilter === platId;
                const label =
                  platId === "all"
                    ? t("allPlatforms")
                    : platId === "youtube"
                      ? "YouTube"
                      : platId === "tiktok"
                        ? "TikTok"
                        : platId === "instagram"
                          ? "IG"
                          : platId === "facebook"
                            ? "Facebook"
                            : platId === "x"
                              ? "X"
                              : platId === "lemon8"
                                ? "Lemon8"
                                : t("website");
                return (
                  <Pressable
                    key={platId}
                    style={[
                      styles.filterPill,
                      active && {
                        backgroundColor: theme.soft,
                        borderWidth: 1,
                        borderColor: theme.softBorder,
                      },
                    ]}
                    hitSlop={6}
                    onPress={() => setPlatformFilter(platId)}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        active && { color: theme.accentText, fontWeight: "700" },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {MOBILE_CONTENT_TYPE_FILTERS.map((typeId) => {
                const active = contentTypeFilter === typeId;
                const label =
                  typeId === "all"
                    ? t("allTypes")
                    : typeId === "video"
                      ? t("typeVideo")
                      : typeId === "image"
                        ? t("typeImage")
                        : typeId === "social"
                          ? t("typeSocial")
                          : t("typeArticle");
                return (
                  <Pressable
                    key={typeId}
                    style={[
                      styles.filterPill,
                      active && {
                        backgroundColor: theme.soft,
                        borderWidth: 1,
                        borderColor: theme.softBorder,
                      },
                    ]}
                    hitSlop={6}
                    onPress={() => setContentTypeFilter(typeId)}
                  >
                    <Text
                      style={[
                        styles.filterPillText,
                        active && { color: theme.accentText, fontWeight: "700" },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      ) : (
        <FlatList
          data={displayedItems}
          keyExtractor={(it) => it.id}
          ListHeaderComponent={homeHeaderElement}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={theme.accent}
              onRefresh={() => {
                setRefreshing(true);
                void loadAll();
              }}
            />
          }
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: 112 + insets.bottom },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconBadge}>
                <Ionicons name="bookmark" size={22} color={theme.accentText} />
              </View>
              <Text style={styles.emptyTitle}>
                {hasActiveFilters
                  ? t("noMatchingLinks")
                  : tr("ยังไม่มีลิงก์ที่บันทึกไว้", "No saved links yet")}
              </Text>
              <Text style={styles.emptySub}>
                {hasActiveFilters
                  ? tr("ลองปรับคำค้นหาหรือล้างตัวกรองเพื่อดูลิงก์ทั้งหมด", "Try adjusting your search or resetting filters to view all links.")
                  : tr(
                      tr('กดปุ่ม "+ เพิ่มลิงก์" ด้านบน หรือแชร์ลิงก์จากแอปอื่นมาที่ Sherlink', 'Tap "+ Add link" above or share a link from another app to Sherlink'),
                      'Tap "+ Add link" above or share a link from another app to Sherlink.',
                    )}
              </Text>
              {hasActiveFilters ? (
                <Pressable
                  style={[styles.emptyCtaBtn, { backgroundColor: theme.accent, minHeight: 44 }]}
                  onPress={resetAllFilters}
                >
                  <Text style={styles.emptyCtaText}>{t("resetFilters")}</Text>
                </Pressable>
              ) : (
                <Pressable
                  style={[styles.emptyCtaBtn, { backgroundColor: theme.accent, minHeight: 44 }]}
                  onPress={() => setModalOpen(true)}
                >
                  <Text style={styles.emptyCtaText}>{tr("+ เพิ่มลิงก์แรกของฉัน", "+ Add my first link")}</Text>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item }) => {
            const seen = isReadStatus(item.status);
            const thumbUri = resolveMobileThumbUrl(item);
            const platLabel = formatMobilePlatformLabel(item);
            const folderLabel = (item.folder_id && folderNameById.get(item.folder_id)) || t("uncategorized");
            const codeBadge = String(platLabel || "WEB").slice(0, 3).toUpperCase();
            const canEditItem = canEditMobileItemContent(item, folders, selfUserId);

            return (
              <Pressable
                style={styles.figmaLinkCard}
                onPress={() => {
                  const navLabel =
                    searchText.trim() || platformFilter !== "all" || contentTypeFilter !== "all"
                      ? tr("ผลการกรอง", "Filtered")
                      : statusFilter === "unread"
                        ? t("filterUnviewed")
                        : statusFilter === "read"
                          ? t("filterViewed")
                          : statusFilter === "favorite"
                            ? tr("ชื่นชอบ", "Favorites")
                            : "";
                  setDetailNavContext({
                    ids: filteredItems.map((it) => it.id),
                    label: navLabel,
                    authGeneration: getAuthGeneration(),
                  });
                  router.push(`/item/${encodeURIComponent(item.id)}`);
                }}
              >
                <View style={styles.figmaLinkThumb}>
                  {thumbUri ? (
                    <Image source={{ uri: thumbUri }} style={styles.fullImg} resizeMode="cover" />
                  ) : (
                    <Text style={styles.figmaThumbCode}>{codeBadge}</Text>
                  )}
                </View>

                <View style={styles.figmaLinkMain}>
                  <Text style={styles.figmaLinkPlatform} numberOfLines={1}>
                    {platLabel}
                  </Text>
                  <Text style={styles.figmaLinkTitle} numberOfLines={2}>
                    {formatCardDisplayTitle(item) || item.url}
                  </Text>
                  <Text style={styles.figmaLinkMeta} numberOfLines={1}>
                    {folderLabel} · {seen ? t("filterViewed") : t("filterUnviewed")}
                  </Text>
                </View>

                <View style={styles.figmaLinkActions}>
                  {canEditItem ? (
                    <Pressable
                      style={styles.cardActionIconBtn}
                      hitSlop={6}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        void toggleFavorite(item);
                      }}
                    >
                      <Image
                        source={item.is_favorite ? CHERRY_SELECTED_IMG : CHERRY_UNSELECTED_IMG}
                        style={styles.cherryActionImg}
                        resizeMode="contain"
                      />
                    </Pressable>
                  ) : null}
                  <Pressable
                    style={[styles.cardActionIconBtn, !canEditItem && { opacity: 0.35 }]}
                    hitSlop={6}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      if (!canEditItem) return;
                      setMenuItem(item);
                    }}
                    disabled={!canEditItem}
                  >
                    <Ionicons name="ellipsis-vertical" size={16} color={ink.inkSecondary} />
                  </Pressable>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      {/* Post Action Sheet Modal */}
      <Modal
        visible={Boolean(menuItem)}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuItem(null)}
      >
        <Pressable style={styles.sheetOverlay} onPress={() => setMenuItem(null)}>
          <Pressable
            style={[styles.actionSheetCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}
            onPress={() => {}}
          >
            <View style={styles.sheetDragBar} />
            <Text style={styles.actionSheetTitle} numberOfLines={2}>
              {menuItem ? formatCardDisplayTitle(menuItem) || menuItem.url : ""}
            </Text>
            {menuItem ? (
              <View style={styles.actionSheetList}>
                <Pressable
                  style={[
                    styles.actionSheetRow,
                    !canDeleteMobileItem(menuItem, folders, selfUserId) && { opacity: 0.45 },
                  ]}
                  onPress={() => {
                    const target = menuItem;
                    setMenuItem(null);
                    setMoveFolderItem(target);
                  }}
                  disabled={!canDeleteMobileItem(menuItem, folders, selfUserId)}
                >
                  <Ionicons name="folder-outline" size={18} color={ink.inkPrimary} />
                  <Text style={styles.actionSheetRowText}>{tr("ย้ายไปโฟลเดอร์อื่น", "Move to another folder")}</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.actionSheetRow,
                    styles.actionSheetDanger,
                    !canDeleteMobileItem(menuItem, folders, selfUserId) && { opacity: 0.45 },
                  ]}
                  disabled={!canDeleteMobileItem(menuItem, folders, selfUserId)}
                  onPress={() => handleDeleteFromMenu(menuItem)}
                >
                  <Ionicons name="trash-outline" size={18} color={ink.dangerText} />
                  <Text style={[styles.actionSheetRowText, { color: ink.dangerText }]}>{tr("ลบโพสต์", "Delete post")}</Text>
                </Pressable>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Move to Folder Picker Modal */}
      <Modal
        visible={Boolean(moveFolderItem)}
        animationType="fade"
        transparent
        onRequestClose={() => setMoveFolderItem(null)}
      >
        <Pressable style={styles.sheetOverlay} onPress={() => setMoveFolderItem(null)}>
          <Pressable
            style={[styles.actionSheetCard, { paddingBottom: Math.max(20, insets.bottom + 12), maxHeight: "70%" }]}
            onPress={() => {}}
          >
            <View style={styles.sheetDragBar} />
            <Text style={styles.actionSheetTitle} numberOfLines={1}>
              {tr("ย้ายไปโฟลเดอร์อื่น", "Move to another folder")}
            </Text>
            {moveFolderItem ? (
              <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={styles.actionSheetList}>
                <Pressable
                  style={[
                    styles.actionSheetRow,
                    !moveFolderItem.folder_id && { backgroundColor: theme.soft },
                  ]}
                  onPress={() => void handleMoveToFolder(moveFolderItem, null)}
                >
                  <Ionicons
                    name="time-outline"
                    size={18}
                    color={!moveFolderItem.folder_id ? theme.accentText : ink.inkPrimary}
                  />
                  <Text
                    style={[
                      styles.actionSheetRowText,
                      !moveFolderItem.folder_id && { color: theme.accentText },
                    ]}
                  >
                    {tr("ไม่ใส่โฟลเดอร์ (รวมไว้ดูทีหลัง)", "No folder (Watch Later)")}
                  </Text>
                </Pressable>
                {(() => {
                  const primaryWatchLater = folders.find((f) => isOwnedWatchLaterFolder(f));
                  return folders.filter((f) => !primaryWatchLater || f.id !== primaryWatchLater.id);
                })().map((f) => {
                  const selected = moveFolderItem.folder_id === f.id;
                  const label = f.name;
                  return (
                    <Pressable
                      key={f.id}
                      style={[
                        styles.actionSheetRow,
                        selected && { backgroundColor: theme.soft },
                      ]}
                      onPress={() => void handleMoveToFolder(moveFolderItem, f.id)}
                    >
                      <Ionicons
                        name="folder-outline"
                        size={18}
                        color={selected ? theme.accentText : ink.inkPrimary}
                      />
                      <Text
                        style={[
                          styles.actionSheetRowText,
                          selected && { color: theme.accentText },
                        ]}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Notifications Modal (26 Notifications) */}
      <Modal
        visible={notifOpen}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setNotifOpen(false)}
      >
        <View style={[styles.notifRoot, { paddingTop: Math.max(12, insets.top) }]}>
          <View style={styles.notifHeader}>
            <Pressable style={styles.notifBackBtn} onPress={() => setNotifOpen(false)}>
              <Ionicons name="chevron-back" size={22} color={ink.inkPrimary} />
              <Text style={styles.notifHeaderTitle}>{tr("การแจ้งเตือน", "Notifications")}</Text>
            </Pressable>
            <Pressable hitSlop={8} onPress={() => setNotifOpen(false)}>
              <Ionicons name="close" size={22} color={ink.inkSecondary} />
            </Pressable>
          </View>
          <Text style={styles.notifSub}>{tr("รวมแจ้งเตือนความจำที่ตั้งเวลาไว้ใน Sherlink", "Scheduled link reminders in Sherlink")}</Text>
          <ScrollView contentContainerStyle={styles.notifList}>
            {activeReminders.length === 0 ? (
              <View style={styles.notifEmptyCard}>
                <Ionicons name="notifications-off-outline" size={26} color={ink.inkSecondary} />
                <Text style={styles.notifEmptyText}>{tr("ยังไม่มีรายการแจ้งเตือนความจำที่ตั้งไว้", "No scheduled reminders yet")}</Text>
              </View>
            ) : (
              activeReminders.map((rem, idx) => {
                const target = itemById.get(rem.item_id);
                const whenStr = formatReminderWhen(
                  rem.remind_at || rem.next_remind_at || rem.next_run_at || rem.scheduled_for,
                  lang,
                );
                return (
                  <Pressable
                    key={rem.id || `${rem.item_id}-${idx}`}
                    style={styles.notifCard}
                    onPress={() => {
                      setNotifOpen(false);
                      const reminderItemIds = Array.from(
                        new Set(
                          activeReminders.map((r) => String(r.item_id || "").trim()).filter(Boolean),
                        ),
                      );
                      setDetailNavContext({
                        ids: reminderItemIds,
                        label: tr("เตือนความจำ", "Reminders"),
                        authGeneration: getAuthGeneration(),
                      });
                      router.push(`/item/${encodeURIComponent(rem.item_id)}`);
                    }}
                  >
                    <View style={[styles.notifIconCircle, { backgroundColor: theme.soft }]}>
                      <Ionicons name="time-outline" size={18} color={theme.accent} />
                    </View>
                    <View style={styles.notifContent}>
                      <Text style={styles.notifItemTitle} numberOfLines={2}>
                        {rem.title || (target ? formatCardDisplayTitle(target) : "") || rem.url || tr("ลิงก์ที่ตั้งเตือนไว้", "Reminded link")}
                      </Text>
                      <Text style={styles.notifItemMeta}>{whenStr}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={ink.inkSecondary} />
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </View>
      </Modal>

      {/* Quick Save Bottom Sheet Modal (Figma 319:541) */}
      <Modal visible={modalOpen} animationType="slide" transparent onRequestClose={closeQuickSaveModal}>
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={[styles.modalCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.sheetDragBar} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>{tr("บันทึกลิงก์", "Save Link")}</Text>
              <Pressable hitSlop={8} onPress={closeQuickSaveModal}>
                <Ionicons name="close" size={22} color={ink.inkSecondary} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.urlLabelRow}>
                <Text style={styles.label}>{tr("ลิงก์ (URL)", "Link (URL)")}</Text>
                <Pressable
                  style={[styles.previewBtn, previewing && { opacity: 0.6 }]}
                  disabled={previewing || !saveUrl.trim()}
                  onPress={() => void handleFetchPreview(saveUrl)}
                >
                  <View style={styles.chipInner}>
                    <Ionicons name="sparkles-outline" size={13} color={theme.accentText} />
                    <Text style={[styles.previewBtnText, { color: theme.accentText }]}>
                      {previewing ? tr("กำลังดึง...", "Fetching...") : tr("ดึงพรีวิว", "Fetch preview")}
                    </Text>
                  </View>
                </Pressable>
              </View>
              <TextInput
                style={styles.input}
                placeholder="https://..."
                placeholderTextColor={ink.inkSecondary}
                autoCapitalize="none"
                value={saveUrl}
                onChangeText={(next) => {
                  if (next.trim() !== saveUrl.trim()) {
                    previewSeqRef.current += 1;
                    setPreviewData(null);
                  }
                  setSaveUrl(next);
                }}
              />
              {duplicateMatch ? (
                <View style={styles.warningBox}>
                  <View style={styles.warningHeadRow}>
                    <Ionicons name="alert-circle-outline" size={15} color={isDark ? "#FCD34D" : "#92400E"} />
                    <Text style={styles.warningTitle}>{tr("ลิงก์นี้เคยบันทึกไว้แล้ว", "Link already saved")}</Text>
                  </View>
                  <Text style={styles.warningText}>
                    {tr(
                      `พบในคลังแล้ว ${duplicateMatch.count} รายการ (${duplicateMatch.primaryTitle} · ${duplicateMatch.primaryFolderName})`,
                      `Already saved ${duplicateMatch.count} time(s) (${duplicateMatch.primaryTitle} · ${duplicateMatch.primaryFolderName})`,
                    )}
                  </Text>
                  <Text style={styles.warningHint}>
                    {tr(
                      "หากกดบันทึกต่อ ระบบจะสร้างเป็นอีกรายการแยกกัน",
                      "Saving again will create a separate item",
                    )}
                  </Text>
                </View>
              ) : null}
              {socialWarning ? (
                <View style={styles.warningBox}>
                  <View style={styles.warningHeadRow}>
                    <Ionicons name="warning-outline" size={15} color={isDark ? "#FCD34D" : "#92400E"} />
                    <Text style={styles.warningTitle}>{tr(`ลิงก์หน้าฟีด ${socialWarning.platform}`, `${socialWarning.platform} feed link`)}</Text>
                  </View>
                  <Text style={styles.warningText}>{socialWarning.message}</Text>
                  <Text style={styles.warningHint}>{tr("ตัวอย่าง:", "Example:")} {socialWarning.example}</Text>
                </View>
              ) : null}
              {previewData ? (
                <View style={styles.previewCard}>
                  {resolveMobileThumbUrl(previewData) ? (
                    <Image
                      source={{ uri: resolveMobileThumbUrl(previewData) }}
                      style={styles.previewThumb}
                      resizeMode="cover"
                    />
                  ) : null}
                  <View style={styles.previewBody}>
                    <Text style={[styles.previewPlat, { color: theme.accentText }]}>
                      {previewData.platform || "web"}
                    </Text>
                    <Text style={styles.previewTitle} numberOfLines={2}>
                      {formatCardDisplayTitle(previewData)}
                    </Text>
                  </View>
                </View>
              ) : null}

              <Text style={styles.label}>{tr("ชื่อเรื่อง (ไม่บังคับ)", "Title (optional)")}</Text>
              <TextInput
                style={styles.input}
                placeholder={tr("ระบบจะดึงชื่อให้อัตโนมัติหากเว้นว่าง", "Auto-fetched if left blank")}
                placeholderTextColor={ink.inkSecondary}
                value={saveTitle}
                onChangeText={setSaveTitle}
              />

              <Text style={styles.label}>{tr("โฟลเดอร์", "Folder")}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.subStrip}>
                <Pressable
                  style={[
                    styles.smallChip,
                    saveFolderId === null && { backgroundColor: ink.inkStrong, borderColor: ink.inkStrong },
                  ]}
                  onPress={() => setSaveFolderId(null)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      saveFolderId === null && { color: ink.bgApp, fontWeight: "700" },
                    ]}
                  >
                    {tr("ไม่ใส่โฟลเดอร์", "No folder")}
                  </Text>
                </Pressable>
                {folders.map((f) => {
                  const active = saveFolderId === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      style={[
                        styles.smallChip,
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => setSaveFolderId(f.id)}
                    >
                      <View style={styles.chipInner}>
                        <Ionicons
                          name="folder-outline"
                          size={13}
                          color={active ? theme.accentText : ink.inkSecondary}
                        />
                        <Text
                          style={[
                            styles.chipText,
                            active && { color: theme.accentText, fontWeight: "700" },
                          ]}
                        >
                          {f.name === "ยังไม่จัดหมวด" ? tr("รวมไว้ดูทีหลัง", "Watch Later") : f.name}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
                <Pressable
                  style={[
                    styles.smallChip,
                    styles.newFolderChip,
                    inlineFolderOpen && { backgroundColor: theme.soft, borderColor: theme.accent },
                  ]}
                  onPress={() => setInlineFolderOpen((prev) => !prev)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: theme.accentText },
                    ]}
                  >
                    {tr("+ สร้างโฟลเดอร์ใหม่", "+ New folder")}
                  </Text>
                </Pressable>
              </ScrollView>

              {inlineFolderOpen ? (
                <View style={styles.inlineFolderBox}>
                  <View style={styles.inlineFolderRow}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      placeholder={tr("ชื่อโฟลเดอร์ใหม่ เช่น คาเฟ่", "New folder name e.g. Cafes")}
                      placeholderTextColor={ink.inkSecondary}
                      value={inlineFolderName}
                      onChangeText={setInlineFolderName}
                    />
                    <Pressable
                      style={[
                        styles.inlineCreateBtn,
                        { backgroundColor: theme.accent },
                        creatingFolder && { opacity: 0.65 },
                      ]}
                      disabled={creatingFolder}
                      onPress={() => void handleInlineCreateFolder()}
                    >
                      <Text style={styles.inlineCreateBtnText}>
                        {creatingFolder ? "..." : tr("สร้าง", "Create")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              <Text style={styles.label}>{tr("สถานะ", "Status")}</Text>
              <View style={styles.inlinePills}>
                {(["inbox", "done"] as const).map((st) => {
                  const active = saveStatus === st;
                  return (
                    <Pressable
                      key={st}
                      style={[
                        styles.smallChip,
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => setSaveStatus(st)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {st === "done" ? tr("ดูแล้ว", "Viewed") : tr("ยังไม่ดู", "Unviewed")}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.label}>{tr("แท็ก", "Tags")}</Text>
              <View style={[styles.inlinePills, { flexWrap: "wrap", marginBottom: 8 }]}>
                {(lang === "en" ? QUICK_SAVE_TAGS_EN : QUICK_SAVE_TAGS_TH).map((qt) => {
                  const active = hasQuickTag(qt);
                  return (
                    <Pressable
                      key={qt}
                      style={[
                        styles.smallChip,
                        { marginRight: 0 },
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => toggleQuickSaveTag(qt)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {qt}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                style={styles.input}
                placeholder={tr("#คาเฟ่ #ไอเดีย", "#cafe #ideas")}
                placeholderTextColor={ink.inkSecondary}
                value={saveTags}
                onChangeText={setSaveTags}
              />

              <Text style={styles.label}>{tr("ตั้งเตือนด่วน", "Quick reminder")}</Text>
              <View style={[styles.inlinePills, { flexWrap: "wrap" }]}>
                {(
                  [
                    { id: "none", label: tr("ไม่เตือน", "None") },
                    { id: "2h", label: tr("อีก 2 ชม.", "In 2 hrs") },
                    { id: "tomorrow18", label: tr("พรุ่งนี้ 18:00", "Tomorrow 18:00") },
                    { id: "3d", label: tr("อีก 3 วัน", "In 3 days") },
                  ] as const
                ).map((opt) => {
                  const disabledByDone = saveStatus === "done" && opt.id !== "none";
                  const active = saveReminderPreset === opt.id && !disabledByDone;
                  return (
                    <Pressable
                      key={opt.id}
                      style={[
                        styles.smallChip,
                        { marginRight: 0 },
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                        disabledByDone && { opacity: 0.45 },
                      ]}
                      disabled={disabledByDone}
                      onPress={() => setSaveReminderPreset(opt.id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {saveStatus === "done" ? (
                <Text style={styles.syncHint}>{tr('สถานะ "ดูแล้ว" จะไม่ตั้งเตือน', 'Links marked "Viewed" will not set a reminder')}</Text>
              ) : null}

              <Text style={styles.label}>{tr("โน้ตสั้น", "Short note")}</Text>
              <TextInput
                style={[styles.input, styles.textArea]}
                placeholder={tr("จดโน้ตสั้นๆ...", "Add a quick note...")}
                placeholderTextColor={ink.inkSecondary}
                multiline
                value={saveNote}
                onChangeText={setSaveNote}
              />

              <Pressable
                style={[styles.saveCta, { backgroundColor: theme.accent }, saving && { opacity: 0.7 }]}
                disabled={saving}
                onPress={() => void handleQuickSave()}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.saveCtaText}>{tr("บันทึก", "Save")}</Text>
                )}
              </Pressable>
            </ScrollView>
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
    homeHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 6,
    },
    brandCol: {
      flexDirection: "column",
    },
    brandHeading: {
      fontSize: 26,
      fontWeight: "800",
      color: ink.inkPrimary,
      letterSpacing: -0.4,
    },
    syncHint: {
      fontSize: 11,
      fontWeight: "600",
      color: isDark ? "#FBBF24" : "#B45309",
      marginTop: 1,
    },
    headerActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    addPillBtn: {
      height: 38,
      paddingHorizontal: 14,
      borderRadius: 19,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
    },
    addPillText: {
      color: "#FFFFFF",
      fontSize: 13.5,
      fontWeight: "700",
    },
    bellBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgMuted,
      alignItems: "center",
      justifyContent: "center",
      position: "relative",
    },
    bellDot: {
      position: "absolute",
      top: 7,
      right: 8,
      width: 8,
      height: 8,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: ink.bgApp,
    },
    searchWrap: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
      gap: 10,
    },
    searchBox: {
      height: 42,
      borderRadius: 21,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderInput,
      paddingHorizontal: 13,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    searchInput: {
      flex: 1,
      fontSize: 14,
      color: ink.inkStrong,
      paddingVertical: 0,
    },
    filterRow: {
      gap: 7,
      alignItems: "center",
    },
    filterPill: {
      height: 34,
      paddingHorizontal: 13,
      borderRadius: 17,
      backgroundColor: ink.bgChip,
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    chipCherry: {
      width: 14,
      height: 14,
    },
    filterPillText: {
      fontSize: 12.5,
      fontWeight: "500",
      color: ink.inkNav,
    },
    filterTogglePill: {
      minHeight: 36,
    },
    advancedFilterDrawer: {
      gap: 6,
      paddingTop: 2,
    },
    centerBox: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    listContent: {
      paddingHorizontal: 16,
      paddingTop: 2,
      gap: 8,
    },
    feedHeaderBlock: {
      gap: 12,
      marginBottom: 4,
    },
    resumeBanner: {
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    resumeCopy: {
      flex: 1,
      alignItems: "flex-start",
      gap: 8,
    },
    resumeTitle: {
      fontSize: 14.5,
      fontWeight: "800",
      lineHeight: 20,
      color: ink.inkPrimary,
    },
    resumeCta: {
      height: 29,
      paddingHorizontal: 11,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    resumeCtaText: {
      fontSize: 12,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    resumeMascot: {
      width: 76,
      height: 76,
    },
    sectionBlock: {
      gap: 8,
    },
    sectionHead: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    sectionTitle: {
      fontSize: 16.5,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    sectionActionLink: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkStrong,
      textDecorationLine: "underline",
    },
    sectionHint: {
      fontSize: 12,
      color: ink.inkSubtle,
    },
    folderStripRow: {
      gap: 10,
      paddingRight: 4,
    },
    homeFolderCard: {
      width: 148,
      backgroundColor: ink.bgCard,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderCard,
      padding: 7,
      gap: 3,
    },
    homeFolderThumbWrap: {
      width: "100%",
      height: 54,
      borderRadius: 8,
      overflow: "hidden",
      backgroundColor: ink.bgThumb,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 3,
    },
    collageGrid: {
      width: "100%",
      height: "100%",
      flexDirection: "row",
      flexWrap: "wrap",
    },
    collageCell: {
      width: "50%",
      height: "50%",
      backgroundColor: ink.bgThumb,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 0.5,
      borderColor: ink.bgCard,
    },
    fullImg: {
      width: "100%",
      height: "100%",
    },
    homeFolderName: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    homeFolderCount: {
      fontSize: 12,
      color: ink.inkSubtle,
    },
    emptyFolderCard: {
      height: 68,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgMuted,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    emptyFolderCardText: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    figmaLinkCard: {
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 8,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    figmaLinkThumb: {
      width: 54,
      height: 54,
      borderRadius: 10,
      backgroundColor: ink.bgThumb,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    figmaThumbCode: {
      fontSize: 12,
      fontWeight: "800",
      color: ink.inkSecondary,
    },
    figmaLinkMain: {
      flex: 1,
      minWidth: 0,
    },
    figmaLinkPlatform: {
      fontSize: 11,
      fontWeight: "500",
      color: ink.inkSubtle,
    },
    figmaLinkTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
      lineHeight: 19,
    },
    figmaLinkMeta: {
      fontSize: 11,
      color: ink.inkSubtle,
      marginTop: 2,
    },
    figmaLinkActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
      flexShrink: 0,
    },
    cardActionIconBtn: {
      width: 30,
      height: 30,
      alignItems: "center",
      justifyContent: "center",
    },
    cherryActionImg: {
      width: 20,
      height: 20,
    },
    emptyBox: {
      paddingVertical: 32,
      paddingHorizontal: 20,
      alignItems: "center",
      backgroundColor: ink.bgMuted,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: ink.borderLight,
      marginTop: 6,
      gap: 6,
    },
    emptyIconBadge: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: theme.soft,
      alignItems: "center",
      justifyContent: "center",
      marginBottom: 4,
    },
    emptyTitle: {
      fontSize: 15.5,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    emptySub: {
      fontSize: 13,
      color: ink.inkSecondary,
      textAlign: "center",
      lineHeight: 19,
    },
    emptyCtaBtn: {
      marginTop: 8,
      height: 40,
      paddingHorizontal: 18,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
    },
    emptyCtaText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 13.5,
    },
    sheetOverlay: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.43)",
      justifyContent: "flex-end",
    },
    sheetDragBar: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: ink.borderInput,
      marginBottom: 10,
    },
    actionSheetCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
    },
    actionSheetTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkPrimary,
      marginBottom: 12,
    },
    actionSheetList: {
      gap: 6,
    },
    actionSheetRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 13,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: ink.bgMuted,
    },
    actionSheetDanger: {
      backgroundColor: ink.dangerBg,
    },
    actionSheetRowText: {
      fontSize: 14.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    notifRoot: {
      flex: 1,
      backgroundColor: ink.bgApp,
    },
    notifHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 10,
    },
    notifBackBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    notifHeaderTitle: {
      fontSize: 20,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    notifSub: {
      fontSize: 13,
      color: ink.inkSecondary,
      paddingHorizontal: 16,
      marginBottom: 10,
    },
    notifList: {
      paddingHorizontal: 16,
      paddingBottom: 32,
      gap: 10,
    },
    notifEmptyCard: {
      padding: 36,
      borderRadius: 16,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      alignItems: "center",
      gap: 8,
    },
    notifEmptyText: {
      fontSize: 14,
      color: ink.inkSecondary,
    },
    notifCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
    },
    notifIconCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: "center",
      justifyContent: "center",
    },
    notifContent: {
      flex: 1,
      gap: 3,
    },
    notifItemTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    notifItemMeta: {
      fontSize: 12,
      color: ink.inkSecondary,
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.43)",
      justifyContent: "flex-end",
    },
    modalCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      maxHeight: "88%",
    },
    modalHeader: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
    },
    modalTitle: {
      fontSize: 19,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    urlLabelRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginTop: 4,
      marginBottom: 6,
    },
    previewBtn: {
      backgroundColor: ink.bgMuted,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    previewBtnText: {
      fontSize: 12,
      fontWeight: "700",
    },
    chipInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
    },
    warningHeadRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    warningBox: {
      backgroundColor: isDark ? "#332512" : "#FFFBEB",
      borderWidth: 1,
      borderColor: isDark ? "#6B4B1A" : "#FDE68A",
      borderRadius: 12,
      padding: 12,
      marginTop: 8,
      gap: 4,
    },
    warningTitle: {
      fontSize: 13,
      fontWeight: "800",
      color: isDark ? "#FCD34D" : "#92400E",
    },
    warningText: {
      fontSize: 12,
      color: isDark ? "#FDE68A" : "#78350F",
      lineHeight: 18,
    },
    warningHint: {
      fontSize: 11,
      color: isDark ? "#FBBF24" : "#B45309",
      fontWeight: "600",
    },
    previewCard: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: ink.bgMuted,
      borderRadius: 12,
      padding: 10,
      marginTop: 8,
      gap: 10,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    previewThumb: {
      width: 54,
      height: 54,
      borderRadius: 10,
      backgroundColor: ink.bgThumb,
    },
    previewBody: {
      flex: 1,
      gap: 2,
    },
    previewPlat: {
      fontSize: 10,
      fontWeight: "700",
      textTransform: "uppercase",
    },
    previewTitle: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    label: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkPrimary,
      marginTop: 12,
      marginBottom: 6,
    },
    input: {
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14.5,
      color: ink.inkStrong,
    },
    textArea: {
      minHeight: 68,
      textAlignVertical: "top",
    },
    inlinePills: {
      flexDirection: "row",
      gap: 8,
    },
    subStrip: {
      marginTop: 2,
    },
    smallChip: {
      backgroundColor: ink.bgChip,
      borderWidth: 1,
      borderColor: ink.borderLight,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 999,
      marginRight: 8,
    },
    chipText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkNav,
    },
    newFolderChip: {
      backgroundColor: ink.bgCard,
      borderColor: ink.borderCard,
    },
    inlineFolderBox: {
      marginTop: 10,
      padding: 10,
      borderRadius: 12,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    inlineFolderRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    inlineCreateBtn: {
      borderRadius: 12,
      paddingHorizontal: 16,
      paddingVertical: 11,
      alignItems: "center",
      justifyContent: "center",
    },
    inlineCreateBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 13,
    },
    saveCta: {
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 18,
      marginBottom: 8,
    },
    saveCtaText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 15.5,
    },
  });
