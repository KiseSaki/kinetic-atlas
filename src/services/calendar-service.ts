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

function calendarDay(key: LocalDateKey): Date {
  const { year, month, day } = parseLocalDateKey(key);
  // 日期键已经由当地日期生成。这里仅用稳定的日历刻度做运算，不重新解释原时间戳。
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/** 沿日历日移动日期键，经过夏令时切换仍按日历进退。 */
export function shiftLocalDateKey(key: LocalDateKey, days: number): LocalDateKey {
  const date = calendarDay(key);
  date.setUTCDate(date.getUTCDate() + days);
  return `${String(date.getUTCFullYear()).padStart(4, '0')}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** 两个本地日期键之间相隔的日历日数。 */
export function localDateKeyDistance(start: LocalDateKey, end: LocalDateKey): number {
  return (calendarDay(end).getTime() - calendarDay(start).getTime()) / 86_400_000;
}

export function startOfLocalWeek(key: LocalDateKey): LocalDateKey {
  const day = calendarDay(key).getUTCDay();
  return shiftLocalDateKey(key, -((day + 6) % 7));
}

/** 日历从日期链接打开时仅接受真实存在的本地日期。 */
export function calendarOpeningDate(date: string | string[] | undefined, today: LocalDateKey): LocalDateKey {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return today;
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  return year > 0 && day > 0 && day <= daysInMonth(year, month) ? date : today;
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
