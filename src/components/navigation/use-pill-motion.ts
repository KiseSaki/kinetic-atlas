import { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { Gesture, PointerType, State } from 'react-native-gesture-handler';
import {
  cancelAnimation, Easing, ReduceMotion, useReducedMotion, useSharedValue, withSequence, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import {
  cancelPill, holdPill, movePill, PILL_SLIDE_THRESHOLD, PILL_SLOT, PILL_VERTICAL_THRESHOLD,
  pillCenter, pillSlotLeft, releasePill, type PillGeometry, type PillPage, type PillPointer,
} from './pill-geometry';
import { pillDragCenter } from './pill-rail-motion';

type PillRecognizer = 'pan' | 'tap';
type GesturePointer = PillPointer & { failed?: PillRecognizer };

interface PillMotion {
  layout: SharedValue<PillGeometry>;
  selected: SharedValue<PillPage>;
  pointer: SharedValue<GesturePointer | null>;
  sequence: SharedValue<number>;
  reduced: SharedValue<boolean>;
  center: SharedValue<number>;
  pressure: SharedValue<number>;
  rail: SharedValue<number>;
}

const pressDuration = 150;
const releaseDuration = 300;
const restDuration = 148;
const usesRawReleasePoint = Platform.OS === 'web';

function animatePill(value: number, duration: number, easing?: ReturnType<typeof Easing.out>) {
  'worklet';
  // 由实时更新的系统偏好统一决定是否运行动画。
  return withTiming(value, { duration, easing: easing ?? Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
}

function settle(motion: PillMotion, page: PillPage, mode: 'rest' | 'released' | 'selected' | 'immediate' = 'rest') {
  'worklet';
  const layout = motion.layout.value;
  const center = pillCenter(layout, PILL_SLOT[page]);
  if (mode === 'immediate' || motion.reduced.value) {
    motion.center.value = center;
    motion.pressure.value = 0;
    motion.rail.value = 0;
    return;
  }
  const changed = mode === 'selected';
  const slots = Math.abs(center - motion.center.value) / Math.max(layout.slotWidth, 1);
  const duration = changed ? Math.min(220, 140 + slots * 20) : restDuration;
  cancelAnimation(motion.center);
  motion.center.value = animatePill(center, duration, Easing.out(Easing.cubic));

  // 先停在当前帧，避免同目标的补间沿用按下时的时间轴。
  const pressure = motion.pressure.value;
  cancelAnimation(motion.pressure);
  const retract = animatePill(0, mode === 'rest' ? restDuration : releaseDuration, Easing.inOut(Easing.quad));
  motion.pressure.value = mode !== 'rest' && pressure > 0 && pressure < 0.95
    ? withSequence(ReduceMotion.Never, animatePill(1, Math.max(32, (1 - pressure) * 180)), retract)
    : retract;

  motion.rail.value = changed ? withSequence(ReduceMotion.Never,
    animatePill(1, 120),
    animatePill(-0.14, 205, Easing.inOut(Easing.cubic)),
    animatePill(0, 145, Easing.inOut(Easing.quad)),
  ) : animatePill(0, restDuration);
}

function applySelection(motion: PillMotion, page: PillPage) {
  'worklet';
  motion.selected.value = page;
  const pointer = motion.pointer.value;
  // 上一次导航的确认可能晚于下一次按下，此时由当前手势接管视觉。
  if (pointer && pointer.phase !== 'cancelled') return;
  settle(motion, page, 'selected');
}

function cancelMotion(motion: PillMotion, owner?: PillPage) {
  'worklet';
  const pointer = motion.pointer.value;
  if (owner && pointer?.page !== owner) return;
  ++motion.sequence.value;
  if (pointer) motion.pointer.value = cancelPill(pointer);
  settle(motion, motion.selected.value);
}

function finishSelection(motion: PillMotion, sequence: number, startPage: PillPage, page: PillPage) {
  'worklet';
  if (motion.sequence.value !== sequence) return;
  if (page !== motion.selected.value) applySelection(motion, page);
  else if (page === startPage) settle(motion, page, 'released');
}

function reconcileMotion(motion: PillMotion, layout: PillGeometry, page: PillPage, reduceMotion: boolean) {
  'worklet';
  const layoutChanged = layout.width !== motion.layout.value.width || layout.height !== motion.layout.value.height;
  if (layoutChanged || reduceMotion !== motion.reduced.value) {
    motion.layout.value = layout;
    motion.selected.value = page;
    motion.reduced.value = reduceMotion;
    ++motion.sequence.value;
    const pointer = motion.pointer.value;
    if (pointer) motion.pointer.value = cancelPill(pointer);
    settle(motion, page, 'immediate');
  } else if (page !== motion.selected.value) {
    applySelection(motion, page);
  }
}

export function useReducedMotionPreference() {
  const [reduceMotion, setReduceMotion] = useState(useReducedMotion());
  useEffect(() => {
    let current = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      current = false;
      setReduceMotion(enabled);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (current) setReduceMotion(enabled);
    }).catch(() => {});
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return reduceMotion;
}

export function usePillMotion(layout: PillGeometry, selectedPage: PillPage) {
  const reduceMotion = useReducedMotionPreference();
  const sharedLayout = useSharedValue(layout);
  const selected = useSharedValue(selectedPage);
  const pointer = useSharedValue<GesturePointer | null>(null);
  const sequence = useSharedValue(0);
  const reduced = useSharedValue(reduceMotion);
  const center = useSharedValue(pillCenter(layout, PILL_SLOT[selectedPage]));
  const pressure = useSharedValue(0);
  const rail = useSharedValue(0);
  const motion = useMemo(() => ({
    layout: sharedLayout, selected, pointer, sequence, reduced, center, pressure, rail,
  }), [sharedLayout, selected, pointer, sequence, reduced, center, pressure, rail]);

  useEffect(() => {
    scheduleOnUI(reconcileMotion, motion, layout, selectedPage, reduceMotion);
  }, [layout, motion, selectedPage, reduceMotion]);

  useEffect(() => {
    const cancel = () => { scheduleOnUI(cancelMotion, motion); };
    const appState = AppState.addEventListener('change', (state) => { if (state !== 'active') cancel(); });
    const onVisibility = () => { if (document.hidden) cancel(); };
    if (Platform.OS === 'web') {
      window.addEventListener('blur', cancel);
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      appState.remove();
      if (Platform.OS === 'web') {
        window.removeEventListener('blur', cancel);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [motion]);

  return motion;
}

export function cancelPillFocus(motion: PillMotion, page?: PillPage) {
  scheduleOnUI(cancelMotion, motion, page);
}

export function usePillPageGesture(
  page: PillPage,
  motion: PillMotion,
  onSelectPage: (page: PillPage) => PillPage,
  onLongPressPage?: (page: PillPage) => void,
) {
  return useMemo(() => {
    function commit(destination: PillPage, sequence: number, startPage: PillPage) {
      // 导航派发前确认本次松手尚未被后台切换、失焦或下一次按下取消。
      if (motion.sequence.get() !== sequence || (Platform.OS === 'web' && document.hidden)) return;
      if (Platform.OS !== 'web' && AppState.currentState && AppState.currentState !== 'active') return;
      const actual = onSelectPage(destination);
      scheduleOnUI(finishSelection, motion, sequence, startPage, actual);
    }

    function track(event: { x: number; y: number; pointerType: PointerType }) {
      'worklet';
      const pointer = motion.pointer.value;
      if (event.pointerType === PointerType.KEY || !pointer || pointer.page !== page || pointer.phase === 'cancelled') return;
      const layout = motion.layout.value;
      const next = movePill(layout, pointer, pillSlotLeft(layout, PILL_SLOT[page]) + event.x, event.y);
      motion.pointer.set(next);
      if (next.phase === 'cancelled') {
        settle(motion, motion.selected.value);
        return;
      }
      if (motion.reduced.value) return;
      if (pointer.phase === 'held') {
        // 平移激活时直接接手触点，之后仅更新横向位置。
        motion.center.set(next.center);
      } else {
        motion.center.set(pillDragCenter(motion.center.value, next.center));
      }
    }

    function release(kind: 'drag' | 'tap') {
      'worklet';
      const pointer = motion.pointer.value;
      if (!pointer || pointer.page !== page) return;
      motion.pointer.set(null);
      if (pointer.phase === 'cancelled') return;
      const destination = releasePill(pointer, kind);
      if (destination) {
        // 路由确认前让按压过渡继续，避免极快松手截断起手。
        scheduleOnRN(commit, destination, motion.sequence.value, motion.selected.value);
      } else {
        settle(motion, motion.selected.value, pointer.longPressed ? 'released' : 'rest');
      }
    }

    function reject(recognizer: PillRecognizer, cancelled: boolean) {
      'worklet';
      const pointer = motion.pointer.value;
      if (!pointer || pointer.page !== page || pointer.phase === 'cancelled') return;
      if (cancelled || pointer.failed === (recognizer === 'pan' ? 'tap' : 'pan')) {
        motion.pointer.set(cancelPill(pointer));
        settle(motion, motion.selected.value);
      } else {
        // 平移失败后仍可能是一记轻点。等两个识别器都结束后才收起镜片。
        motion.pointer.set({ ...pointer, failed: recognizer });
      }
    }

    const drag = Gesture.Pan()
      .activeOffsetX([-PILL_SLIDE_THRESHOLD, PILL_SLIDE_THRESHOLD])
      .failOffsetY([-PILL_VERTICAL_THRESHOLD, PILL_VERTICAL_THRESHOLD])
      .maxPointers(1)
      .onBegin((event) => {
        const layout = motion.layout.value;
        if (event.pointerType === PointerType.KEY || !layout.slotWidth) return;
        const previous = motion.pointer.value;
        if (previous && previous.phase !== 'cancelled') return;
        const start = holdPill(layout, page, event.y);
        motion.sequence.set(motion.sequence.value + 1);
        motion.pointer.set(start);
        if (motion.reduced.value) return;
        // 按住期间冻结底栏，重按也沿用正在回落的那一帧。
        cancelAnimation(motion.rail);
        cancelAnimation(motion.center);
        motion.center.set(animatePill(start.center, pressDuration, Easing.out(Easing.cubic)));
        // 首帧给出触碰反馈，镜片随后逐渐展开。
        if (motion.pressure.value < 0.46) motion.pressure.set(0.46);
        else cancelAnimation(motion.pressure);
        motion.pressure.set(animatePill(1, pressDuration));
      })
      .onStart(track)
      .onUpdate(track)
      .onFinalize((event, success) => {
        const pointer = motion.pointer.value;
        if (event.pointerType === PointerType.KEY || !pointer || pointer.page !== page) return;
        if (success) {
          if (!usesRawReleasePoint) track(event);
          release('drag');
          return;
        }
        reject('pan', pointer.phase === 'dragging' || event.state === State.CANCELLED);
      });

    if (usesRawReleasePoint) {
      drag.onTouchesUp(({ changedTouches, numberOfTouches, pointerType }) => {
        'worklet';
        // Web 的 Pan 在越过槽边界时可能沿用上次移动坐标，松手以当前触点为准。
        const point = changedTouches[0];
        if (numberOfTouches === 0 && point && motion.pointer.value?.phase === 'dragging') {
          track({ x: point.x, y: point.y, pointerType });
        }
      });
    }

    const tap = Gesture.Tap()
      .maxDuration(60_000)
      .maxDeltaX(PILL_SLIDE_THRESHOLD)
      .maxDeltaY(PILL_VERTICAL_THRESHOLD)
      .onFinalize((event, success) => {
        if (event.pointerType === PointerType.KEY) return;
        if (success) release('tap');
        else reject('tap', false);
      });

    const primary = Gesture.Exclusive(drag, tap);
    if (!onLongPressPage) return primary;

    const hold = Gesture.LongPress()
      .maxDistance(PILL_SLIDE_THRESHOLD)
      .onStart((event) => {
        const pointer = motion.pointer.value;
        if (event.pointerType === PointerType.KEY || !pointer || pointer.page !== page || pointer.phase !== 'held') return;
        motion.pointer.set({ ...pointer, longPressed: true });
        scheduleOnRN(onLongPressPage, page);
      });
    return Gesture.Simultaneous(primary, hold);
  }, [page, motion, onSelectPage, onLongPressPage]);
}
