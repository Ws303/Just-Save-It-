import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Easing,
  Image,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as WebBrowser from "expo-web-browser";
import { WebView } from "react-native-webview";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { runGuardedBusyAction } from "../../src/actionGuards";
import {
  apiFetch,
  deleteLinkItem,
  deleteReminder,
  patchLinkItem,
  refreshLinkPreview,
  resolveItemVideo,
  saveReminder,
  summarizeLinkItem,
  syncRemindersFromServer,
} from "../../src/api";
import {
  createItemComment,
  deleteItemComment,
  fetchItemEngagement,
  resolveMobileEngagementControlState,
  resolveMobileEngagementRealtimeOutcome,
  toggleItemReaction,
  updateItemComment,
} from "../../src/engagementApi";
import { subscribeItemEngagementRealtime } from "../../src/realtimeEngagement";
import {
  EMOJI_PICKER_CATEGORIES,
  extractFirstStandardEmoji,
  QUICK_REACTION_EMOJIS,
} from "../../src/emojiCatalog";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { getAvatarInitial } from "../../src/i18n";
import { useI18n } from "../../src/useI18n";
import { getDetailNavContext, resolveScopedDetailNav } from "../../src/detailNavContext";
import {
  buildCustomReminderDate,
  buildMobileMonthCalendar,
  canDeleteMobileItem,
  canEditMobileItemContent,
  canEditMobileItemTitle,
  canPinMobileItem,
  deriveVideoEmbedInfo,
  extractMobileInstagramProfileHandle,
  formatMobilePlatformLabel,
  formatPostDetailTitleAndDesc,
  formatRemindTimeAndZone,
  getPreviewMediaImages,
  inferMobileDomain,
  inferMobilePlatform,
  isGenericOrNoisyTitle,
  isPrivateOrRestrictedItem,
  resolveInlinePlayerSource,
  resolveMobilePlayUrl,
  resolveMobileThumbUrl,
  resolveOriginalDescription,
  shiftYearMonth,
  type InlinePlayerSource,
} from "../../src/itemHelpers";
import {
  getAuthGeneration,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadSession,
  loadVideoPreviewMode,
  resolveSessionUserId,
  saveVideoPreviewMode,
  subscribeVideoPreviewMode,
  upsertCachedLinkItem,
  type CachedWorkspace,
  type ItemComment,
  type ItemEngagementResponse,
  type MobileLinkItem,
  type VideoPreviewMode,
} from "../../src/storage";

const CHERRY_SELECTED_IMG = require("../../assets/figma/cherry-selected.png");
const CHERRY_UNSELECTED_IMG = require("../../assets/figma/cherry-unselected.png");

const QUICK_TAG_SUGGESTIONS_TH = ["#อ่านทีหลัง", "#คาเฟ่", "#เที่ยว", "#ไอเดีย", "#อาหาร"];
const QUICK_TAG_SUGGESTIONS_EN = ["#readlater", "#cafe", "#travel", "#ideas", "#food"];

const PULL_EDGE_HINT_PX = 16;
const PULL_EDGE_TRIGGER_PX = 56;
const EDGE_SCROLL_TOLERANCE_PX = 4;
const ANDROID_EDGE_FLICK_VELOCITY = 0.45;
type PullEdgeState = "none" | "pull_prev" | "ready_prev" | "pull_next" | "ready_next";

function resolvePullEdgeState(
  direction: "prev" | "next" | "none",
  distancePx: number,
): PullEdgeState {
  if (direction === "none" || distancePx < PULL_EDGE_HINT_PX) return "none";
  if (direction === "prev") {
    return distancePx >= PULL_EDGE_TRIGGER_PX ? "ready_prev" : "pull_prev";
  }
  return distancePx >= PULL_EDGE_TRIGGER_PX ? "ready_next" : "pull_next";
}

const _autoEnrichedItemIds = new Set<string>();
const _autoRefreshedBrokenCoverIds = new Set<string>();

const INLINE_PLAYER_UA =
  Platform.OS === "ios"
    ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
    : undefined;

function isAllowedInlinePlayerRequestUrl(rawUrl: string): boolean {
  const s = String(rawUrl || "").trim().toLowerCase();
  if (!s) return false;
  return (
    s.startsWith("https://") ||
    s.startsWith("http://") ||
    s.startsWith("about:") ||
    s.startsWith("blob:") ||
    s.startsWith("data:")
  );
}

function isTikTokVideoTarget(rawUrl: string, platform?: string | null): boolean {
  const isTt =
    /tiktok\.com/i.test(rawUrl) ||
    String(platform || "").trim().toLowerCase() === "tiktok";
  if (!isTt || /\/photo\//i.test(rawUrl)) return false;
  return /(?:vt|vm)\.tiktok\.com|tiktok\.com\/t\/|tiktok\.com\/.*\/video\//i.test(rawUrl);
}

function parseTagList(rawText: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of rawText.split(/[\s,]+/)) {
    const cleaned = part.replace(/^#/, "").trim();
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
  }
  return out;
}

export default function ItemDetailScreen() {
  const { id, folderId } = useLocalSearchParams<{ id: string; folderId?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const { ink, theme, isDark } = useAppColors();
  const { lang, t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const cachedMatch = getMemoryCachedWorkspace()?.items.find((it) => it.id === id) || null;
  const [item, setItem] = useState<MobileLinkItem | null>(cachedMatch);
  const [note, setNote] = useState(cachedMatch?.note || cachedMatch?.user_note || "");
  const [tagsText, setTagsText] = useState(
    (cachedMatch?.tags || cachedMatch?.tag_names || []).join(" "),
  );
  const [aiSummary, setAiSummary] = useState(cachedMatch?.ai_summary || "");
  const [descExpanded, setDescExpanded] = useState(false);
  const [loading, setLoading] = useState(!cachedMatch);
  const [itemLoadError, setItemLoadError] = useState("");
  const [busy, setBusy] = useState("");
  const [carouselIdx, setCarouselIdx] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [titleModalOpen, setTitleModalOpen] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [aiConfirmOpen, setAiConfirmOpen] = useState(false);
  const [engagement, setEngagement] = useState<ItemEngagementResponse | null>(null);
  const [engagementLoading, setEngagementLoading] = useState(false);
  const [engagementError, setEngagementError] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [emojiPickerTab, setEmojiPickerTab] = useState("popular");
  const [customEmojiInput, setCustomEmojiInput] = useState("");
  const [editCommentTarget, setEditCommentTarget] = useState<ItemComment | null>(null);
  const [editCommentDraft, setEditCommentDraft] = useState("");
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderLabelOverride, setReminderLabelOverride] = useState<string | null>(null);
  const nowSeed = new Date();
  const [remYearMonth, setRemYearMonth] = useState(
    `${nowSeed.getFullYear()}-${String(nowSeed.getMonth() + 1).padStart(2, "0")}`,
  );
  const [remDay, setRemDay] = useState(nowSeed.getDate());
  const [remHourText, setRemHourText] = useState("18");
  const [remMinuteText, setRemMinuteText] = useState("00");
  const [remRepeatDays, setRemRepeatDays] = useState<number | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoPreviewMode, setVideoPreviewMode] = useState<VideoPreviewMode>("inline");
  const [inlinePlayer, setInlinePlayer] = useState<InlinePlayerSource | null>(null);
  const [webViewLoading, setWebViewLoading] = useState(false);
  const [webViewError, setWebViewError] = useState(false);
  const [failedSlideUris, setFailedSlideUris] = useState<Record<string, boolean>>({});
  const [slideLoadingDetail, setSlideLoadingDetail] = useState(false);
  const [slideLoadingLightbox, setSlideLoadingLightbox] = useState(false);
  const loadedSlideUrisRef = useRef<Set<string>>(new Set());
  const [imageRatios, setImageRatios] = useState<Record<string, number>>({});
  const [diskWs, setDiskWs] = useState<CachedWorkspace | null>(null);
  const [sessionUserId, setSessionUserId] = useState<string>("");
  const [pullEdgeState, setPullEdgeState] = useState<PullEdgeState>("none");
  const [androidCanScroll, setAndroidCanScroll] = useState(true);
  const actionSeqRef = useRef(0);
  const activeIdRef = useRef<string | undefined>(id);
  const mountedRef = useRef(true);
  const engagementRef = useRef<ItemEngagementResponse | null>(null);
  engagementRef.current = engagement;
  const pinInFlightRef = useRef<Set<string>>(new Set());
  const reactionInFlightRef = useRef<Set<string>>(new Set());
  const reactionInFlightDeltasRef = useRef<Map<string, 1 | -1>>(new Map());
  const commentDeleteInFlightRef = useRef<Set<string>>(new Set());
  const engagementSeqByItemRef = useRef<Record<string, number>>({});
  const scrollRef = useRef<ScrollView>(null);
  const isDraggingScrollRef = useRef(false);
  const pullEdgeStateRef = useRef<PullEdgeState>("none");
  const navLockRef = useRef(false);
  const scrollMetricsRef = useRef({
    scrollY: 0,
    contentHeight: 0,
    layoutHeight: 0,
    maxScrollY: 0,
  });
  const androidCanScrollRef = useRef(true);
  const androidPanActiveRef = useRef(false);
  const androidDragStartEdgeRef = useRef({ atTop: false, atBottom: false });
  const androidPullOffset = useRef(new Animated.Value(0)).current;
  const pageSlideY = useRef(new Animated.Value(0)).current;
  const pendingSlideDirRef = useRef<"prev" | "next" | null>(null);
  const windowHeightRef = useRef(windowHeight);
  windowHeightRef.current = windowHeight;
  const navMetaRef = useRef<{
    count: number;
    idx: number;
    prevNavId: string | null;
    nextNavId: string | null;
  }>({ count: 0, idx: -1, prevNavId: null, nextNavId: null });
  const goToAdjacentItemRef = useRef<(targetId: string | null, direction: "prev" | "next") => void>(() => {});
  activeIdRef.current = id;

  const setPullStateIfChanged = (next: PullEdgeState) => {
    if (pullEdgeStateRef.current === next) return;
    pullEdgeStateRef.current = next;
    setPullEdgeState(next);
  };

  const updateScrollMetrics = (
    patch: Partial<{ scrollY: number; contentHeight: number; layoutHeight: number }>,
  ) => {
    const prev = scrollMetricsRef.current;
    const scrollY = patch.scrollY ?? prev.scrollY;
    const contentHeight = patch.contentHeight ?? prev.contentHeight;
    const layoutHeight = patch.layoutHeight ?? prev.layoutHeight;
    const maxScrollY = layoutHeight > 0 ? Math.max(0, contentHeight - layoutHeight) : 0;
    scrollMetricsRef.current = { scrollY, contentHeight, layoutHeight, maxScrollY };

    if (Platform.OS === "android" && layoutHeight > 0 && contentHeight > 0) {
      const nextCanScroll = maxScrollY > 2;
      if (androidCanScrollRef.current !== nextCanScroll) {
        androidCanScrollRef.current = nextCanScroll;
        setAndroidCanScroll(nextCanScroll);
      }
    }
  };

  const getAndroidEdgeFlags = () => {
    const { scrollY, maxScrollY } = scrollMetricsRef.current;
    return {
      atTop: scrollY <= EDGE_SCROLL_TOLERANCE_PX,
      atBottom: scrollY >= Math.max(0, maxScrollY - EDGE_SCROLL_TOLERANCE_PX),
    };
  };

  const resetAndroidPullOffset = (animated = true) => {
    if (!animated) {
      androidPullOffset.stopAnimation();
      androidPullOffset.setValue(0);
      return;
    }
    Animated.spring(androidPullOffset, {
      toValue: 0,
      useNativeDriver: true,
      bounciness: 6,
      speed: 22,
    }).start();
  };

  const shouldHandleAndroidEdgePan = (dx: number, dy: number) => {
    if (Platform.OS !== "android" || navLockRef.current) return false;
    const meta = navMetaRef.current;
    if (meta.count <= 1 || meta.idx < 0) return false;
    const absDy = Math.abs(dy);
    const absDx = Math.abs(dx);
    if (absDy < 6 || absDy <= absDx * 1.2) return false;
    const { atTop, atBottom } = getAndroidEdgeFlags();
    return (dy > 0 && atTop) || (dy < 0 && atBottom);
  };

  const androidPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onStartShouldSetPanResponderCapture: () => false,
      onMoveShouldSetPanResponder: (_evt, gs) => shouldHandleAndroidEdgePan(gs.dx, gs.dy),
      onMoveShouldSetPanResponderCapture: (_evt, gs) => shouldHandleAndroidEdgePan(gs.dx, gs.dy),
      onPanResponderGrant: () => {
        androidPanActiveRef.current = true;
      },
      onPanResponderMove: (_evt, gs) => {
        const { atTop, atBottom } = getAndroidEdgeFlags();
        if (gs.dy > 0 && atTop) {
          const pullPx = gs.dy;
          setPullStateIfChanged(resolvePullEdgeState("prev", pullPx));
          androidPullOffset.setValue(Math.min(36, pullPx * 0.35));
        } else if (gs.dy < 0 && atBottom) {
          const pullPx = -gs.dy;
          setPullStateIfChanged(resolvePullEdgeState("next", pullPx));
          androidPullOffset.setValue(-Math.min(36, pullPx * 0.35));
        } else {
          setPullStateIfChanged("none");
          androidPullOffset.setValue(0);
        }
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_evt, gs) => {
        androidPanActiveRef.current = false;
        const meta = navMetaRef.current;
        const currentState = pullEdgeStateRef.current;
        const { atTop, atBottom } = getAndroidEdgeFlags();
        setPullStateIfChanged("none");
        resetAndroidPullOffset(true);
        if (meta.count <= 1 || meta.idx < 0) return;
        if ((currentState === "ready_prev" || (gs.dy >= PULL_EDGE_TRIGGER_PX && atTop)) && meta.prevNavId) {
          goToAdjacentItemRef.current(meta.prevNavId, "prev");
        } else if (
          (currentState === "ready_next" || (gs.dy <= -PULL_EDGE_TRIGGER_PX && atBottom)) &&
          meta.nextNavId
        ) {
          goToAdjacentItemRef.current(meta.nextNavId, "next");
        }
      },
      onPanResponderTerminate: () => {
        androidPanActiveRef.current = false;
        setPullStateIfChanged("none");
        resetAndroidPullOffset(true);
      },
    }),
  ).current;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      actionSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    void loadSession()
      .then((sess) => {
        if (mountedRef.current) setSessionUserId(resolveSessionUserId(sess));
      })
      .catch(() => {});
    void loadVideoPreviewMode().then(setVideoPreviewMode).catch(() => {});
    const unsubPreview = subscribeVideoPreviewMode((next) => setVideoPreviewMode(next));
    return () => {
      unsubPreview();
    };
  }, []);

  useEffect(() => {
    actionSeqRef.current += 1;
    setBusy("");
    setVideoLoading(false);
    setInlinePlayer(null);
    setWebViewLoading(false);
    setWebViewError(false);
    setFailedSlideUris({});
    isDraggingScrollRef.current = false;
    androidPanActiveRef.current = false;
    androidDragStartEdgeRef.current = { atTop: false, atBottom: false };
    scrollMetricsRef.current.scrollY = 0;
    androidCanScrollRef.current = true;
    setAndroidCanScroll(true);
    resetAndroidPullOffset(false);
    pullEdgeStateRef.current = "none";
    setPullEdgeState("none");
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    const slideDir = pendingSlideDirRef.current;
    if (slideDir) {
      pendingSlideDirRef.current = null;
      const slideDist = Math.max(400, windowHeightRef.current);
      pageSlideY.stopAnimation();
      pageSlideY.setValue(slideDir === "next" ? slideDist : -slideDist);
      Animated.timing(pageSlideY, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== "web",
      }).start(() => {
        if (mountedRef.current) navLockRef.current = false;
      });
    } else {
      pageSlideY.stopAnimation();
      pageSlideY.setValue(0);
      navLockRef.current = false;
    }
    const mem = getMemoryCachedWorkspace();
    if (!mem?.items?.length) {
      void loadCachedWorkspace()
        .then((loaded) => {
          if (mountedRef.current && loaded.items.length > 0) setDiskWs(loaded);
        })
        .catch(() => {});
    }
    const match = mem?.items.find((it) => it.id === id) || null;
    setItem(match);
    setNote(match?.note || match?.user_note || "");
    setTagsText((match?.tags || match?.tag_names || []).join(" "));
    setAiSummary(match?.ai_summary || "");
    setDescExpanded(false);
    setCarouselIdx(0);
    setReminderLabelOverride(null);
    setAiConfirmOpen(false);
    setEngagement(null);
    setEngagementLoading(false);
    setEngagementError("");
    setItemLoadError("");
    setCommentDraft("");
    setEmojiPickerOpen(false);
    setCustomEmojiInput("");
    setEditCommentTarget(null);
    setEditCommentDraft("");
    setNoteModalOpen(false);
    setTitleModalOpen(false);
    setTitleDraft("");
    setTagModalOpen(false);
    setReminderModalOpen(false);
    setLightboxOpen(false);
    setLoading(!match);
  }, [id]);

  const loadItemEngagement = useCallback(
    async (targetItemId: string, loadedItem?: MobileLinkItem | null) => {
      const cleanId = String(targetItemId || "").trim();
      if (!cleanId) return;
      const startGen = getAuthGeneration();
      const reqSeq = (engagementSeqByItemRef.current[cleanId] || 0) + 1;
      engagementSeqByItemRef.current[cleanId] = reqSeq;
      if (!engagementRef.current) {
        setEngagementLoading(true);
      }
      setEngagementError("");
      try {
        const engRes = await fetchItemEngagement(cleanId);
        if (
          getAuthGeneration() !== startGen ||
          activeIdRef.current !== cleanId ||
          engagementSeqByItemRef.current[cleanId] !== reqSeq
        ) {
          return;
        }
        if (engRes.ok && engRes.data) {
          setEngagement(engRes.data);
          setEngagementError("");
          if (loadedItem) {
            const totalCount =
              typeof engRes.data.comment_count === "number"
                ? engRes.data.comment_count
                : engRes.data.comments.length;
            const syncedItem: MobileLinkItem = {
              ...loadedItem,
              comment_count: totalCount,
              reaction_summary: engRes.data.reactions.slice(0, 6).map((r) => ({
                emoji: r.emoji,
                count: r.count,
              })),
            };
            void upsertCachedLinkItem(syncedItem).catch(() => {});
          }
        } else {
          setEngagementError(engRes.error || tr("โหลดความคิดเห็นไม่สำเร็จ", "Failed to load comments"));
        }
      } catch {
        if (
          getAuthGeneration() === startGen &&
          activeIdRef.current === cleanId &&
          engagementSeqByItemRef.current[cleanId] === reqSeq
        ) {
          setEngagementError(tr("โหลดความคิดเห็นไม่สำเร็จ", "Failed to load comments"));
        }
      } finally {
        if (
          getAuthGeneration() === startGen &&
          activeIdRef.current === cleanId &&
          engagementSeqByItemRef.current[cleanId] === reqSeq
        ) {
          setEngagementLoading(false);
        }
      }
    },
    [],
  );

  const loadItem = useCallback(async () => {
    if (!id) return;
    const targetId = id;
    const startGen = getAuthGeneration();
    const res = await apiFetch<MobileLinkItem>(`/api/items/${encodeURIComponent(targetId)}`);
    if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) {
      if (activeIdRef.current === targetId) setLoading(false);
      return;
    }
    if (res.ok && res.data) {
      setItemLoadError("");
      const loaded = res.data;
      setItem(loaded);
      setNote(loaded.note || loaded.user_note || "");
      setTagsText((loaded.tags || loaded.tag_names || []).join(" "));
      setAiSummary(loaded.ai_summary || "");
      void upsertCachedLinkItem(loaded).catch(() => {});

      const itemId = String(loaded.id || targetId);
      void loadItemEngagement(itemId, loaded);
      const targetUrl = String(loaded.canonical_url || loaded.url || "");
      const hasGenericTitle = isGenericOrNoisyTitle(loaded.title, loaded.platform || "", targetUrl);
      const descStr = String(loaded.description || "").trim();
      const hasCover = Boolean(resolveMobileThumbUrl(loaded));
      const isYt =
        /youtube\.com|youtu\.be/i.test(targetUrl) ||
        String(loaded.platform || "").toLowerCase() === "youtube";
      const isYtPlaceholderDesc = isYt && (descStr.startsWith("By ") || descStr.startsWith("วิดีโอ YouTube"));
      const hasDesc = Boolean(descStr) && !isYtPlaceholderDesc;
      const isYtVideo = isYt && !/youtube\.com\/(?:post\/|@|channel\/|c\/|user\/)/i.test(targetUrl);
      const isTtVideo = isTikTokVideoTarget(targetUrl, loaded.platform);
      const needsAutoEnrich =
        !isPrivateOrRestrictedItem(loaded) &&
        loaded.enrich_status !== "failed" &&
        (!hasCover ||
          !hasDesc ||
          hasGenericTitle ||
          (isYtVideo && !loaded.embed_url) ||
          (isTtVideo && !loaded.embed_url));

      if (itemId && needsAutoEnrich && !_autoEnrichedItemIds.has(itemId)) {
        _autoEnrichedItemIds.add(itemId);
        void refreshLinkPreview(itemId, { preserveTitle: true })
          .then((pvRes) => {
            if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
            const st = String(pvRes.data?.status || "").toLowerCase();
            if (pvRes.ok && st !== "failed" && pvRes.data) {
              const rawNext = (pvRes.data.item ?? pvRes.data) as MobileLinkItem;
              setItem((cur) => {
                if (!cur || cur.id !== itemId) return cur;
                const merged: MobileLinkItem = { ...cur, ...rawNext, id: itemId };
                void upsertCachedLinkItem(merged).catch(() => {});
                return merged;
              });
            }
          })
          .catch(() => {});
      }
    } else if (!res.ok) {
      setItemLoadError(res.error || tr("ไม่สามารถโหลดรายละเอียดลิงก์ได้", "Unable to load link details"));
      setEngagementError(res.error || tr("โหลดความคิดเห็นไม่สำเร็จ", "Failed to load comments"));
      setEngagementLoading(false);
    }
    if (activeIdRef.current === targetId) setLoading(false);
  }, [id, loadItemEngagement]);

  useFocusEffect(
    useCallback(() => {
      void loadItem();
    }, [loadItem]),
  );

  useEffect(() => {
    if (!engagement || !engagement.item_id) return;
    const targetId = engagement.item_id;
    const nextCommentCount =
      typeof engagement.comment_count === "number"
        ? engagement.comment_count
        : engagement.comments.length;
    const nextReactionSummary = engagement.reactions.slice(0, 6).map((r) => ({
      emoji: r.emoji,
      count: r.count,
    }));
    setItem((cur) => {
      if (!cur || cur.id !== targetId) return cur;
      const prevSummary = cur.reaction_summary || [];
      const sameSummary =
        prevSummary.length === nextReactionSummary.length &&
        prevSummary.every(
          (entry, idx) =>
            entry.emoji === nextReactionSummary[idx].emoji &&
            entry.count === nextReactionSummary[idx].count,
        );
      if ((cur.comment_count || 0) === nextCommentCount && sameSummary) {
        return cur;
      }
      const updated: MobileLinkItem = {
        ...cur,
        comment_count: nextCommentCount,
        reaction_summary: nextReactionSummary,
      };
      void upsertCachedLinkItem(updated).catch(() => {});
      return updated;
    });
  }, [engagement]);

  const sharedRealtimeItemId = engagement ? String(item?.id || "") : "";
  useFocusEffect(
    useCallback(() => {
      if (!sharedRealtimeItemId) return undefined;
      let cancelled = false;
      let cleanupSocket: (() => void) | null = null;
      const startGen = getAuthGeneration();
      const getLatestToken = async () => {
        const s = await loadSession().catch(() => null);
        return String(s?.access_token || "").trim() || null;
      };
      const triggerEngagementSync = () => {
        if (cancelled || getAuthGeneration() !== startGen || activeIdRef.current !== sharedRealtimeItemId) {
          return;
        }
        const reqSeq = (engagementSeqByItemRef.current[sharedRealtimeItemId] || 0) + 1;
        engagementSeqByItemRef.current[sharedRealtimeItemId] = reqSeq;
        void fetchItemEngagement(sharedRealtimeItemId)
          .then((engRes) => {
            if (
              cancelled ||
              getAuthGeneration() !== startGen ||
              activeIdRef.current !== sharedRealtimeItemId ||
              engagementSeqByItemRef.current[sharedRealtimeItemId] !== reqSeq
            ) {
              return;
            }
            const outcome = resolveMobileEngagementRealtimeOutcome(engRes);
            if (outcome.kind === "update") {
              setEngagement(outcome.data);
              setEngagementError("");
            } else if (outcome.kind === "revoke") {
              setEngagement(null);
              setEngagementError(outcome.error);
            } else {
              setEngagementError(outcome.error);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (
              !cancelled &&
              getAuthGeneration() === startGen &&
              activeIdRef.current === sharedRealtimeItemId &&
              engagementSeqByItemRef.current[sharedRealtimeItemId] === reqSeq
            ) {
              setEngagementLoading(false);
            }
          });
      };

      const startRealtimeSocket = () => {
        void loadSession().then((sess) => {
          if (cancelled || getAuthGeneration() !== startGen || activeIdRef.current !== sharedRealtimeItemId) {
            return;
          }
          if (cleanupSocket) {
            cleanupSocket();
            cleanupSocket = null;
          }
          const token = String(sess?.access_token || "").trim();
          cleanupSocket = subscribeItemEngagementRealtime({
            itemId: sharedRealtimeItemId,
            accessToken: token,
            getAccessToken: getLatestToken,
            onEvent: triggerEngagementSync,
          });
        });
      };

      startRealtimeSocket();
      let prevAppState = AppState.currentState;
      const appSub = AppState.addEventListener("change", (nextState) => {
        const wasBackground = prevAppState === "background" || prevAppState === "inactive";
        prevAppState = nextState;
        if (wasBackground && nextState === "active" && !cancelled) {
          startRealtimeSocket();
          triggerEngagementSync();
        }
      });

      return () => {
        cancelled = true;
        appSub.remove();
        if (cleanupSocket) {
          cleanupSocket();
          cleanupSocket = null;
        }
      };
    }, [sharedRealtimeItemId]),
  );

  const mediaImages = useMemo(() => getPreviewMediaImages(item), [item]);
  const derivedVideo = useMemo(() => deriveVideoEmbedInfo(item), [item]);
  const rawCoverUri = resolveMobileThumbUrl(item) || mediaImages[0] || derivedVideo.thumbUrl || "";
  const coverUri = rawCoverUri && !failedSlideUris[rawCoverUri] ? rawCoverUri : "";
  const itemTargetUrl = String(item?.canonical_url || item?.url || "");
  const isUnresolvedTikTokVideo = Boolean(
    item && !derivedVideo.embedUrl && isTikTokVideoTarget(itemTargetUrl, item.platform),
  );
  const canPlayVideo = Boolean(derivedVideo.embedUrl || isUnresolvedTikTokVideo);
  const activeSlideIndex =
    mediaImages.length > 0 ? ((carouselIdx % mediaImages.length) + mediaImages.length) % mediaImages.length : 0;
  const activeSlideUri = mediaImages[activeSlideIndex] || coverUri;

  useEffect(() => {
    setCarouselIdx(0);
    setFailedSlideUris({});
    setSlideLoadingDetail(false);
    setSlideLoadingLightbox(false);
  }, [item?.id]);

  useEffect(() => {
    const needsLoad = Boolean(
      activeSlideUri &&
        !failedSlideUris[activeSlideUri] &&
        !loadedSlideUrisRef.current.has(activeSlideUri),
    );
    setSlideLoadingDetail(needsLoad);
    setSlideLoadingLightbox(needsLoad);
  }, [activeSlideUri]);

  useEffect(() => {
    if (!activeSlideUri || imageRatios[activeSlideUri]) return;
    let cancelled = false;
    Image.getSize(
      activeSlideUri,
      (w, h) => {
        if (cancelled || w <= 0 || h <= 0) return;
        const clamped = Math.max(0.72, Math.min(1.91, w / h));
        setImageRatios((prev) => (prev[activeSlideUri] ? prev : { ...prev, [activeSlideUri]: clamped }));
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [activeSlideUri, imageRatios]);

  function openInSafariSheetDirect(rawInput?: string | null) {
    const rawUrl = String(rawInput ?? item?.url ?? "").trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(rawUrl)) {
      Alert.alert(tr("ลิงก์ไม่ปลอดภัย", "Unsafe URL"), tr("อนุญาตเปิดเฉพาะลิงก์ http หรือ https เท่านั้น", "Only http or https links are allowed"));
      return;
    }
    void WebBrowser.openBrowserAsync(rawUrl, {
      presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
      controlsColor: theme.accent,
    }).catch(() => {
      void Linking.openURL(rawUrl).catch(() => {
        Alert.alert(tr("ไม่สามารถเปิดลิงก์ได้", "Unable to open link"), tr("กรุณาตรวจสอบแอปเบราว์เซอร์ในเครื่อง", "Please check your device browser"));
      });
    });
  }

  function openExternalUrlSafe(rawInput?: string | null, options?: { forceExternal?: boolean }) {
    const rawUrl = String(rawInput ?? item?.url ?? "").trim();
    if (!/^https?:\/\/[^\s"'<>]+$/i.test(rawUrl)) {
      Alert.alert(tr("ลิงก์ไม่ปลอดภัย", "Unsafe URL"), tr("อนุญาตเปิดเฉพาะลิงก์ http หรือ https เท่านั้น", "Only http or https links are allowed"));
      return;
    }
    if (videoPreviewMode === "sheet" && !options?.forceExternal) {
      openInSafariSheetDirect(rawUrl);
      return;
    }
    void Linking.openURL(rawUrl).catch(() => {
      Alert.alert(tr("ไม่สามารถเปิดลิงก์ได้", "Unable to open link"), tr("กรุณาตรวจสอบแอปเบราว์เซอร์ในเครื่อง", "Please check your device browser"));
    });
  }

  function handleSlideImageError(brokenUri: string) {
    setSlideLoadingDetail(false);
    setSlideLoadingLightbox(false);
    if (brokenUri) {
      loadedSlideUrisRef.current.delete(brokenUri);
      setFailedSlideUris((prev) => (prev[brokenUri] ? prev : { ...prev, [brokenUri]: true }));
    }
    const targetId = item?.id;
    if (!item || !targetId || isPrivateOrRestrictedItem(item)) return;
    if (_autoRefreshedBrokenCoverIds.has(targetId)) return;
    _autoRefreshedBrokenCoverIds.add(targetId);
    const startGen = getAuthGeneration();
    void refreshLinkPreview(targetId, { preserveTitle: true })
      .then((pvRes) => {
        if (!mountedRef.current || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        const st = String(pvRes.data?.status || "").toLowerCase();
        if (pvRes.ok && st !== "failed" && pvRes.data) {
          const rawNext = (pvRes.data.item ?? pvRes.data) as MobileLinkItem;
          setFailedSlideUris({});
          setItem((cur) => {
            if (!cur || cur.id !== targetId) return cur;
            const merged: MobileLinkItem = { ...cur, ...rawNext, id: targetId };
            void upsertCachedLinkItem(merged).catch(() => {});
            return merged;
          });
        }
      })
      .catch(() => {});
  }

  function handleToggleVideoPreviewMode() {
    const next: VideoPreviewMode = videoPreviewMode === "inline" ? "sheet" : "inline";
    setVideoPreviewMode(next);
    void saveVideoPreviewMode(next);
  }

  async function openVideoInSafariSheet(
    targetItem: MobileLinkItem,
    activeEmbedUrl: string | null,
    directMp4?: string | null,
  ) {
    const targetPlayUrl = resolveMobilePlayUrl(targetItem, activeEmbedUrl, directMp4);
    if (!targetPlayUrl) {
      openExternalUrlSafe(targetItem.url, { forceExternal: true });
      return;
    }
    try {
      await WebBrowser.openBrowserAsync(targetPlayUrl, {
        presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET,
        controlsColor: theme.accent,
      });
    } catch {
      openExternalUrlSafe(targetPlayUrl, { forceExternal: true });
    }
  }

  async function handlePlayVideo() {
    if (!item || !canPlayVideo || videoLoading) return;
    const targetId = item.id;
    const startGen = getAuthGeneration();
    const playSeq = actionSeqRef.current;
    let activeEmbedUrl = derivedVideo.embedUrl;

    if (!activeEmbedUrl && isUnresolvedTikTokVideo && targetId) {
      setVideoLoading(true);
      try {
        const pvRes = await refreshLinkPreview(targetId, { preserveTitle: true });
        if (
          !mountedRef.current ||
          getAuthGeneration() !== startGen ||
          activeIdRef.current !== targetId ||
          actionSeqRef.current !== playSeq
        ) {
          return;
        }
        const st = String(pvRes.data?.status || "").toLowerCase();
        if (pvRes.ok && st !== "failed" && pvRes.data) {
          const rawNext = (pvRes.data.item ?? pvRes.data) as MobileLinkItem;
          const merged: MobileLinkItem = { ...item, ...rawNext, id: targetId };
          setItem(merged);
          void upsertCachedLinkItem(merged).catch(() => {});
          activeEmbedUrl = deriveVideoEmbedInfo(merged).embedUrl;
        }
      } catch {
        // Fallback below
      } finally {
        if (mountedRef.current && activeIdRef.current === targetId) {
          setVideoLoading(false);
        }
      }
    }

    if (!activeEmbedUrl) {
      if (videoPreviewMode === "sheet") {
        await openVideoInSafariSheet(item, null);
      } else {
        openExternalUrlSafe(item.url);
      }
      return;
    }

    const isIg =
      String(item.platform || "").toLowerCase() === "instagram" ||
      /instagram\.com/i.test(String(item.canonical_url || item.url || ""));

    let directMp4: string | null = null;
    if (isIg && targetId) {
      setVideoLoading(true);
      try {
        const res = await resolveItemVideo(targetId);
        if (
          !mountedRef.current ||
          getAuthGeneration() !== startGen ||
          activeIdRef.current !== targetId ||
          actionSeqRef.current !== playSeq
        ) {
          return;
        }
        if (res.ok && res.data?.video_url) {
          directMp4 = res.data.video_url;
        }
      } catch {
        // Fallback below
      } finally {
        if (mountedRef.current && activeIdRef.current === targetId) {
          setVideoLoading(false);
        }
      }
    }
    if (
      !mountedRef.current ||
      getAuthGeneration() !== startGen ||
      activeIdRef.current !== targetId ||
      actionSeqRef.current !== playSeq
    ) {
      return;
    }

    if (videoPreviewMode === "sheet") {
      await openVideoInSafariSheet(item, activeEmbedUrl, directMp4);
      return;
    }

    const playerSource = resolveInlinePlayerSource(activeEmbedUrl, directMp4);
    if (playerSource) {
      setWebViewError(false);
      setWebViewLoading(true);
      setInlinePlayer(playerSource);
      return;
    }

    openExternalUrlSafe(item.url);
  }

  function formatMobileRelativeTime(iso?: string | null): string {
    if (!iso) return tr("เมื่อสักครู่", "Just now");
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return tr("เมื่อสักครู่", "Just now");
    const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
    if (diffSec < 60) return tr("เมื่อสักครู่", "Just now");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return tr(`${diffMin} นาทีที่แล้ว`, `${diffMin}m ago`);
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return tr(`${diffHr} ชม.ที่แล้ว`, `${diffHr}h ago`);
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return tr(`${diffDay} วันที่แล้ว`, `${diffDay}d ago`);
    return String(iso).slice(0, 10);
  }

  function applySingleReactionDelta(
    reactions: ItemEngagementResponse["reactions"],
    emoji: string,
    delta: 1 | -1,
  ): ItemEngagementResponse["reactions"] {
    const existing = reactions.find((r) => r.emoji === emoji);
    if (delta === 1) {
      if (existing) {
        return reactions.map((r) =>
          r.emoji === emoji
            ? { ...r, count: r.reacted_by_me ? r.count : r.count + 1, reacted_by_me: true }
            : r,
        );
      }
      return [
        ...reactions,
        {
          emoji,
          count: 1,
          reacted_by_me: true,
          reactors: [{ user_id: sessionUserId || "", display_name: tr("ฉัน", "Me") }],
        },
      ];
    }
    return reactions
      .map((r) =>
        r.emoji === emoji
          ? { ...r, count: r.reacted_by_me ? Math.max(0, r.count - 1) : r.count, reacted_by_me: false }
          : r,
      )
      .filter((r) => r.count > 0);
  }

  async function handleToggleReaction(rawEmoji: string) {
    if (!item || !engagement?.can_react) return;
    const emoji = rawEmoji.trim();
    if (!emoji) return;
    const targetId = item.id;
    const lockKey = `${targetId}:${emoji}`;
    if (reactionInFlightRef.current.has(lockKey)) return;
    reactionInFlightRef.current.add(lockKey);

    const startGen = getAuthGeneration();
    const wasReacted = Boolean(engagement.reactions.find((r) => r.emoji === emoji)?.reacted_by_me);
    const optimisticDelta: 1 | -1 = wasReacted ? -1 : 1;
    const rollbackDelta: 1 | -1 = wasReacted ? 1 : -1;
    reactionInFlightDeltasRef.current.set(lockKey, optimisticDelta);

    setEngagement((cur) => {
      if (!cur) return cur;
      return {
        ...cur,
        reactions: applySingleReactionDelta(cur.reactions, emoji, optimisticDelta),
      };
    });
    setEmojiPickerOpen(false);
    setCustomEmojiInput("");

    try {
      const res = await toggleItemReaction(targetId, emoji);
      reactionInFlightDeltasRef.current.delete(lockKey);
      if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
      if (res.ok && res.data) {
        const serverReactions = res.data.reactions;
        setEngagement((cur) => {
          if (!cur) return cur;
          let merged = serverReactions;
          const prefix = `${targetId}:`;
          for (const [k, delta] of reactionInFlightDeltasRef.current.entries()) {
            if (k.startsWith(prefix)) {
              const otherEmoji = k.slice(prefix.length);
              merged = applySingleReactionDelta(merged, otherEmoji, delta);
            }
          }
          return { ...cur, reactions: merged };
        });
      } else {
        setEngagement((cur) => {
          if (!cur) return cur;
          return {
            ...cur,
            reactions: applySingleReactionDelta(cur.reactions, emoji, rollbackDelta),
          };
        });
        Alert.alert(tr("กดปฏิกิริยาไม่สำเร็จ", "Failed to react"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      }
    } finally {
      reactionInFlightDeltasRef.current.delete(lockKey);
      reactionInFlightRef.current.delete(lockKey);
    }
  }

  async function handleSubmitComment() {
    if (!item || !engagement?.can_comment) return;
    const trimmed = commentDraft.trim();
    if (!trimmed) {
      Alert.alert(tr("กรุณาพิมพ์ข้อความ", "Please enter a message"), tr("ข้อความความคิดเห็นห้ามว่าง", "Comment cannot be empty"));
      return;
    }
    const targetId = item.id;
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "comment" : ""),
      async (isStale, startGen) => {
        const res = await createItemComment(targetId, trimmed);
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (res.ok && res.data) {
          setCommentDraft("");
          const created = res.data as ItemComment;
          setEngagement((cur) => {
            if (!cur) return cur;
            const alreadyExists = cur.comments.some((c) => c.id === created.id);
            const nextComments = alreadyExists
              ? cur.comments.map((c) => (c.id === created.id ? created : c))
              : [...cur.comments, created];
            const nextCount = alreadyExists
              ? cur.comment_count
              : typeof cur.comment_count === "number"
                ? Math.max(nextComments.length, cur.comment_count + 1)
                : nextComments.length;
            return {
              ...cur,
              comment_count: nextCount,
              comments: nextComments,
            };
          });
        } else {
          Alert.alert(tr("ส่งความคิดเห็นไม่สำเร็จ", "Failed to post comment"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        }
      },
    );
  }

  async function handleSaveEditedComment() {
    if (!item || !editCommentTarget) return;
    const trimmed = editCommentDraft.trim();
    if (!trimmed) {
      Alert.alert(tr("กรุณาพิมพ์ข้อความ", "Please enter a message"), tr("ข้อความความคิดเห็นห้ามว่าง", "Comment cannot be empty"));
      return;
    }
    const targetId = item.id;
    const commentId = editCommentTarget.id;
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "editComment" : ""),
      async (isStale, startGen) => {
        const res = await updateItemComment(targetId, commentId, trimmed);
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (res.ok && res.data) {
          setEditCommentTarget(null);
          setEditCommentDraft("");
          setEngagement((cur) =>
            cur
              ? {
                  ...cur,
                  comments: cur.comments.map((c) => (c.id === commentId ? (res.data as ItemComment) : c)),
                }
              : cur,
          );
        } else {
          Alert.alert(tr("แก้ไขความคิดเห็นไม่สำเร็จ", "Failed to edit comment"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        }
      },
    );
  }

  function handleDeleteComment(comment: ItemComment) {
    if (!item || !comment.can_delete) return;
    if (commentDeleteInFlightRef.current.has(comment.id)) return;
    const targetId = item.id;
    const commentId = comment.id;
    const startGen = getAuthGeneration();
    Alert.alert(tr("ลบความคิดเห็น?", "Delete comment?"), tr("ข้อความนี้จะถูกลบออกจากโพสต์ถาวร", "This comment will be permanently removed"), [
      { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
      {
        text: tr("ลบ", "Delete"),
        style: "destructive",
        onPress: () => {
          if (commentDeleteInFlightRef.current.has(commentId)) return;
          commentDeleteInFlightRef.current.add(commentId);
          void deleteItemComment(targetId, commentId)
            .then((res) => {
              if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
              if (res.ok) {
                setEngagement((cur) => {
                  if (!cur) return cur;
                  const nextComments = cur.comments.filter((c) => c.id !== commentId);
                  const nextCount =
                    nextComments.length < cur.comments.length && typeof cur.comment_count === "number"
                      ? Math.max(nextComments.length, cur.comment_count - 1)
                      : nextComments.length;
                  return {
                    ...cur,
                    comment_count: nextCount,
                    comments: nextComments,
                  };
                });
              } else {
                Alert.alert(tr("ลบความคิดเห็นไม่สำเร็จ", "Failed to delete comment"), res.error || tr("กรุณาลองใหม่", "Please try again"));
              }
            })
            .finally(() => {
              commentDeleteInFlightRef.current.delete(commentId);
            });
        },
      },
    ]);
  }

  async function handleToggleSeen() {
    if (!item) return;
    const targetId = item.id;
    const prevStatus = item.status;
    const curStr = String(prevStatus || "inbox").toLowerCase();
    const currentlySeen = curStr === "done" || curStr === "read";
    const nextStatus = currentlySeen ? "inbox" : "done";
    const startGen = getAuthGeneration();
    setItem((cur) => (cur && cur.id === targetId ? { ...cur, status: nextStatus } : cur));
    const res = await patchLinkItem(targetId, { status: nextStatus });
    if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
    if (!res.ok) {
      setItem((cur) => (cur && cur.id === targetId ? { ...cur, status: prevStatus } : cur));
      Alert.alert(tr("อัปเดตสถานะไม่สำเร็จ", "Failed to update status"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      return;
    }
    setItem((cur) => {
      if (cur && cur.id === targetId) {
        void upsertCachedLinkItem(cur).catch(() => {});
      }
      return cur;
    });
  }

  async function handleTogglePin() {
    const activeFolders = (getMemoryCachedWorkspace() || diskWs)?.folders || [];
    if (!item || !canPinMobileItem(item, activeFolders)) return;
    const targetId = item.id;
    if (pinInFlightRef.current.has(targetId)) return;
    pinInFlightRef.current.add(targetId);
    const prevPinned = Boolean(item.is_pinned);
    const prevPinnedAt = item.pinned_at ?? null;
    const nextPinned = !prevPinned;
    const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
    const startGen = getAuthGeneration();
    setItem((cur) =>
      cur && cur.id === targetId ? { ...cur, is_pinned: nextPinned, pinned_at: nextPinnedAt } : cur,
    );
    try {
      const res = await patchLinkItem(targetId, { is_pinned: nextPinned });
      if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
      if (!res.ok) {
        setItem((cur) =>
          cur && cur.id === targetId ? { ...cur, is_pinned: prevPinned, pinned_at: prevPinnedAt } : cur,
        );
        Alert.alert(tr("ปักหมุดไม่สำเร็จ", "Failed to pin"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      setItem((cur) => {
        if (cur && cur.id === targetId) {
          const synced = res.data
            ? {
                ...cur,
                is_pinned: Boolean(res.data.is_pinned ?? nextPinned),
                pinned_at: res.data.pinned_at ?? nextPinnedAt,
              }
            : cur;
          void upsertCachedLinkItem(synced).catch(() => {});
          return synced;
        }
        return cur;
      });
    } finally {
      pinInFlightRef.current.delete(targetId);
    }
  }

  async function handleSaveTitle() {
    if (!item) return;
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      Alert.alert(tr("กรุณากรอกชื่อลิงก์", "Please enter link title"));
      return;
    }
    const targetId = item.id;
    const prevTitle = item.title;
    const startGen = getAuthGeneration();
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "title" : ""),
      async (isStale) => {
        setItem((cur) => (cur && cur.id === targetId ? { ...cur, title: trimmed } : cur));
        const res = await patchLinkItem(targetId, { title: trimmed });
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (res.ok) {
          setTitleModalOpen(false);
          setItem((cur) => {
            if (!cur || cur.id !== targetId) return cur;
            const nextItem: MobileLinkItem = { ...cur, title: res.data?.title || trimmed };
            void upsertCachedLinkItem(nextItem).catch(() => {});
            return nextItem;
          });
        } else {
          setItem((cur) => (cur && cur.id === targetId ? { ...cur, title: prevTitle } : cur));
          Alert.alert(tr("อัปเดตชื่อลิงก์ไม่สำเร็จ", "Failed to update title"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        }
      },
    );
  }

  async function handleToggleFavorite() {
    if (!item) return;
    const targetId = item.id;
    const prevFav = Boolean(item.is_favorite);
    const nextFav = !prevFav;
    const startGen = getAuthGeneration();
    setItem((cur) => (cur && cur.id === targetId ? { ...cur, is_favorite: nextFav } : cur));
    const res = await patchLinkItem(targetId, { is_favorite: nextFav });
    if (getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
    if (!res.ok) {
      setItem((cur) => (cur && cur.id === targetId ? { ...cur, is_favorite: prevFav } : cur));
      Alert.alert(tr("อัปเดตรายการโปรดไม่สำเร็จ", "Failed to update favorites"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      return;
    }
    setItem((cur) => {
      if (cur && cur.id === targetId) {
        void upsertCachedLinkItem(cur).catch(() => {});
      }
      return cur;
    });
  }

  async function handleAiSummarize() {
    if (!item) return;
    const targetId = item.id;
    const startGen = getAuthGeneration();
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "ai" : ""),
      async (isStale) => {
        const res = await summarizeLinkItem(targetId, Boolean(aiSummary));
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (res.ok && res.data) {
          const summary = typeof res.data.summary_th === "string" ? res.data.summary_th : "";
          const suggested = Array.isArray(res.data.suggested_tags)
            ? res.data.suggested_tags.map((t) => String(t).replace(/^#/, "").trim()).filter(Boolean)
            : [];
          if (summary) {
            setAiSummary(summary);
          }
          if (suggested.length && !tagsText.trim()) {
            setTagsText(suggested.join(" "));
          }
          setItem((cur) => {
            if (!cur || cur.id !== targetId) return cur;
            const nextItem: MobileLinkItem = {
              ...cur,
              ...(summary ? { ai_summary: summary } : {}),
              ...(suggested.length ? { tags: suggested, tag_names: suggested } : {}),
            };
            void upsertCachedLinkItem(nextItem).catch(() => {});
            return nextItem;
          });
        } else {
          Alert.alert(tr("สรุปด้วย AI ไม่สำเร็จ", "AI summary failed"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        }
      },
    );
  }

  async function handleSaveEdits(overrideNote?: string, overrideTags?: string[]) {
    if (!item) return;
    const targetId = item.id;
    const startGen = getAuthGeneration();
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "save" : ""),
      async (isStale) => {
        const nextNote = typeof overrideNote === "string" ? overrideNote : note;
        const nextTags = Array.isArray(overrideTags) ? overrideTags : parseTagList(tagsText);
        const res = await patchLinkItem(targetId, {
          note: nextNote.trim(),
          tags: nextTags,
        });
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (res.ok) {
          setNote(nextNote.trim());
          setTagsText(nextTags.join(" "));
          setNoteModalOpen(false);
          setTagModalOpen(false);
          setTagDraft("");
          setItem((cur) => {
            if (!cur || cur.id !== targetId) return cur;
            const updated: MobileLinkItem = {
              ...cur,
              note: nextNote.trim(),
              user_note: nextNote.trim(),
              tags: nextTags,
              tag_names: nextTags,
            };
            void upsertCachedLinkItem(updated).catch(() => {});
            return updated;
          });
        } else {
          Alert.alert(tr("บันทึกไม่สำเร็จ", "Failed to save"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        }
      },
    );
  }

  function parseClampedTimeInt(raw: string, maxVal: number): number {
    const digits = raw.replace(/\D+/g, "");
    const n = digits ? Number.parseInt(digits, 10) : 0;
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(maxVal, n);
  }

  function stepReminderTime(kind: "hour" | "minute", delta: number) {
    if (kind === "hour") {
      const cur = parseClampedTimeInt(remHourText, 23);
      const next = (cur + delta + 24) % 24;
      setRemHourText(String(next).padStart(2, "0"));
    } else {
      const cur = parseClampedTimeInt(remMinuteText, 59);
      const next = (cur + delta + 60) % 60;
      setRemMinuteText(String(next).padStart(2, "0"));
    }
  }

  function openReminderModal() {
    const rawWhen =
      cachedReminder?.remind_at ||
      cachedReminder?.next_remind_at ||
      cachedReminder?.next_run_at ||
      cachedReminder?.scheduled_for;
    let base = rawWhen ? new Date(rawWhen) : null;
    if (!base || Number.isNaN(base.getTime()) || base.getTime() <= Date.now()) {
      const n = new Date();
      base = new Date(n.getFullYear(), n.getMonth(), n.getDate(), 18, 0, 0, 0);
      if (base.getTime() <= Date.now()) {
        base = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, 18, 0, 0, 0);
      }
    }
    const ym = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, "0")}`;
    setRemYearMonth(ym);
    setRemDay(base.getDate());
    setRemHourText(String(base.getHours()).padStart(2, "0"));
    setRemMinuteText(String(base.getMinutes()).padStart(2, "0"));
    const rep =
      cachedReminder?.schedule_type === "every_n_days" &&
      typeof cachedReminder?.repeat_every_days === "number" &&
      cachedReminder.repeat_every_days > 0
        ? cachedReminder.repeat_every_days
        : null;
    setRemRepeatDays(rep);
    setReminderModalOpen(true);
  }

  async function executeReminderSave(
    targetId: string,
    itemStatus: string,
    dt: Date,
    repeatDays: number | null,
    isStale: () => boolean,
    startGen: number,
  ) {
    if (itemStatus === "done" || itemStatus === "read" || itemStatus === "archived") {
      Alert.alert(
        tr("ตั้งเตือนไม่ได้", "Cannot set reminder"),
        tr("ลิงก์นี้อยู่ในสถานะอ่านแล้วหรือเก็บถาวร กรุณาเปลี่ยนสถานะเป็นยังไม่ดูก่อนตั้งเตือน", "This link is marked Viewed or Archived. Switch to Unviewed before setting a reminder."),
      );
      return;
    }
    const iso = dt.toISOString();
    const { remind_time, timezone } = formatRemindTimeAndZone(dt);
    const res = await saveReminder(targetId, {
      schedule_type: repeatDays ? "every_n_days" : "once",
      remind_at: iso,
      remind_time,
      timezone,
      repeat_every_days: repeatDays,
    });
    if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
    if (!res.ok) {
      if (res.status === 409) {
        Alert.alert(
          tr("ตั้งเตือนไม่ได้", "Cannot set reminder"),
          tr("ไม่สามารถตั้งเตือนให้ลิงก์ที่อ่านแล้วหรือเก็บถาวรได้", "Cannot set a reminder for a Viewed or Archived link"),
        );
      } else {
        Alert.alert(tr("ตั้งเตือนไม่สำเร็จ", "Failed to set reminder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
      }
      return;
    }
    await syncRemindersFromServer();
    if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
    const formatted = dt.toLocaleString(lang === "en" ? "en-GB" : "th-TH", {
      dateStyle: "short",
      timeStyle: "short",
      hour12: false,
    });
    const fullLabel = repeatDays
      ? tr(`${formatted} (ทุก ${repeatDays} วัน)`, `${formatted} (Every ${repeatDays}d)`)
      : formatted;
    setReminderLabelOverride(fullLabel);
    setReminderModalOpen(false);
    Alert.alert(tr("ตั้งเวลาเตือนความจำแล้ว", "Reminder scheduled"), tr(`แจ้งเตือนเมื่อ ${fullLabel}`, `Scheduled for ${fullLabel}`));
  }

  async function handleQuickReminder(hoursAhead: number, repeatDays: number | null) {
    if (!item) return;
    const targetId = item.id;
    const itemSt = String(item.status || "inbox").toLowerCase();
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "rem" : ""),
      async (isStale) => {
        const startGen = getAuthGeneration();
        const dt = new Date(Date.now() + hoursAhead * 3600 * 1000);
        await executeReminderSave(targetId, itemSt, dt, repeatDays, isStale, startGen);
      },
    );
  }

  function handleShiftReminderMonth(delta: number) {
    const nextYm = shiftYearMonth(remYearMonth, delta);
    const nextCal = buildMobileMonthCalendar(nextYm);
    setRemYearMonth(nextYm);
    setRemDay((prevDay) => {
      const clamped = Math.min(prevDay, nextCal.days.length);
      const clampedCell = nextCal.days.find((c) => c.day === clamped);
      if (clampedCell && !clampedCell.isPast) return clamped;
      const firstValid = nextCal.days.find((c) => !c.isPast);
      return firstValid ? firstValid.day : clamped;
    });
  }

  async function handleSaveCustomReminder() {
    if (!item) return;
    const targetId = item.id;
    const itemSt = String(item.status || "inbox").toLowerCase();
    const hh = parseClampedTimeInt(remHourText, 23);
    const mm = parseClampedTimeInt(remMinuteText, 59);
    setRemHourText(String(hh).padStart(2, "0"));
    setRemMinuteText(String(mm).padStart(2, "0"));
    const activeDay = Math.min(remDay, buildMobileMonthCalendar(remYearMonth).days.length);
    const dt = buildCustomReminderDate(remYearMonth, activeDay, hh, mm);
    if (!dt || dt.getTime() <= Date.now()) {
      Alert.alert(tr("กรุณาเลือกเวลาในอนาคต", "Please select a future time"), tr("วันและเวลาที่ตั้งเตือนต้องอยู่หลังจากเวลาปัจจุบัน", "Reminder date and time must be in the future"));
      return;
    }
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "rem" : ""),
      async (isStale) => {
        const startGen = getAuthGeneration();
        await executeReminderSave(targetId, itemSt, dt, remRepeatDays, isStale, startGen);
      },
    );
  }

  async function handleClearReminder() {
    if (!item) return;
    const targetId = item.id;
    const startGen = getAuthGeneration();
    await runGuardedBusyAction(
      actionSeqRef,
      (isBusy) => setBusy(isBusy ? "rem" : ""),
      async (isStale) => {
        const res = await deleteReminder(targetId);
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        if (!res.ok) {
          Alert.alert(tr("ปิดการเตือนไม่สำเร็จ", "Failed to remove reminder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
          return;
        }
        await syncRemindersFromServer();
        if (isStale() || getAuthGeneration() !== startGen || activeIdRef.current !== targetId) return;
        setReminderLabelOverride("");
        setReminderModalOpen(false);
        Alert.alert(tr("ลบการแจ้งเตือนแล้ว", "Reminder removed"));
      },
    );
  }

  function confirmDelete() {
    if (!item) return;
    const targetId = item.id;
    const modalGen = getAuthGeneration();
    Alert.alert(tr("ลบลิงก์นี้?", "Delete this link?"), tr("ลิงก์จะถูกลบออกจากพื้นที่ทำงานของคุณ", "This link will be removed from your workspace"), [
      { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
      {
        text: tr("ลบ", "Delete"),
        style: "destructive",
        onPress: () => {
          if (getAuthGeneration() !== modalGen || activeIdRef.current !== targetId) return;
          void deleteLinkItem(targetId).then((res) => {
            if (getAuthGeneration() !== modalGen || activeIdRef.current !== targetId) return;
            if (res.ok) {
              if (router.canGoBack()) router.back();
              else router.replace("/(tabs)");
            } else {
              Alert.alert(tr("ลบไม่สำเร็จ", "Failed to delete"), res.error || tr("กรุณาลองใหม่", "Please try again"));
            }
          });
        },
      },
    ]);
  }

  if (loading) {
    return (
      <View style={[styles.centerBox, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  if (!item) {
    return (
      <View style={[styles.root, { paddingTop: Math.max(8, insets.top) }]}>
        <View style={styles.topbar}>
          <Pressable
            style={styles.topbarIconBtn}
            hitSlop={8}
            accessibilityLabel={t("back")}
            onPress={() => {
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace("/");
              }
            }}
          >
            <Ionicons name="chevron-back" size={22} color={ink.inkStrong} />
          </Pressable>
          <View style={styles.topTitles}>
            <Text style={styles.topHeading} numberOfLines={1}>
              {t("details")}
            </Text>
          </View>
        </View>
        <View style={[styles.centerBox, { paddingHorizontal: 24, gap: 14 }]}>
          <Ionicons
            name={itemLoadError ? "cloud-offline-outline" : "link-outline"}
            size={40}
            color={ink.inkSecondary}
          />
          <Text style={[styles.emptyTitle, { textAlign: "center" }]}>
            {itemLoadError || tr("ไม่พบรายละเอียดลิงก์", "Link details not found")}
          </Text>
          <Pressable
            style={{
              minHeight: 44,
              paddingHorizontal: 20,
              borderRadius: 999,
              backgroundColor: theme.accent,
              alignItems: "center",
              justifyContent: "center",
            }}
            onPress={() => {
              setLoading(true);
              setItemLoadError("");
              void loadItem();
            }}
          >
            <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 14 }}>{t("retry")}</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  const currentStatus = String(item.status || "inbox").toLowerCase();
  const isSeen = currentStatus === "done" || currentStatus === "read";
  const isPrivate = isPrivateOrRestrictedItem(item);
  const igProfileHandle = extractMobileInstagramProfileHandle(item.canonical_url || item.url);
  const platBadge = formatMobilePlatformLabel(item) || inferMobileDomain(item.url) || "Web";
  const {
    isEngLoading,
    engControlsDisabled,
    engComments,
    engReactions,
    engCommentCount,
    engHasMoreComments,
    engCanComment,
    engCanReact,
    engIsViewer,
    engIsShared,
  } = resolveMobileEngagementControlState(engagement, engagementLoading, engagementError);
  const { displayTitle } = formatPostDetailTitleAndDesc(item);
  const originalDescription = resolveOriginalDescription(item);
  const showDescToggle = originalDescription.length > 130 || originalDescription.includes("\n");
  const remCalendar = buildMobileMonthCalendar(remYearMonth);
  const activeCalDay = Math.min(remDay, remCalendar.days.length);

  const memWs = getMemoryCachedWorkspace() || diskWs;
  const allCachedItems = memWs?.items || [];
  const allFolders = memWs?.folders || [];
  const currentActorId = memWs?.user_id || sessionUserId || null;
  const canEditItem = !engIsViewer && canEditMobileItemContent(item, allFolders, currentActorId);
  const canDeleteCurrentItem = !engIsViewer && canDeleteMobileItem(item, allFolders, currentActorId);
  const resolvedFolderId = folderId || item.folder_id || "";
  const matchedFolderName =
    resolvedFolderId === "virtual-inbox"
      ? t("watchLater")
      : allFolders.find((f) => f.id === resolvedFolderId)?.name || "";

  const { navIds, contextLabel } = resolveScopedDetailNav({
    targetId: id,
    folderId,
    allCachedItems,
    allFolders,
    context: getDetailNavContext(),
    currentAuthGeneration: getAuthGeneration(),
    defaultLabel: tr("บันทึกล่าสุด", "Recently saved"),
    watchLaterLabel: tr("รวมไว้ดูทีหลัง", "Watch Later"),
  });
  const navIdx = id ? navIds.indexOf(id) : -1;
  const prevNavId = navIdx > 0 ? navIds[navIdx - 1] : null;
  const nextNavId = navIdx >= 0 && navIdx < navIds.length - 1 ? navIds[navIdx + 1] : null;
  const goToAdjacentItem = (targetId: string | null, direction: "prev" | "next") => {
    if (!targetId || navLockRef.current) return;
    navLockRef.current = true;
    pendingSlideDirRef.current = direction;
    const slideDist = Math.max(400, windowHeightRef.current);
    const exitToY = direction === "next" ? -slideDist : slideDist;
    pageSlideY.stopAnimation();
    Animated.timing(pageSlideY, {
      toValue: exitToY,
      duration: 150,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: Platform.OS !== "web",
    }).start(() => {
      if (!mountedRef.current) return;
      pageSlideY.setValue(direction === "next" ? slideDist : -slideDist);
      router.setParams({ id: targetId });
    });
  };
  navMetaRef.current = {
    count: navIds.length,
    idx: navIdx,
    prevNavId,
    nextNavId,
  };
  goToAdjacentItemRef.current = goToAdjacentItem;

  const getOverscrollDistances = (nativeEvent: NativeScrollEvent) => {
    const y = nativeEvent.contentOffset?.y ?? 0;
    const contentH = nativeEvent.contentSize?.height ?? 0;
    const layoutH = nativeEvent.layoutMeasurement?.height ?? 0;
    if (layoutH <= 0) return { topOverscroll: 0, bottomOverscroll: 0 };
    const maxY = Math.max(0, contentH - layoutH);
    const topOverscroll = y < 0 ? -y : 0;
    const bottomOverscroll = y > maxY ? y - maxY : 0;
    return { topOverscroll, bottomOverscroll };
  };

  const handleScrollLayout = (e: LayoutChangeEvent) => {
    updateScrollMetrics({ layoutHeight: e.nativeEvent.layout.height });
  };

  const handleScrollContentSizeChange = (_width: number, height: number) => {
    updateScrollMetrics({ contentHeight: height });
  };

  const syncMetricsFromScrollEvent = (nativeEvent: NativeScrollEvent) => {
    const y = nativeEvent.contentOffset?.y ?? scrollMetricsRef.current.scrollY;
    const contentH = nativeEvent.contentSize?.height ?? scrollMetricsRef.current.contentHeight;
    const layoutH = nativeEvent.layoutMeasurement?.height ?? scrollMetricsRef.current.layoutHeight;
    updateScrollMetrics({ scrollY: y, contentHeight: contentH, layoutHeight: layoutH });
    const maxY = layoutH > 0 ? Math.max(0, contentH - layoutH) : scrollMetricsRef.current.maxScrollY;
    return { y, maxY };
  };

  const handleScrollBeginDrag = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    isDraggingScrollRef.current = true;
    const { y, maxY } = syncMetricsFromScrollEvent(e.nativeEvent);
    androidDragStartEdgeRef.current = {
      atTop: y <= EDGE_SCROLL_TOLERANCE_PX,
      atBottom: y >= Math.max(0, maxY - EDGE_SCROLL_TOLERANCE_PX),
    };
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    syncMetricsFromScrollEvent(e.nativeEvent);

    if (Platform.OS !== "ios") return;
    if (!isDraggingScrollRef.current || navIds.length <= 1 || navIdx < 0) return;
    const { topOverscroll, bottomOverscroll } = getOverscrollDistances(e.nativeEvent);
    if (topOverscroll >= PULL_EDGE_HINT_PX && topOverscroll >= bottomOverscroll) {
      setPullStateIfChanged(resolvePullEdgeState("prev", topOverscroll));
    } else if (bottomOverscroll >= PULL_EDGE_HINT_PX) {
      setPullStateIfChanged(resolvePullEdgeState("next", bottomOverscroll));
    } else {
      setPullStateIfChanged("none");
    }
  };

  const handleScrollEndDrag = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const wasDragging = isDraggingScrollRef.current;
    isDraggingScrollRef.current = false;
    const { y, maxY } = syncMetricsFromScrollEvent(e.nativeEvent);

    if (!wasDragging || navIds.length <= 1 || navIdx < 0) {
      setPullStateIfChanged("none");
      return;
    }

    if (Platform.OS === "ios") {
      setPullStateIfChanged("none");
      const { topOverscroll, bottomOverscroll } = getOverscrollDistances(e.nativeEvent);
      if (topOverscroll >= PULL_EDGE_TRIGGER_PX && topOverscroll >= bottomOverscroll && prevNavId) {
        goToAdjacentItem(prevNavId, "prev");
      } else if (bottomOverscroll >= PULL_EDGE_TRIGGER_PX && nextNavId) {
        goToAdjacentItem(nextNavId, "next");
      }
      return;
    }

    if (!androidPanActiveRef.current) {
      setPullStateIfChanged("none");
      const vy = e.nativeEvent.velocity?.y ?? 0;
      if (
        androidDragStartEdgeRef.current.atTop &&
        y <= EDGE_SCROLL_TOLERANCE_PX &&
        vy >= ANDROID_EDGE_FLICK_VELOCITY &&
        prevNavId
      ) {
        goToAdjacentItem(prevNavId, "prev");
      } else if (
        androidDragStartEdgeRef.current.atBottom &&
        y >= Math.max(0, maxY - EDGE_SCROLL_TOLERANCE_PX) &&
        vy <= -ANDROID_EDGE_FLICK_VELOCITY &&
        nextNavId
      ) {
        goToAdjacentItem(nextNavId, "next");
      }
    }
  };

  const handleMomentumScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    isDraggingScrollRef.current = false;
    syncMetricsFromScrollEvent(e.nativeEvent);
    if (!androidPanActiveRef.current) {
      setPullStateIfChanged("none");
    }
  };

  const renderEdgeNavHint = (direction: "prev" | "next") => {
    if (navIds.length <= 1 || navIdx < 0) return null;
    const isPrev = direction === "prev";
    const targetId = isPrev ? prevNavId : nextNavId;
    const isPulling = pullEdgeState === (isPrev ? "pull_prev" : "pull_next");
    const isReady = pullEdgeState === (isPrev ? "ready_prev" : "ready_next");
    const label = isReady
      ? targetId
        ? isPrev
          ? t("releaseForPrev")
          : t("releaseForNext")
        : isPrev
          ? t("atFirstPost")
          : t("atLatestPost")
      : isPulling
        ? targetId
          ? isPrev
            ? t("pullMorePrev")
            : t("pullMoreNext")
          : isPrev
            ? t("atFirstPost")
            : t("atLatestPost")
        : isPrev
          ? t("prevPost")
          : t("nextPost");
    const iconName = isReady && targetId
      ? isPrev
        ? "arrow-up"
        : "arrow-down"
      : isPrev
        ? "chevron-up"
        : "chevron-down";
    const iconColor = !targetId
      ? ink.inkSubtle
      : isReady
        ? theme.accentText
        : ink.inkSecondary;

    return (
      <Pressable
        style={[
          styles.edgeHintBtn,
          !isPrev && { marginTop: 4 },
          !targetId && styles.edgeHintDisabled,
          isReady &&
            targetId && {
              backgroundColor: theme.soft,
              borderColor: theme.softBorder,
              borderWidth: 1,
            },
        ]}
        disabled={!targetId}
        onPress={() => goToAdjacentItem(targetId, direction)}
      >
        <Ionicons name={iconName} size={14} color={iconColor} />
        <Text
          style={[
            styles.edgeHintText,
            !targetId && styles.edgeHintTextDisabled,
            isReady && targetId && { color: theme.accentText },
          ]}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  const cachedReminder = (memWs?.reminders || []).find(
    (r) =>
      r.item_id === item.id &&
      r.enabled !== false &&
      r.is_enabled !== false &&
      String(r.status || "").toLowerCase() !== "cancelled",
  );
  const activeReminderLabel = (() => {
    if (reminderLabelOverride !== null) return reminderLabelOverride;
    const rawWhen =
      cachedReminder?.remind_at ||
      cachedReminder?.next_remind_at ||
      cachedReminder?.next_run_at ||
      cachedReminder?.scheduled_for;
    if (!rawWhen) return "";
    const d = new Date(rawWhen);
    if (Number.isNaN(d.getTime())) return tr("ตั้งเตือนไว้แล้ว", "Reminder set");
    return d.toLocaleString(lang === "en" ? "en-GB" : "th-TH", {
      dateStyle: "short",
      timeStyle: "short",
      hour12: false,
    });
  })();

  const activeTags = parseTagList(tagsText);
  const activeAspect =
    (activeSlideUri && imageRatios[activeSlideUri]) ||
    (canPlayVideo && (derivedVideo.isVertical || isUnresolvedTikTokVideo) ? 0.8 : 1.58);
  const maxMediaWidth = Math.max(220, windowWidth - 32);
  const computedMediaHeight = Math.round(Math.min(390, maxMediaWidth / activeAspect));
  const totalSlides = mediaImages.length;
  const isLastSlide = totalSlides >= 2 && activeSlideIndex === totalSlides - 1;

  return (
    <KeyboardAvoidingView
      style={[
        styles.root,
        { paddingTop: Math.max(6, insets.top), backgroundColor: ink.bgApp, overflow: "hidden" },
      ]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Animated.View style={{ flex: 1, transform: [{ translateY: pageSlideY }] }}>
      {/* Custom Figma Detail Topbar */}
      <View style={styles.topbar}>
        <Pressable
          style={styles.topbarIconBtn}
          hitSlop={8}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(tabs)");
          }}
        >
          <Ionicons name="chevron-back" size={23} color={ink.inkPrimary} />
        </Pressable>
        <View style={styles.topTitles}>
          <Text style={styles.topHeading}>{t("details")}</Text>
          <Text style={styles.topSub} numberOfLines={1}>
            {navIds.length > 0 && navIdx >= 0 ? `${navIdx + 1}/${navIds.length} · ` : ""}
            {contextLabel || matchedFolderName || tr("บันทึกล่าสุด", "Recently saved")}
          </Text>
        </View>
        <View style={styles.topRightActions}>
          {canEditItem && canPinMobileItem(item, allFolders) ? (
            <Pressable
              style={[
                styles.topbarIconBtn,
                item.is_pinned && {
                  backgroundColor: theme.soft,
                  borderWidth: 1,
                  borderColor: theme.softBorder,
                },
              ]}
              hitSlop={6}
              accessibilityLabel={item.is_pinned ? t("unpin") : t("pin")}
              onPress={() => void handleTogglePin()}
            >
              <MaterialCommunityIcons
                name={item.is_pinned ? "pin" : "pin-outline"}
                size={18}
                color={item.is_pinned ? theme.accentText : ink.inkSecondary}
              />
            </Pressable>
          ) : null}
          {canEditItem ? (
            <Pressable style={styles.topbarIconBtn} hitSlop={6} onPress={() => void handleToggleFavorite()}>
              <Image
                source={item.is_favorite ? CHERRY_SELECTED_IMG : CHERRY_UNSELECTED_IMG}
                style={styles.cherryTopIcon}
                resizeMode="contain"
              />
            </Pressable>
          ) : (
            <View style={styles.viewerBadgePill}>
              <Text style={styles.viewerBadgeText}>{t("viewOnly")}</Text>
            </View>
          )}
          {canDeleteCurrentItem ? (
            <Pressable style={styles.topbarIconBtn} hitSlop={6} onPress={confirmDelete}>
              <Ionicons name="trash-outline" size={20} color={ink.inkSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>

      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        scrollEnabled={Platform.OS === "android" ? androidCanScroll : true}
        bounces
        alwaysBounceVertical
        scrollEventThrottle={16}
        onLayout={handleScrollLayout}
        onContentSizeChange={handleScrollContentSizeChange}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScroll={handleScroll}
        onScrollEndDrag={handleScrollEndDrag}
        onMomentumScrollEnd={handleMomentumScrollEnd}
      >
        <Animated.View
          style={[
            styles.scrollInner,
            Platform.OS === "android" && { transform: [{ translateY: androidPullOffset }] },
          ]}
          {...(Platform.OS === "android" ? androidPanResponder.panHandlers : {})}
        >
          {renderEdgeNavHint("prev")}

        {/* Rich Preview Box */}
        {canPlayVideo ? (
          inlinePlayer ? (
            <View style={[styles.mediaContainer, { height: computedMediaHeight }]}>
              {Platform.OS === "web" ? (
                React.createElement("iframe", {
                  key: `${item.id}-${inlinePlayer.kind === "uri" ? inlinePlayer.uri : "html"}`,
                  src: inlinePlayer.kind === "uri" ? inlinePlayer.uri : undefined,
                  srcDoc: inlinePlayer.kind === "html" ? inlinePlayer.html : undefined,
                  allow: "autoplay; fullscreen; picture-in-picture",
                  allowFullScreen: true,
                  style: {
                    width: "100%",
                    height: "100%",
                    border: "none",
                    backgroundColor: "#000000",
                  },
                  onLoad: () => setWebViewLoading(false),
                  onError: () => {
                    setWebViewLoading(false);
                    setWebViewError(true);
                  },
                })
              ) : (
                <WebView
                  allowsInlineMediaPlayback
                  key={`${item.id}-${inlinePlayer.kind === "uri" ? inlinePlayer.uri : "html"}`}
                  source={
                    inlinePlayer.kind === "html"
                      ? { html: inlinePlayer.html, baseUrl: inlinePlayer.baseUrl }
                      : { uri: inlinePlayer.uri }
                  }
                  containerStyle={styles.webViewContainer}
                  style={[styles.mediaFill, styles.webViewSurface]}
                  mediaPlaybackRequiresUserAction={false}
                  allowsFullscreenVideo
                  allowsAirPlayForMediaPlayback
                  allowsPictureInPictureMediaPlayback
                  javaScriptEnabled
                  domStorageEnabled
                  sharedCookiesEnabled
                  thirdPartyCookiesEnabled
                  userAgent={INLINE_PLAYER_UA}
                  scrollEnabled={inlinePlayer.kind === "uri"}
                  bounces={false}
                  originWhitelist={["*"]}
                  onShouldStartLoadWithRequest={(req: { url?: string }) =>
                    isAllowedInlinePlayerRequestUrl(String(req?.url || ""))
                  }
                  onLoadStart={() => setWebViewLoading(true)}
                  onLoadEnd={() => setWebViewLoading(false)}
                  onError={() => {
                    setWebViewLoading(false);
                    setWebViewError(true);
                  }}
                  onHttpError={(e: { nativeEvent?: { statusCode?: number; url?: string } }) => {
                    const code = e.nativeEvent?.statusCode ?? 0;
                    const errUrl = String(e.nativeEvent?.url || "");
                    if (
                      code >= 400 &&
                      (!errUrl || errUrl.includes("/player/v1/") || errUrl.includes("/embed"))
                    ) {
                      setWebViewLoading(false);
                      setWebViewError(true);
                    }
                  }}
                />
              )}
              {webViewLoading && !webViewError ? (
                <View style={styles.webViewLoadingOverlay} pointerEvents="none">
                  <ActivityIndicator color="#FFFFFF" />
                </View>
              ) : null}
              {webViewError ? (
                <View style={styles.webViewErrorOverlay}>
                  <Text style={styles.webViewErrorText}>{tr("ไม่สามารถเล่นวิดีโอในแอปได้", "Unable to play video in-app")}</Text>
                  <View style={styles.webViewErrorBtnRow}>
                    <Pressable
                      style={styles.webViewFallbackBtn}
                      onPress={() => {
                        setInlinePlayer(null);
                        void openVideoInSafariSheet(item, derivedVideo.embedUrl);
                      }}
                    >
                      <Text style={styles.webViewFallbackBtnText}>{tr("เปิดด้วย Safari Sheet", "Open in Safari Sheet")}</Text>
                    </Pressable>
                    <Pressable
                      style={styles.webViewFallbackBtnSecondary}
                      onPress={() => openExternalUrlSafe(item.url)}
                    >
                      <Text style={styles.webViewFallbackBtnSecondaryText}>{t("openOriginalLink")}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}
              <Pressable
                style={styles.externalPlayerBtn}
                onPress={() => openExternalUrlSafe(item.url)}
                hitSlop={8}
              >
                <View style={styles.inlineIconRow}>
                  <Ionicons name="open-outline" size={12} color="#FFFFFF" />
                  <Text style={styles.zoomBtnText}>{tr("เปิดต้นฉบับ", "Open original")}</Text>
                </View>
              </Pressable>
              <Pressable style={styles.zoomBtn} onPress={() => setInlinePlayer(null)} hitSlop={8}>
                <View style={styles.inlineIconRow}>
                  <Ionicons name="close" size={12} color="#FFFFFF" />
                  <Text style={styles.zoomBtnText}>{tr("ปิด", "Close")}</Text>
                </View>
              </Pressable>
            </View>
          ) : (
            <Pressable
              style={[styles.mediaContainer, { height: computedMediaHeight }]}
              onPress={() => void handlePlayVideo()}
            >
              {coverUri && !failedSlideUris[coverUri] ? (
                <Image
                  source={{ uri: coverUri }}
                  style={styles.mediaFill}
                  resizeMode="cover"
                  onLoad={() => {
                    loadedSlideUrisRef.current.add(coverUri);
                  }}
                  onError={() => handleSlideImageError(coverUri)}
                />
              ) : (
                <View style={styles.videoFallbackPoster} />
              )}
              <View style={styles.playBtnCircle}>
                {videoLoading ? (
                  <ActivityIndicator color={theme.accent} />
                ) : (
                  <Ionicons name="play" size={24} color={theme.accent} style={{ marginLeft: 2 }} />
                )}
              </View>
              <View style={styles.mediaBadge}>
                <Text style={styles.mediaBadgeText}>
                  {derivedVideo.platform || platBadge} ·{" "}
                  {videoLoading
                    ? tr("กำลังเตรียมคลิป...", "Preparing video...")
                    : videoPreviewMode === "sheet"
                      ? tr("แตะเพื่อเปิด Safari Sheet", "Tap to open Safari Sheet")
                      : tr("แตะเพื่อเล่น", "Tap to play")}
                </Text>
              </View>
            </Pressable>
          )
        ) : totalSlides >= 2 ? (
          <View style={[styles.mediaContainer, { height: computedMediaHeight }]}>
            {activeSlideUri && !failedSlideUris[activeSlideUri] ? (
              <Pressable style={styles.mediaFill} onPress={() => setLightboxOpen(true)}>
                <Image
                  key={activeSlideUri}
                  source={{ uri: activeSlideUri }}
                  style={styles.mediaFill}
                  resizeMode="cover"
                  onLoadStart={() => {
                    if (!loadedSlideUrisRef.current.has(activeSlideUri)) {
                      setSlideLoadingDetail(true);
                    }
                  }}
                  onLoad={() => {
                    loadedSlideUrisRef.current.add(activeSlideUri);
                    setSlideLoadingDetail(false);
                  }}
                  onLoadEnd={() => {
                    setSlideLoadingDetail(false);
                  }}
                  onError={() => handleSlideImageError(activeSlideUri)}
                />
                {slideLoadingDetail ? (
                  <View style={styles.slideLoadingOverlay}>
                    <ActivityIndicator size="small" color={theme.accent} />
                  </View>
                ) : null}
              </Pressable>
            ) : (
              <View style={styles.slideFallbackBox}>
                <Ionicons name="image-outline" size={28} color={ink.inkSubtle} />
                <Text style={styles.slideFallbackText}>
                  {tr("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image")}
                </Text>
                <Pressable
                  style={[styles.slideFallbackBtn, { backgroundColor: theme.accent }]}
                  onPress={() => openExternalUrlSafe(item.url)}
                >
                  <Text style={styles.slideFallbackBtnText}>
                    {tr("เปิดดูในโพสต์ต้นฉบับ", "Open in original post")}
                  </Text>
                  <Ionicons name="open-outline" size={13} color="#FFFFFF" />
                </Pressable>
              </View>
            )}
            <Pressable
              style={[styles.carouselArrow, styles.carouselArrowLeft]}
              hitSlop={8}
              onPress={() => setCarouselIdx((prev) => (prev - 1 + totalSlides) % totalSlides)}
            >
              <Ionicons name="chevron-back" size={18} color="#FFFFFF" />
            </Pressable>
            <Pressable
              style={[styles.carouselArrow, styles.carouselArrowRight]}
              hitSlop={8}
              onPress={() => setCarouselIdx((prev) => (prev + 1) % totalSlides)}
            >
              <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
            </Pressable>
            <View style={styles.mediaBadge}>
              <Text style={styles.mediaBadgeText}>
                {activeSlideIndex + 1}/{totalSlides}
              </Text>
            </View>
            <Pressable style={styles.zoomBtn} onPress={() => setLightboxOpen(true)}>
              <View style={styles.inlineIconRow}>
                <Ionicons name="expand-outline" size={12} color="#FFFFFF" />
                <Text style={styles.zoomBtnText}>{tr("ขยาย", "Expand")}</Text>
              </View>
            </Pressable>
            {isLastSlide ? (
              <Pressable
                style={[styles.moreInPostBtn, { backgroundColor: theme.accent }]}
                onPress={() => openExternalUrlSafe(item.url)}
              >
                <View style={styles.inlineIconRow}>
                  <Text style={styles.moreInPostText}>{tr("ดูรูปทั้งหมดในโพสต์ต้นฉบับ", "View all photos in original post")}</Text>
                  <Ionicons name="open-outline" size={12} color="#FFFFFF" />
                </View>
              </Pressable>
            ) : null}
            <View style={styles.dotsRow}>
              {mediaImages.map((_, idx) => (
                <Pressable
                  key={`dot-${idx}`}
                  hitSlop={6}
                  onPress={() => setCarouselIdx(idx)}
                  style={[styles.dot, idx === activeSlideIndex && styles.dotActive]}
                />
              ))}
            </View>
          </View>
        ) : coverUri ? (
          <View style={[styles.mediaContainer, { height: computedMediaHeight }]}>
            {!failedSlideUris[coverUri] ? (
              <>
                <Pressable style={styles.mediaFill} onPress={() => setLightboxOpen(true)}>
                  <Image
                    key={coverUri}
                    source={{ uri: coverUri }}
                    style={styles.mediaFill}
                    resizeMode="cover"
                    onLoadStart={() => {
                      if (!loadedSlideUrisRef.current.has(coverUri)) {
                        setSlideLoadingDetail(true);
                      }
                    }}
                    onLoad={() => {
                      loadedSlideUrisRef.current.add(coverUri);
                      setSlideLoadingDetail(false);
                    }}
                    onLoadEnd={() => {
                      setSlideLoadingDetail(false);
                    }}
                    onError={() => handleSlideImageError(coverUri)}
                  />
                  {slideLoadingDetail ? (
                    <View style={styles.slideLoadingOverlay}>
                      <ActivityIndicator size="small" color={theme.accent} />
                    </View>
                  ) : null}
                </Pressable>
                <Pressable style={styles.zoomBtn} onPress={() => setLightboxOpen(true)}>
                  <View style={styles.inlineIconRow}>
                    <Ionicons name="expand-outline" size={12} color="#FFFFFF" />
                    <Text style={styles.zoomBtnText}>{tr("ขยาย", "Expand")}</Text>
                  </View>
                </Pressable>
              </>
            ) : (
              <View style={styles.slideFallbackBox}>
                <Ionicons name="image-outline" size={28} color={ink.inkSubtle} />
                <Text style={styles.slideFallbackText}>
                  {tr("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image")}
                </Text>
                <Pressable
                  style={[styles.slideFallbackBtn, { backgroundColor: theme.accent }]}
                  onPress={() => openExternalUrlSafe(item.url)}
                >
                  <Text style={styles.slideFallbackBtnText}>
                    {tr("เปิดดูในโพสต์ต้นฉบับ", "Open in original post")}
                  </Text>
                  <Ionicons name="open-outline" size={13} color="#FFFFFF" />
                </Pressable>
              </View>
            )}
          </View>
        ) : isPrivate ? (
          <View style={styles.privateBox}>
            <Text style={styles.privateTitle}>{tr("ไม่สามารถแสดงตัวอย่างได้", "Preview unavailable")}</Text>
            <Text style={styles.privateSub}>
              {tr("โพสต์นี้เป็นแบบส่วนตัว (Private) หรือถูกจำกัดสิทธิ์การเข้าถึง กรุณากดเปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา", "This post is private or restricted. Please open the original link to view it.")}
            </Text>
            <Pressable
              style={[styles.privateSheetBtn, { backgroundColor: theme.accent }]}
              onPress={() => openInSafariSheetDirect(item.url)}
            >
              <Ionicons name="browsers-outline" size={14} color="#FFFFFF" />
              <Text style={styles.privateSheetBtnText}>{tr("เปิดด้วย Safari Sheet", "Open in Safari Sheet")}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.noPreviewBox}>
            {igProfileHandle ? (
              <View style={styles.noPreviewHandlePill}>
                <Text style={styles.noPreviewHandleText} numberOfLines={1}>
                  {igProfileHandle}
                </Text>
              </View>
            ) : null}
            <Text style={styles.noPreviewTitle}>{tr("ไม่มีตัวอย่างลิงก์", "No link preview")}</Text>
            <Text style={styles.noPreviewSub}>
              {tr("เปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา", "Open the original link to view")}
            </Text>
          </View>
        )}

        {/* Preview Mode Switcher Pill (FIX-02: accessible for all post types below preview box) */}
        <View style={styles.previewModeRow}>
          <Pressable
            style={[
              styles.previewModePill,
              videoPreviewMode === "sheet" && {
                borderColor: theme.softBorder,
                backgroundColor: theme.soft,
              },
            ]}
            hitSlop={6}
            onPress={handleToggleVideoPreviewMode}
          >
            <Ionicons
              name={videoPreviewMode === "sheet" ? "browsers-outline" : "play-circle-outline"}
              size={14}
              color={videoPreviewMode === "sheet" ? theme.accentText : ink.inkSecondary}
            />
            <Text
              style={[
                styles.previewModePillText,
                videoPreviewMode === "sheet" && { color: theme.accentText, fontWeight: "700" },
              ]}
            >
              {videoPreviewMode === "sheet" ? tr("โหมด: Safari Sheet (แตะเพื่อสลับ)", "Mode: Safari Sheet (Tap to switch)") : tr("โหมด: เล่นในแอป (แตะเพื่อสลับ)", "Mode: In-app player (Tap to switch)")}
            </Text>
          </Pressable>
        </View>

        {/* Underlined Title + Meta */}
        <View style={styles.postInfoBlock}>
          <View style={styles.postTitleWrap}>
            <Pressable style={styles.postTitleRow} onPress={() => openExternalUrlSafe(item.url)}>
              <Text style={styles.postTitleLink}>
                {displayTitle || item.title || item.url}
              </Text>
              <Ionicons name="open-outline" size={19} color={ink.inkStrong} style={{ marginTop: 3 }} />
            </Pressable>
            {canEditItem && canEditMobileItemTitle(item, allFolders, currentActorId) ? (
              <Pressable
                style={styles.titleEditIconBtn}
                hitSlop={8}
                accessibilityLabel={tr("แก้ไขชื่อลิงก์", "Edit link title")}
                onPress={() => {
                  setTitleDraft(displayTitle || item.title || "");
                  setTitleModalOpen(true);
                }}
              >
                <Ionicons name="pencil-outline" size={16} color={ink.inkSecondary} />
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.postMeta}>
            {platBadge} · {matchedFolderName || tr("ทั่วไป", "General")}{item.is_pinned ? tr(" · ปักหมุดแล้ว", " · Pinned") : ""}
          </Text>
        </View>

        {/* Original Description above-the-fold (hidden when empty, never overwritten by AI) */}
        {originalDescription ? (
          <View style={styles.descBlock}>
            <Text style={styles.secLabel}>{tr("คำอธิบายจากโพสต์ต้นฉบับ", "Original post description")}</Text>
            <Text style={styles.descText} numberOfLines={descExpanded ? undefined : 3}>
              {originalDescription}
            </Text>
            {showDescToggle ? (
              <Pressable style={styles.descToggleBtn} onPress={() => setDescExpanded((v) => !v)}>
                <View style={styles.inlineIconRow}>
                  <Text style={[styles.descToggleText, { color: theme.accentText }]}>
                    {descExpanded ? tr("ย่อข้อความ", "Show less") : tr("อ่านเพิ่มเติม", "Read more")}
                  </Text>
                  <Ionicons
                    name={descExpanded ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={theme.accentText}
                  />
                </View>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Reminder Pill */}
        <Pressable style={styles.reminderPill} onPress={openReminderModal}>
          <Ionicons name="time-outline" size={16} color={ink.inkPrimary} />
          <Text style={styles.reminderPillText}>
            {activeReminderLabel || tr("ยังไม่ได้ตั้งเตือน", "No reminder set")}
          </Text>
        </Pressable>

        {/* Status Toggle + Tags */}
        <View style={styles.statusBlock}>
          <View style={styles.rowBetween}>
            <Text style={styles.secLabel}>{tr("สถานะการรับชม", "View status")}</Text>
            {canEditItem ? (
              <Pressable
                style={[
                  styles.statusTogglePill,
                  isSeen
                    ? styles.statusToggleSeen
                    : { backgroundColor: theme.soft, borderColor: theme.softBorder },
                ]}
                onPress={() => void handleToggleSeen()}
              >
                {isSeen ? <Ionicons name="checkmark" size={14} color={ink.successText} /> : null}
                <Text
                  style={[
                    styles.statusToggleText,
                    { color: isSeen ? ink.successText : theme.accentText },
                  ]}
                >
                  {isSeen ? tr("ดูแล้ว", "Viewed") : tr("ยังไม่ดู", "Unviewed")}
                </Text>
                <Ionicons
                  name="swap-horizontal"
                  size={14}
                  color={isSeen ? ink.successText : theme.accentText}
                />
              </Pressable>
            ) : (
              <View
                style={[
                  styles.statusTogglePill,
                  isSeen
                    ? styles.statusToggleSeen
                    : { backgroundColor: theme.soft, borderColor: theme.softBorder },
                ]}
              >
                {isSeen ? <Ionicons name="checkmark" size={14} color={ink.successText} /> : null}
                <Text
                  style={[
                    styles.statusToggleText,
                    { color: isSeen ? ink.successText : theme.accentText },
                  ]}
                >
                  {isSeen ? tr("ดูแล้ว", "Viewed") : tr("ยังไม่ดู", "Unviewed")}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.tagsWrap}>
            {activeTags.map((tag) =>
              canEditItem ? (
                <Pressable
                  key={tag}
                  style={styles.tagPill}
                  onPress={() => {
                    const next = activeTags.filter((t) => t !== tag);
                    void handleSaveEdits(note, next);
                  }}
                >
                  <Text style={styles.tagPillText}>
                    {tag.startsWith("#") ? tag : `#${tag}`} ×
                  </Text>
                </Pressable>
              ) : (
                <View key={tag} style={styles.tagPill}>
                  <Text style={styles.tagPillText}>
                    {tag.startsWith("#") ? tag : `#${tag}`}
                  </Text>
                </View>
              ),
            )}
            {canEditItem ? (
              <Pressable style={styles.addTagBtn} onPress={() => setTagModalOpen(true)}>
                <Text style={styles.addTagBtnText}>{tr("+ เพิ่มแท็ก", "+ Add tag")}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* My Note (Read + Edit Modal trigger) */}
        <View style={styles.noteBlock}>
          <View style={styles.rowBetween}>
            <Text style={styles.secLabel}>{tr("โน้ตของฉัน", "My note")}</Text>
            {canEditItem ? (
              <Pressable
                style={styles.editPillBtn}
                onPress={() => {
                  setNoteDraft(note);
                  setNoteModalOpen(true);
                }}
              >
                <Text style={styles.editPillBtnText}>{tr("แก้ไข", "Edit")}</Text>
              </Pressable>
            ) : null}
          </View>
          {canEditItem ? (
            <Pressable
              style={styles.noteReadBox}
              onPress={() => {
                setNoteDraft(note);
                setNoteModalOpen(true);
              }}
            >
              <Text style={note ? styles.noteReadText : styles.notePlaceholderText}>
                {note || tr("เพิ่มโน้ต...", "Add a note...")}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.noteReadBox}>
              <Text style={note ? styles.noteReadText : styles.notePlaceholderText}>
                {note || tr("ยังไม่มีโน้ต", "No note yet")}
              </Text>
            </View>
          )}
        </View>

        {/* Lavender AI Summary Card (372:873) */}
        {aiSummary ? (
          <View style={styles.aiCard}>
            <View style={styles.rowBetween}>
              <View style={styles.inlineIconRow}>
                <MaterialCommunityIcons name="robot-outline" size={18} color={ink.aiInk} />
                <Text style={styles.aiCardTitle}>{tr("สรุปจากต้นฉบับ", "Summary from the source")}</Text>
              </View>
              {canEditItem ? (
                <Pressable
                  style={styles.aiRerunPill}
                  disabled={busy === "ai"}
                  onPress={() => setAiConfirmOpen(true)}
                >
                  <Text style={styles.aiRerunPillText}>
                    {busy === "ai" ? tr("กำลังสรุป...", "Summarizing...") : tr("สรุปใหม่", "Re-summarize")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text style={styles.aiCardBody}>{aiSummary}</Text>
          </View>
        ) : canEditItem ? (
          <Pressable
            style={[styles.aiTriggerBtn, busy === "ai" && { opacity: 0.7 }]}
            disabled={busy === "ai"}
            onPress={() => setAiConfirmOpen(true)}
          >
            <MaterialCommunityIcons name="robot-outline" size={18} color={ink.aiInk} />
            <Text style={styles.aiTriggerText}>
              {busy === "ai" ? tr("กำลังสรุป...", "Summarizing...") : tr("สรุปด้วย AI", "Summarize with AI")}
            </Text>
          </Pressable>
        ) : null}

        {/* Item Comments & IG-Style Standard Emoji Reactions (Always visible; F20) */}
        <View style={styles.engagementBlock}>
          <View pointerEvents={isEngLoading ? "none" : "auto"} style={[styles.engagementInner, isEngLoading && styles.engagementInnerLoading]}>
            <View style={styles.rowBetween}>
              <View style={styles.inlineIconRow}>
                <Ionicons name="chatbubble-ellipses-outline" size={17} color={theme.accentText} />
                <Text style={styles.engagementTitle}>{tr("ความคิดเห็นและปฏิกิริยา", "Comments & Reactions")}</Text>
                <View style={styles.engagementCountBadge}>
                  <Text style={styles.engagementCountText}>{engCommentCount}</Text>
                </View>
              </View>
              {engIsViewer ? (
                <View style={styles.viewerBadgePill}>
                  <Text style={styles.viewerBadgeText}>{tr("สิทธิ์ดูอย่างเดียว", "View only")}</Text>
                </View>
              ) : null}
            </View>

            {!isEngLoading && engagementError ? (
              <View style={styles.engagementErrorBanner}>
                <Text style={styles.engagementErrorText}>{engagementError}</Text>
                <Pressable
                  style={styles.engagementRetryBtn}
                  hitSlop={6}
                  onPress={() => item?.id && void loadItemEngagement(item.id, item)}
                >
                  <Text style={styles.engagementRetryBtnText}>{tr("ลองใหม่", "Retry")}</Text>
                </Pressable>
              </View>
            ) : null}

            {/* Reaction Bar */}
            <View style={styles.reactionBar}>
              {engReactions.map((r) => (
                <Pressable
                  key={r.emoji}
                  disabled={engControlsDisabled || !engCanReact}
                  hitSlop={4}
                  style={[
                    styles.reactionPill,
                    r.reacted_by_me && { backgroundColor: theme.soft, borderColor: theme.accent },
                  ]}
                  onPress={() => void handleToggleReaction(r.emoji)}
                >
                  <Text style={styles.reactionEmoji}>{r.emoji}</Text>
                  <Text
                    style={[
                      styles.reactionCount,
                      r.reacted_by_me && { color: theme.accentText, fontWeight: "700" },
                    ]}
                  >
                    {r.count}
                  </Text>
                </Pressable>
              ))}
              {engCanReact
                ? QUICK_REACTION_EMOJIS.filter(
                    (em) => !engReactions.some((r) => r.emoji === em),
                  )
                    .slice(0, Math.max(0, 6 - engReactions.length))
                    .map((em) => (
                      <Pressable
                        key={em}
                        disabled={engControlsDisabled}
                        hitSlop={4}
                        style={[styles.reactionPill, styles.reactionSuggestion]}
                        onPress={() => void handleToggleReaction(em)}
                      >
                        <Text style={styles.reactionEmoji}>{em}</Text>
                      </Pressable>
                    ))
                : null}
              {engCanReact ? (
                <Pressable
                  disabled={engControlsDisabled}
                  style={styles.reactionAddBtn}
                  accessibilityLabel={tr("เลือกอิโมจิเพิ่มเติม", "Choose more emoji")}
                  onPress={() => setEmojiPickerOpen(true)}
                >
                  <Ionicons name="add" size={18} color={ink.inkSecondary} />
                </Pressable>
              ) : null}
            </View>

            {/* Comment List */}
            {engHasMoreComments ? (
              <Text style={styles.engagementHint}>
                {tr(`แสดง 500 ความคิดเห็นล่าสุดจากทั้งหมด ${engCommentCount} รายการ`, `Showing latest 500 of ${engCommentCount} comments`)}
              </Text>
            ) : null}
            {engComments.length === 0 ? (
              <Text style={styles.engagementHint}>
                {engCanComment
                  ? engIsShared
                    ? tr("ยังไม่มีความคิดเห็น · เริ่มคุยกับเพื่อนในโฟลเดอร์ได้เลย", "No comments yet · Start a conversation in this folder")
                    : tr("ยังไม่มีความคิดเห็น · เขียนโน้ตหรือความคิดเห็นบนโพสต์นี้ได้เลย", "No comments yet · Write a note or comment on this post")
                  : tr("ยังไม่มีความคิดเห็น", "No comments yet")}
              </Text>
            ) : (
              <View style={styles.commentListWrap}>
                {engComments.map((c) => {
                  const initial = getAvatarInitial(c.author_name, "U");
                  return (
                    <View key={c.id} style={styles.commentRow}>
                      <View style={[styles.commentAvatar, { backgroundColor: theme.soft }]}>
                        <Text style={[styles.commentAvatarText, { color: theme.accentText }]}>
                          {initial}
                        </Text>
                      </View>
                      <View style={styles.commentBubble}>
                        <View style={styles.commentHeadRow}>
                          <Text style={styles.commentAuthor} numberOfLines={1}>
                            {c.author_name || tr("สมาชิก", "Member")}
                          </Text>
                          <Text style={styles.commentTime}>
                            {formatMobileRelativeTime(c.created_at)}
                            {c.edited_at ? tr(" · แก้ไขแล้ว", " · Edited") : ""}
                          </Text>
                          <View style={styles.commentActions}>
                            {c.can_edit ? (
                              <Pressable
                                disabled={isEngLoading}
                                style={styles.commentIconBtn}
                                hitSlop={8}
                                accessibilityLabel={tr("แก้ไขความคิดเห็น", "Edit comment")}
                                onPress={() => {
                                  setEditCommentTarget(c);
                                  setEditCommentDraft(c.body);
                                }}
                              >
                                <Ionicons name="pencil-outline" size={14} color={ink.inkSecondary} />
                              </Pressable>
                            ) : null}
                            {c.can_delete ? (
                              <Pressable
                                disabled={isEngLoading}
                                style={styles.commentIconBtn}
                                hitSlop={8}
                                accessibilityLabel={tr("ลบความคิดเห็น", "Delete comment")}
                                onPress={() => handleDeleteComment(c)}
                              >
                                <Ionicons name="trash-outline" size={14} color={ink.dangerText} />
                              </Pressable>
                            ) : null}
                          </View>
                        </View>
                        <Text style={styles.commentBody}>{c.body}</Text>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Composer or Read-Only Banner */}
            {engCanComment ? (
              <View style={styles.commentComposerRow}>
                <TextInput
                  style={styles.commentComposerInput}
                  placeholder={engIsShared ? tr("แสดงความคิดเห็นในโฟลเดอร์แชร์...", "Comment in shared folder...") : tr("เขียนความคิดเห็นบนโพสต์นี้...", "Write a comment on this post...")}
                  placeholderTextColor={ink.inkSecondary}
                  editable={!engControlsDisabled}
                  multiline
                  maxLength={1000}
                  value={commentDraft}
                  onChangeText={setCommentDraft}
                />
                <Pressable
                  style={[
                    styles.commentSendBtn,
                    { backgroundColor: theme.accent },
                    (busy === "comment" || engControlsDisabled) && { opacity: 0.65 },
                  ]}
                  disabled={busy === "comment" || engControlsDisabled}
                  onPress={() => void handleSubmitComment()}
                >
                  <Text style={styles.commentSendBtnText}>
                    {busy === "comment" ? "..." : tr("ส่ง", "Send")}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.commentReadonlyBanner}>
                <Text style={styles.commentReadonlyText}>
                  {tr("คุณมีสิทธิ์ดูอย่างเดียว · ไม่สามารถแสดงความคิดเห็นหรือกดปฏิกิริยาได้", "You have view-only access · You cannot comment or react")}
                </Text>
              </View>
            )}
          </View>

          {isEngLoading ? (
            <View style={styles.engagementLoadingOverlay} accessibilityLabel={tr("กำลังโหลดความคิดเห็น", "Loading comments")}>
              <View style={styles.engagementLoadingPill}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={styles.engagementLoadingText}>{tr("กำลังโหลดความคิดเห็น...", "Loading comments...")}</Text>
              </View>
            </View>
          ) : null}
        </View>

          {renderEdgeNavHint("next")}
        </Animated.View>
      </ScrollView>

      {/* Sticky Bottom Open URL CTA */}
      <View style={[styles.stickyCtaBar, { paddingBottom: Math.max(14, insets.bottom) }]}>
        <Pressable
          style={[styles.stickyOpenBtn, { backgroundColor: theme.accent }]}
          onPress={() => openExternalUrlSafe(item.url)}
        >
          <Text style={styles.stickyOpenBtnText}>
            {videoPreviewMode === "sheet" ? tr("เปิดลิงก์ใน Safari Sheet", "Open link in Safari Sheet") : tr("เปิดลิงก์ต้นฉบับ", "Open original link")}
          </Text>
        </Pressable>
      </View>
      </Animated.View>

      {/* Edit Comment Dialog (F20) */}
      <Modal
        visible={Boolean(editCommentTarget)}
        animationType="fade"
        transparent
        onRequestClose={() => setEditCommentTarget(null)}
      >
        <KeyboardAvoidingView
          style={styles.dialogBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.dialogCard}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.dialogTitle}>{tr("แก้ไขความคิดเห็น", "Edit comment")}</Text>
              <TextInput
                style={[styles.dialogTextArea, { marginTop: 12 }]}
                placeholder={tr("พิมพ์ความคิดเห็น...", "Type a comment...")}
                placeholderTextColor={ink.inkSecondary}
                multiline
                maxLength={1000}
                value={editCommentDraft}
                onChangeText={setEditCommentDraft}
              />
              <View style={[styles.dialogActions, { marginTop: 12 }]}>
                <Pressable
                  style={styles.dialogOutlineBtn}
                  onPress={() => setEditCommentTarget(null)}
                >
                  <Text style={styles.dialogOutlineBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.dialogRedBtn, { backgroundColor: theme.accent }]}
                  disabled={busy === "editComment"}
                  onPress={() => void handleSaveEditedComment()}
                >
                  <Text style={styles.dialogRedBtnText}>
                    {busy === "editComment" ? tr("กำลังบันทึก...", "Saving...") : tr("บันทึก", "Save")}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Standard Emoji Picker Modal (F20 — IG DM style) */}
      <Modal
        visible={emojiPickerOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setEmojiPickerOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable style={styles.sheetBackdropTap} onPress={() => setEmojiPickerOpen(false)} />
          <View style={[styles.sheetCard, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.sheetDragBar} />
            <View style={styles.rowBetween}>
              <Text style={styles.dialogTitle}>{tr("เลือกอิโมจิ", "Choose emoji")}</Text>
              <Pressable style={styles.closeRoundBtn} onPress={() => setEmojiPickerOpen(false)}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.emojiTabRow}
            >
              {EMOJI_PICKER_CATEGORIES.map((cat) => {
                const active = cat.id === emojiPickerTab;
                return (
                  <Pressable
                    key={cat.id}
                    hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                    style={[
                      styles.emojiTabPill,
                      active && { backgroundColor: theme.soft, borderColor: theme.softBorder },
                    ]}
                    onPress={() => setEmojiPickerTab(cat.id)}
                  >
                    <Text
                      style={[
                        styles.emojiTabText,
                        active && { color: theme.accentText, fontWeight: "700" },
                      ]}
                    >
                      {tr(cat.label, cat.labelEn)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.emojiGrid}>
              {(
                EMOJI_PICKER_CATEGORIES.find((c) => c.id === emojiPickerTab) ||
                EMOJI_PICKER_CATEGORIES[0]
              ).emojis.map((em) => {
                const isMine = Boolean(
                  engagement?.reactions.find((r) => r.emoji === em && r.reacted_by_me),
                );
                return (
                  <Pressable
                    key={em}
                    style={[
                      styles.emojiGridBtn,
                      isMine && { backgroundColor: theme.soft, borderColor: theme.accent },
                    ]}
                    onPress={() => void handleToggleReaction(em)}
                  >
                    <Text style={styles.emojiGridChar}>{em}</Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.emojiCustomRow}>
              <TextInput
                style={styles.emojiCustomInput}
                placeholder={tr("หรือพิมพ์อิโมจิจากคีย์บอร์ด เช่น 🧋", "Or type an emoji from keyboard e.g. 🧋")}
                placeholderTextColor={ink.inkSecondary}
                maxLength={16}
                value={customEmojiInput}
                onChangeText={setCustomEmojiInput}
              />
              <Pressable
                style={[styles.emojiCustomSubmitBtn, { backgroundColor: theme.accent }]}
                onPress={() => {
                  const picked = extractFirstStandardEmoji(customEmojiInput);
                  if (!picked) {
                    Alert.alert(tr("อิโมจิไม่ถูกต้อง", "Invalid emoji"), tr("กรุณาใส่อิโมจิมาตรฐาน 1 ตัว", "Please enter 1 standard emoji"));
                    return;
                  }
                  void handleToggleReaction(picked);
                }}
              >
                <Text style={styles.emojiCustomSubmitText}>{tr("เพิ่ม", "Add")}</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Edit Title Dialog (FEAT-01) */}
      <Modal
        visible={titleModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setTitleModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.dialogBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.dialogCard}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.dialogTitle}>{tr("แก้ไขชื่อลิงก์", "Edit link title")}</Text>
              <TextInput
                style={[styles.dialogInput, { marginTop: 12 }]}
                placeholder={tr("กรอกชื่อลิงก์...", "Enter link title...")}
                placeholderTextColor={ink.inkSecondary}
                value={titleDraft}
                onChangeText={setTitleDraft}
              />
              <View style={[styles.dialogActions, { marginTop: 12 }]}>
                <Pressable style={styles.dialogOutlineBtn} onPress={() => setTitleModalOpen(false)}>
                  <Text style={styles.dialogOutlineBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.dialogRedBtn, { backgroundColor: theme.accent }]}
                  disabled={busy === "title"}
                  onPress={() => void handleSaveTitle()}
                >
                  <Text style={styles.dialogRedBtnText}>
                    {busy === "title" ? tr("กำลังบันทึก...", "Saving...") : tr("บันทึก", "Save")}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Edit Note Dialog */}
      <Modal
        visible={noteModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setNoteModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.dialogBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.dialogCard}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.dialogTitle}>{tr("แก้ไขโน้ต", "Edit note")}</Text>
              <TextInput
                style={[styles.dialogTextArea, { marginTop: 12 }]}
                placeholder={tr("กลับมาเปิดลิงก์นี้ช่วงวันหยุด...", "Revisit this link on the weekend...")}
                placeholderTextColor={ink.inkSecondary}
                multiline
                value={noteDraft}
                onChangeText={setNoteDraft}
              />
              <View style={[styles.dialogActions, { marginTop: 12 }]}>
                <Pressable style={styles.dialogOutlineBtn} onPress={() => setNoteModalOpen(false)}>
                  <Text style={styles.dialogOutlineBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.dialogRedBtn, { backgroundColor: theme.accent }]}
                  disabled={busy === "save"}
                  onPress={() => void handleSaveEdits(noteDraft, activeTags)}
                >
                  <Text style={styles.dialogRedBtnText}>
                    {busy === "save" ? tr("กำลังบันทึก...", "Saving...") : tr("บันทึก", "Save")}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Add Tag Dialog */}
      <Modal
        visible={tagModalOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setTagModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.dialogBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.dialogCard}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.dialogTitle}>{tr("เพิ่มแท็ก", "Add tag")}</Text>
              <TextInput
                style={[styles.dialogInput, { marginTop: 12 }]}
                placeholder={tr("เช่น อ่านทีหลัง", "e.g. readlater")}
                placeholderTextColor={ink.inkSecondary}
                value={tagDraft}
                onChangeText={setTagDraft}
              />
              <View style={[styles.quickTagsRow, { marginTop: 12 }]}>
                {(lang === "en" ? QUICK_TAG_SUGGESTIONS_EN : QUICK_TAG_SUGGESTIONS_TH).map((qt) => (
                  <Pressable
                    key={qt}
                    style={styles.quickTagChip}
                    onPress={() => {
                      const clean = qt.replace(/^#/, "").trim();
                      const merged = activeTags.includes(clean) ? activeTags : [...activeTags, clean];
                      void handleSaveEdits(note, merged);
                    }}
                  >
                    <Text style={styles.quickTagChipText}>{qt}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={[styles.dialogActions, { marginTop: 12 }]}>
                <Pressable style={styles.dialogOutlineBtn} onPress={() => setTagModalOpen(false)}>
                  <Text style={styles.dialogOutlineBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.dialogRedBtn, { backgroundColor: theme.accent }]}
                  disabled={busy === "save"}
                  onPress={() => {
                    const extra = parseTagList(tagDraft);
                    if (!extra.length) {
                      setTagModalOpen(false);
                      return;
                    }
                    const merged = Array.from(new Set([...activeTags, ...extra]));
                    void handleSaveEdits(note, merged);
                  }}
                >
                  <Text style={styles.dialogRedBtnText}>{tr("เพิ่มแท็ก", "Add tag")}</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* AI Confirm Dialog (319:5253) */}
      <Modal
        visible={aiConfirmOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setAiConfirmOpen(false)}
      >
        <View style={styles.dialogBackdrop}>
          <View style={styles.dialogCard}>
            <Text style={styles.dialogTitle}>{tr("ยืนยันการสรุปด้วย AI", "Confirm AI Summary")}</Text>
            <View style={styles.aiNoticeBox}>
              <Text style={styles.aiNoticeText}>
                {tr("ผู้ให้บริการ AI ที่คุณเชื่อมต่อจะประมวลผลเนื้อหาต้นฉบับ โดยใช้โควตาหรือ Token ของคุณ (คำอธิบายต้นฉบับจะยังคงแสดงครบเหมือนเดิม)", "Your connected AI provider will process the original content using your quota or token (the original description will remain intact).")}
              </Text>
            </View>
            <View style={styles.dialogActions}>
              <Pressable style={styles.dialogOutlineBtn} onPress={() => setAiConfirmOpen(false)}>
                <Text style={styles.dialogOutlineBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
              </Pressable>
              <Pressable
                style={[styles.dialogRedBtn, { backgroundColor: theme.accent }]}
                disabled={busy === "ai"}
                onPress={() => {
                  setAiConfirmOpen(false);
                  void handleAiSummarize();
                }}
              >
                <Text style={styles.dialogRedBtnText}>{tr("ยืนยัน", "Confirm")}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Hybrid Calendar + Custom Time + Quick Preset Reminder Sheet (Figma 319:5142) */}
      <Modal
        visible={reminderModalOpen}
        animationType="slide"
        transparent
        onRequestClose={() => setReminderModalOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable style={styles.sheetBackdropTap} onPress={() => setReminderModalOpen(false)} />
          <View style={[styles.sheetCard, styles.remSheetMax, { paddingBottom: Math.max(20, insets.bottom + 12) }]}>
            <View style={styles.sheetDragBar} />
            <View style={styles.rowBetween}>
              <View style={styles.inlineIconRow}>
                <Ionicons name="time-outline" size={18} color={ink.inkPrimary} />
                <Text style={styles.dialogTitle}>{tr("ตั้งเตือน", "Set Reminder")}</Text>
              </View>
              <Pressable hitSlop={8} onPress={() => setReminderModalOpen(false)}>
                <Ionicons name="close" size={20} color={ink.inkSecondary} />
              </Pressable>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* 1-Tap Quick Presets */}
              <Text style={styles.remSectionMiniLabel}>{tr("ทางลัดด่วน", "Quick presets")}</Text>
              <View style={styles.reminderGrid}>
                <Pressable
                  style={styles.remOptionChip}
                  disabled={busy === "rem"}
                  onPress={() => void handleQuickReminder(2, null)}
                >
                  <Text style={styles.remOptionText}>{tr("อีก 2 ชม.", "In 2 hrs")}</Text>
                </Pressable>
                <Pressable
                  style={styles.remOptionChip}
                  disabled={busy === "rem"}
                  onPress={() => void handleQuickReminder(24, null)}
                >
                  <Text style={styles.remOptionText}>{tr("พรุ่งนี้เวลานี้", "Tomorrow same time")}</Text>
                </Pressable>
                <Pressable
                  style={styles.remOptionChip}
                  disabled={busy === "rem"}
                  onPress={() => void handleQuickReminder(72, null)}
                >
                  <Text style={styles.remOptionText}>{tr("อีก 3 วัน", "In 3 days")}</Text>
                </Pressable>
              </View>

              {/* Calendar Month Nav */}
              <View style={styles.calMonthRow}>
                <Pressable
                  style={styles.calNavBtn}
                  onPress={() => handleShiftReminderMonth(-1)}
                >
                  <Ionicons name="chevron-back" size={18} color={ink.inkPrimary} />
                </Pressable>
                <Text style={styles.calMonthLabel}>{remCalendar.monthLabel}</Text>
                <Pressable
                  style={styles.calNavBtn}
                  onPress={() => handleShiftReminderMonth(1)}
                >
                  <Ionicons name="chevron-forward" size={18} color={ink.inkPrimary} />
                </Pressable>
              </View>

              {/* Day-of-Week Header + Day Cells */}
              <View style={styles.calGrid}>
                {(lang === "en" ? ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] : ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"]).map((dow) => (
                  <View key={dow} style={styles.calDowCell}>
                    <Text style={styles.calDowText}>{dow}</Text>
                  </View>
                ))}
                {Array.from({ length: remCalendar.leadingEmpty }, (_, i) => (
                  <View key={`empty-${i}`} style={styles.calDayCell} />
                ))}
                {remCalendar.days.map((cell) => {
                  const selected = cell.day === activeCalDay && !cell.isPast;
                  return (
                    <Pressable
                      key={`day-${cell.day}`}
                      style={[
                        styles.calDayCell,
                        cell.isToday && !selected && { borderColor: theme.softBorder, borderWidth: 1 },
                        selected && { backgroundColor: theme.accent },
                        cell.isPast && { opacity: 0.35 },
                      ]}
                      disabled={cell.isPast}
                      onPress={() => setRemDay(cell.day)}
                    >
                      <Text
                        style={[
                          styles.calDayText,
                          selected && { color: "#FFFFFF", fontWeight: "700" },
                        ]}
                      >
                        {cell.day}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Time HH:MM Selector */}
              <Text style={styles.remSectionMiniLabel}>{tr("เลือกเวลา (HH:MM)", "Select time (HH:MM)")}</Text>
              <View style={styles.timePresetRow}>
                {[
                  { h: "09", m: "00" },
                  { h: "12", m: "00" },
                  { h: "18", m: "00" },
                  { h: "21", m: "00" },
                ].map((tp) => {
                  const isMatch =
                    remHourText.padStart(2, "0") === tp.h &&
                    remMinuteText.padStart(2, "0") === tp.m;
                  return (
                    <Pressable
                      key={`${tp.h}:${tp.m}`}
                      style={[
                        styles.remOptionChip,
                        isMatch && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => {
                        setRemHourText(tp.h);
                        setRemMinuteText(tp.m);
                      }}
                    >
                      <Text
                        style={[
                          styles.remOptionText,
                          isMatch && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {tp.h}:{tp.m}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.timeStepperRow}>
                <View style={styles.timeBoxGroup}>
                  <Pressable style={styles.timeStepBtn} onPress={() => stepReminderTime("hour", -1)}>
                    <Ionicons name="remove" size={15} color={ink.inkPrimary} />
                  </Pressable>
                  <TextInput
                    style={styles.timeNumInput}
                    value={remHourText}
                    keyboardType="number-pad"
                    maxLength={2}
                    onChangeText={(txt) => setRemHourText(txt.replace(/\D+/g, ""))}
                    onBlur={() =>
                      setRemHourText(String(parseClampedTimeInt(remHourText, 23)).padStart(2, "0"))
                    }
                  />
                  <Pressable style={styles.timeStepBtn} onPress={() => stepReminderTime("hour", 1)}>
                    <Ionicons name="add" size={15} color={ink.inkPrimary} />
                  </Pressable>
                </View>

                <Text style={styles.timeColon}>:</Text>

                <View style={styles.timeBoxGroup}>
                  <Pressable style={styles.timeStepBtn} onPress={() => stepReminderTime("minute", -5)}>
                    <Ionicons name="remove" size={15} color={ink.inkPrimary} />
                  </Pressable>
                  <TextInput
                    style={styles.timeNumInput}
                    value={remMinuteText}
                    keyboardType="number-pad"
                    maxLength={2}
                    onChangeText={(txt) => setRemMinuteText(txt.replace(/\D+/g, ""))}
                    onBlur={() =>
                      setRemMinuteText(String(parseClampedTimeInt(remMinuteText, 59)).padStart(2, "0"))
                    }
                  />
                  <Pressable style={styles.timeStepBtn} onPress={() => stepReminderTime("minute", 5)}>
                    <Ionicons name="add" size={15} color={ink.inkPrimary} />
                  </Pressable>
                </View>
              </View>

              {/* Repeat Interval */}
              <Text style={styles.remSectionMiniLabel}>{tr("ทำซ้ำ", "Repeat")}</Text>
              <View style={styles.reminderGrid}>
                {(
                  [
                    { label: tr("ครั้งเดียว", "Once"), days: null },
                    { label: tr("ทุกวัน", "Every day"), days: 1 },
                    { label: tr("ทุก 3 วัน", "Every 3 days"), days: 3 },
                    { label: tr("ทุก 7 วัน", "Every 7 days"), days: 7 },
                  ] as const
                ).map((opt) => {
                  const active = remRepeatDays === opt.days;
                  return (
                    <Pressable
                      key={opt.label}
                      style={[
                        styles.remOptionChip,
                        active && { backgroundColor: theme.soft, borderColor: theme.accent },
                      ]}
                      onPress={() => setRemRepeatDays(opt.days)}
                    >
                      <Text
                        style={[
                          styles.remOptionText,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {/* Action Row: Delete + Save Custom */}
              <View style={styles.remActionsRow}>
                <Pressable
                  style={styles.remDeleteBtn}
                  disabled={busy === "rem"}
                  onPress={() => void handleClearReminder()}
                >
                  <Text style={styles.remDeleteBtnText}>{tr("ลบเตือน", "Delete")}</Text>
                </Pressable>
                <Pressable
                  style={[styles.remSaveBtn, { backgroundColor: theme.accent }, busy === "rem" && { opacity: 0.7 }]}
                  disabled={busy === "rem"}
                  onPress={() => void handleSaveCustomReminder()}
                >
                  <Text style={styles.remSaveBtnText}>
                    {busy === "rem" ? tr("กำลังบันทึก...", "Saving...") : tr("ตั้งเตือน", "Set reminder")}
                  </Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Fullscreen Media Lightbox */}
      <Modal
        visible={lightboxOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setLightboxOpen(false)}
      >
        <View style={styles.lightboxBackdrop}>
          <View style={styles.lightboxTopBar}>
            <Text style={styles.lightboxCounter}>
              {totalSlides > 1 ? `${activeSlideIndex + 1} / ${totalSlides}` : "1 / 1"}
            </Text>
            <Pressable style={styles.lightboxCloseBtn} onPress={() => setLightboxOpen(false)}>
              <View style={styles.inlineIconRow}>
                <Ionicons name="close" size={15} color="#FFFFFF" />
                <Text style={styles.lightboxCloseText}>{tr("ปิด", "Close")}</Text>
              </View>
            </Pressable>
          </View>

          <View style={styles.lightboxStage}>
            {activeSlideUri && !failedSlideUris[activeSlideUri] ? (
              <>
                <Image
                  key={activeSlideUri}
                  source={{ uri: activeSlideUri }}
                  style={styles.lightboxImage}
                  resizeMode="contain"
                  onLoadStart={() => {
                    if (!loadedSlideUrisRef.current.has(activeSlideUri)) {
                      setSlideLoadingLightbox(true);
                    }
                  }}
                  onLoad={() => {
                    loadedSlideUrisRef.current.add(activeSlideUri);
                    setSlideLoadingLightbox(false);
                  }}
                  onLoadEnd={() => {
                    setSlideLoadingLightbox(false);
                  }}
                  onError={() => handleSlideImageError(activeSlideUri)}
                />
                {slideLoadingLightbox ? (
                  <View style={styles.slideLoadingOverlay}>
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  </View>
                ) : null}
              </>
            ) : activeSlideUri ? (
              <View style={styles.slideFallbackBox}>
                <Ionicons name="image-outline" size={32} color="#CBD5E1" />
                <Text style={[styles.slideFallbackText, { color: "#E2E8F0" }]}>
                  {tr("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image")}
                </Text>
                <Pressable
                  style={[styles.slideFallbackBtn, { backgroundColor: theme.accent }]}
                  onPress={() => openExternalUrlSafe(item.url)}
                >
                  <Text style={styles.slideFallbackBtnText}>
                    {tr("เปิดดูในโพสต์ต้นฉบับ", "Open in original post")}
                  </Text>
                  <Ionicons name="open-outline" size={13} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : null}
            {totalSlides > 1 ? (
              <>
                <Pressable
                  style={[styles.carouselArrow, styles.carouselArrowLeft]}
                  onPress={() => setCarouselIdx((prev) => (prev - 1 + totalSlides) % totalSlides)}
                >
                  <Ionicons name="chevron-back" size={18} color="#FFFFFF" />
                </Pressable>
                <Pressable
                  style={[styles.carouselArrow, styles.carouselArrowRight]}
                  onPress={() => setCarouselIdx((prev) => (prev + 1) % totalSlides)}
                >
                  <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
                </Pressable>
              </>
            ) : null}
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const createStyles = (ink: AppInkPalette, _theme: AppTheme, isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: ink.bgApp,
    },
    centerBox: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: ink.bgApp,
    },
    emptyTitle: {
      fontSize: 16,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    topbar: {
      height: 54,
      paddingHorizontal: 10,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: ink.bgApp,
    },
    topbarIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
    },
    topTitles: {
      flex: 1,
      minWidth: 0,
    },
    topHeading: {
      fontSize: 19,
      fontWeight: "700",
      color: ink.inkPrimary,
      lineHeight: 23,
    },
    topSub: {
      fontSize: 12,
      color: ink.inkSecondary,
    },
    topRightActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 2,
    },
    cherryTopIcon: {
      width: 22,
      height: 22,
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      flexGrow: 1,
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 24,
    },
    scrollInner: {
      flexGrow: 1,
      gap: 14,
    },
    edgeHintBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 999,
    },
    edgeHintDisabled: {
      opacity: 0.45,
    },
    edgeHintText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: ink.inkSecondary,
    },
    edgeHintTextDisabled: {
      color: ink.inkSubtle,
    },
    mediaContainer: {
      width: "100%",
      maxWidth: "100%",
      maxHeight: 390,
      alignSelf: "center",
      borderRadius: 15,
      backgroundColor: "#0F172A",
      position: "relative",
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    mediaFill: {
      width: "100%",
      height: "100%",
    },
    slideLoadingOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(15, 23, 42, 0.14)",
    },
    slideFallbackBox: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      gap: 10,
    },
    slideFallbackText: {
      fontSize: 13,
      fontWeight: "600",
      color: ink.inkSecondary,
      textAlign: "center",
    },
    slideFallbackBtn: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    slideFallbackBtnText: {
      color: "#FFFFFF",
      fontSize: 12,
      fontWeight: "700",
    },
    videoFallbackPoster: {
      width: "100%",
      height: "100%",
      backgroundColor: "#20283E",
    },
    playBtnCircle: {
      position: "absolute",
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: "rgba(255, 255, 255, 0.94)",
      alignItems: "center",
      justifyContent: "center",
      shadowColor: "#000000",
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.25,
      shadowRadius: 12,
      elevation: 6,
    },
    mediaBadge: {
      position: "absolute",
      top: 10,
      left: 10,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
    },
    mediaBadgeText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "700",
    },
    zoomBtn: {
      position: "absolute",
      top: 10,
      right: 10,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    zoomBtnText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "700",
    },
    externalPlayerBtn: {
      position: "absolute",
      top: 10,
      left: 10,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
    },
    webViewContainer: {
      width: "100%",
      height: "100%",
      flex: 1,
      alignSelf: "stretch",
      backgroundColor: "#000000",
    },
    webViewSurface: {
      backgroundColor: "#000000",
    },
    webViewLoadingOverlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(15, 23, 42, 0.35)",
    },
    webViewErrorOverlay: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(15, 23, 42, 0.92)",
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
      gap: 10,
    },
    webViewErrorText: {
      color: "#F8FAFC",
      fontSize: 13,
      fontWeight: "600",
      textAlign: "center",
    },
    webViewErrorBtnRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "center",
      gap: 8,
    },
    webViewFallbackBtn: {
      backgroundColor: "#FFFFFF",
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    webViewFallbackBtnText: {
      color: "#0F172A",
      fontSize: 12,
      fontWeight: "700",
    },
    webViewFallbackBtnSecondary: {
      backgroundColor: "rgba(255, 255, 255, 0.16)",
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    webViewFallbackBtnSecondaryText: {
      color: "#FFFFFF",
      fontSize: 12,
      fontWeight: "700",
    },
    carouselArrow: {
      position: "absolute",
      top: "44%",
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: "rgba(17, 24, 39, 0.72)",
      alignItems: "center",
      justifyContent: "center",
    },
    carouselArrowLeft: { left: 10 },
    carouselArrowRight: { right: 10 },
    moreInPostBtn: {
      position: "absolute",
      bottom: 28,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
    },
    moreInPostText: {
      color: "#FFFFFF",
      fontSize: 11,
      fontWeight: "700",
    },
    dotsRow: {
      position: "absolute",
      bottom: 10,
      flexDirection: "row",
      gap: 6,
      alignItems: "center",
    },
    dot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      backgroundColor: "rgba(255,255,255,0.45)",
    },
    dotActive: {
      width: 18,
      backgroundColor: "#FFFFFF",
    },
    privateBox: {
      backgroundColor: ink.dangerBg,
      borderRadius: 15,
      padding: 16,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      gap: 6,
    },
    privateTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.dangerText,
    },
    privateSub: {
      fontSize: 13,
      color: ink.inkSecondary,
      lineHeight: 19,
    },
    privateSheetBtn: {
      alignSelf: "flex-start",
      marginTop: 6,
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    privateSheetBtnText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "700",
    },
    noPreviewBox: {
      backgroundColor: ink.lavenderTag,
      borderRadius: 15,
      paddingVertical: 24,
      paddingHorizontal: 16,
      minHeight: 140,
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    noPreviewHandlePill: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      maxWidth: "100%",
    },
    noPreviewHandleText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.aiInk,
    },
    noPreviewTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkPrimary,
      textAlign: "center",
    },
    noPreviewSub: {
      fontSize: 13,
      color: ink.inkSecondary,
      textAlign: "center",
      lineHeight: 19,
    },
    previewModeRow: {
      flexDirection: "row",
      alignItems: "center",
    },
    previewModePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
    },
    previewModePillText: {
      fontSize: 12,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
    postInfoBlock: {
      gap: 4,
    },
    postTitleWrap: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 6,
    },
    postTitleRow: {
      flex: 1,
      flexDirection: "row",
      alignItems: "flex-start",
      justifyContent: "space-between",
      gap: 8,
    },
    titleEditIconBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 1,
    },
    postTitleLink: {
      flex: 1,
      fontSize: 19,
      fontWeight: "700",
      color: ink.inkStrong,
      lineHeight: 26,
      textDecorationLine: "underline",
    },
    postMeta: {
      fontSize: 12.5,
      color: ink.inkSecondary,
    },
    reminderPill: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      borderRadius: 999,
      paddingHorizontal: 13,
      paddingVertical: 7,
    },
    reminderPillText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    statusBlock: {
      gap: 10,
    },
    rowBetween: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      gap: 8,
    },
    secLabel: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    statusTogglePill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
    },
    statusToggleSeen: {
      backgroundColor: ink.successBg,
      borderColor: isDark ? "#22543D" : "#A7F3D0",
    },
    statusToggleText: {
      fontSize: 13,
      fontWeight: "700",
    },
    tagsWrap: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    tagPill: {
      backgroundColor: ink.lavenderTag,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
    },
    tagPillText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    addTagBtn: {
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
    },
    addTagBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    noteBlock: {
      gap: 8,
    },
    editPillBtn: {
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      paddingHorizontal: 14,
      paddingVertical: 5,
      borderRadius: 999,
    },
    editPillBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    noteReadBox: {
      minHeight: 72,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      padding: 13,
    },
    noteReadText: {
      fontSize: 14,
      color: ink.inkStrong,
      lineHeight: 20,
    },
    notePlaceholderText: {
      fontSize: 14,
      color: ink.inkSecondary,
    },
    descBlock: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      padding: 14,
      gap: 6,
    },
    descText: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      lineHeight: 20,
    },
    descToggleBtn: {
      alignSelf: "flex-start",
      paddingTop: 2,
    },
    descToggleText: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    aiCard: {
      backgroundColor: ink.lavenderBg,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      padding: 14,
      gap: 8,
    },
    inlineIconRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    aiCardTitle: {
      fontSize: 14.5,
      fontWeight: "800",
      color: ink.aiInk,
    },
    aiRerunPill: {
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
    },
    aiRerunPillText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.aiInk,
    },
    aiCardBody: {
      fontSize: 13.5,
      color: ink.inkPrimary,
      lineHeight: 21,
    },
    aiTriggerBtn: {
      height: 48,
      borderRadius: 16,
      backgroundColor: ink.lavenderBg,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    aiTriggerText: {
      fontSize: 14.5,
      fontWeight: "700",
      color: ink.aiInk,
    },
    stickyCtaBar: {
      backgroundColor: ink.bgApp,
      borderTopWidth: 1,
      borderTopColor: ink.borderLight,
      paddingHorizontal: 16,
      paddingTop: 10,
    },
    stickyOpenBtn: {
      height: 50,
      borderRadius: 25,
      alignItems: "center",
      justifyContent: "center",
    },
    stickyOpenBtnText: {
      color: "#FFFFFF",
      fontSize: 15.5,
      fontWeight: "700",
    },
    dialogBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.45)",
      justifyContent: "center",
      padding: 20,
    },
    dialogCard: {
      backgroundColor: ink.bgElevated,
      borderRadius: 20,
      borderWidth: isDark ? 1 : 0,
      borderColor: ink.borderCard,
      padding: 20,
      gap: 12,
      maxHeight: "86%",
    },
    dialogTitle: {
      fontSize: 17,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    dialogTextArea: {
      minHeight: 96,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      padding: 12,
      fontSize: 14.5,
      color: ink.inkStrong,
      textAlignVertical: "top",
    },
    dialogInput: {
      height: 46,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      paddingHorizontal: 12,
      fontSize: 14.5,
      color: ink.inkStrong,
    },
    quickTagsRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
    },
    quickTagChip: {
      backgroundColor: ink.lavenderTag,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 999,
    },
    quickTagChipText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    dialogActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 10,
      marginTop: 4,
    },
    dialogOutlineBtn: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
    },
    dialogOutlineBtnText: {
      color: ink.inkStrong,
      fontWeight: "600",
    },
    dialogRedBtn: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 999,
    },
    dialogRedBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
    },
    aiNoticeBox: {
      backgroundColor: ink.lavenderBg,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      borderRadius: 12,
      padding: 12,
    },
    aiNoticeText: {
      fontSize: 13.5,
      color: ink.inkPrimary,
      lineHeight: 20,
    },
    sheetBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.43)",
      justifyContent: "flex-end",
    },
    sheetBackdropTap: {
      flex: 1,
    },
    sheetCard: {
      backgroundColor: ink.bgElevated,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      gap: 12,
    },
    remSheetMax: {
      maxHeight: "88%",
    },
    sheetDragBar: {
      alignSelf: "center",
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: ink.borderInput,
      marginBottom: 4,
    },
    remSectionMiniLabel: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkSecondary,
      marginTop: 8,
      marginBottom: 6,
    },
    reminderGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      paddingBottom: 4,
    },
    remOptionChip: {
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      paddingHorizontal: 13,
      paddingVertical: 8,
      borderRadius: 999,
    },
    remOptionText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    calMonthRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginTop: 8,
      marginBottom: 8,
    },
    calNavBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: ink.bgMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    calMonthLabel: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    calGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      marginBottom: 6,
    },
    calDowCell: {
      width: "14.285%",
      height: 28,
      alignItems: "center",
      justifyContent: "center",
    },
    calDowText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: ink.inkSecondary,
    },
    calDayCell: {
      width: "14.285%",
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      marginVertical: 1,
    },
    calDayText: {
      fontSize: 13.5,
      fontWeight: "500",
      color: ink.inkPrimary,
    },
    timePresetRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
      marginBottom: 8,
    },
    timeStepperRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 4,
    },
    timeBoxGroup: {
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      padding: 4,
      gap: 6,
    },
    timeStepBtn: {
      width: 30,
      height: 30,
      borderRadius: 8,
      backgroundColor: ink.bgCard,
      alignItems: "center",
      justifyContent: "center",
    },
    timeNumInput: {
      width: 38,
      height: 32,
      textAlign: "center",
      fontSize: 16,
      fontWeight: "700",
      color: ink.inkPrimary,
      paddingVertical: 0,
    },
    timeColon: {
      fontSize: 20,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    remActionsRow: {
      flexDirection: "row",
      gap: 10,
      marginTop: 14,
    },
    remDeleteBtn: {
      flex: 1,
      height: 46,
      borderRadius: 23,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      backgroundColor: ink.dangerBg,
      alignItems: "center",
      justifyContent: "center",
    },
    remDeleteBtnText: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.dangerText,
    },
    remSaveBtn: {
      flex: 1.4,
      height: 46,
      borderRadius: 23,
      alignItems: "center",
      justifyContent: "center",
    },
    remSaveBtnText: {
      fontSize: 14.5,
      fontWeight: "700",
      color: "#FFFFFF",
    },
    lightboxBackdrop: {
      flex: 1,
      backgroundColor: "rgba(12, 10, 9, 0.95)",
      justifyContent: "space-between",
      paddingVertical: 48,
    },
    lightboxTopBar: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: 20,
    },
    lightboxCounter: {
      color: "#FAFAF9",
      fontSize: 14,
      fontWeight: "700",
    },
    lightboxCloseBtn: {
      backgroundColor: "rgba(255,255,255,0.16)",
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 999,
    },
    lightboxCloseText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "700",
    },
    lightboxStage: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      position: "relative",
    },
    lightboxImage: {
      width: "100%",
      height: "100%",
    },
    engagementBlock: {
      position: "relative",
      overflow: "hidden",
      marginTop: 14,
      padding: 14,
      borderRadius: 16,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    engagementInner: {
      gap: 12,
    },
    engagementInnerLoading: {
      opacity: 0.45,
    },
    engagementLoadingOverlay: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 16,
      backgroundColor: isDark ? "rgba(15, 23, 42, 0.56)" : "rgba(148, 163, 184, 0.28)",
      alignItems: "center",
      justifyContent: "center",
      padding: 16,
      zIndex: 6,
    },
    engagementLoadingPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    engagementLoadingText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkPrimary,
    },
    engagementErrorBanner: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: ink.dangerBg,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
    },
    engagementErrorText: {
      flex: 1,
      fontSize: 12,
      color: ink.dangerText,
    },
    engagementRetryBtn: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.dangerText,
    },
    engagementRetryBtnText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: ink.dangerText,
    },
    engagementTitle: {
      fontSize: 14.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    engagementCountBadge: {
      minWidth: 22,
      height: 20,
      paddingHorizontal: 7,
      borderRadius: 999,
      backgroundColor: ink.bgChip,
      alignItems: "center",
      justifyContent: "center",
    },
    engagementCountText: {
      fontSize: 11.5,
      fontWeight: "700",
      color: ink.inkSecondary,
    },
    viewerBadgePill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
    },
    viewerBadgeText: {
      fontSize: 11,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
    reactionBar: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 8,
    },
    reactionPill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      minHeight: 36,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    reactionSuggestion: {
      opacity: 0.78,
    },
    reactionEmoji: {
      fontSize: 16,
    },
    reactionCount: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    reactionAddBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      borderWidth: 1,
      borderStyle: "dashed",
      borderColor: ink.borderInput,
      backgroundColor: ink.bgCard,
      alignItems: "center",
      justifyContent: "center",
    },
    engagementHint: {
      fontSize: 12.5,
      color: ink.inkSecondary,
    },
    commentListWrap: {
      gap: 10,
    },
    commentRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 9,
    },
    commentAvatar: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    commentAvatarText: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    commentBubble: {
      flex: 1,
      minWidth: 0,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      gap: 4,
    },
    commentHeadRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    commentAuthor: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
      flexShrink: 1,
    },
    commentTime: {
      fontSize: 11,
      color: ink.inkSecondary,
      flex: 1,
    },
    commentActions: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    commentIconBtn: {
      width: 28,
      height: 28,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    commentBody: {
      fontSize: 13.5,
      lineHeight: 19,
      color: ink.inkPrimary,
    },
    commentComposerRow: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 8,
    },
    commentComposerInput: {
      flex: 1,
      minHeight: 44,
      maxHeight: 110,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderInput,
      backgroundColor: ink.bgInput,
      color: ink.inkPrimary,
      fontSize: 13.5,
    },
    commentSendBtn: {
      minWidth: 56,
      height: 44,
      paddingHorizontal: 14,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    commentSendBtnText: {
      color: "#FFFFFF",
      fontSize: 13.5,
      fontWeight: "700",
    },
    commentReadonlyBanner: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      alignItems: "center",
    },
    commentReadonlyText: {
      fontSize: 12,
      color: ink.inkSecondary,
      textAlign: "center",
    },
    closeRoundBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    emojiTabRow: {
      gap: 8,
      paddingVertical: 10,
    },
    emojiTabPill: {
      height: 36,
      paddingHorizontal: 13,
      borderRadius: 18,
      backgroundColor: ink.bgChip,
      borderWidth: 1,
      borderColor: "transparent",
      alignItems: "center",
      justifyContent: "center",
    },
    emojiTabText: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
    emojiGrid: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 6,
      paddingVertical: 6,
    },
    emojiGridBtn: {
      width: 44,
      height: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: "transparent",
      alignItems: "center",
      justifyContent: "center",
    },
    emojiGridChar: {
      fontSize: 22,
    },
    emojiCustomRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginTop: 10,
    },
    emojiCustomInput: {
      flex: 1,
      height: 44,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: ink.borderInput,
      backgroundColor: ink.bgInput,
      color: ink.inkPrimary,
      fontSize: 14,
    },
    emojiCustomSubmitBtn: {
      minWidth: 64,
      height: 44,
      paddingHorizontal: 14,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
    },
    emojiCustomSubmitText: {
      color: "#FFFFFF",
      fontSize: 13.5,
      fontWeight: "700",
    },
  });
