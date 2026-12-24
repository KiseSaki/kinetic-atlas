import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform, Pressable, StyleSheet, Text, useWindowDimensions, View,
  type FocusEvent, type GestureResponderEvent, type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useDerivedValue } from 'react-native-reanimated';
import type { AppearanceColors } from '@/theme/appearance';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';
import { PillGlassBackdrop, PillGlassInk } from './PillGlassInk';
import { PillIcon } from './PillIcon';
import { PILL_ICON_SIZE, PILL_LABEL_SIZE, PILL_LABELS, pillGlassPalette, pillLens } from './pill-glass';
import { PILL_INSET, PILL_PAGES, pillGeometry, pillRailHeight, type PillPage } from './pill-geometry';
import { PILL_RAIL_MARGIN, PILL_RAIL_MAX_WIDTH, pillRailTransform } from './pill-rail-motion';
import { cancelPillFocus, usePillMotion, usePillPageGesture } from './use-pill-motion';

interface PillNavigationProps {
  selectedPage: PillPage;
  backdropSourceKey?: string | undefined;
  onSelectPage: (page: PillPage) => PillPage;
  onLongPressPage?: (page: PillPage) => void;
  refractionEnabled?: boolean;
}

interface PageControlProps {
  page: PillPage;
  selected: boolean;
  tabbable: boolean;
  palette: AppearanceColors;
  motion: ReturnType<typeof usePillMotion>;
  setRef: (view: View | null) => void;
  onFocus: () => void;
  onBlur: () => void;
  onSelectPage: (page: PillPage) => PillPage;
  onLongPressPage: ((page: PillPage) => void) | undefined;
  onKey: (key: string) => boolean;
}

function isWebNonPointerPress(event: GestureResponderEvent) {
  // Web 的读屏激活是零次点击计数，物理点按由手势提交。
  const nativeEvent = event.nativeEvent as GestureResponderEvent['nativeEvent'] & { detail?: number };
  return event.type === 'click' && nativeEvent?.detail === 0;
}

function keyboardFocusVisible(event: FocusEvent) {
  if (Platform.OS !== 'web') return true;
  const target: unknown = event.nativeEvent.target;
  return target instanceof Element && target.matches(':focus-visible');
}

function isActivationKey(key: string) {
  return key === 'Enter' || key === ' ' || key === 'Spacebar';
}

function PageControl({
  page, selected, tabbable, palette, motion, setRef, onFocus, onBlur, onSelectPage, onLongPressPage, onKey,
}: PageControlProps) {
  const gesture = usePillPageGesture(page, motion, onSelectPage, onLongPressPage);
  const [focusVisible, setFocusVisible] = useState(false);
  const activationKey = useRef<string | null>(null);
  const activate = () => { onSelectPage(page); };
  const webKeys = Platform.OS === 'web' ? {
    onKeyDown: (event: { key: string; repeat?: boolean; preventDefault: () => void }) => {
      if (isActivationKey(event.key)) {
        event.preventDefault();
        setFocusVisible(true);
        if (!event.repeat) activationKey.current = event.key;
      } else if (onKey(event.key)) {
        event.preventDefault();
      }
    },
    onKeyUp: (event: { key: string; preventDefault: () => void }) => {
      if (!isActivationKey(event.key)) return;
      event.preventDefault();
      if (activationKey.current !== event.key) return;
      activationKey.current = null;
      activate();
    },
  } : {};

  return (
    <GestureDetector gesture={gesture} touchAction="pan-y" enableContextMenu={false}>
      <View collapsable={false} style={styles.slot}>
        <Pressable
          {...webKeys}
          ref={setRef}
          accessible
          accessibilityRole="tab"
          accessibilityLabel={PILL_LABELS[page]}
          accessibilityState={{ selected }}
          aria-selected={selected}
          onAccessibilityTap={Platform.OS === 'ios' ? activate : undefined}
          accessibilityActions={Platform.OS === 'android' ? [{ name: 'activate' }] : undefined}
          onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'activate') activate(); }}
          onPress={Platform.OS === 'web' ? (event) => { if (isWebNonPointerPress(event)) activate(); } : undefined}
          tabIndex={Platform.OS === 'web' ? (tabbable ? 0 : -1) : undefined}
          onFocus={(event) => { setFocusVisible(keyboardFocusVisible(event)); onFocus(); }}
          onBlur={() => {
            activationKey.current = null;
            setFocusVisible(false);
            onBlur();
          }}
          style={[styles.tab, focusVisible && { borderColor: palette.focusRing }]}
        />
      </View>
    </GestureDetector>
  );
}

export function PillNavigation({ selectedPage, backdropSourceKey, onSelectPage, onLongPressPage, refractionEnabled = true }: PillNavigationProps) {
  const { theme } = useAppearance();
  const { colors } = theme;
  const dark = theme.scheme === 'dark';
  const glass = pillGlassPalette(dark);
  const { fontScale } = useWindowDimensions();
  const barHeight = pillRailHeight(fontScale);
  const [measured, setMeasured] = useState({ width: 0, height: 0 });
  const layout = useMemo(() => pillGeometry(measured.width, measured.height), [measured]);
  const motion = usePillMotion(layout, selectedPage);
  const [focused, setFocused] = useState<PillPage | null>(null);
  const [inkReady, setInkReady] = useState(false);
  const tabs = useRef<Partial<Record<PillPage, View | null>>>({});
  const selectCurrent = useRef(onSelectPage);
  const longPressCurrent = useRef(onLongPressPage);
  useEffect(() => { selectCurrent.current = onSelectPage; }, [onSelectPage]);
  useEffect(() => { longPressCurrent.current = onLongPressPage; }, [onLongPressPage]);
  const selectPage = useCallback((page: PillPage) => selectCurrent.current(page), []);
  const longPressPage = useCallback((page: PillPage) => { longPressCurrent.current?.(page); }, []);

  function onLayout({ nativeEvent }: LayoutChangeEvent) {
    const { width, height } = nativeEvent.layout;
    setMeasured((previous) => previous.width === width && previous.height === height ? previous : { width, height });
  }

  function onKey(page: PillPage, key: string) {
    if (key === 'Escape') {
      cancelPillFocus(motion);
      return true;
    }
    const index = PILL_PAGES.indexOf(page);
    const last = PILL_PAGES.length - 1;
    const next = key === 'Home' ? PILL_PAGES[0]
      : key === 'End' ? PILL_PAGES[last]
      : key === 'ArrowLeft' ? PILL_PAGES[(index + last) % PILL_PAGES.length]
      : key === 'ArrowRight' ? PILL_PAGES[(index + 1) % PILL_PAGES.length]
      : undefined;
    if (!next) return false;
    tabs.current[next]?.focus();
    return true;
  }

  const lens = useDerivedValue(() => pillLens(
    motion.layout.value, motion.center.value, motion.pressure.value,
    motion.reduced.value, motion.selected.value,
  ), [motion]);
  const deformation = useAnimatedStyle(() => {
    const { translateY, scaleX, scaleY } = pillRailTransform(motion.rail.value);
    return {
      transform: [{ translateY }, { scaleX }, { scaleY }],
    };
  });
  const restStyle = useAnimatedStyle(() => {
    const current = motion.layout.value;
    const rest = pillLens(current, motion.center.value, 0, true, motion.selected.value);
    return {
      opacity: current.width > 0 ? 1 - lens.value.pressure : 0,
      width: rest.halfWidth * 2,
      height: rest.halfHeight * 2,
      borderRadius: Math.min(rest.halfWidth, rest.halfHeight),
      left: rest.center - rest.halfWidth,
      top: current.height / 2 - rest.halfHeight,
    };
  });
  const lensStyle = useAnimatedStyle(() => {
    const { pressure, center, halfHeight, halfWidth } = lens.value;
    return {
      opacity: motion.layout.value.width > 0 ? pressure : 0,
      width: halfWidth * 2,
      height: halfHeight * 2,
      borderRadius: Math.min(halfWidth, halfHeight),
      left: center - halfWidth,
      top: motion.layout.value.height / 2 - halfHeight,
    };
  });

  function target(page: PillPage) {
    return (
      <PageControl
        key={page}
        page={page}
        selected={page === selectedPage}
        tabbable={page === (focused ?? selectedPage)}
        palette={colors}
        motion={motion}
        setRef={(view) => { tabs.current[page] = view; }}
        onFocus={() => setFocused(page)}
        onBlur={() => {
          setFocused((previous) => previous === page ? null : previous);
          cancelPillFocus(motion, page);
        }}
        onSelectPage={selectPage}
        onLongPressPage={onLongPressPage ? longPressPage : undefined}
        onKey={(key) => onKey(page, key)}
      />
    );
  }

  return (
    <View pointerEvents="box-none" style={styles.container}>
      <View pointerEvents="box-none" onLayout={onLayout} style={[styles.bar, { minHeight: barHeight }]}>
        {/* 动画作用于完整的视觉层，外面的五个手势与键盘命中区域保持原位。 */}
        <Animated.View
          testID="pill-navigation-visual"
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.visual, deformation]}
        >
          <PillGlassBackdrop dark={dark} sourceKey={backdropSourceKey} lens={lens} refractionEnabled={refractionEnabled} inkReady={inkReady} />
          <Animated.View style={[styles.rest, { backgroundColor: inkReady ? glass.restUnderRail : glass.rest }, restStyle]} />
          <PillGlassInk
            layout={layout}
            theme={theme}
            fontScale={fontScale}
            lens={lens}
            refractionEnabled={refractionEnabled}
            onInkReady={setInkReady}
          />
          <Animated.View
            testID="pill-navigation-lens"
            style={[styles.lens, !inkReady && {
              borderWidth: StyleSheet.hairlineWidth, borderColor: glass.fringe,
              borderTopColor: dark ? '#F1DEFF9E' : '#FFFFFFF2',
              borderBottomColor: dark ? '#AC8DCB60' : '#FFFFFF9E',
              backgroundColor: glass.lensTint,
            }, lensStyle]}
          />
          {!inkReady && (
            <View style={styles.ink}>
              {PILL_PAGES.map((page) => (
                <View key={page} style={styles.slot}>
                  <View style={styles.tab}>
                    <PillIcon page={page} size={PILL_ICON_SIZE} color={page === selectedPage ? colors.navigationSelectedIcon : colors.textPrimary} />
                    <Text numberOfLines={1} style={[styles.label, {
                      color: page === selectedPage ? colors.navigationSelectedLabel : colors.textPrimary,
                    }]}>{PILL_LABELS[page]}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </Animated.View>
        <View accessibilityRole="tablist" accessibilityLabel="主导航" testID="pill-navigation-ink" style={styles.ink}>
          {PILL_PAGES.map(target)}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%', paddingHorizontal: PILL_RAIL_MARGIN, alignItems: 'center' },
  bar: { width: '100%', maxWidth: PILL_RAIL_MAX_WIDTH, borderRadius: appearanceTokens.radii.pill, justifyContent: 'center' },
  visual: { ...StyleSheet.absoluteFill },
  ink: { ...StyleSheet.absoluteFill, left: PILL_INSET, right: PILL_INSET, flexDirection: 'row' },
  slot: { flex: 1, minWidth: 0 },
  tab: {
    flex: 1, minHeight: appearanceTokens.touchTargets.android, gap: 2,
    justifyContent: 'center', alignItems: 'center', borderRadius: 20, borderWidth: 1, borderColor: 'transparent',
  },
  label: { ...appearanceTokens.typography.navigation, fontSize: PILL_LABEL_SIZE, textAlign: 'center' },
  rest: { position: 'absolute' },
  lens: { position: 'absolute' },
});
