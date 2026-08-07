/**
 * 数值滚轮纯计算函数。
 * 所有运算在整数刻度空间完成，避免 0.1 kg 浮点尾差。
 * 不依赖 React Native，便于 Vitest 测试。
 */

/** 根据步长和精度计算整数刻度因子 */
export function getScale(step: number): number {
  if (step <= 0) return 1;
  const str = step.toString();
  if (str.includes('e-')) {
    const exp = parseInt(str.split('e-')[1]!, 10);
    return Math.pow(10, exp);
  }
  const dotIndex = str.indexOf('.');
  if (dotIndex === -1) return 1;
  const trimmed = str.replace(/0+$/, '');
  const decimals = trimmed.length - trimmed.indexOf('.') - 1;
  return Math.pow(10, decimals);
}

/** 将实际值转换为整数刻度值 */
export function valueToScale(value: number, scale: number): number {
  return Math.round(value * scale);
}

/** 将整数刻度值转换回实际值 */
export function scaleToValue(scaled: number, scale: number): number {
  return scaled / scale;
}

/** 将值钳制到 [min, max] 范围内 */
export function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 将值吸附到最近的合法步长刻度 */
export function snapToStep(value: number, min: number, max: number, step: number, scale: number): number {
  const stepScaled = Math.max(1, Math.round(step * scale));
  const minScaled = valueToScale(min, scale);
  const maxScaled = valueToScale(max, scale);
  const valueScaled = valueToScale(value, scale);
  const clampedScaled = Math.min(maxScaled, Math.max(minScaled, valueScaled));
  if (clampedScaled === minScaled || clampedScaled === maxScaled) {
    return scaleToValue(clampedScaled, scale);
  }
  const offsetFromMin = clampedScaled - minScaled;
  const snappedOffset = Math.round(offsetFromMin / stepScaled) * stepScaled;
  const snappedScaled = Math.min(maxScaled, Math.max(minScaled, minScaled + snappedOffset));
  return scaleToValue(snappedScaled, scale);
}

/** 按步长递增或递减，返回钳制后的值（整数刻度空间运算，避免浮点误差） */
export function stepValue(current: number, delta: number, min: number, max: number, step: number, scale: number): number {
  const stepped = snapToStep(current, min, max, step, scale);
  const steppedScaled = valueToScale(stepped, scale);
  const stepScaled = Math.max(1, Math.round(step * scale));
  const nextScaled = steppedScaled + delta * stepScaled;
  const next = scaleToValue(nextScaled, scale);
  return clampValue(next, min, max);
}

/** 格式化数值，按精度保留小数位 */
export function formatValue(value: number, scale: number): string {
  if (scale <= 1) return String(Math.round(value));
  const decimals = Math.round(Math.log10(scale));
  return value.toFixed(decimals);
}

/** 生成整数刻度范围数组，用于 FlatList 渲染 */
export function generateScaleRange(min: number, max: number, step: number, scale: number): number[] {
  const stepScaled = Math.max(1, Math.round(step * scale));
  const minScaled = valueToScale(min, scale);
  const maxScaled = valueToScale(max, scale);
  const result: number[] = [];
  for (let s = minScaled; s <= maxScaled; s += stepScaled) {
    result.push(s);
  }
  return result;
}

/** 将整数刻度索引转换为实际值 */
export function indexToValue(index: number, scaleRange: number[], scale: number): number {
  const scaled = scaleRange[index] ?? scaleRange[0] ?? 0;
  return scaleToValue(scaled, scale);
}

/** 将实际值转换为最接近的整数刻度索引 */
export function valueToIndex(value: number | undefined, scaleRange: number[], scale: number, initialFallback: number): number {
  if (value === undefined) {
    const fallbackScaled = valueToScale(initialFallback, scale);
    const fallbackIndex = scaleRange.indexOf(fallbackScaled);
    return fallbackIndex >= 0 ? fallbackIndex : 0;
  }
  const scaled = valueToScale(value, scale);
  let closest = 0;
  let minDiff = Infinity;
  for (let i = 0; i < scaleRange.length; i++) {
    const diff = Math.abs(scaleRange[i]! - scaled);
    if (diff < minDiff) {
      minDiff = diff;
      closest = i;
    }
  }
  return closest;
}
