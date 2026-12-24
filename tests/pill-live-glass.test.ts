import { createElement, type ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PillLiveBackdropProps } from '@/components/navigation/PillLiveGlass';

const sdk = vi.hoisted(() => ({ registered: new Set<string>(), requireView: vi.fn((name: string) => name) }));

vi.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => sdk.registered.has(name) ? {} : null,
  requireNativeView: sdk.requireView,
}));

vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
}));

vi.mock('react-native-reanimated', () => ({
  default: { createAnimatedComponent: (component: ComponentType) => component },
  useAnimatedProps: (read: () => unknown) => read(),
}));

const source = 'LijiGlassSource';
const backdrop = 'LijiGlassBackdrop';

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  sdk.registered.clear();
});

describe('Android 实时玻璃的桥接', () => {
  it.each(['', source, backdrop])('任一原生视图缺失时保留原布局和后景（已注册 %s）', async (registered) => {
    if (registered) sdk.registered.add(registered);
    const glass = await import('@/components/navigation/PillLiveGlass.android');
    expect(glass.pillGlassScreenLayout).toBeUndefined();
    expect(glass.PillLiveBackdrop).toBeNull();
    expect(sdk.requireView).not.toHaveBeenCalled();
  });

  it.each([true, false])('按实际 route.key 绑定场景并传递镜片全尺寸（折射 %s）', async (refractionEnabled) => {
    sdk.registered.add(source).add(backdrop);
    const { pillGlassScreenLayout, PillLiveBackdrop } = await import('@/components/navigation/PillLiveGlass.android');
    if (!pillGlassScreenLayout || !PillLiveBackdrop) throw new Error('原生玻璃视图未加载');

    // 肌群图谱使用动作库的栏图标，但采样应绑定肌群路由自身。
    const key = 'muscles-tab-key';
    const lens = { value: { center: 123.25, halfWidth: 37.5, halfHeight: 24.25, pressure: 0.7, selectedSlot: 1 } } as PillLiveBackdropProps['lens'];
    const children = createElement('span', null, '肌群图谱');
    expect(pillGlassScreenLayout({ route: { key }, children })).toMatchObject({
      type: source,
      props: { sourceKey: key, style: { flex: 1 }, children },
    });
    expect(PillLiveBackdrop({ sourceKey: key, lens, refractionEnabled })).toMatchObject({
      type: backdrop,
      props: {
        sourceKey: key,
        animatedProps: { lensX: 123.25, lensWidth: 75, lensHeight: 48.5, pressure: refractionEnabled ? 0.7 : 0 },
        style: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
  });

  it('通用入口可在 SSR 加载，原生模块即使存在也不会注册视图', async () => {
    sdk.registered.add(source).add(backdrop);
    const glass = await import('@/components/navigation/PillLiveGlass');
    expect(glass.pillGlassScreenLayout).toBeUndefined();
    expect(glass.PillLiveBackdrop).toBeNull();
    expect(sdk.requireView).not.toHaveBeenCalled();
  });
});
