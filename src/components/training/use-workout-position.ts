import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollView, type View } from 'react-native';

interface RevealRequest {
  anchorId: string;
  focus?: () => void;
}

export function useWorkoutPosition(currentSetId?: string) {
  const scrollRef = useRef<ScrollView>(null);
  const contentRef = useRef<View>(null);
  const anchors = useRef(new Map<string, View>());
  const viewportHeight = useRef(0);
  const scrollY = useRef(0);
  const pending = useRef<RevealRequest | null>(null);
  const frame = useRef<number | null>(null);
  const current = useRef(currentSetId);
  const bounds = useRef<{ id: string; top: number; bottom: number } | null>(null);
  const [hiddenId, setHiddenId] = useState<string | null>(null);

  // 只在布局改变时测量。滚动时沿用边界，整组完全离开可见区才切换底栏。
  const updateVisibility = useCallback(() => {
    const row = bounds.current;
    if (!row || row.id !== current.current || viewportHeight.current <= 0) return;
    const hidden = row.bottom <= scrollY.current || row.top >= scrollY.current + viewportHeight.current;
    setHiddenId(hidden ? row.id : null);
  }, []);

  const onAnchorLayout = useCallback(() => {
    if ((!pending.current && !current.current) || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const request = pending.current;
      const root = contentRef.current;
      if (!root || viewportHeight.current <= 0) return;
      const id = current.current;
      const tracked = id && anchors.current.get(id);
      if (tracked) {
        tracked.measureLayout(root, (_x, y, width, height) => {
          if (current.current !== id || anchors.current.get(id) !== tracked || width <= 0 || height <= 0) return;
          bounds.current = { id, top: y, bottom: y + height };
          updateVisibility();
        }, () => {});
      }
      const node = request && anchors.current.get(request.anchorId);
      if (!request || !node) return;
      node.measureLayout(root, (_x, y, width, height) => {
        if (pending.current !== request || anchors.current.get(request.anchorId) !== node || width <= 0 || height <= 0) return;
        pending.current = null;
        const top = Math.max(0, y - 8);
        const bottom = y + height + 8;
        const visible = viewportHeight.current;
        if (top < scrollY.current || bottom > scrollY.current + visible) {
          const offset = top < scrollY.current || bottom - top >= visible ? top : bottom - visible;
          scrollRef.current?.scrollTo({ y: offset, animated: false });
        }
        request.focus?.();
      }, () => {});
    });
  }, [updateVisibility]);

  useLayoutEffect(() => {
    current.current = currentSetId;
    bounds.current = null;
    onAnchorLayout();
  }, [currentSetId, onAnchorLayout]);

  const reveal = useCallback((anchorId: string, focus?: () => void) => {
    pending.current = { anchorId, ...(focus ? { focus } : {}) };
    onAnchorLayout();
  }, [onAnchorLayout]);
  const cancel = useCallback(() => {
    pending.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  const registerAnchor = useCallback((id: string, node: View | null) => {
    if (node) {
      anchors.current.set(id, node);
      if (pending.current?.anchorId === id || current.current === id) onAnchorLayout();
    } else anchors.current.delete(id);
  }, [onAnchorLayout]);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollY.current = event.nativeEvent.contentOffset.y;
    updateVisibility();
  };
  const onViewportLayout = (event: LayoutChangeEvent) => {
    viewportHeight.current = event.nativeEvent.layout.height;
    onAnchorLayout();
  };

  useEffect(() => cancel, [cancel]);

  return { scrollRef, contentRef, registerAnchor, reveal, cancel, onScroll, onViewportLayout, onAnchorLayout, offscreen: hiddenId === currentSetId };
}

/** 浏览器的软键盘可能只缩小视觉视口，底栏仍需保留在其上方。 */
export function useWorkoutKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'web' || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const refresh = () => setInset(viewport.scale === 1 ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0);
    refresh();
    viewport.addEventListener('resize', refresh);
    viewport.addEventListener('scroll', refresh);
    return () => {
      viewport.removeEventListener('resize', refresh);
      viewport.removeEventListener('scroll', refresh);
    };
  }, []);
  return inset;
}
