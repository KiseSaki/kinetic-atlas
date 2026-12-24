import { countLogsByDate, shiftLocalDateKey, startOfLocalWeek } from '@/services/calendar-service';
import type { LocalDateKey } from '@/types/training';

/** 首页周轨迹只使用已生效的打卡，未来日期没有训练状态。 */
export function homeTrainingWeek(logs: readonly { localDate: LocalDateKey }[], today: LocalDateKey) {
  const start = startOfLocalWeek(today);
  const weekLogs = logs.filter(({ localDate }) => localDate >= start && localDate <= today);
  const counts = countLogsByDate(weekLogs);
  return {
    sessions: weekLogs.length,
    trainingDays: counts.size,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = shiftLocalDateKey(start, index);
      const status = date === today ? 'today' : date < today ? 'past' : 'future';
      return { date, sessions: counts.get(date) ?? 0, status };
    }),
  };
}
