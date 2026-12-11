import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { runGuardedBusyAction } from "../../src/actionGuards";
import { apiFetch, testAiConnection } from "../../src/api";
import type { AppInkPalette, AppTheme } from "../../src/figmaTheme";
import { useAppColors } from "../../src/useAppColors";
import { useI18n } from "../../src/useI18n";
import {
  getAuthGeneration,
  loadAiConfig,
  saveAiConfig,
  type MobileAiConfig,
} from "../../src/storage";

interface VendorPreset {
  id: string;
  label: string;
  description: string;
  descriptionEn: string;
  provider: "built-in" | "byok" | "custom";
  defaultBaseUrl: string;
  models: string[];
}

const VENDOR_PRESETS: VendorPreset[] = [
  {
    id: "built-in",
    label: "Built-in Free (Server)",
    description: "บริการ AI ฟรีในตัวจาก Sherlink (Gemini Flash)",
    descriptionEn: "Built-in free Sherlink AI service (Gemini Flash)",
    provider: "built-in",
    defaultBaseUrl: "",
    models: ["gemini-3.1-flash-lite"],
  },
  {
    id: "openai",
    label: "OpenAI",
    description: "ใช้ API Key ส่วนตัวของ OpenAI",
    descriptionEn: "Use your personal OpenAI API key",
    provider: "byok",
    defaultBaseUrl: "https://api.openai.com/v1",
    models: ["gpt-4.1-mini", "gpt-4o-mini"],
  },
  {
    id: "anthropic",
    label: "Anthropic",
    description: "ใช้ API Key ส่วนตัวของ Anthropic Claude",
    descriptionEn: "Use your personal Anthropic Claude API key",
    provider: "byok",
    defaultBaseUrl: "",
    models: ["claude-sonnet-4-20250514", "claude-3-5-haiku-20241022"],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    description: "ใช้ API Key ส่วนตัวของ Google Gemini",
    descriptionEn: "Use your personal Google Gemini API key",
    provider: "byok",
    defaultBaseUrl: "",
    models: ["gemini-2.5-flash", "gemini-2.5-pro"],
  },
  {
    id: "custom",
    label: "Custom Endpoint",
    description: "เชื่อมต่อ OpenAI-compatible Endpoint / Ollama / vLLM",
    descriptionEn: "Connect OpenAI-compatible Endpoint / Ollama / vLLM",
    provider: "custom",
    defaultBaseUrl: "",
    models: ["llama3.2", "custom-model"],
  },
];

export default function AiSettingsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { ink, theme, isDark } = useAppColors();
  const { t, tr } = useI18n();
  const styles = useMemo(() => createStyles(ink, theme, isDark), [ink, theme, isDark]);

  const [provider, setProvider] = useState<"built-in" | "byok" | "custom">("built-in");
  const [vendor, setVendor] = useState("built-in");
  const [model, setModel] = useState("gemini-3.1-flash-lite");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [keyless, setKeyless] = useState(false);

  const [quotaTotal, setQuotaTotal] = useState(50);
  const [quotaRemaining, setQuotaRemaining] = useState(50);

  const [pickerOpen, setPickerOpen] = useState<"provider" | "model" | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const actionSeqRef = useRef(0);

  // theme managed via useAppColors

  const loadConfig = useCallback(async () => {
    const startGen = getAuthGeneration();
    setLoading(true);
    try {
      const [cfg, meRes] = await Promise.all([
        loadAiConfig(),
        apiFetch<Record<string, unknown>>("/api/auth/me").catch(() => null),
      ]);
      if (getAuthGeneration() !== startGen) return;
      setProvider(cfg.provider);
      setVendor(cfg.vendor || "built-in");
      setModel(cfg.model || "gemini-3.1-flash-lite");
      setBaseUrl(cfg.base_url || "");
      setApiKey(cfg.api_key || "");
      setKeyless(Boolean(cfg.keyless));

      const quotaObj = (
        meRes?.data?.ai_quota && typeof meRes.data.ai_quota === "object" ? meRes.data.ai_quota : null
      ) as { limit?: unknown; remaining?: unknown } | null;
      const rawLimit = Number(
        quotaObj?.limit ?? meRes?.data?.ai_quota_limit ?? meRes?.data?.free_quota_limit ?? 50,
      );
      const rawRem = Number(
        quotaObj?.remaining ??
          meRes?.data?.ai_quota_remaining ??
          meRes?.data?.free_quota_remaining ??
          rawLimit,
      );
      if (Number.isFinite(rawLimit) && rawLimit > 0) setQuotaTotal(rawLimit);
      if (Number.isFinite(rawRem) && rawRem >= 0) setQuotaRemaining(rawRem);
    } finally {
      if (getAuthGeneration() === startGen) {
        setLoading(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadConfig();
    }, [loadConfig]),
  );

  const activePreset =
    VENDOR_PRESETS.find((p) => p.id === vendor) ||
    VENDOR_PRESETS.find((p) => p.provider === provider) ||
    VENDOR_PRESETS[0];

  function selectPreset(preset: VendorPreset) {
    setProvider(preset.provider);
    setVendor(preset.id);
    setModel(preset.models[0] || "");
    setBaseUrl(preset.defaultBaseUrl);
    if (preset.provider === "built-in") {
      setApiKey("");
      setKeyless(false);
    } else if (preset.provider === "byok") {
      setKeyless(false);
    }
    setTestResult(null);
    setPickerOpen(null);
  }

  async function handleSaveAndTest() {
    if (provider === "byok" && !apiKey.trim()) {
      Alert.alert(tr("กรุณาใส่ API Key", "Please enter API Key"), tr("สำหรับการเชื่อมต่อแบบ BYOK ต้องระบุ API Key", "An API Key is required for BYOK"));
      return;
    }
    if (provider === "custom" && !baseUrl.trim()) {
      Alert.alert(tr("กรุณาใส่ Endpoint URL", "Please enter Endpoint URL"), tr("กรุณาระบุ URL ของ Custom Endpoint", "Please enter the Custom Endpoint URL"));
      return;
    }
    if (provider === "custom" && !keyless && !apiKey.trim()) {
      Alert.alert(
        tr("กรุณาใส่ API Key หรือเลือก Keyless", "Enter API Key or enable Keyless"),
        tr("ระบุ Key หรือติ๊ก Keyless หาก Endpoint ไม่ต้องใช้คีย์", "Provide a key or check Keyless if your endpoint doesn't require one"),
      );
      return;
    }

    setTestResult(null);
    await runGuardedBusyAction(actionSeqRef, setSaving, async (isStale) => {
      const nextCfg: MobileAiConfig = {
        provider,
        vendor,
        model: model.trim() || activePreset.models[0] || "gemini-3.1-flash-lite",
        base_url: baseUrl.trim(),
        api_key: provider === "built-in" || (provider === "custom" && keyless) ? "" : apiKey.trim(),
        keyless: provider === "custom" ? keyless : false,
      };
      await saveAiConfig(nextCfg);
      if (isStale()) return;
      const testRes = await testAiConnection(nextCfg);
      if (isStale()) return;
      if (testRes.ok) {
        setTestResult({ ok: true, message: tr("เชื่อมต่อ AI พร้อมใช้งาน", "AI connection ready") });
      } else {
        setTestResult({
          ok: false,
          message: testRes.error || tr("บันทึกการตั้งค่าแล้ว แต่ทดสอบการเชื่อมต่อไม่สำเร็จ", "Settings saved, but connection test failed"),
        });
      }
    });
  }

  if (loading) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color={theme.accent} />
      </View>
    );
  }

  const isCustom = provider === "custom";
  const isBuiltIn = provider === "built-in";
  const quotaPct = Math.min(100, Math.max(0, Math.round((quotaRemaining / Math.max(1, quotaTotal)) * 100)));

  return (
    <KeyboardAvoidingView
      style={[styles.root, { paddingTop: Math.max(12, insets.top), backgroundColor: ink.bgApp }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: 112 + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <View style={[styles.aiIconTile, { backgroundColor: theme.soft }]}>
            <MaterialCommunityIcons name="robot-outline" size={23} color={theme.accentText} />
          </View>
          <Text style={styles.pageHeading}>{t("connectAi")}</Text>
        </View>
        <Text style={styles.pageSub}>
          {tr("เชื่อมต่อ Sherlink กับบริการ AI ที่คุณต้องการ", "Connect Sherlink to your preferred AI provider")} ({tr(activePreset.description, activePreset.descriptionEn)})
        </Text>

        {/* Provider Dropdown */}
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>{tr("ผู้ให้บริการ AI", "AI provider")}</Text>
          <Pressable style={styles.selectTrigger} onPress={() => setPickerOpen("provider")}>
            <Text style={styles.selectTriggerText}>{activePreset.label}</Text>
            <Ionicons name="chevron-down" size={18} color={ink.inkPrimary} />
          </Pressable>
        </View>

        {/* Model Dropdown */}
        <View style={styles.fieldGroup}>
          <Text style={styles.fieldLabel}>{tr("โมเดล", "Model")}</Text>
          <Pressable style={styles.selectTrigger} onPress={() => setPickerOpen("model")}>
            <Text
              style={[
                styles.selectTriggerText,
                !model && { color: ink.inkSecondary },
              ]}
            >
              {model || tr("เลือกโมเดล", "Select model")}
            </Text>
            <Ionicons name="chevron-down" size={18} color={ink.inkPrimary} />
          </Pressable>
          {isCustom ? (
            <TextInput
              style={[styles.input, { marginTop: 8 }]}
              value={model}
              onChangeText={setModel}
              placeholder={tr("ระบุชื่อโมเดล เช่น llama3.2", "Enter model name e.g. llama3.2")}
              placeholderTextColor={ink.inkSecondary}
              autoCapitalize="none"
            />
          ) : null}
        </View>

        {isCustom ? (
          <>
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Endpoint</Text>
              <TextInput
                style={styles.input}
                value={baseUrl}
                onChangeText={setBaseUrl}
                placeholder="https://api.example.com/v1"
                placeholderTextColor={ink.inkSecondary}
                autoCapitalize="none"
                keyboardType="url"
              />
            </View>

            <Pressable style={styles.keylessBox} onPress={() => setKeyless((v) => !v)}>
              <View
                style={[
                  styles.keylessCheckbox,
                  keyless && { backgroundColor: theme.accent, borderColor: theme.accent },
                ]}
              >
                {keyless ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.keylessTitle}>Keyless</Text>
                <Text style={styles.tinyHint}>{tr("Endpoint นี้ไม่ต้องใช้ API Key", "This endpoint does not require an API Key")}</Text>
              </View>
            </Pressable>
          </>
        ) : null}

        {!isBuiltIn ? (
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>API Key</Text>
            <TextInput
              style={[styles.input, isCustom && keyless && styles.inputDisabled]}
              value={isCustom && keyless ? "" : apiKey}
              onChangeText={setApiKey}
              placeholder={
                isCustom && keyless ? tr("ไม่จำเป็นสำหรับโหมด Keyless", "Not required for Keyless mode") : tr("กรอก API Key ของคุณ", "Enter your API Key")
              }
              placeholderTextColor={ink.inkSecondary}
              editable={!(isCustom && keyless)}
              autoCapitalize="none"
              secureTextEntry
            />
          </View>
        ) : (
          <View style={styles.tierCard}>
            <View style={styles.tierHeadRow}>
              <Text style={styles.tierTitle}>Built-in Free Tier</Text>
              <Text style={[styles.tierQuota, { color: theme.accentText }]}>
                {tr(`เหลือ ${quotaRemaining}/${quotaTotal} ครั้ง`, `${quotaRemaining} of ${quotaTotal} uses left`)}
              </Text>
            </View>
            <View style={[styles.quotaTrack, { backgroundColor: theme.soft }]}>
              <View
                style={[
                  styles.quotaFill,
                  { width: `${quotaPct}%`, backgroundColor: theme.accent },
                ]}
              />
            </View>
            <Text style={styles.tinyHint}>
              {tr(
                "ใช้งานโมเดลฟรีจากเซิร์ฟเวอร์โดยไม่ต้องกรอก API Key ส่วนตัว (หรือเลือกผู้ให้บริการ BYOK ด้านบนเพื่อไม่จำกัดโควตา)",
                "Use Sherlink's free built-in model without entering your own key (or pick a personal API provider above).",
              )}
            </Text>
          </View>
        )}

        <Pressable
          style={[styles.connectBtn, { backgroundColor: theme.accent }, saving && { opacity: 0.7 }]}
          disabled={saving}
          onPress={() => void handleSaveAndTest()}
        >
          {saving ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.connectBtnText}>{tr("เชื่อมต่อและทดสอบ AI", "Connect and test")}</Text>
          )}
        </Pressable>

        {!isBuiltIn && !isCustom ? (
          <Text style={styles.tinyHint}>
            {tr(
              "การทดสอบสำหรับ BYOK จะเรียกโมเดล 1 ครั้งสั้น ๆ เพื่อตรวจสอบ Key (อาจมีค่าใช้จ่ายเล็กน้อยจากผู้ให้บริการ)",
              "Testing BYOK makes one short model call to verify your key (minor provider usage charges may apply).",
            )}
          </Text>
        ) : null}

        {testResult ? (
          <View
            style={[
              styles.resultCard,
              testResult.ok
                ? isDark
                  ? { backgroundColor: "#142B1F", borderColor: "#22543D" }
                  : { backgroundColor: "#F0FDF4", borderColor: "#BBF7D0" }
                : { backgroundColor: ink.dangerBg, borderColor: ink.dangerBorder },
            ]}
          >
            <Ionicons
              name={testResult.ok ? "checkmark-circle" : "warning-outline"}
              size={18}
              color={testResult.ok ? ink.successText : ink.dangerText}
            />
            <Text
              style={[
                styles.resultText,
                { color: testResult.ok ? ink.successText : ink.dangerText },
              ]}
            >
              {testResult.message}
            </Text>
          </View>
        ) : null}

        <Pressable
          style={styles.mcpShortcutCard}
          onPress={() => router.push("/(tabs)/profile?openSecurity=1" as never)}
        >
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.mcpShortcutTitle}>
              {tr("เชื่อมต่อ AI ภายนอก (MCP Tokens)", "External AI Integrations (MCP Tokens)")}
            </Text>
            <Text style={styles.tinyHint}>
              {tr(
                "สร้างหรือจัดการ Token สำหรับ Claude Desktop / Cursor",
                "Create or manage access tokens for Claude Desktop / Cursor",
              )}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={ink.inkSecondary} />
        </Pressable>
      </ScrollView>

      {/* Dropdown Picker Modal */}
      <Modal
        visible={pickerOpen !== null}
        animationType="fade"
        transparent
        onRequestClose={() => setPickerOpen(null)}
      >
        <Pressable style={styles.pickerBackdrop} onPress={() => setPickerOpen(null)}>
          <View style={styles.pickerCard}>
            <Text style={styles.pickerTitle}>
              {pickerOpen === "provider" ? tr("เลือกผู้ให้บริการ AI", "Select AI provider") : tr("เลือกโมเดล", "Select model")}
            </Text>
            {pickerOpen === "provider"
              ? VENDOR_PRESETS.map((p) => {
                  const active = activePreset.id === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={[
                        styles.pickerOption,
                        active && { backgroundColor: theme.soft },
                      ]}
                      onPress={() => selectPreset(p)}
                    >
                      <Text
                        style={[
                          styles.pickerOptionTitle,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {p.label}
                      </Text>
                      <Text style={styles.pickerOptionSub}>{p.provider}</Text>
                    </Pressable>
                  );
                })
              : activePreset.models.map((m) => {
                  const active = model === m;
                  return (
                    <Pressable
                      key={m}
                      style={[
                        styles.pickerOption,
                        active && { backgroundColor: theme.soft },
                      ]}
                      onPress={() => {
                        setModel(m);
                        setPickerOpen(null);
                      }}
                    >
                      <Text
                        style={[
                          styles.pickerOptionTitle,
                          active && { color: theme.accentText, fontWeight: "700" },
                        ]}
                      >
                        {m}
                      </Text>
                    </Pressable>
                  );
                })}
          </View>
        </Pressable>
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
    center: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: ink.bgApp,
    },
    content: {
      paddingHorizontal: 16,
      paddingTop: 10,
      gap: 14,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    aiIconTile: {
      width: 42,
      height: 42,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
    },
    pageHeading: {
      fontSize: 24,
      fontWeight: "800",
      color: ink.inkPrimary,
    },
    pageSub: {
      fontSize: 13.5,
      color: ink.inkSecondary,
      lineHeight: 20,
      marginTop: -4,
    },
    fieldGroup: {
      gap: 6,
    },
    fieldLabel: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    selectTrigger: {
      height: 48,
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    selectTriggerText: {
      fontSize: 14.5,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    input: {
      height: 48,
      backgroundColor: ink.bgInput,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      fontSize: 14.5,
      color: ink.inkStrong,
    },
    inputDisabled: {
      opacity: 0.55,
    },
    keylessBox: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      padding: 13,
    },
    keylessCheckbox: {
      width: 22,
      height: 22,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: ink.borderInput,
      backgroundColor: ink.bgCard,
      alignItems: "center",
      justifyContent: "center",
    },
    keylessTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    tierCard: {
      backgroundColor: ink.bgMuted,
      borderWidth: 1,
      borderColor: ink.borderLight,
      borderRadius: 16,
      padding: 14,
      gap: 8,
    },
    tierHeadRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    tierTitle: {
      fontSize: 13.5,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
    tierQuota: {
      fontSize: 12.5,
      fontWeight: "700",
    },
    quotaTrack: {
      height: 6,
      borderRadius: 999,
      overflow: "hidden",
    },
    quotaFill: {
      height: "100%",
      borderRadius: 999,
    },
    tinyHint: {
      fontSize: 12,
      color: ink.inkSecondary,
      lineHeight: 18,
    },
    connectBtn: {
      height: 48,
      borderRadius: 24,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 4,
    },
    connectBtnText: {
      color: "#FFFFFF",
      fontSize: 15,
      fontWeight: "700",
    },
    resultCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
    },
    resultText: {
      flex: 1,
      fontSize: 13,
      fontWeight: "700",
    },
    pickerBackdrop: {
      flex: 1,
      backgroundColor: isDark ? "rgba(0, 0, 0, 0.65)" : "rgba(23, 23, 33, 0.45)",
      justifyContent: "center",
      padding: 20,
    },
    pickerCard: {
      backgroundColor: ink.bgElevated,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: ink.borderCard,
      padding: 16,
      gap: 6,
    },
    pickerTitle: {
      fontSize: 16,
      fontWeight: "800",
      color: ink.inkPrimary,
      marginBottom: 6,
    },
    pickerOption: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 12,
    },
    pickerOptionTitle: {
      fontSize: 14.5,
      fontWeight: "600",
      color: ink.inkStrong,
    },
    pickerOptionSub: {
      fontSize: 12,
      color: ink.inkSecondary,
    },
    mcpShortcutCard: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      backgroundColor: ink.bgCard,
      borderWidth: 1,
      borderColor: ink.borderCard,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 56,
    },
    mcpShortcutTitle: {
      fontSize: 14,
      fontWeight: "700",
      color: ink.inkPrimary,
    },
  });
