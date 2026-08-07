import { Minus, Plus } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  formatValue,
  generateScaleRange,
  getScale,
  scaleToValue,
  stepValue,
  valueToIndex,
} from '@/services/numeric-wheel-service';
import { colors, radii, spacing, typography } from '@/theme/tokens';

const ITEM_HEIGHT = 36;
const VISIBLE_ITEMS = 3;
const WHEEL_HEIGHT = ITEM_HEIGHT * VISIBLE_ITEMS;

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

export function NumericWheelPicker({
  label,
  unit,
  value,
  min,
  max,
  step = 1,
  initialValue = min,
  disabled = false,
  onChange,
}: NumericWheelPickerProps) {
  const scale = useMemo(() => getScale(step), [step]);
  const scaleRange = useMemo(() => generateScaleRange(min, max, step, scale), [min, max, step, scale]);

  const displayValue = value ?? initialValue;
  const initialIndex = useMemo(
    () => valueToIndex(value, scaleRange, scale, initialValue),
    [value, scaleRange, scale, initialValue],
  );

  const flatListRef = useRef<FlatList<number>>(null);
  const containerRef = useRef<View>(null);
  const [centerIndex, setCenterIndex] = useState(initialIndex);
  const scrollEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentValueRef = useRef(displayValue);
  const isFirstRender = useRef(true);
  const hasInteracted = useRef(false);

  /** 提交最终值（去重，避免重复调用 onChange） */
  const commitValue = useCallback(
    (index: number) => {
      const clamped = Math.max(0, Math.min(scaleRange.length - 1, index));
      const newValue = scaleToValue(scaleRange[clamped]!, scale);
      if (newValue !== currentValueRef.current) {
        currentValueRef.current = newValue;
        onChange(newValue);
      }
    },
    [scaleRange, scale, onChange],
  );

  /** 同步外部 value 变化（跳过首次渲染，由 initialScrollIndex 处理） */
  useEffect(() => {
    const nextValue = value ?? initialValue;
    currentValueRef.current = nextValue;
    if (isFirstRender.current) {
      isFirstRender.current = false;
      return;
    }
    const newIndex = valueToIndex(value, scaleRange, scale, initialValue);
    hasInteracted.current = false;
    if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    flatListRef.current?.scrollToOffset({ offset: newIndex * ITEM_HEIGHT, animated: true });
  }, [value, scaleRange, scale, initialValue]);

  /** 滚动事件：更新中心索引并防抖提交 */
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.y;
      const index = Math.round(offset / ITEM_HEIGHT);
      const clamped = Math.max(0, Math.min(scaleRange.length - 1, index));
      if (clamped !== centerIndex) {
        setCenterIndex(clamped);
      }
      // FlatList 的初始定位和外部 value 变化也会触发 onScroll，不能把它们当成用户输入保存。
      if (!hasInteracted.current) return;
      if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
      scrollEndTimer.current = setTimeout(() => {
        if (!hasInteracted.current) return;
        commitValue(clamped);
        hasInteracted.current = false;
      }, 200);
    },
    [scaleRange.length, centerIndex, commitValue],
  );

  /** 动量滚动结束（移动端主要触发点） */
  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offset = event.nativeEvent.contentOffset.y;
      const index = Math.round(offset / ITEM_HEIGHT);
      if (!hasInteracted.current) return;
      if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
      commitValue(index);
      hasInteracted.current = false;
    },
    [commitValue],
  );

  /** 加减按钮：立即提交并滚动到目标位置 */
  const adjust = useCallback(
    (delta: number) => {
      if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
      hasInteracted.current = false;
      const current = currentValueRef.current;
      const next = stepValue(current, delta, min, max, step, scale);
      const newIndex = valueToIndex(next, scaleRange, scale, initialValue);
      flatListRef.current?.scrollToOffset({ offset: newIndex * ITEM_HEIGHT, animated: true });
      setCenterIndex(newIndex);
      if (next !== current) {
        currentValueRef.current = next;
        onChange(next);
      }
    },
    [initialValue, min, max, step, scale, scaleRange, onChange],
  );

  /** Web 鼠标滚轮和键盘上下键 */
  useEffect(() => {
    if (Platform.OS !== 'web' || disabled) return;
    const node = containerRef.current as unknown as HTMLElement | null;
    if (!node) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.deltaY === 0) return;
      const delta = e.deltaY > 0 ? 1 : -1;
      const current = currentValueRef.current;
      const next = stepValue(current, delta, min, max, step, scale);
      // 到达边界时把滚轮交还给外层页面，避免嵌套页面被卡住。
      if (next === current) return;
      e.preventDefault();
      adjust(delta);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        adjust(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        adjust(1);
      }
    };

    node.addEventListener('wheel', handleWheel, { passive: false });
    node.addEventListener('keydown', handleKeyDown);
    node.setAttribute('tabindex', '0');
    return () => {
      node.removeEventListener('wheel', handleWheel);
      node.removeEventListener('keydown', handleKeyDown);
    };
  }, [adjust, disabled, initialValue, max, min, scale, step, value]);

  /** 清理定时器 */
  useEffect(() => {
    return () => {
      if (scrollEndTimer.current) clearTimeout(scrollEndTimer.current);
    };
  }, []);

  const atMin = displayValue <= min;
  const atMax = displayValue >= max;

  const renderItem = useCallback(
    ({ item, index }: { item: number; index: number }) => {
      const distance = Math.abs(index - centerIndex);
      const color = distance === 0 ? colors.signal : distance === 1 ? colors.textMuted : colors.textDim;
      const opacity = distance === 0 ? 1 : distance === 1 ? 0.5 : 0.25;
      return (
        <View style={styles.item}>
          <Text style={[styles.itemText, { color, opacity }]}>
            {formatValue(scaleToValue(item, scale), scale)}
          </Text>
        </View>
      );
    },
    [centerIndex, scale],
  );

  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityLabel={`减少${label}`}
          accessibilityRole="button"
          disabled={disabled || atMin}
          onPress={() => adjust(-1)}
          style={[styles.button, (disabled || atMin) && styles.buttonDisabled]}
        >
          <Minus color={disabled || atMin ? colors.textDim : colors.text} size={15} />
        </Pressable>
        <View
          ref={containerRef}
          style={styles.wheelContainer}
          accessibilityRole="adjustable"
          accessibilityLabel={label}
          accessibilityHint={`上下滑动或使用加减按钮调整${label}`}
          accessibilityState={{ disabled }}
          accessibilityValue={{
            min,
            max,
            now: displayValue,
            text: value !== undefined
              ? `${formatValue(displayValue, scale)} ${unit}`
              : `未设置，起始值 ${formatValue(initialValue, scale)} ${unit}`,
          }}
          accessibilityActions={[
            { name: 'increment', label: `增加${label}` },
            { name: 'decrement', label: `减少${label}` },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'increment') adjust(1);
            if (event.nativeEvent.actionName === 'decrement') adjust(-1);
          }}
        >
          <FlatList
            ref={flatListRef}
            data={scaleRange}
            keyExtractor={(item) => String(item)}
            renderItem={renderItem}
            getItemLayout={(_, index) => ({
              length: ITEM_HEIGHT,
              offset: ITEM_HEIGHT * (index + 1),
              index,
            })}
            initialScrollIndex={initialIndex}
            onScrollToIndexFailed={() => {
              setTimeout(() => {
                flatListRef.current?.scrollToOffset({
                  offset: initialIndex * ITEM_HEIGHT,
                  animated: false,
                });
              }, 100);
            }}
            snapToInterval={ITEM_HEIGHT}
            decelerationRate="fast"
            showsVerticalScrollIndicator={false}
            scrollEnabled={!disabled}
            nestedScrollEnabled
            onScroll={handleScroll}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onScrollBeginDrag={() => {
              hasInteracted.current = true;
            }}
            scrollEventThrottle={16}
            contentContainerStyle={styles.listContent}
            style={styles.list}
          />
          <View style={styles.centerHighlight} pointerEvents="none" />
        </View>
        <Pressable
          accessibilityLabel={`增加${label}`}
          accessibilityRole="button"
          disabled={disabled || atMax}
          onPress={() => adjust(1)}
          style={[styles.button, (disabled || atMax) && styles.buttonDisabled]}
        >
          <Plus color={disabled || atMax ? colors.textDim : colors.text} size={15} />
        </Pressable>
      </View>
      <Text style={styles.unit}>{unit}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  field: { flex: 1, gap: spacing.xs },
  label: { ...typography.body, color: colors.textDim, fontSize: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  button: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.4 },
  wheelContainer: {
    flex: 1,
    height: WHEEL_HEIGHT,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    position: 'relative',
  },
  list: { height: WHEEL_HEIGHT },
  listContent: { paddingVertical: ITEM_HEIGHT },
  item: { height: ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  itemText: { ...typography.data, fontSize: 16 },
  centerHighlight: {
    position: 'absolute',
    top: ITEM_HEIGHT,
    left: 0,
    right: 0,
    height: ITEM_HEIGHT,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
  },
  unit: { ...typography.label, color: colors.textMuted, fontSize: 9, textAlign: 'center', marginTop: 2 },
});
