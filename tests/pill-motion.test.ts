import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PointerType, State } from 'react-native-gesture-handler';
import { cancelAnimation, type SharedValue } from 'react-native-reanimated';
import { cancelPillFocus, usePillPageGesture } from '@/components/navigation/use-pill-motion';
import { PILL_SLOT, pillCenter, pillGeometry, type PillPage } from '@/components/navigation/pill-geometry';

const pending = vi.hoisted(() => [] as (() => void)[]);

vi.mock('react', () => ({ useMemo: (create: () => unknown) => create() }));
vi.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: { currentState: 'active' } }));
vi.mock('react-native-gesture-handler', () => ({
  PointerType: { TOUCH: 0, KEY: 4 },
  State: { CANCELLED: 3, FAILED: 1, END: 5 },
  Gesture: {
    Pan: () => fakeGesture(), Tap: () => fakeGesture(), LongPress: () => fakeGesture(),
    Exclusive: (...gestures: object[]) => gestures, Simultaneous: (...gestures: object[]) => gestures.flat(),
  },
}));
vi.mock('react-native-reanimated', () => ({
  Easing: { out: vi.fn(), inOut: vi.fn() },
  ReduceMotion: { Never: 'never' },
  withTiming: (target: number, { duration }: { duration: number }) => ({ frames: [{ target, duration }] }),
  withSequence: (_mode: string, ...animations: Animation[]) => ({ frames: animations.flatMap(({ frames }) => frames) }),
  cancelAnimation: vi.fn((value: { animation: Animation | null }) => { value.animation = null; }),
}));
vi.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => pending.push(() => fn(...args)),
  scheduleOnUI: (fn: (...args: unknown[]) => void, ...args: unknown[]) => fn(...args),
}));

type Animation = { frames: { target: number; duration: number }[] };
type Motion = Parameters<typeof usePillPageGesture>[1];
type Event = { x: number; y: number; state: State; pointerType: PointerType };
type Callback = (event: Event, success: boolean) => void;

function fakeGesture() {
  return {
    begin: undefined as Callback | undefined,
    start: undefined as Callback | undefined,
    finalize: undefined as Callback | undefined,
    activeOffsetX() { return this; },
    failOffsetY() { return this; },
    maxPointers() { return this; },
    maxDuration() { return this; },
    maxDeltaX() { return this; },
    maxDeltaY() { return this; },
    maxDistance() { return this; },
    onBegin(callback: Callback) { this.begin = callback; return this; },
    onStart(callback: Callback) { this.start = callback; return this; },
    onUpdate() { return this; },
    onFinalize(callback: Callback) { this.finalize = callback; return this; },
  };
}

function shared<T>(value: T): SharedValue<T> & { animation: Animation | null } {
  return {
    animation: null,
    get value() { return value; },
    set value(next: T) {
      this.animation = next && typeof next === 'object' && 'frames' in next ? next as Animation : null;
      if (!this.animation) value = next;
    },
    get() { return value; },
    set(next) { this.value = next as T; },
    addListener: vi.fn(), removeListener: vi.fn(), modify: vi.fn(),
  };
}

const layout = pillGeometry(324, 54);
const touch = { x: layout.slotWidth / 2, y: 27, state: State.END, pointerType: PointerType.TOUCH };

function setup(reduce = false) {
  const motion = {
    layout: shared(layout), selected: shared<PillPage>('index'), pointer: shared<Motion['pointer']['value']>(null),
    sequence: shared(0), reduced: shared(reduce), center: shared(pillCenter(layout, PILL_SLOT.index)),
    pressure: shared(0), rail: shared(0),
  };
  const navigate = vi.fn((page: PillPage) => page);
  const emitLongPress = vi.fn();
  // 测试替换了 useMemo，只获取手势回调。
  // eslint-disable-next-line react-hooks/rules-of-hooks
  const gestures = (page: PillPage) => usePillPageGesture(page, motion, navigate, emitLongPress) as unknown as [
    ReturnType<typeof fakeGesture>, ReturnType<typeof fakeGesture>, ReturnType<typeof fakeGesture>,
  ];
  return { motion, gestures, navigate, emitLongPress };
}

beforeEach(() => {
  pending.length = 0;
  vi.clearAllMocks();
});

describe('底栏动效与手势衔接', () => {
  it('短按立即提交选页，镜片先展开再缓慢收回，整栏只反向回弹一次', () => {
    const { motion, gestures, navigate } = setup();
    const [pan, tap] = gestures('diary');
    pan.begin!(touch, false);
    expect(motion.pressure.value).toBeGreaterThan(0);
    expect(motion.pressure.animation?.frames).toEqual([{ target: 1, duration: 150 }]);
    tap.finalize!(touch, true);
    pending.shift()?.();

    expect(navigate).toHaveBeenCalledExactlyOnceWith('diary');
    expect(motion.selected.value).toBe('diary');
    expect(cancelAnimation).toHaveBeenCalledWith(motion.pressure);
    expect(motion.pressure.animation?.frames.map(({ target }) => target)).toEqual([1, 0]);
    expect(motion.pressure.animation?.frames.at(-1)?.duration).toBe(300);
    const rail = motion.rail.animation!.frames;
    expect(rail.map(({ target }) => Math.sign(target))).toEqual([1, -1, 0]);
    expect(rail.reduce((duration, frame) => duration + frame.duration, 0)).toBe(470);
  });

  it('重按接管当前帧，横拖即时接手，先前的松手不会再次派发', () => {
    const { motion, gestures, navigate } = setup();
    const [firstPan, firstTap] = gestures('diary');
    firstPan.begin!(touch, false);
    firstTap.finalize!(touch, true);

    const [nextPan] = gestures('library');
    motion.rail.value = 0.4;
    motion.rail.animation = { frames: [{ target: 0, duration: 145 }] };
    nextPan.begin!(touch, false);
    expect(motion.rail.value).toBe(0.4);
    expect(motion.rail.animation).toBeNull();
    nextPan.start!({ ...touch, x: layout.slotWidth * 1.5 }, true);
    expect(motion.center.animation).toBeNull();
    expect(motion.center.value).toBeCloseTo(pillCenter(layout, PILL_SLOT.diary));
    pending.shift()?.();
    expect(navigate).not.toHaveBeenCalled();
    nextPan.finalize!({ ...touch, x: layout.slotWidth * 1.5 }, true);
    pending.shift()?.();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('diary');
  });

  it('原地重选和长按松手只收回镜片，取消不派发导航', () => {
    const { motion, gestures, navigate, emitLongPress } = setup();
    const [pan, tap, hold] = gestures('index');
    pan.begin!(touch, false);
    tap.finalize!(touch, true);
    pending.shift()?.();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('index');
    expect(motion.rail.animation?.frames.map(({ target }) => target)).toEqual([0]);

    pan.begin!(touch, false);
    motion.pressure.value = 1;
    hold.start!(touch, true);
    tap.finalize!(touch, true);
    pending.shift()?.();
    expect(emitLongPress).toHaveBeenCalledExactlyOnceWith('index');
    expect(navigate).toHaveBeenCalledOnce();
    expect(motion.pressure.animation?.frames).toEqual([{ target: 0, duration: 300 }]);

    pan.begin!(touch, false);
    cancelPillFocus(motion, 'index');
    tap.finalize!(touch, true);
    expect(pending).toHaveLength(0);
    expect(motion.pressure.animation?.frames.map(({ target }) => target)).toEqual([0]);
  });

  it('系统减弱动态效果时即时定位选中页签', () => {
    const { motion, gestures, navigate } = setup(true);
    const [pan, tap] = gestures('diary');
    pan.begin!(touch, false);
    tap.finalize!(touch, true);
    pending.shift()?.();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('diary');
    expect(motion.center.value).toBe(pillCenter(layout, PILL_SLOT.diary));
    expect(motion.center.animation).toBeNull();
    expect(motion.pressure.value).toBe(0);
    expect(motion.pressure.animation).toBeNull();
    expect(motion.rail.animation).toBeNull();
  });
});
