import { describe, expect, it } from 'vitest';
import { appearanceThemes } from '@/theme/appearance';
import { GLASS_GUTTER, PILL_ICON_SIZE, PILL_LENS_RIM, pillInk, pillLens } from '@/components/navigation/pill-glass';
import { PILL_PAGES, PILL_SLOT, pillCenter, pillGeometry, pillRailHeight } from '@/components/navigation/pill-geometry';
import { PILL_RAIL_MARGIN, PILL_RAIL_PEAK_SCALE } from '@/components/navigation/pill-rail-motion';

describe('药丸镜片', () => {
  const layout = pillGeometry(342, 54);

  it('静止时贴合一格，按住时展开到 1.59 格并上下突出底栏', () => {
    const center = pillCenter(layout, PILL_SLOT.library);
    const rest = pillLens(layout, center, 0, false, 'library');
    const pressing = pillLens(layout, center, 0.5, false, 'library');
    const held = pillLens(layout, center, 1, false, 'library');
    expect(rest.halfWidth * 2 / layout.slotWidth).toBeCloseTo(1.03);
    expect(rest.halfHeight * 2).toBe(42);
    expect(held.halfWidth * 2 / layout.slotWidth).toBeCloseTo(1.59);
    expect(held.halfHeight * 2).toBeGreaterThan(layout.height + 4);
    expect(held.halfWidth / held.halfHeight).toBeCloseTo(1.57);
    expect(pressing.halfWidth).toBeCloseTo((rest.halfWidth + held.halfWidth) / 2);
    expect(pressing.halfHeight).toBeCloseTo((rest.halfHeight + held.halfHeight) / 2);
  });

  it('镜片越过图标后聚焦相邻两项，旁边的图标保留在外侧', () => {
    const left = pillCenter(layout, PILL_SLOT.library);
    const right = pillCenter(layout, PILL_SLOT.diary);
    const middle = (left + right) / 2;
    const frame = pillLens(layout, middle, 1, false, 'library');
    const crossing = pillLens(layout, left + frame.halfWidth, 1, false, 'library');
    expect(frame.center).toBe(middle);
    expect(frame.center - frame.halfWidth).toBeLessThan(left - PILL_ICON_SIZE / 2);
    expect(frame.center + frame.halfWidth).toBeGreaterThan(right + PILL_ICON_SIZE / 2);
    expect(frame.center - frame.halfWidth).toBeGreaterThan(left - layout.slotWidth + PILL_ICON_SIZE / 2);
    expect(frame.center + frame.halfWidth).toBeLessThan(right + layout.slotWidth - PILL_ICON_SIZE / 2);
    expect(crossing.center - crossing.halfWidth).toBeCloseTo(left);
    expect(frame.selectedSlot).toBe(PILL_SLOT.library);
  });

  it('减少动态效果时使用普通选中底，日历也有独立选中位', () => {
    const center = pillCenter(layout, PILL_SLOT.diary);
    const reduced = pillLens(layout, center, 1, true, 'diary');
    expect(reduced).toEqual(pillLens(layout, center, 0, false, 'diary'));
    expect(reduced.selectedSlot).toBe(PILL_SLOT.diary);
    expect(reduced.pressure).toBe(0);
  });

  it('窄屏与宽屏的首末项均保留完整镜片与边缘阴影', () => {
    for (const width of [272, layout.width, 360]) {
      const rail = pillGeometry(width, 54);
      const firstCenter = pillCenter(rail, PILL_SLOT.index);
      const first = pillLens(rail, firstCenter, 1, false, 'index');
      const last = pillLens(rail, pillCenter(rail, PILL_SLOT.profile), 1, false, 'profile');
      expect(first.halfWidth * 2 / rail.slotWidth).toBeCloseTo(1.59);
      expect(first.halfWidth).toBeGreaterThan(first.halfHeight);
      expect(first.halfHeight * 2).toBeGreaterThan(rail.height);
      expect(first.halfHeight - rail.height / 2 + PILL_LENS_RIM).toBeLessThan(GLASS_GUTTER.y);
      expect(first.center).toBe(firstCenter);
      expect(first.center).toBeCloseTo(width - last.center);
      expect(first.halfWidth).toBeCloseTo(last.halfWidth);
      expect(pillLens(rail, firstCenter, 0, false, 'index').center).toBe(firstCenter);
    }
  });

  it('边界位置只限中心，柔边仍收在纹理和回弹后的屏边内', () => {
    for (const width of [272, layout.width, 360]) {
      const rail = pillGeometry(width, 54);
      const halfRail = width / 2;
      for (const pressure of [0.25, 0.65, 1]) {
        const first = pillLens(rail, 0, pressure, false, 'index');
        const last = pillLens(rail, width, pressure, false, 'profile');
        const middle = pillLens(rail, halfRail, pressure, false, 'diary');
        const extent = first.halfWidth + PILL_LENS_RIM - first.center;
        expect(first.halfWidth).toBe(middle.halfWidth);
        expect(last.halfWidth).toBe(middle.halfWidth);
        expect(first.center).toBeCloseTo(width - last.center);
        expect(extent).toBeLessThan(GLASS_GUTTER.x);
        expect((halfRail + extent) * PILL_RAIL_PEAK_SCALE).toBeLessThan(halfRail + PILL_RAIL_MARGIN);
      }
    }
  });

  it('两种主题的五个标签在放大字号时仍居中齐平并保留各自高亮颜色', () => {
    const scaledLayout = pillGeometry(272, pillRailHeight(2));
    for (const theme of Object.values(appearanceThemes)) {
      const ink = pillInk(scaledLayout, 2, theme, true);
      expect(ink.map(({ label }) => label)).toEqual(['首页', '动作库', '日历', '训练', '我的']);
      for (const [slot, entry] of ink.entries()) {
        expect(entry).toMatchObject({
          page: PILL_PAGES[slot],
          iconColor: theme.colors.navigationSelectedIcon,
          labelColor: theme.colors.navigationSelectedLabel,
        });
        expect(entry.x).toBeCloseTo(pillCenter(scaledLayout, slot) + GLASS_GUTTER.x);
        expect(entry.size * entry.label.length).toBeLessThan(scaledLayout.slotWidth);
        expect(entry.iconY).toBe(ink[0]?.iconY);
        expect(entry.labelY).toBe(ink[0]?.labelY);
      }
    }
  });
});
