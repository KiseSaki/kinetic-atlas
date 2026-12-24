import { useEffect, type RefObject } from 'react';
import { Platform } from 'react-native';
import { focusClearanceDelta, screenBottomPadding } from '@/components/screen-layout';

/** 浮层不改变滚动视口。网页键盘焦点移到栏后时揭示整项。 */
export function useFloatingFocusClearance(ref: RefObject<{ getScrollableNode(): unknown } | null>, overlayHeight: number) {
  useEffect(() => {
    if (Platform.OS !== 'web' || overlayHeight <= 0 || typeof HTMLElement === 'undefined') return;
    const node = ref.current?.getScrollableNode();
    if (!(node instanceof HTMLElement)) return;
    const clearance = screenBottomPadding(overlayHeight);
    const style = node.style;
    const previousPadding = style.scrollPaddingBottom;
    style.scrollPaddingBottom = `${clearance}px`;
    let frame = 0;
    const reveal = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement !== target || !node.contains(target)) return;
        const nodeBounds = node.getBoundingClientRect();
        const targetBounds = target.getBoundingClientRect();
        const viewport = window.visualViewport;
        const visibleBottom = Math.min(nodeBounds.bottom, viewport ? viewport.offsetTop + viewport.height : window.innerHeight) - clearance;
        const delta = focusClearanceDelta(targetBounds, nodeBounds.top, visibleBottom);
        if (delta > 0) node.scrollTop += delta;
      });
    };
    node.addEventListener('focusin', reveal);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('focusin', reveal);
      style.scrollPaddingBottom = previousPadding;
    };
  }, [overlayHeight, ref]);
}
