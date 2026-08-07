/** 返回首页等紧凑位置使用的训练单元标签，避免“第 2 练 · 第 2 练”重复。 */
export function formatSessionLabel(order: number, name?: string): string {
  const ordinal = `第 ${order + 1} 练`;
  const normalizedName = name?.trim().replace(/\s+/g, '') ?? '';
  const normalizedOrdinal = ordinal.replace(/\s+/g, '');
  return normalizedName && normalizedName !== normalizedOrdinal ? `${ordinal} · ${name!.trim()}` : ordinal;
}
