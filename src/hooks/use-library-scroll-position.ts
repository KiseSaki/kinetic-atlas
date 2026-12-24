import type { FlashListRef } from '@shopify/flash-list';
import { useFocusEffect } from 'expo-router';
import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { Platform, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

interface Bookmark {
  itemId: string;
  offsetInRow: number;
  tailId?: string;
}

export function useLibraryScrollPosition<T extends { id: string }>(listRef: RefObject<FlashListRef<T> | null>, items: readonly T[]) {
  const focused = useRef(false);
  const saved = useRef<Bookmark | null>(null);
  const restoring = useRef(false);
  const frame = useRef<number | null>(null);
  const currentItems = useRef(items);
  useLayoutEffect(() => { currentItems.current = items; }, [items]);

  const cancelRestore = useCallback(() => {
    restoring.current = false;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);

  const reset = useCallback(() => {
    cancelRestore();
    saved.current = null;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [cancelRestore, listRef]);
  const scrollToTopRef = useMemo(() => ({ current: { scrollToTop: reset } }), [reset]);

  const restoreAfterLayout = useCallback(() => {
    if (!restoring.current || frame.current !== null) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = null;
      const bookmark = saved.current;
      const list = listRef.current;
      if (!restoring.current || !focused.current || !bookmark || !list) return;
      const node: unknown = list.getScrollableNode();
      if (!(node instanceof HTMLElement) || node.clientHeight === 0 || node.clientWidth === 0
        || list.getWindowSize().height === 0) return;

      const results = currentItems.current;
      const atEnd = bookmark.tailId !== undefined && bookmark.tailId === results.at(-1)?.id;
      const index = atEnd ? results.length - 1 : results.findIndex(({ id }) => id === bookmark.itemId);
      if (index === -1) {
        cancelRestore();
        return;
      }
      const row = list.getLayout(index);
      if (!row?.height || node.scrollHeight <= node.clientHeight) return;
      const rowTop = row.y + list.getFirstItemOffset();
      // 等 DOM 内容至少覆盖当前锚点，避免用刚恢复时的临时列表高度。
      if (node.scrollHeight + 1 < rowTop + row.height) return;

      cancelRestore();
      if (atEnd) {
        if (node.scrollHeight - node.clientHeight - node.scrollTop > 1) list.scrollToEnd({ animated: false });
      } else {
        const offset = rowTop + bookmark.offsetInRow;
        if (Math.abs(node.scrollTop - offset) > 1) {
          void list.scrollToIndex({ index, viewOffset: bookmark.offsetInRow, animated: false });
        }
      }
    });
  }, [cancelRestore, listRef]);

  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'web') return;
    focused.current = true;
    const node: unknown = listRef.current?.getScrollableNode();
    if (saved.current) {
      restoring.current = true;
      restoreAfterLayout();
    }
    if (node instanceof HTMLElement) node.addEventListener('wheel', cancelRestore, { passive: true });
    return () => {
      focused.current = false;
      cancelRestore();
      if (node instanceof HTMLElement) node.removeEventListener('wheel', cancelRestore);
    };
  }, [cancelRestore, listRef, restoreAfterLayout]));

  function onScroll({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) {
    const list = listRef.current;
    if (Platform.OS !== 'web' || !focused.current || restoring.current || !list || nativeEvent.layoutMeasurement.height === 0) return;
    const offset = nativeEvent.contentOffset.y;
    if (offset <= 0) {
      saved.current = null;
      return;
    }
    const index = list.getFirstVisibleIndex();
    const item = items[index];
    const row = list.getLayout(index);
    if (!item || !row?.height) return;
    const distanceFromEnd = nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - offset;
    const tailId = distanceFromEnd <= 1 ? items.at(-1)?.id : undefined;
    saved.current = {
      itemId: item.id, offsetInRow: offset - row.y - list.getFirstItemOffset(),
      ...(tailId ? { tailId } : {}),
    };
  }

  return { reset, onScroll, scrollToTopRef, restoreAfterLayout, cancelRestore };
}
