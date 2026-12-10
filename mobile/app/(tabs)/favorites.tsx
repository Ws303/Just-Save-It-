import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { subscribeWorkspaceRealtime } from "../../src/realtimeWorkspace";
import {
  fetchLocalSyncReminders,
  fetchWorkspace,
  patchLinkItem,
  type LocalSyncOccurrence,
} from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { setDetailNavContext } from "../../src/detailNavContext";
import { formatCardDisplayTitle, formatMobilePlatformLabel } from "../../src/itemHelpers";
import { useAppColors } from "../../src/useAppColors";
import { useI18n } from "../../src/useI18n";
import {
  planIosLocalNotifications,
  type ReminderInput,
} from "../../src/notifications";
import {
  getAuthGeneration,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadSession,
  type MobileLinkItem,
  type MobileReminderItem,
} from "../../src/storage";

export default function FavoritesScreen() {
  const router = useRouter();
  const { ink, theme, isDark } = useAppColors();
  const { lang, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);
  const initialCache = getMemoryCachedWorkspace();
  const [favorites, setFavorites] = useState<MobileLinkItem[]>(() =>
    (initialCache?.items || []).filter((it) => Boolean(it.is_favorite)),
  );
  const [reminders, setReminders] = useState<MobileReminderItem[]>(() => initialCache?.reminders || []);
  const [serverOccurrences, setServerOccurrences] = useState<LocalSyncOccurrence[] | null>(null);
  const [loading, setLoading] = useState<boolean>(() => !(initialCache?.items?.length || initialCache?.reminders?.length));
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState<"fav" | "rem">("fav");

  const loadData = useCallback(async () => {
    const startGen = getAuthGeneration();
    const sess = await loadSession();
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
    if (cached.items.length > 0 || cached.reminders.length > 0) {
      setFavorites((prev) => (prev.length ? prev : cached.items.filter((it) => Boolean(it.is_favorite))));
      setReminders((prev) => (prev.length ? prev : cached.reminders));
      setLoading(false);
    }
    const [ws, syncRes] = await Promise.all([
      fetchWorkspace(),
      fetchLocalSyncReminders().catch(() => ({ ok: false as const, status: 0, data: null })),
    ]);
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setFavorites(ws.items.filter((it) => Boolean(it.is_favorite)));
    setReminders(ws.reminders);
    if (syncRes.ok && syncRes.data && !syncRes.data.ios_remote_push_active && Array.isArray(syncRes.data.notifications)) {
      setServerOccurrences(syncRes.data.notifications);
    } else {
      setServerOccurrences(null);
    }
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let cleanupSocket: (() => void) | null = null;
      const startGen = getAuthGeneration();
      void loadData();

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
                  void loadData();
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
          void loadData();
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
    }, [loadData]),
  );

  async function removeFavorite(item: MobileLinkItem) {
    const startGen = getAuthGeneration();
    setFavorites((prev) => prev.filter((it) => it.id !== item.id));
    const res = await patchLinkItem(item.id, { is_favorite: false });
    if (getAuthGeneration() !== startGen) return;
    if (!res.ok) {
      setFavorites((prev) => (prev.some((it) => it.id === item.id) ? prev : [item, ...prev]));
    }
  }

  const plannedNotifications = planIosLocalNotifications(
    (serverOccurrences ?? reminders) as ReminderInput[],
    Date.now(),
    64,
  );

  return (
    <View style={styles.root}>
      <View style={styles.segmentWrap}>
        <Pressable
          style={[styles.segBtn, tab === "fav" && styles.segBtnActive]}
          onPress={() => setTab("fav")}
        >
          <View style={styles.inlineRow}>
            <Ionicons
              name={tab === "fav" ? "heart" : "heart-outline"}
              size={14}
              color={tab === "fav" ? "#FFFFFF" : theme.accent}
            />
            <Text style={[styles.segText, tab === "fav" && styles.segTextActive]}>
              {tr("ชื่นชอบ", "Favorites")} ({favorites.length})
            </Text>
          </View>
        </Pressable>
        <Pressable
          style={[styles.segBtn, tab === "rem" && styles.segBtnActive]}
          onPress={() => setTab("rem")}
        >
          <View style={styles.inlineRow}>
            <Ionicons
              name="notifications-outline"
              size={14}
              color={tab === "rem" ? "#FFFFFF" : ink.inkSecondary}
            />
            <Text style={[styles.segText, tab === "rem" && styles.segTextActive]}>
              {tr("เตือนความจำ", "Reminders")} ({plannedNotifications.length}/64)
            </Text>
          </View>
        </Pressable>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      ) : tab === "fav" ? (
        <FlatList
          data={favorites}
          keyExtractor={(it) => it.id}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={theme.accent}
              onRefresh={() => {
                setRefreshing(true);
                void loadData();
              }}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{tr("ยังไม่มีรายการโปรด", "No favorites yet")}</Text>
              <Text style={styles.emptySub}>{tr("กดรูปเชอร์รี่บนการ์ดลิงก์เพื่อบันทึกไว้ที่นี่", "Tap the cherry icon on any link card to save it here.")}</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.card}
              onPress={() => {
                setDetailNavContext({
                  ids: favorites.map((it) => it.id),
                  label: tr("ชื่นชอบ", "Favorites"),
                  authGeneration: getAuthGeneration(),
                });
                router.push(`/item/${encodeURIComponent(item.id)}`);
              }}
            >
              <View style={styles.cardTop}>
                <Text style={styles.platform}>{formatMobilePlatformLabel(item)}</Text>
                <Pressable hitSlop={12} onPress={() => void removeFavorite(item)}>
                  <Ionicons name="heart" size={18} color={theme.accent} />
                </Pressable>
              </View>
              <Text style={styles.cardTitle} numberOfLines={2}>
                {formatCardDisplayTitle(item) || item.url}
              </Text>
              <Text style={styles.cardUrl} numberOfLines={1}>
                {item.url}
              </Text>
            </Pressable>
          )}
        />
      ) : (
        <FlatList
          data={plannedNotifications}
          keyExtractor={(r) => `${r.reminderId}-${r.triggerAtMs}`}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={theme.accent}
              onRefresh={() => {
                setRefreshing(true);
                void loadData();
              }}
            />
          }
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{tr("ไม่มีเตือนความจำที่กำลังรอ", "No upcoming reminders")}</Text>
              <Text style={styles.emptySub}>{tr("ตั้งเวลาเตือนจากหน้ารายละเอียดลิงก์ได้ทุกเมื่อ (รองรับ iOS Local Sync สูงสุด 64 รายการ)", "Set a reminder from any link detail screen (up to 64 iOS Local Sync reminders).")}</Text>
            </View>
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.card}
              onPress={() => {
                if (item.itemId) {
                  const remItemIds = Array.from(
                    new Set(
                      plannedNotifications.map((r) => String(r.itemId || "").trim()).filter(Boolean),
                    ),
                  );
                  setDetailNavContext({
                    ids: remItemIds,
                    label: tr("เตือนความจำ", "Reminders"),
                    authGeneration: getAuthGeneration(),
                  });
                  router.push(`/item/${encodeURIComponent(item.itemId)}`);
                }
              }}
            >
              <View style={[styles.inlineRow, { marginBottom: 4 }]}>
                <Ionicons name="time-outline" size={13} color={theme.accentText} />
                <Text style={[styles.remTime, { marginBottom: 0 }]}>
                  {new Date(item.triggerAtMs).toLocaleString(lang === "en" ? "en-GB" : "th-TH", {
                    dateStyle: "short",
                    timeStyle: "short",
                    hour12: false,
                  })}
                </Text>
              </View>
              <Text style={styles.cardTitle} numberOfLines={2}>
                {item.title}
              </Text>
              {item.url ? (
                <Text style={styles.cardUrl} numberOfLines={1}>
                  {item.url}
                </Text>
              ) : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const createStyles = (ink: AppInkPalette, theme: AppTheme, _isDark: boolean) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: ink.bgApp },
    segmentWrap: {
      flexDirection: "row",
      margin: 14,
      backgroundColor: ink.bgMuted,
      borderRadius: 14,
      padding: 4,
    },
    segBtn: { flex: 1, paddingVertical: 10, borderRadius: 11, alignItems: "center" },
    segBtnActive: { backgroundColor: theme.accent },
    segText: { fontSize: 13, fontWeight: "700", color: ink.inkSecondary },
    segTextActive: { color: "#FFFFFF" },
    centerBox: { flex: 1, alignItems: "center", justifyContent: "center" },
    listContent: { paddingHorizontal: 14, paddingBottom: 24, gap: 10 },
    emptyBox: { padding: 36, alignItems: "center" },
    emptyTitle: { fontSize: 16, fontWeight: "700", color: ink.inkPrimary },
    emptySub: { fontSize: 13, color: ink.inkSecondary, textAlign: "center", marginTop: 6 },
    card: {
      backgroundColor: ink.bgCard,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: ink.borderCard,
    },
    cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
    platform: {
      fontSize: 11,
      fontWeight: "700",
      color: theme.accentText,
      backgroundColor: theme.soft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      textTransform: "uppercase",
    },
    star: { fontSize: 18 },
    inlineRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 },
    remTime: { fontSize: 12, fontWeight: "700", color: theme.accentText, marginBottom: 4 },
    cardTitle: { fontSize: 15, fontWeight: "700", color: ink.inkStrong },
    cardUrl: { fontSize: 12, color: ink.inkSecondary, marginTop: 4 },
  });
