import { Tabs, useIsFocused } from 'expo-router';
import { useMemo, useState, type ComponentProps } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PillNavigation } from '@/components/navigation/PillNavigation';
import { pillRailHeight, type PillPage } from '@/components/navigation/pill-geometry';
import { pillPageForRoute, pressPillTab } from '@/components/navigation/pill-tab-routing';
import { TabSceneMotionProvider, tabSceneLayout } from '@/components/navigation/TabSceneMotion';
import { FloatingTabBarContext, floatingTabBarHeight } from '@/components/screen-layout';
import { useTabKeyboard } from '@/hooks/use-tab-keyboard';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

function FloatingPillBar({ state, navigation, bottom, left, right }: TabBarProps & {
  bottom: number;
  left: number;
  right: number;
}) {
  const selectedRoute = state.routes[state.index];
  const selectedPage = pillPageForRoute(selectedRoute?.name);

  function selectPage(page: PillPage) {
    return pressPillTab(navigation.getState, page, (target) => !navigation.emit({
      type: 'tabPress', target, canPreventDefault: true,
    }).defaultPrevented, navigation.dispatch);
  }

  function longPressPage(page: PillPage) {
    const route = state.routes.find(({ name }) => name === page);
    if (route) navigation.emit({ type: 'tabLongPress', target: route.key });
  }

  return (
    <View pointerEvents="box-none" style={[styles.floating, { bottom, left, right }]}>
      <PillNavigation
        selectedPage={selectedPage}
        backdropSourceKey={selectedRoute?.key}
        onSelectPage={selectPage}
        onLongPressPage={longPressPage}
      />
    </View>
  );
}

export default function TabLayout() {
  const { bottom, left, right } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const focused = useIsFocused();
  const keyboardVisible = useTabKeyboard();
  const [modalVisible, setModalVisible] = useState(false);
  const showBar = focused && !keyboardVisible && !modalVisible;
  const railHeight = pillRailHeight(fontScale);
  // 详情和筛选盖住标签页时保持列表末尾的滚动范围。
  const overlayHeight = focused && keyboardVisible && !modalVisible ? 0 : floatingTabBarHeight(railHeight, bottom);
  const tabBar = useMemo(() => ({ overlayHeight, setModalVisible }), [overlayHeight]);

  return (
    <FloatingTabBarContext.Provider value={tabBar}>
      <Tabs
        backBehavior="history"
        layout={({ state, children }) => <TabSceneMotionProvider route={state.routes[state.index]!}>{children}</TabSceneMotionProvider>}
        screenLayout={tabSceneLayout}
        screenOptions={{ headerShown: false }}
        tabBar={(props) => showBar ? <FloatingPillBar {...props} bottom={overlayHeight - railHeight} left={left} right={right} /> : null}
      >
        <Tabs.Screen name="index" options={{ title: '首页' }} />
        <Tabs.Screen name="library" options={{ title: '动作库' }} />
        <Tabs.Screen name="muscles" options={{ title: '肌群图谱', href: null }} />
        <Tabs.Screen name="diary" options={{ title: '日历' }} />
        <Tabs.Screen name="training" options={{ title: '训练' }} />
        <Tabs.Screen name="profile" options={{ title: '我的' }} />
      </Tabs>
    </FloatingTabBarContext.Provider>
  );
}

const styles = StyleSheet.create({
  floating: { position: 'absolute', zIndex: 3, alignItems: 'center' },
});
