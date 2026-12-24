import { createContext, useContext, useState, type PropsWithChildren, type ReactElement } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { useContentReveal } from '@/hooks/use-content-reveal';
import { useWebInert } from '@/hooks/use-web-inert';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { pillGlassScreenLayout } from './PillLiveGlass';
import { PILL_SLOT } from './pill-geometry';
import { pillPageForRoute } from './pill-tab-routing';
import { useReducedMotionPreference } from './use-pill-motion';

interface TabScene {
  routeKey: string;
  slot: number;
  offset: number;
}

const TabSceneContext = createContext<{ scene: TabScene; reduced: boolean } | null>(null);

export function TabSceneMotionProvider({ route, children }: PropsWithChildren<{ route: { key: string; name: string } }>) {
  const slot = PILL_SLOT[pillPageForRoute(route.name)];
  const [scene, setScene] = useState<TabScene>({ routeKey: route.key, slot, offset: 0 });
  const reduced = useReducedMotionPreference();
  if (scene.routeKey !== route.key) {
    setScene({ routeKey: route.key, slot, offset: Math.sign(slot - scene.slot) * 14 });
  }

  return <TabSceneContext.Provider value={{ scene, reduced }}>{children}</TabSceneContext.Provider>;
}

function TabSceneContent({ routeKey, children }: PropsWithChildren<{ routeKey: string }>) {
  const motion = useContext(TabSceneContext);
  const { colors } = useScreenTheme();
  const active = motion === null || motion.scene.routeKey === routeKey;
  const offset = active && !motion?.reduced ? motion?.scene.offset ?? 0 : 0;
  const progress = useContentReveal(active ? routeKey : '', offset !== 0, appearanceTokens.motion.navigationSnap, offset !== 0);
  const inert = useWebInert(!active);

  return (
    <View
      ref={inert}
      aria-hidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      pointerEvents={active ? 'auto' : 'none'}
      style={[styles.scene, { backgroundColor: colors.page }]}
    >
      <Animated.View testID="tab-scene-content" style={[styles.content, offset !== 0 && {
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }),
        transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [offset, 0] }) }],
      }]}>
        {children}
      </Animated.View>
    </View>
  );
}

export function tabSceneLayout({ route, children }: { route: { key: string }; children: ReactElement }) {
  // 只移动采样容器内部的内容，固定主题底色和玻璃的采样范围。
  const content = <TabSceneContent routeKey={route.key}>{children}</TabSceneContent>;
  return pillGlassScreenLayout?.({ route, children: content }) ?? content;
}

const styles = StyleSheet.create({
  scene: { flex: 1, overflow: 'hidden' },
  content: { flex: 1 },
});
