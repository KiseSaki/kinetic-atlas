export const PILL_RAIL_MARGIN = 24;
export const PILL_RAIL_MAX_WIDTH = 360;
export const PILL_RAIL_PEAK_SCALE = 1.018;

export function pillRailTransform(recoil: number) {
  'worklet';
  return {
    translateY: -recoil * 3,
    scaleX: 1 + recoil * (PILL_RAIL_PEAK_SCALE - 1),
    scaleY: 1 + recoil * 0.055,
  };
}

export function pillDragCenter(previous: number, position: number) {
  'worklet';
  // 只吸收小于半个布局像素的反向微动，正常位移随同一手势事件更新。
  const tolerance = 0.3;
  return Math.max(position - tolerance, Math.min(position + tolerance, previous));
}
