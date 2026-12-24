import { describe, expect, it } from 'vitest';
import {
  cancelPill, closestPillPage, holdPill, movePill, PILL_PAGES, PILL_SLOT,
  pillCenter, pillGeometry, pillSlotLeft, releasePill,
} from '@/components/navigation/pill-geometry';
import { PILL_LENS_RIM, pillLens } from '@/components/navigation/pill-glass';
import {
  PILL_RAIL_MARGIN, PILL_RAIL_MAX_WIDTH, pillDragCenter, pillRailTransform,
} from '@/components/navigation/pill-rail-motion';

describe('药丸布局', () => {
  it('日历是第三个可交互页签', () => {
    expect(PILL_PAGES).toEqual(['index', 'library', 'diary', 'training', 'profile']);
    expect(PILL_PAGES.map((page) => PILL_SLOT[page])).toEqual([0, 1, 2, 3, 4]);
  });

  it.each([[320, 272], [342, 294], [390, 342], [430, 360], [768, 360]])(
    '%i 宽的底栏为 %i，五项互不重叠并保留点击宽度',
    (viewport, expectedWidth) => {
      const layout = pillGeometry(Math.min(PILL_RAIL_MAX_WIDTH, viewport - PILL_RAIL_MARGIN * 2), 54);
      expect(layout.width).toBe(expectedWidth);
      expect(pillSlotLeft(layout, 0)).toBe(8);
      expect(pillSlotLeft(layout, 5)).toBeCloseTo(layout.width - 8);
      expect(pillCenter(layout, 2)).toBeCloseTo(layout.width / 2);
      expect(layout.slotWidth).toBeGreaterThanOrEqual(48);
      expect(layout.height).toBeGreaterThanOrEqual(48);
      for (const page of PILL_PAGES) {
        expect(closestPillPage(layout, pillCenter(layout, PILL_SLOT[page]))).toBe(page);
      }
    },
  );

  it('旋转后按实测宽高重算', () => {
    const portrait = pillGeometry(342, 54);
    const landscape = pillGeometry(360, 64);
    expect(pillCenter(landscape, PILL_SLOT.profile)).toBeGreaterThan(pillCenter(portrait, PILL_SLOT.profile));
    expect(pillCenter(landscape, 2)).toBe(180);
    expect(landscape.height).toBe(64);
  });
});

describe('整条底栏舒展', () => {
  it.each([320, 342, 390, 434])('%i 宽的两端在全宽镜片和最大舒展叠加时保留完整轮廓', (viewport) => {
    const layout = pillGeometry(Math.min(PILL_RAIL_MAX_WIDTH, viewport - PILL_RAIL_MARGIN * 2), 54);
    const margin = (viewport - layout.width) / 2;
    const half = layout.width / 2;
    const frame = pillRailTransform(1);
    for (const slot of [PILL_SLOT.index, PILL_SLOT.profile]) {
      const lens = pillLens(layout, pillCenter(layout, slot), 1, false, PILL_PAGES[slot]);
      const min = half + (lens.center - lens.halfWidth - PILL_LENS_RIM - half) * frame.scaleX;
      const max = half + (lens.center + lens.halfWidth + PILL_LENS_RIM - half) * frame.scaleX;
      expect(min + margin).toBeGreaterThanOrEqual(-1e-8);
      expect(max + margin).toBeLessThanOrEqual(viewport + 1e-8);
    }
  });

  it('选页后小幅抬升和舒展，回落时恢复原尺寸与原点', () => {
    const peak = pillRailTransform(1);
    expect(peak.translateY).toBe(-3);
    expect(peak.scaleX).toBeCloseTo(1.018);
    expect(peak.scaleY).toBeCloseTo(1.055);
    expect(pillRailTransform(0.5).scaleX).toBeLessThan(peak.scaleX);
    expect(pillRailTransform(0)).toEqual({ translateY: -0, scaleX: 1, scaleY: 1 });
  });
});

describe('拖动和轻点', () => {
  const layout = pillGeometry(324, 54);
  const center = pillCenter(layout, PILL_SLOT.diary);
  const boundary = (pillCenter(layout, PILL_SLOT.library) + center) / 2;
  const training = pillCenter(layout, PILL_SLOT.training);

  it('横拖时吸收亚像素微动，连续或稀疏采样同样跟手，立即响应折返', () => {
    const direct = pillDragCenter(center, center + 30);
    const sampled = [6, 12, 18, 24, 30].reduce((x, shift) => pillDragCenter(x, center + shift), center);
    expect(sampled).toBe(direct);
    expect(pillDragCenter(direct, direct + 0.2)).toBe(direct);
    expect(pillDragCenter(direct, direct - 0.2)).toBe(direct);
    expect(pillDragCenter(direct, center + 12)).toBeCloseTo(center + 12.3);
  });

  it('中央与其他页签连续，经过或停在日历时可分别提交目标', () => {
    const held = holdPill(layout, 'library', 27);
    const crossing = movePill(layout, held, center + 8, 27);
    expect(crossing.center).toBe(center + 8);
    expect(releasePill(crossing, 'tap')).toBeNull();
    expect(releasePill(crossing, 'drag')).toBe('diary');
    const landed = movePill(layout, crossing, training, 27);
    expect(releasePill(landed, 'drag')).toBe('training');
    expect(releasePill(null, 'drag')).toBeNull();
  });

  it('在相邻页签之间严格等距时，保留最后接近的方向，包括中途折返', () => {
    const fromLeft = movePill(layout, holdPill(layout, 'library', 27), boundary, 27);
    expect(releasePill(fromLeft, 'drag')).toBe('library');
    const crossed = movePill(layout, fromLeft, center, 27);
    const reversed = movePill(layout, crossed, boundary, 27);
    expect(releasePill(reversed, 'drag')).toBe('diary');
  });

  it('相邻边界半像素内的布局取整和末帧微颤不改变来向', () => {
    const fromLeft = movePill(layout, holdPill(layout, 'library', 27), boundary + 0.49, 27);
    const leftJitter = movePill(layout, fromLeft, boundary - 0.2, 27);
    expect(releasePill(leftJitter, 'drag')).toBe('library');
    const fromRight = movePill(layout, holdPill(layout, 'diary', 27), boundary - 0.49, 27);
    const rightJitter = movePill(layout, fromRight, boundary + 0.2, 27);
    expect(releasePill(rightJitter, 'drag')).toBe('diary');
    expect(releasePill(movePill(layout, leftJitter, boundary + 0.51, 27), 'drag')).toBe('diary');
  });

  it('超出两端时仍对齐首末可导航项', () => {
    const held = holdPill(layout, 'library', 27);
    const left = movePill(layout, held, -100, 27);
    const right = movePill(layout, held, 475, 27);
    expect(left.center).toBe(pillCenter(layout, 0));
    expect(right.center).toBe(pillCenter(layout, 4));
    expect(releasePill(left, 'drag')).toBe('index');
    expect(releasePill(right, 'drag')).toBe('profile');
  });

  it('主动取消及纵向移出后，回到栏内松手也不触发', () => {
    const held = holdPill(layout, 'library', 27);
    const dragged = movePill(layout, held, center, 27);
    const outside = movePill(layout, dragged, training, 82);
    expect(movePill(layout, outside, training, 27).phase).toBe('cancelled');
    expect(releasePill(outside, 'drag')).toBeNull();
    expect(releasePill(cancelPill(held), 'tap')).toBeNull();
  });

  it.each(PILL_PAGES)('轻点 %s 只能在按住态提交原页面', (page) => {
    const held = holdPill(layout, page, 27);
    expect(releasePill(held, 'drag')).toBeNull();
    expect(releasePill(held, 'tap')).toBe(page);
  });

  it('长按松手不产生轻点，继续横拖仍可到达另一页', () => {
    const held = { ...holdPill(layout, 'library', 27), longPressed: true };
    expect(releasePill(held, 'tap')).toBeNull();
    expect(releasePill(movePill(layout, held, training, 27), 'drag')).toBe('training');
  });
});
