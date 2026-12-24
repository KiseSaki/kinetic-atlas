import { DEFAULT_REST_TARGET_SECONDS } from '@/services/training-cycle-service';
import type { ExercisePrescription, PlanSuperset } from '@/types/training';

const WARMUP_SECONDS = 180;
const CHANGEOVER_SECONDS = 30;
const SECONDS_PER_REP = 4;

export type ShortStrategy = 'priority' | 'balanced' | 'coverage';

interface SessionTimingRow {
  sourceRowId?: string;
  prescription: Readonly<ExercisePrescription>;
}

interface TimingGroup {
  positions: number[];
  restSeconds?: number;
}

function timingGroups(rows: readonly SessionTimingRow[], supersets: readonly PlanSuperset[]) {
  const byId = new Map(rows.flatMap(({ sourceRowId }, position) => sourceRowId === undefined ? [] : [[sourceRowId, position] as const]));
  const grouped = new Map<number, TimingGroup>();
  for (const { exerciseIds, restSeconds } of supersets) {
    const positions = exerciseIds.flatMap((id) => {
      const position = byId.get(id);
      return position === undefined ? [] : [position];
    }).sort((a, b) => a - b);
    if (positions.length < 2 || positions.length !== exerciseIds.length || positions.some((position) => grouped.has(position))) continue;
    const group = { positions, restSeconds };
    for (const position of positions) grouped.set(position, group);
  }
  return rows.flatMap((_, position): TimingGroup[] => {
    const group = grouped.get(position);
    if (!group) return [{ positions: [position] }];
    return group.positions[0] === position ? [group] : [];
  });
}

function groupSeconds(rows: readonly SessionTimingRow[], group: TimingGroup, sets: (position: number) => number): number {
  let seconds = 0;
  let rounds = 0;
  for (const position of group.positions) {
    const count = sets(position);
    if (!count) continue;
    const { durationSeconds, repMax, restSeconds } = rows[position]!.prescription;
    seconds += CHANGEOVER_SECONDS + count * (durationSeconds ?? (repMax ?? 0) * SECONDS_PER_REP);
    if (group.restSeconds === undefined) seconds += (count - 1) * (restSeconds ?? DEFAULT_REST_TARGET_SECONDS);
    rounds = Math.max(rounds, count);
  }
  return seconds + Math.max(0, rounds - 1) * (group.restSeconds ?? 0);
}

function totalSeconds(rows: readonly SessionTimingRow[], groups: readonly TimingGroup[], sets: (position: number) => number) {
  const seconds = groups.reduce((total, group) => total + groupSeconds(rows, group, sets), 0);
  return seconds ? WARMUP_SECONDS + seconds : 0;
}

/** 估时使用处方次数上界或计时秒数。超级组按轮休计算。 */
export function sessionSeconds(rows: readonly SessionTimingRow[], supersets: readonly PlanSuperset[] = []): number {
  return totalSeconds(rows, timingGroups(rows, supersets), (position) => rows[position]!.prescription.sets);
}

interface Coverage {
  groups: TimingGroup[];
  seconds: number;
}

/** 先保留尽量多的动作。相同动作数优先用时短的组合，为分配更多组留余量。 */
function coverageSelection(rows: readonly SessionTimingRow[], groups: readonly TimingGroup[], budgetSeconds: number): Coverage {
  const empty = { groups: [], seconds: 0 };
  const selections = new Map<number, Coverage>([[0, empty]]);
  let bestCount = 0;
  for (const group of groups) {
    const seconds = groupSeconds(rows, group, () => 1);
    for (const [count, selection] of [...selections]) {
      const nextCount = count + group.positions.length;
      const nextSeconds = selection.seconds + seconds;
      if (nextSeconds > budgetSeconds || nextSeconds >= (selections.get(nextCount)?.seconds ?? Infinity)) continue;
      selections.set(nextCount, { groups: [...selection.groups, group], seconds: nextSeconds });
      bestCount = Math.max(bestCount, nextCount);
    }
  }
  return selections.get(bestCount)!;
}

function firstGroupCap(rows: readonly SessionTimingRow[], group: TimingGroup, sets: (position: number) => number, budgetSeconds: number) {
  for (let limit = Math.max(...group.positions.map(sets)) - 1; limit > 0; limit -= 1) {
    if (groupSeconds(rows, group, (position) => Math.min(sets(position), limit)) <= budgetSeconds) return limit;
  }
  return 0;
}

/** 返回原行对应的组数，零组表示本次省略。超级组与锁定组按完整单元处理。 */
export function fitSessionSets(
  rows: readonly (SessionTimingRow & { locked: boolean })[], budgetSeconds: number, strategy: ShortStrategy, supersets: readonly PlanSuperset[] = [],
): number[] {
  const groups = timingGroups(rows, supersets);
  const original = rows.map(({ prescription }) => prescription.sets);
  const plannedSeconds = totalSeconds(rows, groups, (position) => original[position]!);
  if (!plannedSeconds || plannedSeconds <= budgetSeconds) return original;

  const chosen = rows.map(() => 0);
  const apply = (group: TimingGroup, sets: (position: number) => number) => {
    for (const position of group.positions) chosen[position] = sets(position);
  };
  let remaining = budgetSeconds - WARMUP_SECONDS;
  const adjustable = groups.filter((group) => {
    if (!group.positions.some((position) => rows[position]!.locked)) return true;
    apply(group, (position) => original[position]!);
    remaining -= groupSeconds(rows, group, (position) => original[position]!);
    return false;
  });
  if (remaining < 0) return chosen;

  if (strategy !== 'coverage') {
    const cap = (position: number) => strategy === 'priority' ? original[position]! : Math.max(1, original[position]! - 1);
    for (const [index, group] of adjustable.entries()) {
      const seconds = groupSeconds(rows, group, cap);
      if (seconds > remaining) {
        // 选择减组且尚无可做动作时，让首项缩到能容纳的组次。
        if (strategy === 'balanced' && index === 0 && !chosen.some(Boolean)) {
          const limit = firstGroupCap(rows, group, cap, remaining);
          if (limit) apply(group, (position) => Math.min(cap(position), limit));
        }
        break;
      }
      apply(group, cap);
      remaining -= seconds;
    }
    return chosen;
  }

  const coverage = coverageSelection(rows, adjustable, remaining);
  for (const group of coverage.groups) apply(group, () => 1);
  remaining -= coverage.seconds;
  let advanced = true;
  while (advanced) {
    advanced = false;
    for (const group of coverage.groups) {
      if (group.positions.every((position) => chosen[position] === original[position])) continue;
      const increment = (position: number) => Math.min(original[position]!, chosen[position]! + 1);
      const seconds = groupSeconds(rows, group, increment) - groupSeconds(rows, group, (position) => chosen[position]!);
      if (seconds > remaining) continue;
      apply(group, increment);
      remaining -= seconds;
      advanced = true;
    }
  }
  return chosen;
}
