import React, { useEffect, useRef } from "react";
import { ActivityIndicator, StyleSheet, Text, View, useColorScheme } from "react-native";
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import { extractSharedPayloadFromRoute } from "../src/shareIntent";
import { getThemePageBg, loadSession, loadThemeMode, recordAuthDebugEvent } from "../src/storage";
import { useI18n } from "../src/useI18n";

export default function ShareRouteScreen() {
  const { tr } = useI18n();
  const router = useRouter();
  const systemScheme = useColorScheme();
  const params = useLocalSearchParams<{
    url?: string | string[];
    text?: string | string[];
    title?: string | string[];
  }>();
  const liveUrl = Linking.useURL();
  const handledKeyRef = useRef<string>("");
  const [bgColor, setBgColor] = React.useState("#F6F3EC");

  useEffect(() => {
    void loadThemeMode()
      .then((mode) => setBgColor(getThemePageBg(mode, systemScheme)))
      .catch(() => {});
  }, [systemScheme]);

  useEffect(() => {
    let active = true;
    const key = [
      Array.isArray(params.url) ? params.url[0] : params.url || "",
      Array.isArray(params.text) ? params.text[0] : params.text || "",
      Array.isArray(params.title) ? params.title[0] : params.title || "",
      liveUrl || "",
    ].join("|");

    if (handledKeyRef.current === key && key !== "|||") {
      return;
    }

    async function forwardShare() {
      const initialUrl = await Linking.getInitialURL().catch(() => null);
      if (!active) return;

      const extracted = extractSharedPayloadFromRoute(params, liveUrl || initialUrl);
      const session = await loadSession().catch(() => null);
      if (!active) return;

      handledKeyRef.current = key;
      const hasSession = Boolean(session?.access_token);
      recordAuthDebugEvent(
        "share_route",
        `hasUrl=${Boolean(extracted?.url)} hasSession=${hasSession}`,
      );

      if (extracted?.url) {
        router.replace({
          pathname: hasSession ? "/(tabs)" : "/login",
          params: {
            sharedUrl: extracted.url,
            sharedTitle: extracted.title || "",
          },
        });
        return;
      }

      router.replace(hasSession ? "/(tabs)" : "/login");
    }

    void forwardShare();
    return () => {
      active = false;
    };
  }, [liveUrl, params.text, params.title, params.url, router]);

  return (
    <View style={[styles.root, { backgroundColor: bgColor }]}>
      <ActivityIndicator size="large" color="#C72D2D" />
      <Text style={styles.text}>
        {tr("กำลังเปิดหน้าบันทึกลิงก์...", "Opening link saver...")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    padding: 24,
  },
  text: {
    fontSize: 14,
    fontWeight: "600",
    color: "#6B6762",
    textAlign: "center",
  },
});
