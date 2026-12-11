import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { subscribeWorkspaceRealtime } from "../../src/realtimeWorkspace";
import { setDetailNavContext } from "../../src/detailNavContext";
import { runGuardedBusyAction } from "../../src/actionGuards";
import {
  computeFolderShareState,
  createFolderInvite,
  deleteLinkItem,
  fetchWorkspace,
  listFolderMembers,
  patchLinkItem,
  removeFolderMember,
  revokeFolderInvite,
  updateFolderMemberRole,
  type DiscordInviteCreateOptions,
} from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { getAvatarInitial } from "../../src/i18n";
import { getCachedLanguage, pickMobileLang } from "../../src/i18n";
import { useI18n } from "../../src/useI18n";
import {
  MOBILE_CONTENT_TYPE_FILTERS,
  MOBILE_PLATFORM_FILTERS,
  filterMobileLinkItems,
  formatCardDisplayTitle,
  formatMobilePlatformLabel,
  inferMobileDomain,
  inferMobilePlatform,
  isOwnedWatchLaterFolder,
  resolveMobileThumbUrl,
  sortFolderItemsPinnedFirst,
  canDeleteMobileItem,
  canEditMobileItemContent,
} from "../../src/itemHelpers";
import {
  getAuthGeneration,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadSession,
  resolveSessionUserId,
  type MobileFolderItem,
  type MobileLinkItem,
} from "../../src/storage";

const CHERRY_SELECTED_IMG = require("../../assets/figma/cherry-selected.png");
const CHERRY_UNSELECTED_IMG = require("../../assets/figma/cherry-unselected.png");

type ExpiryPresetKey = "30m" | "1h" | "6h" | "12h" | "1d" | "7d" | "never";

const EXPIRY_PRESETS: Array<{ key: ExpiryPresetKey; label: string; labelEn: string; minutes?: number; days?: number; never?: boolean }> = [
  { key: "30m", label: "30 นาที", labelEn: "30 min", minutes: 30 },
  { key: "1h", label: "1 ชม.", labelEn: "1 hr", minutes: 60 },
  { key: "6h", label: "6 ชม.", labelEn: "6 hrs", minutes: 360 },
  { key: "12h", label: "12 ชม.", labelEn: "12 hrs", minutes: 720 },
  { key: "1d", label: "1 วัน", labelEn: "1 day", days: 1 },
  { key: "7d", label: "7 วัน", labelEn: "7 days", days: 7 },
  { key: "never", label: "ไม่หมดอายุ", labelEn: "Never", never: true },
];

const MAX_USE_PRESETS: Array<{ key: string; label: string; labelEn: string; value: number | null }> = [
  { key: "", label: "ไม่จำกัด", labelEn: "Unlimited", value: null },
  { key: "1", label: "1 ครั้ง", labelEn: "1 use", value: 1 },
  { key: "5", label: "5 ครั้ง", labelEn: "5 uses", value: 5 },
  { key: "10", label: "10 ครั้ง", labelEn: "10 uses", value: 10 },
  { key: "25", label: "25 ครั้ง", labelEn: "25 uses", value: 25 },
  { key: "50", label: "50 ครั้ง", labelEn: "50 uses", value: 50 },
];

interface ActiveInviteRow {
  token: string;
  role: string;
  invite_url: string;
  expires_at?: string | null;
  never_expires?: boolean;
  max_uses?: number | null;
  use_count?: number;
}

interface MemberRow {
  user_id?: string;
  display_name?: string;
  email?: string;
  role?: string;
}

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

function formatInviteExpiryLabel(inv: ActiveInviteRow): string {
  const lang = getCachedLanguage();
  if (inv.never_expires || !inv.expires_at) return pickMobileLang(lang, "ไม่หมดอายุ", "Never expires");
  const d = new Date(inv.expires_at);
  if (Number.isNaN(d.getTime())) return pickMobileLang(lang, "มีกำหนดเวลา", "Scheduled");
  const formatted = d.toLocaleString(lang === "en" ? "en-US" : "th-TH", { dateStyle: "short", timeStyle: "short" });
  return pickMobileLang(lang, `หมดอายุ ${formatted}`, `Expires ${formatted}`);
}

export default function FolderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isVirtualInbox = id === "virtual-inbox";
  const initialCache = getMemoryCachedWorkspace();

  const { ink, theme, isDark } = useAppColors();
  const { t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [folder, setFolder] = useState<MobileFolderItem | null>(() => {
    if (!initialCache) return null;
    if (isVirtualInbox) return { id: "virtual-inbox", name: tr("รวมไว้ดูทีหลัง", "Watch Later") };
    return initialCache.folders.find((f) => f.id === id) || null;
  });
  const [items, setItems] = useState<MobileLinkItem[]>(() => {
    if (!initialCache) return [];
    return isVirtualInbox
      ? initialCache.items.filter((it) => !it.folder_id)
      : initialCache.items.filter((it) => it.folder_id === id);
  });
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [folderOwnerId, setFolderOwnerId] = useState("");
  const [callerRole, setCallerRole] = useState("");
  const [selfInitial, setSelfInitial] = useState("U");
  const [selfUserId, setSelfUserId] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "unread" | "read" | "favorite">("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [contentTypeFilter, setContentTypeFilter] = useState<string>("all");
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [loading, setLoading] = useState<boolean>(() => !initialCache);
  const [inviting, setInviting] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteRole, setInviteRole] = useState<"viewer" | "editor">("editor");
  const [inviteExpiry, setInviteExpiry] = useState<ExpiryPresetKey>("7d");
  const [inviteMaxUses, setInviteMaxUses] = useState<number | null>(null);
  const [generatedInviteUrl, setGeneratedInviteUrl] = useState("");
  const [activeInvites, setActiveInvites] = useState<ActiveInviteRow[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [revokingToken, setRevokingToken] = useState<string | null>(null);
  const [memberBusyId, setMemberBusyId] = useState<string | null>(null);
  const [allFolders, setAllFolders] = useState<MobileFolderItem[]>(() => initialCache?.folders || []);
  const [menuItem, setMenuItem] = useState<MobileLinkItem | null>(null);
  const [moveFolderItem, setMoveFolderItem] = useState<MobileLinkItem | null>(null);
  const actionSeqRef = useRef(0);
  const activeFolderIdRef = useRef(id);
  activeFolderIdRef.current = id;
  const favInFlightRef = useRef<Set<string>>(new Set());
  const pinInFlightRef = useRef<Set<string>>(new Set());
  const seenInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setFolderOwnerId("");
    setCallerRole("");
    setMembers([]);
    setActiveInvites([]);
    setMemberBusyId(null);
    setMenuItem(null);
    setMoveFolderItem(null);
    setPlatformFilter("all");
    setContentTypeFilter("all");
    setFilterDrawerOpen(false);
  }, [id]);

  // theme managed via useAppColors

  const loadInvites = useCallback(async () => {
    if (!id || isVirtualInbox) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    setLoadingInvites(true);
    const res = await listFolderMembers(targetFolderId);
    if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
    setLoadingInvites(false);
    if (!res.ok || !res.data) return;
    if (typeof res.data.owner_id === "string") {
      setFolderOwnerId(res.data.owner_id);
    }
    if (typeof res.data.caller_role === "string") {
      setCallerRole(res.data.caller_role);
    }
    if (Array.isArray(res.data.members)) {
      setMembers(
        res.data.members.filter((m): m is MemberRow => Boolean(m && typeof m === "object")),
      );
    }
    const raw = Array.isArray(res.data.active_invites) ? res.data.active_invites : [];
    setActiveInvites(
      raw
        .filter((inv): inv is Record<string, unknown> => Boolean(inv && typeof inv === "object"))
        .map((inv) => ({
          token: String(inv.token || ""),
          role: String(inv.role || "viewer"),
          invite_url: String(inv.invite_url || ""),
          expires_at: typeof inv.expires_at === "string" ? inv.expires_at : null,
          never_expires: Boolean(inv.never_expires || !inv.expires_at),
          max_uses: typeof inv.max_uses === "number" ? inv.max_uses : null,
          use_count: typeof inv.use_count === "number" ? inv.use_count : 0,
        }))
        .filter((inv) => inv.token),
    );
  }, [id, isVirtualInbox]);

  const loadFolder = useCallback(async () => {
    const startGen = getAuthGeneration();
    const targetFolderId = id;
    const sess = await loadSession().catch(() => null);
    if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
    setSelfUserId(resolveSessionUserId(sess));
    const initChar = getAvatarInitial(sess?.user?.display_name, sess?.user?.email || "U");
    if (initChar) setSelfInitial(initChar);

    const cached = await loadCachedWorkspace();
    if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) {
      setLoading(false);
      return;
    }
    if (cached.items.length > 0 || cached.folders.length > 0) {
      setAllFolders(cached.folders);
      if (isVirtualInbox) {
        setFolder({ id: "virtual-inbox", name: tr("รวมไว้ดูทีหลัง", "Watch Later") });
        setItems(cached.items.filter((it) => !it.folder_id));
      } else {
        const found = cached.folders.find((f) => f.id === targetFolderId);
        if (found) setFolder(found);
        const isFoundWatchLater = isOwnedWatchLaterFolder(found);
        setItems(
          cached.items.filter((it) =>
            isFoundWatchLater
              ? !it.folder_id || it.folder_id === targetFolderId
              : it.folder_id === targetFolderId,
          ),
        );
      }
      setLoading(false);
    }

    const ws = await fetchWorkspace();
    if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) {
      setLoading(false);
      return;
    }
    setAllFolders(ws.folders);
    if (isVirtualInbox) {
      setFolder({ id: "virtual-inbox", name: tr("รวมไว้ดูทีหลัง", "Watch Later") });
      setItems(ws.items.filter((it) => !it.folder_id));
    } else {
      const found = ws.folders.find((f) => f.id === targetFolderId) || { id: String(targetFolderId), name: tr("โฟลเดอร์", "Folder") };
      setFolder(found);
      const isFoundWatchLater = isOwnedWatchLaterFolder(found);
      setItems(
        ws.items.filter((it) =>
          isFoundWatchLater
            ? !it.folder_id || it.folder_id === targetFolderId
            : it.folder_id === targetFolderId,
        ),
      );
    }
    setLoading(false);
    if (!isVirtualInbox) {
      void loadInvites();
    }
  }, [id, isVirtualInbox, loadInvites]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let cleanupSocket: (() => void) | null = null;
      const startGen = getAuthGeneration();
      void loadFolder();

      const connectRealtime = () => {
        void loadSession().then((sess) => {
          if (!active || getAuthGeneration() !== startGen) return;
          if (cleanupSocket) {
            cleanupSocket();
            cleanupSocket = null;
          }
          const token = String(sess?.access_token || "").trim();
          if (!token) return;
          cleanupSocket = subscribeWorkspaceRealtime({
            accessToken: token,
            getAccessToken: async () => String((await loadSession().catch(() => null))?.access_token || "").trim() || null,
            onEvent: () => {
              if (active && getAuthGeneration() === startGen) {
                void loadFolder();
              }
            },
          });
        }).catch(() => {});
      };

      connectRealtime();
      let prevState = AppState.currentState;
      const appSub = AppState.addEventListener("change", (nextState) => {
        const wasBg = prevState === "background" || prevState === "inactive";
        prevState = nextState;
        if (wasBg && nextState === "active" && active) {
          connectRealtime();
          void loadFolder();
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
    }, [loadFolder]),
  );

  const hasActiveFilters =
    statusFilter !== "all" ||
    Boolean(query.trim()) ||
    platformFilter !== "all" ||
    contentTypeFilter !== "all";
  const advancedFilterCount =
    (platformFilter !== "all" ? 1 : 0) + (contentTypeFilter !== "all" ? 1 : 0);

  const visibleItems = useMemo(() => {
    const filtered = filterMobileLinkItems(items, {
      statusFilter,
      searchText: query,
      platformFilter,
      contentTypeFilter,
      getFolderName: () => folder?.name || "",
    });
    return sortFolderItemsPinnedFirst(filtered);
  }, [items, query, folder?.name, statusFilter, platformFilter, contentTypeFilter]);

  function resetFolderFilters() {
    setQuery("");
    setStatusFilter("all");
    setPlatformFilter("all");
    setContentTypeFilter("all");
    setFilterDrawerOpen(false);
  }

  function openInviteModal() {
    if (!id || isVirtualInbox) return;
    setGeneratedInviteUrl("");
    setInviteModalOpen(true);
    void loadInvites();
  }

  async function togglePin(item: MobileLinkItem) {
    if (!canPinFolderItems || !item.folder_id) {
      Alert.alert(
        tr("ไม่สามารถปักหมุดได้", "Cannot pin"),
        tr("ปักหมุดได้เฉพาะโพสต์ในโฟลเดอร์ที่มีสิทธิ์แก้ไข", "Only editable folder posts can be pinned."),
      );
      return;
    }
    const startGen = getAuthGeneration();
    const targetFolderId = id;
    if (!item.id || pinInFlightRef.current.has(item.id)) return;
    pinInFlightRef.current.add(item.id);
    const prevPinned = Boolean(item.is_pinned);
    const prevPinnedAt = item.pinned_at ?? null;
    const nextPinned = !prevPinned;
    const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id ? { ...it, is_pinned: nextPinned, pinned_at: nextPinnedAt } : it,
      ),
    );
    try {
      const res = await patchLinkItem(item.id, { is_pinned: nextPinned });
      if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
      if (!res.ok) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id ? { ...it, is_pinned: prevPinned, pinned_at: prevPinnedAt } : it,
          ),
        );
        Alert.alert(tr("ปักหมุดไม่สำเร็จ", "Failed to pin"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      } else if (res.data) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  is_pinned: Boolean(res.data?.is_pinned ?? nextPinned),
                  pinned_at: res.data?.pinned_at ?? nextPinnedAt,
                }
              : it,
          ),
        );
      }
    } finally {
      pinInFlightRef.current.delete(item.id);
    }
  }

  async function toggleFavorite(item: MobileLinkItem) {
    const startGen = getAuthGeneration();
    const targetFolderId = id;
    if (!item.id || favInFlightRef.current.has(item.id)) return;
    favInFlightRef.current.add(item.id);
    const nextFav = !item.is_favorite;
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, is_favorite: nextFav } : it)));
    try {
      const res = await patchLinkItem(item.id, { is_favorite: nextFav });
      if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
      if (!res.ok) {
        setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, is_favorite: !nextFav } : it)));
        Alert.alert(tr("อัปเดตรายการโปรดไม่สำเร็จ", "Failed to update favorites"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      }
    } finally {
      favInFlightRef.current.delete(item.id);
    }
  }

  async function shareInviteUrl(inviteUrl: string) {
    if (!inviteUrl) return;
    try {
      await Share.share({
        title: tr(`เชิญเข้าร่วมโฟลเดอร์ ${folder?.name || ""}`, `Invite to folder ${folder?.name || ""}`),
        message: tr(`เข้าร่วมโฟลเดอร์ "${folder?.name || ""}" บน Sherlink ได้ที่: ${inviteUrl}`, `Join folder "${folder?.name || ""}" on Sherlink: ${inviteUrl}`),
      });
    } catch {
      Alert.alert(tr("แชร์ลิงก์ไม่สำเร็จ", "Failed to share link"), tr("ไม่สามารถเปิดหน้าต่างแชร์ได้", "Unable to open share sheet"));
    }
  }

  async function handleCreateInvite() {
    if (!id || isVirtualInbox) return;
    const targetFolderId = id;
    const preset = EXPIRY_PRESETS.find((p) => p.key === inviteExpiry) || EXPIRY_PRESETS[5];
    const options: DiscordInviteCreateOptions = {
      role: inviteRole,
      ...(preset.never
        ? { never_expires: true }
        : preset.minutes
          ? { expires_in_minutes: preset.minutes }
          : { expires_in_days: preset.days || 7 }),
      ...(inviteMaxUses ? { max_uses: inviteMaxUses } : {}),
    };
    await runGuardedBusyAction(actionSeqRef, setInviting, async (isStale) => {
      const res = await createFolderInvite(targetFolderId, options);
      if (isStale() || activeFolderIdRef.current !== targetFolderId) return;
      const inviteUrl = typeof res.data?.invite_url === "string" ? res.data.invite_url : "";
      if (!res.ok || !inviteUrl) {
        Alert.alert(tr("สร้างลิงก์เชิญไม่สำเร็จ", "Failed to create invite link"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      setGeneratedInviteUrl(inviteUrl);
      void loadInvites();
      await shareInviteUrl(inviteUrl);
    });
  }

  async function handleRevokeInvite(token: string) {
    if (!id || !token || revokingToken) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    setRevokingToken(token);
    try {
      const res = await revokeFolderInvite(targetFolderId, token);
      if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
      if (!res.ok) {
        Alert.alert(tr("ยกเลิกลิงก์ไม่สำเร็จ", "Failed to revoke invite"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      setActiveInvites((prev) => prev.filter((inv) => inv.token !== token));
    } finally {
      if (getAuthGeneration() === startGen && activeFolderIdRef.current === targetFolderId) {
        setRevokingToken(null);
      }
    }
  }

  async function handleChangeMemberRole(memberUserId: string, nextRole: "viewer" | "editor") {
    if (!id || !memberUserId || memberBusyId) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    setMemberBusyId(memberUserId);
    try {
      const res = await updateFolderMemberRole(targetFolderId, memberUserId, nextRole);
      if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
      if (!res.ok) {
        Alert.alert(tr("เปลี่ยนสิทธิ์ไม่สำเร็จ", "Failed to change role"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      setMembers((prev) =>
        prev.map((m) => (m.user_id === memberUserId ? { ...m, role: nextRole } : m)),
      );
    } finally {
      setMemberBusyId((cur) => (cur === memberUserId ? null : cur));
    }
  }

  function handleRemoveMember(memberUserId: string, label: string) {
    if (!id || !memberUserId || memberBusyId) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    Alert.alert(tr(`นำ ${label} ออกจากโฟลเดอร์?`, `Remove ${label} from folder?`), tr("สมาชิกคนนี้จะไม่สามารถเข้าถึงโฟลเดอร์นี้ได้อีก", "This member will no longer have access to this folder"), [
      { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
      {
        text: tr("นำออก", "Remove"),
        style: "destructive",
        onPress: () => {
          if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
          setMemberBusyId(memberUserId);
          void removeFolderMember(targetFolderId, memberUserId)
            .then((res) => {
              if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
              if (!res.ok) {
                Alert.alert(tr("นำสมาชิกออกไม่สำเร็จ", "Failed to remove member"), res.error || tr("กรุณาลองใหม่", "Please try again"));
                return;
              }
              setMembers((prev) => prev.filter((m) => m.user_id !== memberUserId));
            })
            .finally(() => {
              setMemberBusyId((cur) => (cur === memberUserId ? null : cur));
            });
        },
      },
    ]);
  }

  function openExternalUrlFromMenu(target: MobileLinkItem) {
    setMenuItem(null);
    const cleanUrl = String(target.url || "").trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(cleanUrl)) {
      Alert.alert(tr("ลิงก์ไม่ปลอดภัย", "Unsafe URL"), tr("อนุญาตเปิดเฉพาะลิงก์ http หรือ https เท่านั้น", "Only http or https links are allowed"));
      return;
    }
    void Linking.openURL(cleanUrl).catch(() => {
      Alert.alert(tr("ไม่สามารถเปิดลิงก์ได้", "Unable to open link"), tr("กรุณาตรวจสอบแอปเบราว์เซอร์ในเครื่อง", "Please check your device browser"));
    });
  }

  async function handleToggleSeenFromMenu(target: MobileLinkItem) {
    setMenuItem(null);
    if (!target.id || seenInFlightRef.current.has(target.id)) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    seenInFlightRef.current.add(target.id);
    const nextStatus = isReadStatus(target.status) ? "inbox" : "done";
    const prevStatus = target.status;
    setItems((prev) => prev.map((it) => (it.id === target.id ? { ...it, status: nextStatus } : it)));
    try {
      const res = await patchLinkItem(target.id, { status: nextStatus });
      if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
      if (!res.ok) {
        setItems((prev) => prev.map((it) => (it.id === target.id ? { ...it, status: prevStatus } : it)));
      }
    } finally {
      seenInFlightRef.current.delete(target.id);
    }
  }

  function handleRemoveFromFolderMenu(target: MobileLinkItem) {
    setMenuItem(null);
    if (!target.id || isVirtualInbox) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    const itemId = target.id;
    Alert.alert(
      tr("นำออกจากโฟลเดอร์?", "Remove from folder?"),
      tr("ลิงก์นี้จะถูกนำออกจากโฟลเดอร์ปัจจุบัน แต่ยังคงอยู่ในคลังของคุณ", "This link will be removed from this folder but remain in your library"),
      [
        { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
        {
          text: tr("นำออก", "Remove"),
          style: "destructive",
          onPress: () => {
            if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
            void patchLinkItem(itemId, { folder_id: null }).then((res) => {
              if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
              if (res.ok) {
                setItems((prev) => prev.filter((it) => it.id !== itemId));
              } else {
                Alert.alert(tr("นำออกไม่สำเร็จ", "Failed to remove"), res.error || tr("กรุณาลองใหม่", "Please try again"));
              }
            });
          },
        },
      ],
    );
  }

  async function handleMoveToFolder(item: MobileLinkItem, nextFolderId: string | null) {
    const startGen = getAuthGeneration();
    const targetFolderId = activeFolderIdRef.current;
    setMoveFolderItem(null);
    const prevFolderId = item.folder_id ?? null;
    if (prevFolderId === nextFolderId) return;
    const isWatchLaterView = isVirtualInbox || isOwnedWatchLaterFolder(folder);
    const staysInCurrentView = isWatchLaterView
      ? nextFolderId === null || nextFolderId === id
      : nextFolderId === id;
    const prevItems = items;
    if (!staysInCurrentView) {
      setItems((prev) => prev.filter((it) => it.id !== item.id));
    } else {
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, folder_id: nextFolderId } : it)));
    }
    const res = await patchLinkItem(item.id, { folder_id: nextFolderId });
    if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
    if (!res.ok) {
      setItems(prevItems);
      Alert.alert(tr("ย้ายโฟลเดอร์ไม่สำเร็จ", "Failed to move folder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
    }
  }

  function handleDeleteFromMenu(target: MobileLinkItem) {
    setMenuItem(null);
    if (!target.id) return;
    const targetFolderId = id;
    const startGen = getAuthGeneration();
    const itemId = target.id;
    Alert.alert(tr("ลบลิงก์นี้?", "Delete this link?"), tr("ลิงก์จะถูกลบออกจากรายการของคุณถาวร", "This link will be permanently deleted"), [
      { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
      {
        text: tr("ลบ", "Delete"),
        style: "destructive",
        onPress: () => {
          if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
          void deleteLinkItem(itemId).then((res) => {
            if (getAuthGeneration() !== startGen || activeFolderIdRef.current !== targetFolderId) return;
            if (res.ok) {
              setItems((prev) => prev.filter((it) => it.id !== itemId));
            } else {
              Alert.alert(tr("ลบไม่สำเร็จ", "Failed to delete"), res.error || tr("กรุณาลองใหม่", "Please try again"));
            }
          });
        },
      },
    ]);
  }

  const avatarInitials = useMemo(() => {
    if (members.length > 0) {
      return members
        .slice(0, 3)
        .map((m) => getAvatarInitial(m.display_name, m.email || m.user_id || "U"));
    }
    return [selfInitial];
  }, [members, selfInitial]);

  const { isOwner, sharedPeerCount } = useMemo(
    () =>
      computeFolderShareState({
        isVirtualInbox,
        folder,
        members,
        ownerId: folderOwnerId,
        callerRole,
        selfUserId,
      }),
    [isVirtualInbox, folder, members, folderOwnerId, callerRole, selfUserId],
  );
  const isWatchLater = isVirtualInbox || isOwnedWatchLaterFolder(folder);
  const effectiveOwnerId = String(folderOwnerId || folder?.owner_id || "").trim();
  const effectiveRole = String(callerRole || folder?.role || "").trim().toLowerCase();
  const canEditFolderItems =
    isWatchLater || Boolean(folder && (isOwner || effectiveRole === "editor"));
  const canPinFolderItems =
    !isWatchLater && Boolean(folder && (isOwner || effectiveRole === "editor"));

  return (
    <View style={[styles.root, { paddingTop: Math.max(10, insets.top), backgroundColor: ink.bgApp }]}>
      <View style={styles.subTopbar}>
        <View style={styles.subTopLeft}>
          <Pressable
            style={styles.backBtn}
            hitSlop={8}
            onPress={() => {
              if (router.canGoBack()) router.back();
              else router.replace("/(tabs)/folders");
            }}
          >
            <Ionicons name="chevron-back" size={23} color={ink.inkPrimary} />
          </Pressable>
          <Text style={styles.title} numberOfLines={1}>
            {isWatchLater ? tr(tr("รวมไว้ดูทีหลัง", "Watch Later"), "Watch Later") : folder?.name || tr(tr("โฟลเดอร์", "Folder"), "Folder")}
          </Text>
        </View>
        {!isWatchLater && isOwner ? (
          <Pressable
            style={[styles.inviteBtn, inviting && { opacity: 0.7 }]}
            disabled={inviting}
            onPress={openInviteModal}
          >
            <Ionicons name="people-outline" size={14} color={ink.inkStrong} />
            <Text style={styles.inviteBtnText}>{tr("เชิญเพื่อน", "Invite")}</Text>
          </Pressable>
        ) : null}
      </View>

      {!isWatchLater ? (
        <View style={styles.sharedBar}>
          <View style={styles.avatarStack}>
            {avatarInitials.map((ch, idx) => (
              <View key={`av-${idx}`} style={styles.avatarCircle}>
                <Text style={styles.avatarCircleText}>{ch}</Text>
              </View>
            ))}
          </View>
          <Text style={styles.sharedBarText}>
            {sharedPeerCount > 0
              ? tr(`แชร์กับ ${sharedPeerCount} คน`, `Shared with ${sharedPeerCount} people`)
              : !folder
                ? tr("กำลังตรวจสอบสถานะโฟลเดอร์...", "Checking folder status...")
                : isOwner
                  ? tr("โฟลเดอร์ส่วนตัว · กดเชิญเพื่อนเพื่อแชร์", "Private · Invite friends to share")
                  : tr("โฟลเดอร์ที่แชร์", "Shared folder")}
          </Text>
        </View>
      ) : null}

      <View style={styles.controlsWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={ink.inkStrong} />
          <TextInput
            style={styles.searchInput}
            placeholder={tr("ค้นหาลิงก์ในโฟลเดอร์", "Search links in folder")}
            placeholderTextColor={ink.inkSecondary}
            value={query}
            onChangeText={setQuery}
          />
          {query ? (
            <Pressable hitSlop={8} onPress={() => setQuery("")}>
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

        <View style={styles.sectionHeadRow}>
          <Text style={styles.sectionHeading}>{tr("ลิงก์ในโฟลเดอร์", "Links in folder")} ({visibleItems.length})</Text>
          {canEditFolderItems ? (
            <Pressable
              style={[styles.addLinkSmallBtn, { backgroundColor: theme.accent }]}
              onPress={() => {
                if (isVirtualInbox) {
                  router.push("/(tabs)?openQuickSave=1" as never);
                } else {
                  router.push(`/(tabs)?addToFolderId=${encodeURIComponent(String(id || ""))}` as never);
                }
              }}
            >
              <Ionicons name="add" size={14} color="#FFFFFF" />
              <Text style={styles.addLinkSmallBtnText}>{tr("เพิ่มลิงก์", "Add link")}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={(it) => it.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: Math.max(28, insets.bottom + 16) },
          ]}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                {hasActiveFilters
                  ? t("noMatchingFolderLinks")
                  : tr("ยังไม่มีลิงก์ในโฟลเดอร์นี้", "No links in this folder yet")}
              </Text>
              {hasActiveFilters ? (
                <Pressable
                  style={[styles.resetFilterBtn, { backgroundColor: theme.accent }]}
                  onPress={resetFolderFilters}
                >
                  <Text style={styles.resetFilterBtnText}>{t("resetFilters")}</Text>
                </Pressable>
              ) : null}
            </View>
          }
          renderItem={({ item }) => {
            const seen = isReadStatus(item.status);
            const thumbUri = resolveMobileThumbUrl(item);
            const platLabel = formatMobilePlatformLabel(item);
            const codeBadge = String(platLabel || "WEB").slice(0, 3).toUpperCase();

            return (
              <Pressable
                style={styles.figmaLinkCard}
                onPress={() => {
                  setDetailNavContext({
                    ids: visibleItems.map((it) => it.id),
                    label: isWatchLater ? tr(tr("รวมไว้ดูทีหลัง", "Watch Later"), "Watch Later") : folder?.name || "",
                    folderId: String(id || ""),
                    authGeneration: getAuthGeneration(),
                  });
                  router.push(
                    `/item/${encodeURIComponent(item.id)}?folderId=${encodeURIComponent(String(id || ""))}` as never,
                  );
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
                  <View style={styles.figmaPlatformRow}>
                    <Text style={styles.figmaLinkPlatform} numberOfLines={1}>
                      {platLabel}
                    </Text>
                    {item.is_pinned ? (
                      <View
                        style={[
                          styles.pinnedPill,
                          { backgroundColor: theme.soft, borderColor: theme.softBorder },
                        ]}
                      >
                        <MaterialCommunityIcons name="pin" size={11} color={theme.accentText} />
                        <Text style={[styles.pinnedPillText, { color: theme.accentText }]}>{t("pinned")}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.figmaLinkTitle} numberOfLines={2}>
                    {formatCardDisplayTitle(item) || item.url}
                  </Text>
                  <Text style={styles.figmaLinkMeta} numberOfLines={1}>
                    {seen ? t("filterViewed") : t("filterUnviewed")}
                  </Text>
                  {(item.comment_count || 0) > 0 || (item.reaction_summary?.length || 0) > 0 ? (
                    <View style={styles.engagementBadgeRow}>
                      {(item.comment_count || 0) > 0 ? (
                        <View style={styles.engagementBadgePill}>
                          <Ionicons name="chatbubble-outline" size={11} color={ink.inkSecondary} />
                          <Text style={styles.engagementBadgeText}>{item.comment_count}</Text>
                        </View>
                      ) : null}
                      {(item.reaction_summary || []).slice(0, 2).map((r) => (
                        <View key={r.emoji} style={styles.engagementBadgePill}>
                          <Text style={styles.engagementBadgeText}>
                            {r.emoji} {r.count}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>

                <View style={styles.cardActionsRow}>
                  {canPinFolderItems && Boolean(item.folder_id) ? (
                    <Pressable
                      style={[
                        styles.cardActionIconBtn,
                        item.is_pinned && {
                          backgroundColor: theme.soft,
                          borderWidth: 1,
                          borderColor: theme.softBorder,
                          borderRadius: 17,
                        },
                      ]}
                      hitSlop={8}
                      accessibilityLabel={item.is_pinned ? t("unpin") : t("pin")}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        void togglePin(item);
                      }}
                    >
                      <MaterialCommunityIcons
                        name={item.is_pinned ? "pin" : "pin-outline"}
                        size={17}
                        color={item.is_pinned ? theme.accentText : ink.inkSecondary}
                      />
                    </Pressable>
                  ) : null}
                  {canEditFolderItems ? (
                    <Pressable
                      style={styles.cardActionIconBtn}
                      hitSlop={8}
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
                    style={[
                      styles.cardActionIconBtn,
                      !canEditMobileItemContent(item, allFolders, selfUserId) && { opacity: 0.35 },
                    ]}
                    hitSlop={8}
                    disabled={!canEditMobileItemContent(item, allFolders, selfUserId)}
                    onPress={(e) => {
                      e.stopPropagation?.();
                      setMenuItem(item);
                    }}
                  >
                    <Ionicons name="ellipsis-vertical" size={16} color={ink.inkSecondary} />
                  </Pressable>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <Modal
        visible={inviteModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setInviteModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.modalHead}>
              <View style={styles.btnInnerRow}>
                <Ionicons name="link-outline" size={18} color={ink.inkPrimary} />
                <Text style={styles.modalTitle}>{tr("ตั้งค่าลิงก์เชิญโฟลเดอร์", "Folder invite settings")}</Text>
              </View>
              <Pressable hitSlop={8} onPress={() => setInviteModalOpen(false)}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              <Text style={styles.modalLabel}>{tr("สิทธิ์ผู้ได้รับเชิญ (Role)", "Invitee Role")}</Text>
              <View style={styles.chipRow}>
                {(
                  [
                    { key: "viewer", label: tr("Viewer (ดูอย่างเดียว)", "Viewer (Read only)") },
                    { key: "editor", label: tr("Editor (เพิ่ม/แก้ไขได้)", "Editor (Can add/edit)") },
                  ] as const
                ).map((opt) => {
                  const active = inviteRole === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      style={[
                        styles.choiceChip,
                        active && { backgroundColor: theme.accent, borderColor: theme.accent },
                      ]}
                      onPress={() => setInviteRole(opt.key)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.modalLabel}>{tr("วันหมดอายุ (Expiration)", "Expiration")}</Text>
              <View style={styles.chipRow}>
                {EXPIRY_PRESETS.map((opt) => {
                  const active = inviteExpiry === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      style={[
                        styles.choiceChip,
                        active && { backgroundColor: theme.accent, borderColor: theme.accent },
                      ]}
                      onPress={() => setInviteExpiry(opt.key)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {tr(opt.label, opt.labelEn)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text style={styles.modalLabel}>{tr("จำนวนครั้งที่ใช้ได้ (Max Uses)", "Max Uses")}</Text>
              <View style={styles.chipRow}>
                {MAX_USE_PRESETS.map((opt) => {
                  const active = inviteMaxUses === opt.value;
                  return (
                    <Pressable
                      key={opt.key || "unlimited"}
                      style={[
                        styles.choiceChip,
                        active && { backgroundColor: theme.accent, borderColor: theme.accent },
                      ]}
                      onPress={() => setInviteMaxUses(opt.value)}
                    >
                      <Text
                        style={[
                          styles.choiceChipText,
                          active && styles.choiceChipTextActive,
                        ]}
                      >
                        {tr(opt.label, opt.labelEn)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Pressable
                style={[styles.createInviteBtn, { backgroundColor: theme.accent }, inviting && { opacity: 0.7 }]}
                disabled={inviting}
                onPress={() => void handleCreateInvite()}
              >
                <Text style={styles.createInviteBtnText}>
                  {inviting ? tr("กำลังสร้างลิงก์...", "Creating link...") : tr("สร้างและแชร์ลิงก์คำเชิญ", "Create & share invite link")}
                </Text>
              </Pressable>

              {generatedInviteUrl ? (
                <View style={styles.generatedBox}>
                  <Text style={styles.generatedUrl} selectable numberOfLines={2}>
                    {generatedInviteUrl}
                  </Text>
                  <Pressable
                    style={styles.shareSmallBtn}
                    onPress={() => void shareInviteUrl(generatedInviteUrl)}
                  >
                    <Text style={styles.shareSmallBtnText}>{tr("แชร์อีกครั้ง", "Share again")}</Text>
                  </Pressable>
                </View>
              ) : null}

              {members.length > 0 ? (
                <>
                  <Text style={[styles.modalLabel, { marginTop: 16 }]}>
                    {tr(`สมาชิกที่เข้าร่วม (${members.length})`, `Members (${members.length})`)}
                  </Text>
                  <View style={styles.activeInvList}>
                    {members.map((m, idx) => {
                      const uid = String(m.user_id || "").trim();
                      const mRole = String(m.role || "viewer").trim().toLowerCase();
                      const isMemberOwner =
                        mRole === "owner" || (Boolean(effectiveOwnerId) && uid === effectiveOwnerId);
                      const nextRole: "viewer" | "editor" = mRole === "editor" ? "viewer" : "editor";
                      const label =
                        m.display_name || m.email || (uid ? tr(`สมาชิก ${uid.slice(0, 6)}`, `Member ${uid.slice(0, 6)}`) : tr(`สมาชิก ${idx + 1}`, `Member ${idx + 1}`));
                      const isRowBusy = Boolean(uid && memberBusyId === uid);
                      return (
                        <View key={uid || `mem-${idx}`} style={styles.activeInvRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.activeInvRole} numberOfLines={1}>
                              {label}
                            </Text>
                            <Text style={styles.activeInvExp}>
                              {isMemberOwner
                                ? tr("เจ้าของโฟลเดอร์", "Owner")
                                : mRole === "editor"
                                  ? tr("ผู้แก้ไข (Editor)", "Editor")
                                  : tr("ผู้ดู (Viewer)", "Viewer")}
                            </Text>
                          </View>
                          {isOwner && !isMemberOwner && uid ? (
                            <>
                              <Pressable
                                style={[styles.shareSmallBtn, isRowBusy && { opacity: 0.6 }]}
                                disabled={isRowBusy}
                                onPress={() => void handleChangeMemberRole(uid, nextRole)}
                              >
                                <Text style={styles.shareSmallBtnText}>
                                  {nextRole === "editor" ? tr("สลับเป็นแก้ไข", "Make Editor") : tr("สลับเป็นดู", "Make Viewer")}
                                </Text>
                              </Pressable>
                              <Pressable
                                style={[styles.revokeBtn, isRowBusy && { opacity: 0.6 }]}
                                disabled={isRowBusy}
                                onPress={() => handleRemoveMember(uid, label)}
                              >
                                <Text style={styles.revokeBtnText}>{tr("นำออก", "Remove")}</Text>
                              </Pressable>
                            </>
                          ) : null}
                        </View>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <Text style={[styles.modalLabel, { marginTop: 14 }]}>{tr("ลิงก์คำเชิญที่ใช้งานอยู่", "Active invite links")}</Text>
              {loadingInvites ? (
                <ActivityIndicator size="small" color={theme.accent} style={{ marginVertical: 10 }} />
              ) : activeInvites.length === 0 ? (
                <Text style={styles.noInvitesText}>{tr("ยังไม่มีลิงก์ที่เปิดใช้งานอยู่", "No active invite links")}</Text>
              ) : (
                <View style={styles.activeInvList}>
                  {activeInvites.map((inv) => (
                    <View key={inv.token} style={styles.activeInvRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.activeInvRole}>
                          {inv.role === "editor" ? "Editor" : "Viewer"} · {tr("ใช้แล้ว", "Used")} {inv.use_count || 0}
                          {inv.max_uses ? `/${inv.max_uses}` : "/∞"}
                        </Text>
                        <Text style={styles.activeInvExp}>{formatInviteExpiryLabel(inv)}</Text>
                      </View>
                      {inv.invite_url ? (
                        <Pressable
                          style={styles.shareSmallBtn}
                          onPress={() => void shareInviteUrl(inv.invite_url)}
                        >
                          <Text style={styles.shareSmallBtnText}>{tr("แชร์", "Share")}</Text>
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={[styles.revokeBtn, revokingToken === inv.token && { opacity: 0.6 }]}
                        disabled={revokingToken === inv.token}
                        onPress={() => void handleRevokeInvite(inv.token)}
                      >
                        <Text style={styles.revokeBtnText}>{tr("ยกเลิก", "Revoke")}</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Post Action Sheet Modal */}
      <Modal
        visible={Boolean(menuItem)}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuItem(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setMenuItem(null)}>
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
                    !canDeleteMobileItem(menuItem, allFolders, selfUserId) && { opacity: 0.45 },
                  ]}
                  disabled={!canDeleteMobileItem(menuItem, allFolders, selfUserId)}
                  onPress={() => {
                    const target = menuItem;
                    setMenuItem(null);
                    setMoveFolderItem(target);
                  }}
                >
                  <Ionicons name="folder-outline" size={18} color={ink.inkPrimary} />
                  <Text style={styles.actionSheetRowText}>{tr("ย้ายไปโฟลเดอร์อื่น", "Move to another folder")}</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.actionSheetRow,
                    styles.actionSheetDanger,
                    !canDeleteMobileItem(menuItem, allFolders, selfUserId) && { opacity: 0.45 },
                  ]}
                  disabled={!canDeleteMobileItem(menuItem, allFolders, selfUserId)}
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

      <Modal
        visible={Boolean(moveFolderItem)}
        animationType="fade"
        transparent
        onRequestClose={() => setMoveFolderItem(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setMoveFolderItem(null)}>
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
                  const primaryWatchLater = allFolders.find((f) => isOwnedWatchLaterFolder(f));
                  return allFolders.filter((f) => !primaryWatchLater || f.id !== primaryWatchLater.id);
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
    </View>
  );
}

const createStyles = (ink: AppInkPalette, _theme: AppTheme, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: ink.bgApp,
    },
    subTopbar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 14,
      paddingTop: 6,
      paddingBottom: 8,
      gap: 10,
    },
    subTopLeft: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minWidth: 0,
    },
    backBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      alignItems: "center",
      justifyContent: "center",
    },
    title: {
      flex: 1,
      fontSize: 21,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    inviteBtn: {
      height: 36,
      paddingHorizontal: 14,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    inviteBtnText: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    sharedBar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
      paddingBottom: 10,
    },
    avatarStack: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    avatarCircle: {
      width: 30,
      height: 30,
      borderRadius: 15,
      backgroundColor: ink.bgChip,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarCircleText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    sharedBarText: {
      fontSize: 13,
      color: ink.inkSecondary,
    },
    controlsWrap: {
      paddingHorizontal: 16,
      gap: 10,
      paddingBottom: 10,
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
    resetFilterBtn: {
      marginTop: 12,
      minHeight: 44,
      paddingHorizontal: 18,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    resetFilterBtnText: {
      color: "#FFFFFF",
      fontSize: 13.5,
      fontWeight: "700",
    },
    sectionHeadRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 2,
    },
    sectionHeading: {
      fontSize: 16,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    addLinkSmallBtn: {
      height: 32,
      paddingHorizontal: 12,
      borderRadius: 16,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    addLinkSmallBtnText: {
      color: "#FFFFFF",
      fontSize: 12.5,
      fontWeight: "700",
    },
    cardActionsRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    centerBox: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    listContent: {
      paddingHorizontal: 16,
      gap: 8,
    },
    emptyBox: {
      padding: 32,
      borderRadius: 14,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      alignItems: "center",
    },
    emptyText: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      textAlign: "center",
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
    fullImg: {
      width: "100%",
      height: "100%",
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
    figmaPlatformRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      flexWrap: "wrap",
    },
    pinnedPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 999,
      borderWidth: 1,
    },
    pinnedPillText: {
      fontSize: 10,
      fontWeight: "700",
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
    engagementBadgeRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 5,
      marginTop: 4,
    },
    engagementBadgePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 7,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
    },
    engagementBadgeText: {
      fontSize: 10.5,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
    cardActionIconBtn: {
      height: 36,
      minWidth: 36,
      alignItems: "center",
      justifyContent: "center",
    },
    cherryActionImg: {
      width: 20,
      height: 20,
    },
    modalBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.45)",
      justifyContent: "flex-end",
    },
    modalCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      padding: 20,
      maxHeight: "86%",
    },
    modalHead: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 12,
    },
    btnInnerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    modalTitle: {
      fontSize: 17,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    modalLabel: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkPrimary,
      marginTop: 10,
      marginBottom: 6,
    },
    chipRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    choiceChip: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    choiceChipText: {
      fontSize: 12,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    choiceChipTextActive: {
      color: "#FFFFFF",
    },
    createInviteBtn: {
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 16,
    },
    createInviteBtnText: {
      color: "#FFFFFF",
      fontSize: 15,
      fontWeight: "700",
    },
    generatedBox: {
      marginTop: 12,
      backgroundColor: ink.lavenderBg,
      borderRadius: 12,
      padding: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
    },
    generatedUrl: {
      flex: 1,
      fontSize: 12,
      color: ink.aiInk,
    },
    activeInvList: {
      gap: 8,
      paddingBottom: 16,
    },
    activeInvRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      padding: 10,
    },
    activeInvRole: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    activeInvExp: {
      fontSize: 11,
      color: ink.inkSecondary,
      marginTop: 2,
    },
    shareSmallBtn: {
      backgroundColor: ink.lavenderBg,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    shareSmallBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.aiInk,
    },
    revokeBtn: {
      backgroundColor: ink.dangerBg,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
    },
    revokeBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.dangerText,
    },
    noInvitesText: {
      fontSize: 12,
      color: ink.inkSecondary,
      paddingVertical: 8,
    },
    actionSheetCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      gap: 10,
    },
    sheetDragBar: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: ink.borderInput,
      marginBottom: 4,
    },
    actionSheetTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkPrimary,
      paddingBottom: 4,
    },
    actionSheetList: {
      gap: 6,
    },
    actionSheetRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: ink.bgMuted,
      paddingHorizontal: 14,
      paddingVertical: 13,
      borderRadius: 14,
    },
    actionSheetRowText: {
      fontSize: 14.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    actionSheetDanger: {
      backgroundColor: ink.dangerBg,
    },
  });
