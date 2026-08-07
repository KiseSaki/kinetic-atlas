import type { LocalDateKey } from '@/types/training';

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  const table = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return table[month - 1] ?? 0;
}

/** 生成本地时区 `YYYY-MM-DD`，禁止直接截取 UTC ISO 日期，否则偏移时区会记错日期。 */
export function toLocalDateKey(date: Date): LocalDateKey {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return `${year}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
}

export function parseLocalDateKey(key: LocalDateKey): { year: number; month: number; day: number } {
  const [year, month, day] = key.split('-').map(Number);
  if (!year || !month || !day) throw new Error(`无效的本地日期键：${key}`);
  return { year, month, day };
}

/** 某月首日前的占位格数，与 JS 的 getDay 一致，周日为 0。 */
export function monthStartOffset(year: number, month: number): number {
  return new Date(year, month - 1, 1).getDay();
}

/** 生成指定月份完整日历网格：空位为 null，日期为 YYYY-MM-DD。 */
export function buildMonthGrid(year: number, month: number): (LocalDateKey | null)[] {
  const offset = monthStartOffset(year, month);
  const count = daysInMonth(year, month);
  const grid: (LocalDateKey | null)[] = Array.from({ length: offset }, () => null);
  for (let day = 1; day <= count; day += 1) {
    grid.push(`${year}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`);
  }
  return grid;
}

/** 键在指定年份月份内是否有效。 */
export function isValidLocalDateKey(key: LocalDateKey, year: number, month: number): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && key.startsWith(`${year}-${month.toString().padStart(2, '0')}-`);
}

/** 按本地日期聚合同一天的多条日志数量。 */
export function countLogsByDate(logs: { localDate: LocalDateKey }[]): Map<LocalDateKey, number> {
  const map = new Map<LocalDateKey, number>();
  for (const log of logs) {
    map.set(log.localDate, (map.get(log.localDate) ?? 0) + 1);
  }
  return map;
}
