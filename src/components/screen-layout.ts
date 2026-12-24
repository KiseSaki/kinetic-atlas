import { createContext } from 'react';
import { appearanceTokens } from '@/theme/tokens';

interface FloatingTabBar {
  overlayHeight: number;
  setModalVisible: (visible: boolean) => void;
}

export const FloatingTabBarContext = createContext<FloatingTabBar | null>(null);

// 浮栏在系统安全区之外再上移 6 dp，栏位与滚动留白共用这段距离。
const floatingTabBarBottomGap = appearanceTokens.spacing.lg + 6;

export function floatingTabBarHeight(barHeight: number, bottomInset: number): number {
  return barHeight + floatingTabBarBottomGap + bottomInset;
}

// 浮栏覆盖高度已经包含底部安全区，内容只补覆盖部分与末项余量。
export function screenBottomPadding(overlayHeight = 0): number {
  return appearanceTokens.spacing.lg + overlayHeight;
}

/** 高于可视区的项目优先露出开头，普通控件完整露出。 */
export function focusClearanceDelta(target: { top: number; bottom: number }, visibleTop: number, visibleBottom: number): number {
  if (visibleBottom <= visibleTop) return 0;
  return Math.max(0, Math.min(target.bottom - visibleBottom, target.top - visibleTop));
}
