import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Tabs } from "expo-router";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppColors } from "../../src/useAppColors";
import { useI18n } from "../../src/useI18n";

const VISIBLE_TABS: Record<
  string,
  {
    labelKey: string;
    renderIcon: (color: string, focused: boolean) => React.ReactNode;
  }
> = {
  index: {
    labelKey: "navHome",
    renderIcon: (color, focused) => (
      <Ionicons name={focused ? "home" : "home-outline"} size={22} color={color} />
    ),
  },
  folders: {
    labelKey: "navFolders",
    renderIcon: (color, focused) => (
      <Ionicons name={focused ? "folder" : "folder-outline"} size={22} color={color} />
    ),
  },
  ai: {
    labelKey: "navAi",
    renderIcon: (color) => (
      <MaterialCommunityIcons name="robot-outline" size={22} color={color} />
    ),
  },
  profile: {
    labelKey: "navProfile",
    renderIcon: (color, focused) => (
      <Ionicons name={focused ? "person-circle" : "person-circle-outline"} size={23} color={color} />
    ),
  },
};

type ExpoTabBarBaseProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>["tabBar"]>>[0];

interface CustomTabBarProps extends ExpoTabBarBaseProps {
  bottomOffset: number;
  isDark: boolean;
  ink: ReturnType<typeof useAppColors>["ink"];
  theme: ReturnType<typeof useAppColors>["theme"];
  t: (key: string) => string;
}

function FigmaFloatingTabBar({ state, navigation, bottomOffset, isDark, ink, theme, t }: CustomTabBarProps) {
  const activeRouteKey = state.routes[state.index]?.key;
  const visibleRoutes = state.routes.filter((r) => Boolean(VISIBLE_TABS[r.name]));

  return (
    <View style={[styles.wrap, { bottom: bottomOffset }]} pointerEvents="box-none">
      <View
        style={[
          styles.pill,
          isDark && {
            backgroundColor: ink.bgCard,
            borderColor: ink.borderCard,
          },
        ]}
      >
        {visibleRoutes.map((route) => {
          const meta = VISIBLE_TABS[route.name];
          const focused = route.key === activeRouteKey;
          const color = focused ? theme.accentText : ink.inkNav;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              style={[
                styles.item,
                focused && { backgroundColor: theme.soft },
              ]}
              onPress={() => {
                const evt = navigation.emit({
                  type: "tabPress",
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!focused && !evt.defaultPrevented) {
                  navigation.navigate(route.name, route.params);
                }
              }}
              onLongPress={() => {
                navigation.emit({
                  type: "tabLongPress",
                  target: route.key,
                });
              }}
            >
              {meta.renderIcon(color, focused)}
              <Text
                style={[
                  styles.label,
                  { color, fontWeight: focused ? "700" : "600" },
                ]}
                numberOfLines={1}
              >
                {t(meta.labelKey)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const bottomOffset = Math.max(12, insets.bottom);
  const { isDark, ink, theme } = useAppColors();
  const { t } = useI18n();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: ink.bgApp },
      }}
      tabBar={(props) => (
        <FigmaFloatingTabBar
          {...props}
          bottomOffset={bottomOffset}
          isDark={isDark}
          ink={ink}
          theme={theme}
          t={t}
        />
      )}
    >
      <Tabs.Screen name="index" options={{ title: t("navHome") }} />
      <Tabs.Screen name="folders" options={{ title: t("navFolders") }} />
      <Tabs.Screen name="ai" options={{ title: "AI" }} />
      <Tabs.Screen name="profile" options={{ title: t("navProfile") }} />
      <Tabs.Screen name="favorites" options={{ href: null, title: t("navFavorites") }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 14,
    right: 14,
    zIndex: 20,
  },
  pill: {
    height: 68,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#FFFFFF",
    borderRadius: 32,
    borderWidth: 1,
    borderColor: "#EFEFEF",
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    shadowColor: "#1A1A1A",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 16,
    elevation: 10,
  },
  item: {
    flex: 1,
    height: 54,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  label: {
    fontSize: 11,
    lineHeight: 14,
  },
});
