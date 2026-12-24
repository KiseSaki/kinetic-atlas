import { Minus, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { formatValue, generateScaleRange, getScale, scaleToValue, stepValue, valueToIndex } from '@/services/numeric-wheel-service';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { radii, spacing, touchTargets, typography } = appearanceTokens;

export interface NumericWheelPickerProps {
  label: string;
  unit: string;
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  initialValue?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export function NumericWheelPicker({ label, unit, value, min, max, step = 1, initialValue = min, disabled = false, onChange }: NumericWheelPickerProps) {
  const { theme: { colors } } = useAppearance();
  const { fontScale } = useWindowDimensions();
  const itemHeight = Math.max(38, Math.ceil(typography.body.lineHeight * fontScale) + 8);
  const wheelHeight = itemHeight * 3;
  const scale = useMemo(() => getScale(step), [step]);
  const items = useMemo(() => generateScaleRange(min, max, step, scale), [min, max, step, scale]);
  const selectedIndex = valueToIndex(value, items, scale, initialValue);
  const [center, setCenter] = useState(selectedIndex);
  const [focused, setFocused] = useState(false);
  const displayValue = value ?? initialValue;
  const displayText = `${formatValue(displayValue, scale)} ${unit}`;
  const accessibleValue = value === undefined ? `未设置，起始值 ${displayText}` : displayText;
  const wheel = useRef<FlatList<number>>(null);
  const slider = useRef<View>(null);
  const dragging = useRef(false);
  const draftValue = useRef(displayValue);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = useCallback(() => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
    settleTimer.current = null;
  }, []);

  useEffect(() => {
    draftValue.current = displayValue;
    dragging.current = false;
    stopTimer();
    wheel.current?.scrollToOffset({ offset: selectedIndex * itemHeight, animated: false });
  }, [displayValue, itemHeight, selectedIndex, stopTimer]);
  useEffect(() => stopTimer, [stopTimer]);

  const commit = useCallback((next: number, explicit = false) => {
    if (draftValue.current === next && !explicit) return;
    draftValue.current = next;
    onChange(next);
  }, [onChange]);

  const settle = useCallback((index: number) => {
    stopTimer();
    if (!dragging.current) return;
    dragging.current = false;
    const clamped = Math.min(items.length - 1, Math.max(0, index));
    commit(scaleToValue(items[clamped]!, scale));
  }, [commit, items, scale, stopTimer]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.min(items.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.y / itemHeight)));
    setCenter(index);
    if (!dragging.current) return;
    stopTimer();
    settleTimer.current = setTimeout(() => settle(index), 180);
  };

  const adjust = useCallback((delta: number) => {
    if (disabled) return;
    stopTimer();
    dragging.current = false;
    const next = stepValue(draftValue.current, delta, min, max, step, scale);
    const index = valueToIndex(next, items, scale, initialValue);
    wheel.current?.scrollToOffset({ offset: index * itemHeight, animated: false });
    setCenter(index);
    commit(next);
  }, [disabled, stopTimer, min, max, step, scale, items, initialValue, itemHeight, commit]);

  useEffect(() => {
    if (Platform.OS !== 'web' || disabled) return;
    const element = slider.current as unknown as HTMLElement | null;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      const delta = event.deltaY > 0 ? 1 : -1;
      // 在边界把滚动交还给外层页面。
      if (stepValue(draftValue.current, delta, min, max, step, scale) === draftValue.current) return;
      event.preventDefault();
      adjust(delta);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      adjust(event.key === 'ArrowUp' ? 1 : -1);
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    element.addEventListener('keydown', handleKey);
    return () => {
      element.removeEventListener('wheel', handleWheel);
      element.removeEventListener('keydown', handleKey);
    };
  }, [adjust, disabled, min, max, step, scale]);

  const minusDisabled = disabled || displayValue <= min;
  const plusDisabled = disabled || displayValue >= max;
  return (
    <View style={styles.field}>
      <Text style={[typography.body, { color: colors.textPrimary }]}>{label}</Text>
      <View style={styles.row}>
        <Pressable accessibilityLabel={`减少${label}`} accessibilityRole="button" disabled={minusDisabled}
          aria-disabled={minusDisabled} onPress={() => adjust(-1)} style={[styles.button, { backgroundColor: colors.surfaceRaised }]}>
          <Minus color={minusDisabled ? colors.textDisabled : colors.textPrimary} size={18} />
        </Pressable>
        <View ref={slider} tabIndex={disabled ? -1 : 0} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          accessibilityRole="adjustable" accessibilityLabel={label} accessibilityState={{ disabled }}
          accessibilityHint="用上下键、滑动或加减按钮调整"
          accessibilityValue={{ min, max, now: displayValue, text: accessibleValue }}
          aria-valuemin={min} aria-valuemax={max} aria-valuenow={displayValue} aria-valuetext={accessibleValue} aria-disabled={disabled}
          accessibilityActions={[{ name: 'increment', label: `增加${label}` }, { name: 'decrement', label: `减少${label}` }]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') adjust(1);
            if (event.nativeEvent.actionName === 'decrement') adjust(-1);
          }}
          style={[styles.wheel, { height: wheelHeight, backgroundColor: colors.surfaceInset, borderColor: focused ? colors.focusRing : colors.controlBorder }]}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden>
            <FlatList ref={wheel} data={items} keyExtractor={(item) => String(item)}
              renderItem={({ item, index }) => (
                <View style={[styles.item, { height: itemHeight }]}>
                  <Text style={[typography.body, { color: index === center ? colors.textPrimary : colors.textSecondary,
                    fontWeight: index === center ? '700' : '400' }]}>{formatValue(scaleToValue(item, scale), scale)}</Text>
                </View>
              )}
              getItemLayout={(_, index) => ({ length: itemHeight, offset: itemHeight * (index + 1), index })}
              initialScrollIndex={selectedIndex}
              snapToInterval={itemHeight} decelerationRate="fast" showsVerticalScrollIndicator={false}
              scrollEnabled={!disabled} nestedScrollEnabled onScroll={onScroll} scrollEventThrottle={16}
              onScrollBeginDrag={() => { dragging.current = true; }}
              onMomentumScrollEnd={(event) => settle(Math.round(event.nativeEvent.contentOffset.y / itemHeight))}
              contentContainerStyle={{ paddingVertical: itemHeight }} style={{ height: wheelHeight }} />
          </View>
          <View style={[styles.centerLine, { top: itemHeight, height: itemHeight, borderColor: colors.divider }]} pointerEvents="none" />
        </View>
        <Pressable accessibilityLabel={`增加${label}`} accessibilityRole="button" disabled={plusDisabled}
          aria-disabled={plusDisabled} onPress={() => adjust(1)} style={[styles.button, { backgroundColor: colors.surfaceRaised }]}>
          <Plus color={plusDisabled ? colors.textDisabled : colors.textPrimary} size={18} />
        </Pressable>
      </View>
      {value === undefined && !disabled ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`将${label}设为 ${displayText}`} onPress={() => commit(displayValue, true)}
          style={styles.setValue}>
          <Text style={[typography.supporting, { color: colors.actionPrimary }]}>使用 {displayText}</Text>
        </Pressable>
      ) : <Text style={[typography.supporting, { color: colors.textSecondary }]}>{accessibleValue}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flexGrow: 1, flexBasis: 212, minWidth: 0, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  button: { width: touchTargets.android, height: touchTargets.android, borderRadius: radii.control, alignItems: 'center', justifyContent: 'center' },
  wheel: { flex: 1, minWidth: 50, borderRadius: radii.control, borderWidth: 2, overflow: 'hidden' },
  item: { alignItems: 'center', justifyContent: 'center' },
  centerLine: { position: 'absolute', left: 0, right: 0, borderTopWidth: 1, borderBottomWidth: 1 },
  setValue: { minHeight: touchTargets.minimum, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: spacing.sm },
});
