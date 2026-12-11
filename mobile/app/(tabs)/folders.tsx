import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  FlatList,
  Image,
  KeyboardAvoidingView,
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
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useRouter } from "expo-router";
import { runGuardedBusyAction } from "../../src/actionGuards";
import { subscribeWorkspaceRealtime } from "../../src/realtimeWorkspace";
import {
  createFolder,
  deleteFolder,
  fetchWorkspace,
  resolveFolderCoverUrl,
  updateFolder,
  uploadFolderCover,
} from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { useI18n } from "../../src/useI18n";
import { isOwnedWatchLaterFolder, resolveMobileThumbUrl } from "../../src/itemHelpers";
import {
  getAuthGeneration,
  getMemoryCachedWorkspace,
  loadCachedWorkspace,
  loadSession,
  type MobileFolderItem,
  type MobileLinkItem,
} from "../../src/storage";

interface FolderCardRow {
  id: string;
  name: string;
  count: number;
  cover: string;
  collageThumbs: string[];
  customCoverUrl: string | null;
  isVirtual: boolean;
  isShared: boolean;
}

export default function FoldersScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const initialCache = getMemoryCachedWorkspace();

  const { ink, theme, isDark } = useAppColors();
  const { t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [folders, setFolders] = useState<MobileFolderItem[]>(() => initialCache?.folders || []);
  const [items, setItems] = useState<MobileLinkItem[]>(() => initialCache?.items || []);
  const [loading, setLoading] = useState<boolean>(
    () => !(initialCache?.folders?.length || initialCache?.items?.length),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  const [coverDraft, setCoverDraft] = useState<string | null>(null);
  const [hasExistingCustomCover, setHasExistingCustomCover] = useState(false);
  const [resetCover, setResetCover] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const actionSeqRef = useRef(0);
  const coverSeqRef = useRef(0);
  const modalSessionRef = useRef(0);

  useEffect(() => {
  }, []);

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
    if (cached.folders.length > 0 || cached.items.length > 0) {
      setFolders((prev) => (prev.length ? prev : cached.folders));
      setItems((prev) => (prev.length ? prev : cached.items));
      setLoading(false);
    }
    const ws = await fetchWorkspace();
    if (getAuthGeneration() !== startGen) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    setFolders(ws.folders);
    setItems(ws.items);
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

  function openCreateModal() {
    modalSessionRef.current += 1;
    setEditingFolderId(null);
    setNewName("");
    setCoverDraft(null);
    setHasExistingCustomCover(false);
    setResetCover(false);
    setCoverUploading(false);
    setModalOpen(true);
  }

  function openEditModal(card: FolderCardRow) {
    if (card.isVirtual || card.isShared) return;
    modalSessionRef.current += 1;
    setEditingFolderId(card.id);
    setNewName(card.name);
    setCoverDraft(resolveFolderCoverUrl(card.customCoverUrl) || null);
    setHasExistingCustomCover(Boolean(card.customCoverUrl));
    setResetCover(false);
    setCoverUploading(false);
    setModalOpen(true);
  }

  function closeModal() {
    modalSessionRef.current += 1;
    setModalOpen(false);
    setEditingFolderId(null);
    setCoverUploading(false);
  }

  async function handlePickCover() {
    if (coverUploading || saving) return;
    const startGen = getAuthGeneration();
    const modalSess = modalSessionRef.current;
    const uploadSeq = (coverSeqRef.current += 1);
    const isStaleUpload = () =>
      getAuthGeneration() !== startGen ||
      modalSessionRef.current !== modalSess ||
      coverSeqRef.current !== uploadSeq;

    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [16, 10],
        quality: 0.85,
        base64: true,
      });
      if (isStaleUpload() || result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (!asset.base64) {
        Alert.alert(tr("อ่านไฟล์รูปไม่สำเร็จ", "Failed to read image file"), tr("กรุณาเลือกรูปภาพใหม่อีกครั้ง", "Please select an image again"));
        return;
      }
      const mime = asset.mimeType && asset.mimeType.startsWith("image/") ? asset.mimeType : "image/jpeg";
      const dataUri = `data:${mime};base64,${asset.base64}`;
      setCoverUploading(true);
      const res = await uploadFolderCover(dataUri, asset.fileName || "cover.jpg");
      if (isStaleUpload()) return;
      setCoverUploading(false);
      if (!res.ok || !res.data?.cover_url) {
        Alert.alert(tr("อัปโหลดภาพปกไม่สำเร็จ", "Failed to upload cover"), res.error || tr("กรุณาลองใหม่", "Please try again"));
        return;
      }
      setCoverDraft(res.data.cover_url);
      setResetCover(false);
    } catch {
      if (isStaleUpload()) return;
      setCoverUploading(false);
      Alert.alert(
        tr("ไม่สามารถเปิดคลังรูปภาพได้", "Unable to open photo library"),
        tr("กรุณาตรวจสอบสิทธิ์การเข้าถึงรูปภาพในเครื่อง", "Please check photo library permissions"),
      );
    }
  }

  function handleDeleteEditingFolder() {
    const targetEditId = editingFolderId;
    if (!targetEditId || saving) return;
    const modalGen = getAuthGeneration();
    Alert.alert(
      tr("ลบโฟลเดอร์นี้?", "Delete this folder?"),
      tr("ลิงก์ภายในโฟลเดอร์จะยังคงอยู่ในคลังของคุณ (ย้ายเป็นยังไม่จัดหมวด)", "Links inside will remain in your library (moved to Uncategorized)."),
      [
        { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
        {
          text: tr("ลบโฟลเดอร์", "Delete folder"),
        style: "destructive",
        onPress: () => {
          if (getAuthGeneration() !== modalGen) return;
          void runGuardedBusyAction(actionSeqRef, setSaving, async (isStale) => {
            const res = await deleteFolder(targetEditId);
            if (isStale()) return;
            if (!res.ok) {
              Alert.alert(tr("ลบโฟลเดอร์ไม่สำเร็จ", "Failed to delete folder"), res.error || tr("กรุณาลองใหม่", "Please try again"));
              return;
            }
            closeModal();
            void loadData();
          });
        },
      },
    ]);
  }

  function handleResetCover() {
    setCoverDraft(null);
    setResetCover(true);
  }

  async function handleSaveFolder() {
    if (!newName.trim()) {
      Alert.alert(tr("กรุณาระบุชื่อโฟลเดอร์", "Please enter a folder name"));
      return;
    }
    if (coverUploading) {
      Alert.alert(tr("กำลังอัปโหลดภาพปก", "Uploading cover image"), tr("กรุณารอสักครู่", "Please wait"));
      return;
    }
    const targetEditId = editingFolderId;
    await runGuardedBusyAction(actionSeqRef, setSaving, async (isStale) => {
      const res = targetEditId
        ? await updateFolder(targetEditId, {
            name: newName,
            ...(coverDraft ? { cover_url: coverDraft } : resetCover ? { cover_url: null } : {}),
          })
        : await createFolder(newName, "", coverDraft ? coverDraft : undefined);
      if (isStale()) return;
      if (!res.ok) {
        Alert.alert(
          targetEditId ? tr("แก้ไขโฟลเดอร์ไม่สำเร็จ", "Failed to update folder") : tr("สร้างโฟลเดอร์ไม่สำเร็จ", "Failed to create folder"),
          res.error || tr("กรุณาลองใหม่", "Please try again"),
        );
        return;
      }
      setNewName("");
      setCoverDraft(null);
      setHasExistingCustomCover(false);
      setResetCover(false);
      setEditingFolderId(null);
      setModalOpen(false);
      void loadData();
    });
  }

  const cards = useMemo<FolderCardRow[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const uncatFolder = folders.find((f) => isOwnedWatchLaterFolder(f));
    const regularFolders = folders.filter((f) => !uncatFolder || f.id !== uncatFolder.id);
    const unfolderedItems = items.filter((it) =>
      uncatFolder ? !it.folder_id || it.folder_id === uncatFolder.id : !it.folder_id,
    );
    const unfolderedThumbs = unfolderedItems
      .map((it) => resolveMobileThumbUrl(it))
      .filter(Boolean)
      .slice(0, 4);
    const watchLaterCover = uncatFolder ? resolveFolderCoverUrl(uncatFolder.cover_url) : "";

    const allCards: FolderCardRow[] = [
      {
        id: uncatFolder ? uncatFolder.id : "virtual-inbox",
        name: tr("รวมไว้ดูทีหลัง", "Watch Later"),
        count: unfolderedItems.length,
        cover: watchLaterCover || unfolderedThumbs[0] || "",
        collageThumbs: watchLaterCover ? [] : unfolderedThumbs,
        customCoverUrl: uncatFolder?.cover_url ?? null,
        isVirtual: true,
        isShared: false,
      },
      ...regularFolders.map((f) => {
        const folderItems = items.filter((it) => it.folder_id === f.id);
        const thumbs = folderItems.map((it) => resolveMobileThumbUrl(it)).filter(Boolean).slice(0, 4);
        const explicitCover = resolveFolderCoverUrl(f.cover_url);
        return {
          id: f.id,
          name: f.name === "ยังไม่จัดหมวด" ? tr("รวมไว้ดูทีหลัง", "Watch Later") : f.name,
          count: typeof f.item_count === "number" ? f.item_count : folderItems.length,
          cover: explicitCover || thumbs[0] || "",
          collageThumbs: explicitCover ? [] : thumbs,
          customCoverUrl: f.cover_url ?? null,
          isVirtual: false,
          isShared: Boolean(f.role && f.role !== "owner"),
        };
      }),
    ];

    if (!q) return allCards;
    return allCards.filter((c) => c.name.toLowerCase().includes(q));
  }, [folders, items, searchQuery, tr]);

  const isEditing = Boolean(editingFolderId);

  return (
    <View style={[styles.root, { paddingTop: Math.max(10, insets.top), backgroundColor: ink.bgApp }]}>
      <View style={styles.topbar}>
        <Text style={styles.brandHeading}>{t("navFolders")}</Text>
        <Pressable
          style={[styles.createBtn, { backgroundColor: theme.accent }]}
          onPress={openCreateModal}
        >
          <Ionicons name="add" size={16} color="#FFFFFF" />
          <Text style={styles.createBtnText}>{tr("สร้างโฟลเดอร์", "New folder")}</Text>
        </Pressable>
      </View>

      <View style={styles.searchWrap}>
        <View style={styles.searchBox}>
          <Ionicons name="search-outline" size={18} color={ink.inkStrong} />
          <TextInput
            style={styles.searchInput}
            placeholder={tr("ค้นหาชื่อโฟลเดอร์", "Search folders")}
            placeholderTextColor={ink.inkSecondary}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery ? (
            <Pressable hitSlop={8} onPress={() => setSearchQuery("")}>
              <Ionicons name="close-circle" size={17} color={ink.inkSecondary} />
            </Pressable>
          ) : null}
        </View>
        <Text style={styles.sectionTitle}>{t("allFolders")}</Text>
      </View>

      {loading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={theme.accent} />
        </View>
      ) : (
        <FlatList
          data={cards}
          keyExtractor={(c) => c.id}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={[
            styles.gridContent,
            { paddingBottom: 112 + insets.bottom },
          ]}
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
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>{t("noMatchingFolders")}</Text>
            </View>
          }
          renderItem={({ item }) => {
            const showCollage =
              !resolveFolderCoverUrl(item.customCoverUrl) &&
              (item.isVirtual || item.collageThumbs.length >= 2);
            const subtitle = item.isVirtual
              ? `${t("linksCount", { n: item.count })} · ${t("uncategorized")}`
              : `${t("linksCount", { n: item.count })} · ${item.isShared ? t("sharedFolderLabel") : t("privateLabel")}`;

            return (
              <Pressable
                style={styles.folderCard}
                onPress={() => router.push(`/folder/${encodeURIComponent(item.id)}`)}
              >
                <View style={styles.coverBox}>
                  {showCollage ? (
                    <View style={styles.collageGrid}>
                      {[0, 1, 2, 3].map((idx) => (
                        <View key={`cell-${item.id}-${idx}`} style={styles.collageCell}>
                          {item.collageThumbs[idx] ? (
                            <Image
                              source={{ uri: item.collageThumbs[idx] }}
                              style={styles.folderCoverImg}
                              resizeMode="cover"
                            />
                          ) : (
                            <Ionicons name="image-outline" size={14} color={ink.inkSecondary} />
                          )}
                        </View>
                      ))}
                    </View>
                  ) : item.cover ? (
                    <Image source={{ uri: item.cover }} style={styles.folderCoverImg} resizeMode="cover" />
                  ) : (
                    <Ionicons
                      name={item.isVirtual ? "bookmark-outline" : "folder-outline"}
                      size={28}
                      color={ink.inkSecondary}
                    />
                  )}
                  {!item.isVirtual && !item.isShared ? (
                    <Pressable
                      style={styles.cardEditBtn}
                      hitSlop={8}
                      onPress={(e) => {
                        e.stopPropagation?.();
                        openEditModal(item);
                      }}
                    >
                      <Ionicons name="pencil-outline" size={14} color={ink.inkStrong} />
                    </Pressable>
                  ) : null}
                </View>
                <Text style={styles.folderName} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={styles.folderMeta} numberOfLines={1}>
                  {subtitle}
                </Text>
              </Pressable>
            );
          }}
        />
      )}

      <Modal visible={modalOpen} animationType="fade" transparent onRequestClose={closeModal}>
        <KeyboardAvoidingView
          style={styles.backdrop}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.modalCard}>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeadRow}>
                <Text style={styles.modalTitle}>
                  {isEditing ? tr("แก้ไขโฟลเดอร์", "Edit folder") : tr("+ สร้างโฟลเดอร์ใหม่", "+ New folder")}
                </Text>
                <Pressable hitSlop={8} onPress={closeModal}>
                  <Ionicons name="close" size={20} color={ink.inkSecondary} />
                </Pressable>
              </View>
              <Text style={styles.label}>{tr("ภาพปกโฟลเดอร์ (อัปโหลดเองหรือใช้อัตโนมัติ)", "Folder cover (custom or auto)")}</Text>
              <View style={styles.modalCoverRow}>
                <View style={styles.modalCoverPreview}>
                  {coverDraft && !resetCover ? (
                    <Image source={{ uri: resolveFolderCoverUrl(coverDraft) || coverDraft }} style={styles.folderCoverImg} resizeMode="cover" />
                  ) : (
                    <Ionicons name="folder-outline" size={24} color={ink.inkSecondary} />
                  )}
                </View>
                <View style={styles.modalCoverActions}>
                  <Pressable
                    style={[styles.coverPickBtn, coverUploading && { opacity: 0.7 }]}
                    disabled={coverUploading}
                    onPress={() => void handlePickCover()}
                  >
                    <View style={styles.coverPickInner}>
                      <Ionicons name="image-outline" size={14} color={ink.aiInk} />
                      <Text style={styles.coverPickBtnText}>
                        {coverUploading ? tr("กำลังอัปโหลด...", "Uploading...") : tr("เลือกรูปจากเครื่อง", "Choose from device")}
                      </Text>
                    </View>
                  </Pressable>
                  {coverDraft || (hasExistingCustomCover && !resetCover) ? (
                    <Pressable style={styles.coverResetBtn} onPress={handleResetCover}>
                      <Text style={styles.coverResetBtnText}>{tr("ใช้ภาพปกอัตโนมัติ", "Use auto cover")}</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              <Text style={styles.label}>{tr("ชื่อโฟลเดอร์", "Folder name")}</Text>
              <TextInput
                style={styles.input}
                placeholder={tr("เช่น คาเฟ่ห้ามพลาด", "e.g. Must-visit cafes")}
                placeholderTextColor={ink.inkSecondary}
                value={newName}
                onChangeText={setNewName}
              />
              <View style={styles.modalActions}>
                <Pressable style={styles.cancelBtn} onPress={closeModal}>
                  <Text style={styles.cancelBtnText}>{tr("ยกเลิก", "Cancel")}</Text>
                </Pressable>
                <Pressable
                  style={[
                    styles.confirmBtn,
                    { backgroundColor: theme.accent },
                    (saving || coverUploading) && { opacity: 0.7 },
                  ]}
                  disabled={saving || coverUploading}
                  onPress={() => void handleSaveFolder()}
                >
                  <Text style={styles.confirmBtnText}>
                    {saving ? tr("กำลังบันทึก...", "Saving...") : isEditing ? tr("บันทึก", "Save") : tr("สร้าง", "Create")}
                  </Text>
                </Pressable>
              </View>
              {isEditing ? (
                <Pressable
                  style={styles.deleteFolderBtn}
                  disabled={saving}
                  onPress={handleDeleteEditingFolder}
                >
                  <Ionicons name="trash-outline" size={15} color={ink.dangerText} />
                  <Text style={styles.deleteFolderBtnText}>{tr("ลบโฟลเดอร์นี้", "Delete this folder")}</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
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
    topbar: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 8,
    },
    brandHeading: {
      fontSize: 26,
      fontWeight: "800",
      color: ink.inkPrimary,
      letterSpacing: -0.4,
    },
    createBtn: {
      height: 38,
      paddingHorizontal: 14,
      borderRadius: 19,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
    },
    createBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
      fontSize: 13.5,
    },
    searchWrap: {
      paddingHorizontal: 16,
      paddingTop: 2,
      paddingBottom: 10,
      gap: 12,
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
    sectionTitle: {
      fontSize: 16.5,
      fontWeight: "700",
      color: ink.inkStrong,
    },
    centerBox: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
    },
    gridContent: {
      paddingHorizontal: 16,
      gap: 12,
    },
    gridRow: {
      gap: 12,
    },
    folderCard: {
      flex: 1,
      backgroundColor: ink.bgCard,
      borderRadius: 14,
      padding: 8,
      borderWidth: 1,
      borderColor: ink.borderCard,
      minHeight: 168,
    },
    coverBox: {
      height: 100,
      borderRadius: 10,
      backgroundColor: ink.bgMuted,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      position: "relative",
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
    folderCoverImg: {
      width: "100%",
      height: "100%",
    },
    cardEditBtn: {
      position: "absolute",
      top: 6,
      right: 6,
      width: 28,
      height: 28,
      borderRadius: 14,
      backgroundColor: isDark ? "rgba(26, 30, 40, 0.92)" : "rgba(255, 255, 255, 0.94)",
      borderWidth: 1,
      borderColor: ink.borderLight,
      alignItems: "center",
      justifyContent: "center",
    },
    folderName: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkStrong,
      marginTop: 8,
    },
    folderMeta: {
      fontSize: 12,
      color: ink.inkSubtle,
      marginTop: 2,
    },
    emptyBox: {
      padding: 36,
      alignItems: "center",
    },
    emptyText: {
      fontSize: 14,
      color: ink.inkSecondary,
    },
    modalCoverRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 4,
    },
    modalCoverPreview: {
      width: 96,
      height: 62,
      borderRadius: 12,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    modalCoverActions: {
      flex: 1,
      gap: 6,
    },
    coverPickBtn: {
      backgroundColor: ink.lavenderBg,
      borderWidth: 1,
      borderColor: ink.lavenderBorder,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      alignItems: "center",
    },
    coverPickInner: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    coverPickBtnText: {
      fontSize: 12,
      fontWeight: "700",
      color: ink.aiInk,
    },
    coverResetBtn: {
      backgroundColor: ink.bgMuted,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 7,
      alignItems: "center",
    },
    coverResetBtnText: {
      fontSize: 12,
      fontWeight: "600",
      color: ink.inkSecondary,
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
      maxHeight: "88%",
    },
    modalHeadRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: 10,
    },
    modalTitle: {
      fontSize: 18,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    label: {
      fontSize: 13,
      fontWeight: "700",
      color: ink.inkPrimary,
      marginBottom: 6,
      marginTop: 8,
    },
    input: {
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      color: ink.inkStrong,
    },
    modalActions: {
      flexDirection: "row",
      justifyContent: "flex-end",
      gap: 10,
      marginTop: 16,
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
    confirmBtn: {
      paddingHorizontal: 20,
      paddingVertical: 10,
      borderRadius: 999,
    },
    confirmBtnText: {
      color: "#FFFFFF",
      fontWeight: "700",
    },
    deleteFolderBtn: {
      marginTop: 14,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: ink.dangerBg,
      borderWidth: 1,
      borderColor: ink.dangerBorder,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    deleteFolderBtnText: {
      color: ink.dangerText,
      fontSize: 13.5,
      fontWeight: "700",
    },
  });
