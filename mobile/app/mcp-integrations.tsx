import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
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
import { useFocusEffect, useRouter } from "expo-router";
import { runGuardedBusyAction } from "../src/actionGuards";
import {
  API_BASE,
  buildMcpClientConfigJson,
  createManualMcpOAuthClient,
  createMcpToken,
  listMcpConnections,
  listMcpTokens,
  revokeManualMcpOAuthClient,
  revokeMcpConnection,
  revokeMcpToken,
  type McpOAuthClientRecord,
  type McpOAuthConnection,
  type McpTokenRecord,
} from "../src/api";
import type { AppInkPalette, AppTheme } from "../src/figmaTheme";
import { useAppColors } from "../src/useAppColors";
import { useI18n } from "../src/useI18n";
import { getAuthGeneration } from "../src/storage";

export default function McpIntegrationsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { ink, theme, isDark } = useAppColors();
  const { lang, t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [canonicalMcpUrl, setCanonicalMcpUrl] = useState(`${API_BASE}/mcp`);
  const [connections, setConnections] = useState<McpOAuthConnection[]>([]);
  const [oauthClients, setOauthClients] = useState<McpOAuthClientRecord[]>([]);
  const [mcpTokens, setMcpTokens] = useState<McpTokenRecord[]>([]);

  const [mcpTokenName, setMcpTokenName] = useState("");
  const [latestMcpRawToken, setLatestMcpRawToken] = useState("");
  const [manualExpanded, setManualExpanded] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualRedirectUri, setManualRedirectUri] = useState("");
  const [latestManualClient, setLatestManualClient] = useState<McpOAuthClientRecord | null>(null);
  const [copyFeedback, setCopyFeedback] = useState("");

  const [loadingData, setLoadingData] = useState(true);
  const [creatingMcp, setCreatingMcp] = useState(false);
  const [creatingManualClient, setCreatingManualClient] = useState(false);
  const [revokingTokenIds, setRevokingTokenIds] = useState<string[]>([]);
  const [disconnectingFamilyIds, setDisconnectingFamilyIds] = useState<string[]>([]);
  const [revokingClientIds, setRevokingClientIds] = useState<string[]>([]);

  const mcpLoadSeqRef = useRef(0);
  const mcpCreateSeqRef = useRef(0);
  const manualCreateSeqRef = useRef(0);
  const revokeInFlightRef = useRef<Set<string>>(new Set());
  const disconnectInFlightRef = useRef<Set<string>>(new Set());
  const clientRevokeInFlightRef = useRef<Set<string>>(new Set());
  const lastAuthGenRef = useRef(getAuthGeneration());
  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const resetMcpStateForAuthChange = useCallback(() => {
    const currGen = getAuthGeneration();
    if (lastAuthGenRef.current === currGen) return;
    lastAuthGenRef.current = currGen;
    mcpLoadSeqRef.current += 1;
    mcpCreateSeqRef.current += 1;
    manualCreateSeqRef.current += 1;
    revokeInFlightRef.current.clear();
    disconnectInFlightRef.current.clear();
    clientRevokeInFlightRef.current.clear();
    setLoadingData(false);
    setCreatingMcp(false);
    setCreatingManualClient(false);
    setRevokingTokenIds([]);
    setDisconnectingFamilyIds([]);
    setRevokingClientIds([]);
    setConnections([]);
    setOauthClients([]);
    setMcpTokens([]);
    setLatestMcpRawToken("");
    setMcpTokenName("");
    setLatestManualClient(null);
    setManualName("");
    setManualRedirectUri("");
    setCopyFeedback("");
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const loadAllMcpData = useCallback(async () => {
    resetMcpStateForAuthChange();
    const startGen = getAuthGeneration();
    const loadSeq = (mcpLoadSeqRef.current += 1);
    setLoadingData(true);
    try {
      const [connRes, tokRes] = await Promise.all([listMcpConnections(), listMcpTokens()]);
      if (
        getAuthGeneration() !== startGen ||
        mcpLoadSeqRef.current !== loadSeq ||
        !mountedRef.current
      ) {
        return;
      }
      if (connRes.ok && connRes.data) {
        setConnections(Array.isArray(connRes.data.connections) ? connRes.data.connections : []);
        const clients = Array.isArray(connRes.data.oauth_clients) ? connRes.data.oauth_clients : [];
        setOauthClients(clients);
        if (clients.length > 0) setManualExpanded(true);
        if (connRes.data.mcp_url) {
          setCanonicalMcpUrl(String(connRes.data.mcp_url));
        }
      } else if (connRes.status === 401) {
        setConnections([]);
        setOauthClients([]);
      }
      if (tokRes.ok && Array.isArray(tokRes.data?.tokens)) {
        setMcpTokens(tokRes.data.tokens);
      } else if (tokRes.status === 401) {
        setMcpTokens([]);
      }
    } finally {
      if (
        getAuthGeneration() === startGen &&
        mcpLoadSeqRef.current === loadSeq &&
        mountedRef.current
      ) {
        setLoadingData(false);
      }
    }
  }, [resetMcpStateForAuthChange]);

  useFocusEffect(
    useCallback(() => {
      void loadAllMcpData();
    }, [loadAllMcpData]),
  );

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
        setCopyFeedback(webSuccessMsg);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopyFeedback("");
        }, 2800);
        return;
      } catch {
        // Fallback to Share sheet
      }
    }
    try {
      await Share.share({ title, message: text });
    } catch {
      Alert.alert(tr("แชร์ไม่สำเร็จ", "Share failed"));
    }
  }

  async function handleCreateMcpToken() {
    await runGuardedBusyAction(
      mcpCreateSeqRef,
      setCreatingMcp,
      async (isStale) => {
        const res = await createMcpToken(mcpTokenName);
        if (isStale() || !mountedRef.current) return;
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
        void loadAllMcpData();
      },
    );
  }

  function handleRevokeMcpToken(tok: McpTokenRecord) {
    const startGen = getAuthGeneration();
    if (!tok.id || revokeInFlightRef.current.has(tok.id)) return;
    Alert.alert(
      tr("เพิกถอน Token?", "Revoke token?"),
      tr(
        `ต้องการเพิกถอน "${tok.name || "MCP Token"}" ใช่ไหม? AI Client ที่ใช้ Token นี้จะเชื่อมต่อไม่ได้อีก`,
        `Revoke "${tok.name || "MCP Token"}"? AI clients using this token will lose access.`,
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

  function handleDisconnectApp(conn: McpOAuthConnection) {
    const startGen = getAuthGeneration();
    if (!conn.family_id || disconnectInFlightRef.current.has(conn.family_id)) return;
    Alert.alert(
      tr("ยกเลิกการเชื่อมต่อแอป AI?", "Disconnect AI app?"),
      tr(
        `ต้องการตัดการเชื่อมต่อ "${conn.client_name || "AI App"}" ใช่ไหม?`,
        `Disconnect "${conn.client_name || "AI App"}" from your Sherlink account?`,
      ),
      [
        { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
        {
          text: t("mcpDisconnect"),
          style: "destructive",
          onPress: () => {
            if (getAuthGeneration() !== startGen || disconnectInFlightRef.current.has(conn.family_id)) return;
            disconnectInFlightRef.current.add(conn.family_id);
            setDisconnectingFamilyIds((prev) =>
              prev.includes(conn.family_id) ? prev : [...prev, conn.family_id],
            );
            void revokeMcpConnection(conn.family_id)
              .then((res) => {
                if (getAuthGeneration() !== startGen || !mountedRef.current) return;
                if (!res.ok) {
                  Alert.alert(
                    tr("ยกเลิกการเชื่อมต่อไม่สำเร็จ", "Could not disconnect"),
                    res.error || tr("กรุณาลองใหม่", "Please try again."),
                  );
                  return;
                }
                setConnections((prev) => prev.filter((c) => c.family_id !== conn.family_id));
              })
              .finally(() => {
                disconnectInFlightRef.current.delete(conn.family_id);
                if (mountedRef.current) {
                  setDisconnectingFamilyIds((prev) => prev.filter((id) => id !== conn.family_id));
                }
              });
          },
        },
      ],
    );
  }

  async function handleCreateManualClient() {
    if (!manualRedirectUri.trim()) {
      Alert.alert(
        tr("กรุณาระบุ Redirect URL", "Enter Redirect URL"),
        tr(
          "คัดลอก Redirect URL จากหน้าตั้งค่า OAuth ของแอป AI มาวางก่อนสร้าง",
          "Paste the Redirect URL from your AI app's OAuth settings first.",
        ),
      );
      return;
    }
    await runGuardedBusyAction(
      manualCreateSeqRef,
      setCreatingManualClient,
      async (isStale) => {
        const res = await createManualMcpOAuthClient(manualName, manualRedirectUri);
        if (isStale() || !mountedRef.current) return;
        if (!res.ok || !res.data) {
          Alert.alert(
            tr("สร้าง OAuth Client ไม่สำเร็จ", "Could not create OAuth client"),
            res.error || tr("กรุณาตรวจสอบ Redirect URL แล้วลองใหม่", "Please check the Redirect URL and try again."),
          );
          return;
        }
        setLatestManualClient(res.data);
        setManualExpanded(true);
        setManualName("");
        setManualRedirectUri("");
        void loadAllMcpData();
      },
    );
  }

  function handleRevokeManualClient(cli: McpOAuthClientRecord) {
    const startGen = getAuthGeneration();
    if (!cli.client_id || clientRevokeInFlightRef.current.has(cli.client_id)) return;
    Alert.alert(
      tr("เพิกถอน OAuth Client?", "Revoke OAuth Client?"),
      tr(
        `ต้องการเพิกถอน "${cli.client_name || cli.client_id}" และตัดสิทธิ์การเชื่อมต่อทั้งหมดของ Client นี้ใช่ไหม?`,
        `Revoke "${cli.client_name || cli.client_id}" and disconnect all tokens using it?`,
      ),
      [
        { text: tr("ยกเลิก", "Cancel"), style: "cancel" },
        {
          text: tr("เพิกถอน", "Revoke"),
          style: "destructive",
          onPress: () => {
            if (getAuthGeneration() !== startGen || clientRevokeInFlightRef.current.has(cli.client_id)) return;
            clientRevokeInFlightRef.current.add(cli.client_id);
            setRevokingClientIds((prev) =>
              prev.includes(cli.client_id) ? prev : [...prev, cli.client_id],
            );
            void revokeManualMcpOAuthClient(cli.client_id)
              .then((res) => {
                if (getAuthGeneration() !== startGen || !mountedRef.current) return;
                if (!res.ok) {
                  Alert.alert(
                    tr("เพิกถอนไม่สำเร็จ", "Could not revoke client"),
                    res.error || tr("กรุณาลองใหม่", "Please try again."),
                  );
                  return;
                }
                setOauthClients((prev) => prev.filter((item) => item.client_id !== cli.client_id));
                setConnections((prev) => prev.filter((conn) => conn.client_id !== cli.client_id));
              })
              .finally(() => {
                clientRevokeInFlightRef.current.delete(cli.client_id);
                if (mountedRef.current) {
                  setRevokingClientIds((prev) => prev.filter((id) => id !== cli.client_id));
                }
              });
          },
        },
      ],
    );
  }

  function formatTimestamp(raw?: string | null): string {
    if (!raw) return "";
    const dt = new Date(raw);
    if (Number.isNaN(dt.getTime())) return "";
    return dt.toLocaleDateString(lang === "en" ? "en-US" : "th-TH", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const activeTokens = mcpTokens.filter((tok) => !tok.revoked_at);

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: Math.max(12, insets.top), backgroundColor: ink.bgApp }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      {/* Sub-topbar */}
      <View style={styles.topbar}>
        <Pressable
          style={styles.backBtn}
          hitSlop={8}
          onPress={() => {
            if (router.canGoBack()) {
              router.back();
            } else {
              router.replace("/(tabs)/profile");
            }
          }}
        >
          <Ionicons name="chevron-back" size={22} color={ink.inkPrimary} />
        </Pressable>
        <Text style={styles.topbarTitle} numberOfLines={1}>
          {t("mcpTitle")}
        </Text>
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 36 + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {copyFeedback ? (
          <View style={[styles.revealBanner, { borderColor: theme.softBorder, backgroundColor: theme.soft }]}>
            <Text style={[styles.revealTitle, { color: theme.accentText }]}>{copyFeedback}</Text>
          </View>
        ) : null}

        {/* Section 1: 1-Click AI Connection (OAuth 2.1) */}
        <View style={styles.card}>
          <View style={styles.sectionHead}>
            <Ionicons name="link-outline" size={18} color={theme.accentText} />
            <Text style={styles.sectionTitle}>{t("mcpOneClickTitle")}</Text>
          </View>
          <Text style={styles.hint}>
            {tr(
              "คัดลอก URL นี้ไปวางใน Gemini Web, Claude Web หรือ ChatGPT เพื่อเชื่อมต่อผ่านหน้าอนุญาตสิทธิ์ของ Sherlink โดยไม่ต้องสร้าง Token เอง",
              "Paste this URL into Gemini Web, Claude Web, or ChatGPT to sign in via Sherlink OAuth without managing tokens.",
            )}
          </Text>
          <View style={styles.urlBox}>
            <Text selectable style={styles.monoCode}>
              {canonicalMcpUrl}
            </Text>
            <Pressable
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              onPress={() =>
                void handleCopyOrShareMcp(
                  canonicalMcpUrl,
                  "Sherlink MCP URL",
                  tr("คัดลอก MCP URL แล้ว", "MCP URL copied"),
                )
              }
            >
              <Ionicons name="copy-outline" size={15} color="#FFFFFF" />
              <Text style={styles.primaryBtnText}>
                {tr("คัดลอก / แชร์ URL", "Copy / Share URL")}
              </Text>
            </Pressable>
          </View>
          <View style={styles.stepsBox}>
            <Text style={styles.stepText}>
              1. {tr("เปิด Gemini Web, Claude Web หรือ ChatGPT → เพิ่ม Custom MCP Connector", "Open Gemini Web, Claude Web, or ChatGPT → Add Custom MCP Connector")}
            </Text>
            <Text style={styles.stepText}>
              2. {tr("วางลิงก์ URL ด้านบนในช่อง Server URL (เลือก OAuth 2.1 / อัตโนมัติ)", "Paste the URL above into Server URL (choose OAuth 2.1 / Auto)")}
            </Text>
            <Text style={styles.stepText}>
              3. {tr("เข้าสู่ระบบ Sherlink แล้วกดอนุญาตการเชื่อมต่อ ระบบจะเชื่อมให้อัตโนมัติ", "Sign in to Sherlink and tap Allow Access — connection completes automatically")}
            </Text>
          </View>
        </View>

        {/* Section 2: Connected AI Apps (OAuth 2.1) */}
        <View style={styles.card}>
          <View style={styles.sectionHeadBetween}>
            <View style={styles.sectionHead}>
              <MaterialCommunityIcons name="robot-outline" size={18} color={ink.inkSecondary} />
              <Text style={styles.sectionTitle}>{t("mcpConnectedAppsTitle")}</Text>
            </View>
            <Pressable
              style={styles.refreshPill}
              hitSlop={6}
              disabled={loadingData}
              onPress={() => void loadAllMcpData()}
            >
              <Text style={[styles.refreshPillText, { color: theme.accentText }]}>
                {loadingData ? tr("กำลังโหลด...", "Loading...") : tr("รีเฟรช", "Refresh")}
              </Text>
            </Pressable>
          </View>

          {loadingData && connections.length === 0 ? (
            <ActivityIndicator size="small" color={theme.accent} />
          ) : connections.length === 0 ? (
            <Text style={styles.hint}>{t("mcpConnectedEmpty")}</Text>
          ) : (
            <View style={styles.listGap}>
              {connections.map((conn) => {
                const stamp = formatTimestamp(conn.last_used_at || conn.created_at);
                const busy = disconnectingFamilyIds.includes(conn.family_id);
                return (
                  <View key={conn.family_id} style={styles.itemRow}>
                    <View style={styles.itemTexts}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {conn.client_name || "AI App"}
                      </Text>
                      <Text style={styles.hint} numberOfLines={1}>
                        {stamp
                          ? tr(`ใช้งานล่าสุด: ${stamp}`, `Last active: ${stamp}`)
                          : tr("เชื่อมต่อผ่าน OAuth 2.1", "Connected via OAuth 2.1")}
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.revokeBtn, busy && { opacity: 0.55 }]}
                      disabled={busy}
                      onPress={() => handleDisconnectApp(conn)}
                    >
                      <Text style={[styles.revokeBtnText, { color: theme.accentText }]}>
                        {busy ? tr("กำลังยกเลิก...", "Disconnecting...") : t("mcpDisconnect")}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Section 3: Personal Access Tokens (jsi_live_...) */}
        <View style={styles.card}>
          <View style={styles.sectionHeadBetween}>
            <Text style={styles.sectionTitle}>{t("mcpPatTitle")}</Text>
            <Pressable
              style={styles.refreshPill}
              hitSlop={6}
              disabled={loadingData}
              onPress={() => void loadAllMcpData()}
            >
              <Text style={[styles.refreshPillText, { color: theme.accentText }]}>
                {loadingData ? tr("กำลังโหลด...", "Loading...") : tr("รีเฟรช", "Refresh")}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.hint}>
            {tr(
              "ใช้สำหรับ Cursor, Antigravity, VS Code หรือ AI Client ที่รองรับ Bearer Header โดยตรง",
              "For Cursor, Antigravity, VS Code, or clients using static Bearer headers.",
            )}
          </Text>

          <View style={styles.inlineInputRow}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={mcpTokenName}
              onChangeText={setMcpTokenName}
              placeholder={tr("เช่น Cursor หรือ Claude Desktop", "e.g. Cursor or Claude Desktop")}
              placeholderTextColor={ink.inkSecondary}
              autoCapitalize="none"
            />
            <Pressable
              style={[
                styles.primaryBtn,
                { backgroundColor: theme.accent, opacity: creatingMcp ? 0.65 : 1 },
              ]}
              disabled={creatingMcp}
              onPress={() => void handleCreateMcpToken()}
            >
              <Text style={styles.primaryBtnText}>
                {creatingMcp ? tr("กำลังสร้าง...", "Creating...") : tr("สร้าง Token", "Create Token")}
              </Text>
            </Pressable>
          </View>

          {latestMcpRawToken ? (
            <View style={[styles.revealBanner, { borderColor: theme.softBorder, backgroundColor: theme.soft }]}>
              <Text style={[styles.revealTitle, { color: theme.accentText }]}>
                {tr("บันทึก Token นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this token now (shown once):")}
              </Text>
              <Text selectable style={styles.monoCodeBox}>
                {latestMcpRawToken}
              </Text>
              <View style={styles.actionRow}>
                <Pressable
                  style={styles.outlineBtn}
                  onPress={() =>
                    void handleCopyOrShareMcp(
                      latestMcpRawToken,
                      "Sherlink MCP Token",
                      tr("คัดลอก MCP Token แล้ว", "MCP Token copied"),
                    )
                  }
                >
                  <Text style={styles.outlineBtnText}>
                    {tr("คัดลอก / แชร์ Token", "Copy / Share Token")}
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.outlineBtn}
                  onPress={() =>
                    void handleCopyOrShareMcp(
                      buildMcpClientConfigJson(latestMcpRawToken),
                      "sherlink-mcp-config.json",
                      tr("คัดลอก Config (JSON) แล้ว", "MCP Config (JSON) copied"),
                    )
                  }
                >
                  <Text style={styles.outlineBtnText}>
                    {tr("คัดลอก / แชร์ Config (JSON)", "Copy / Share Config (JSON)")}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {activeTokens.length === 0 ? (
            <Text style={styles.hint}>
              {loadingData
                ? tr("กำลังโหลดรายการ Token...", "Loading active tokens...")
                : tr("ยังไม่มี Token ที่ใช้งานอยู่", "No active tokens yet")}
            </Text>
          ) : (
            <View style={styles.listGap}>
              {activeTokens.map((tok) => {
                const revoking = revokingTokenIds.includes(tok.id);
                return (
                  <View key={tok.id} style={styles.itemRow}>
                    <View style={styles.itemTexts}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {tok.name || "MCP Token"}
                      </Text>
                      <Text style={styles.hint} numberOfLines={1}>
                        {tok.token_prefix || tok.prefix || "jsi_live_"}…
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.revokeBtn, revoking && { opacity: 0.55 }]}
                      disabled={revoking}
                      onPress={() => handleRevokeMcpToken(tok)}
                    >
                      <Text style={[styles.revokeBtnText, { color: theme.accentText }]}>
                        {revoking ? tr("กำลังเพิกถอน...", "Revoking...") : tr("เพิกถอน", "Revoke")}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Section 4: Advanced Collapsible Manual OAuth Client ID & Secret */}
        <View style={styles.card}>
          <Pressable
            style={styles.accordionHeader}
            onPress={() => setManualExpanded((prev) => !prev)}
          >
            <Text style={[styles.sectionTitle, { flex: 1 }]}>{t("mcpManualTitle")}</Text>
            <Ionicons
              name={manualExpanded ? "chevron-up" : "chevron-down"}
              size={18}
              color={ink.inkSecondary}
            />
          </Pressable>

          {manualExpanded ? (
            <View style={styles.accordionBody}>
              <Text style={styles.hint}>
                {tr(
                  "ใช้เมื่อ AI Client (เช่น Gemini Web โหมดกรอกเอง) ขอ Client ID, Client Secret และให้คัดลอก URL การเปลี่ยนเส้นทาง",
                  "Use when an AI client (e.g., Gemini Web manual mode) asks for Client ID, Client Secret, and a Redirect URL.",
                )}
              </Text>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>{tr("ชื่อแอป AI", "App name")}</Text>
                <TextInput
                  style={styles.input}
                  value={manualName}
                  onChangeText={setManualName}
                  placeholder={tr("เช่น Gemini Web (Manual)", "e.g. Gemini Web (Manual)")}
                  placeholderTextColor={ink.inkSecondary}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>
                  {tr("Redirect URL (URL การเปลี่ยนเส้นทาง)", "Redirect URL")}
                </Text>
                <TextInput
                  style={styles.input}
                  value={manualRedirectUri}
                  onChangeText={setManualRedirectUri}
                  placeholder="https://gemini.google.com/oauth/callback"
                  placeholderTextColor={ink.inkSecondary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
              </View>

              <Pressable
                style={[styles.outlineBtn, { alignItems: "center", opacity: creatingManualClient ? 0.65 : 1 }]}
                disabled={creatingManualClient}
                onPress={() => void handleCreateManualClient()}
              >
                <Text style={styles.outlineBtnText}>
                  {creatingManualClient
                    ? tr("กำลังสร้าง Client...", "Creating client...")
                    : tr("สร้าง OAuth Client ID & Secret", "Create OAuth Client ID & Secret")}
                </Text>
              </Pressable>

              {latestManualClient?.client_id ? (
                <View style={[styles.revealBanner, { borderColor: theme.softBorder, backgroundColor: theme.soft }]}>
                  <Text style={[styles.revealTitle, { color: theme.accentText }]}>
                    {tr("บันทึก Client Secret นี้ไว้ทันที (แสดงครั้งเดียว):", "Copy this Client Secret now (shown once):")}
                  </Text>
                  <Text style={styles.hint}>Client ID:</Text>
                  <Text selectable style={styles.monoCodeBox}>
                    {latestManualClient.client_id}
                  </Text>
                  <Text style={styles.hint}>Client Secret:</Text>
                  <Text selectable style={styles.monoCodeBox}>
                    {latestManualClient.client_secret || ""}
                  </Text>
                  <View style={styles.actionRow}>
                    <Pressable
                      style={styles.outlineBtn}
                      onPress={() =>
                        void handleCopyOrShareMcp(
                          latestManualClient.client_id,
                          "Sherlink OAuth Client ID",
                          tr("คัดลอก Client ID แล้ว", "Client ID copied"),
                        )
                      }
                    >
                      <Text style={styles.outlineBtnText}>
                        {tr("คัดลอก / แชร์ Client ID", "Copy / Share Client ID")}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={styles.outlineBtn}
                      onPress={() =>
                        void handleCopyOrShareMcp(
                          latestManualClient.client_secret || "",
                          "Sherlink OAuth Client Secret",
                          tr("คัดลอก Client Secret แล้ว", "Client Secret copied"),
                        )
                      }
                    >
                      <Text style={styles.outlineBtnText}>
                        {tr("คัดลอก / แชร์ Client Secret", "Copy / Share Client Secret")}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ) : null}

              {oauthClients.length > 0 ? (
                <View style={styles.listGap}>
                  {oauthClients.map((cli) => {
                    const redir = Array.isArray(cli.redirect_uris) ? cli.redirect_uris[0] || "" : "";
                    const revokingCli = revokingClientIds.includes(cli.client_id);
                    return (
                      <View key={cli.client_id} style={styles.itemRow}>
                        <View style={styles.itemTexts}>
                          <Text style={styles.itemName} numberOfLines={1}>
                            {cli.client_name || cli.name || "OAuth Client"}
                          </Text>
                          <Text style={styles.hint} numberOfLines={1}>
                            {cli.client_id}
                          </Text>
                          {redir ? (
                            <Text style={styles.hint} numberOfLines={1}>
                              {redir}
                            </Text>
                          ) : null}
                        </View>
                        <Pressable
                          style={[styles.revokeBtn, revokingCli && { opacity: 0.55 }]}
                          disabled={revokingCli}
                          onPress={() => handleRevokeManualClient(cli)}
                        >
                          <Text style={[styles.revokeBtnText, { color: theme.accentText }]}>
                            {revokingCli ? tr("กำลังเพิกถอน...", "Revoking...") : tr("เพิกถอน", "Revoke")}
                          </Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (ink: AppInkPalette, _theme: AppTheme, _isDark: boolean) =>
  StyleSheet.create({
    root: {
      flex: 1,
    },
    topbar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: ink.borderLight,
    },
    backBtn: {
      minWidth: 44,
      minHeight: 44,
      borderRadius: 999,
      alignItems: "center",
      justifyContent: "center",
    },
    topbarTitle: {
      flex: 1,
      fontSize: 20,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    content: {
      padding: 16,
      gap: 14,
    },
    card: {
      backgroundColor: ink.bgCard,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: ink.borderCard,
      padding: 14,
      gap: 10,
    },
    sectionHead: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      flex: 1,
    },
    sectionHeadBetween: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    sectionTitle: {
      fontSize: 15,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    hint: {
      fontSize: 12.5,
      color: ink.inkSecondary,
      lineHeight: 18,
    },
    urlBox: {
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 12,
      padding: 10,
      gap: 10,
    },
    monoCode: {
      fontSize: 12.5,
      color: ink.inkPrimary,
      fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    },
    monoCodeBox: {
      fontSize: 12,
      color: ink.inkPrimary,
      backgroundColor: ink.bgCard,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 8,
      fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
    },
    stepsBox: {
      gap: 4,
    },
    stepText: {
      fontSize: 12,
      color: ink.inkSecondary,
      lineHeight: 18,
    },
    inlineInputRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    input: {
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderInput,
      backgroundColor: ink.bgInput,
      color: ink.inkPrimary,
      paddingHorizontal: 12,
      fontSize: 13.5,
    },
    primaryBtn: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 999,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    primaryBtnText: {
      color: "#FFFFFF",
      fontSize: 13.5,
      fontWeight: "700",
    },
    refreshPill: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: ink.bgMuted,
      alignItems: "center",
      justifyContent: "center",
    },
    refreshPillText: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    listGap: {
      gap: 8,
    },
    itemRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgMuted,
    },
    itemTexts: {
      flex: 1,
      minWidth: 0,
    },
    itemName: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    revokeBtn: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      alignItems: "center",
      justifyContent: "center",
    },
    revokeBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    revealBanner: {
      borderWidth: 1,
      borderRadius: 12,
      padding: 10,
      gap: 8,
    },
    revealTitle: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    actionRow: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: 8,
    },
    outlineBtn: {
      minHeight: 44,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: ink.borderCard,
      backgroundColor: ink.bgCard,
      justifyContent: "center",
    },
    outlineBtnText: {
      fontSize: 12.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    accordionHeader: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    accordionBody: {
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: ink.borderLight,
      gap: 10,
    },
    fieldGroup: {
      gap: 4,
    },
    fieldLabel: {
      fontSize: 12.5,
      fontWeight: "600",
      color: ink.inkSecondary,
    },
  });
