import { appearanceTokens } from '@/theme/tokens';

export const PILL_PAGES = ['index', 'library', 'diary', 'training', 'profile'] as const;
export type PillPage = (typeof PILL_PAGES)[number];

export const PILL_SLOT = { index: 0, library: 1, diary: 2, training: 3, profile: 4 } as const;
export const PILL_INSET = 8;
export const PILL_SLIDE_THRESHOLD = 8;
export const PILL_VERTICAL_THRESHOLD = 10;

export interface PillGeometry {
  width: number;
  height: number;
  slotWidth: number;
}

export function pillRailHeight(fontScale: number): number {
  return Math.max(54, Math.ceil(36 + appearanceTokens.typography.navigation.lineHeight * fontScale));
}

export function pillGeometry(width: number, height: number): PillGeometry {
  return { width, height, slotWidth: Math.max(0, width - 2 * PILL_INSET) / PILL_PAGES.length };
}

export function pillSlotLeft(layout: PillGeometry, slot: number): number {
  'worklet';
  return PILL_INSET + slot * layout.slotWidth;
}

export function pillCenter(layout: PillGeometry, slot: number): number {
  'worklet';
  return pillSlotLeft(layout, slot) + layout.slotWidth / 2;
}

export function closestPillPage(layout: PillGeometry, x: number, approaching?: PillPage): PillPage {
  'worklet';
  // 指针距中线半像素以内时，两落点的距离最多相差一像素。
  const tieGap = 1;
  const approachingX = approaching ? pillCenter(layout, PILL_SLOT[approaching]) : -Infinity;
  let nearest: PillPage = 'index';
  let nearestX = pillCenter(layout, PILL_SLOT[nearest]);
  let gap = Math.abs(x - nearestX);
  for (const page of PILL_PAGES) {
    const pageX = pillCenter(layout, PILL_SLOT[page]);
    const distance = Math.abs(x - pageX);
    const approachedFromRight = approachingX > (nearestX + pageX) / 2;
    if (distance < gap - tieGap || (Math.abs(distance - gap) <= tieGap && approachedFromRight)) {
      nearest = page;
      nearestX = pageX;
      gap = distance;
    }
  }
  return nearest;
}

type PillPhase = 'held' | 'dragging' | 'cancelled';

export interface PillPointer {
  phase: PillPhase;
  page: PillPage;
  startY: number;
  center: number;
  nearest: PillPage;
  longPressed: boolean;
}

export function holdPill(layout: PillGeometry, page: PillPage, y: number): PillPointer {
  'worklet';
  return { phase: 'held', page, startY: y, center: pillCenter(layout, PILL_SLOT[page]), nearest: page, longPressed: false };
}

export function cancelPill(pointer: PillPointer): PillPointer {
  'worklet';
  return { ...pointer, phase: 'cancelled' };
}

export function movePill(layout: PillGeometry, pointer: PillPointer, x: number, y: number): PillPointer {
  'worklet';
  if (pointer.phase === 'cancelled') return pointer;
  const verticalTravel = Math.abs(y - pointer.startY);
  if (verticalTravel > 16 && (y < 0 || y > layout.height)) return cancelPill(pointer);

  const center = Math.max(pillCenter(layout, PILL_SLOT.index), Math.min(x, pillCenter(layout, PILL_SLOT.profile)));
  return {
    ...pointer,
    phase: 'dragging',
    center,
    nearest: closestPillPage(layout, center, pointer.nearest),
  };
}

export function releasePill(pointer: PillPointer | null, kind: 'drag' | 'tap'): PillPage | null {
  'worklet';
  if (!pointer) return null;
  if (kind === 'tap' && pointer.phase === 'held' && !pointer.longPressed) return pointer.page;
  if (kind === 'drag' && pointer.phase === 'dragging') return pointer.nearest;
  return null;
}
