import { exerciseCatalog } from '@/services/custom-exercise-service';
import { applyWorkoutDraftSetCommand, type WorkoutDraftEditResult } from '@/services/training-cycle-service';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutExerciseSetScope, WorkoutSetDraft } from '@/types/training';

interface BarbellPlateCount {
  weightKg: number;
  count: number;
}

export interface BarbellPlateInput {
  targetKg: number;
  barKg: number;
  /** 全部库存单片数。计算时只使用能左右对称分配的片对。 */
  plates: readonly BarbellPlateCount[];
}

export interface BarbellLoad {
  totalKg: number;
  deltaKg: number;
  platesPerSide: BarbellPlateCount[];
  plateCountPerSide: number;
}

export type BarbellLoadChoice = 'exact' | 'lower' | 'upper';
type PlateCalculation =
  | { status: 'ready'; exact: BarbellLoad | null; lower: BarbellLoad | null; upper: BarbellLoad | null; notices: string[] }
  | { status: 'blocked'; message: string };

interface PairedPlate {
  weightKg: number;
  units: bigint;
  pairs: number;
}

const MAX_PLATE_ROWS = 32;
const MAX_STATES = 120_000;
const MAX_TRACKED_CELLS = 1_200_000;
const UNREACHABLE = 0x3fff_ffff;
const barbellEquipment = new Set(['barbell', 'olympic barbell', 'ez barbell', 'trap bar']);

function nonnegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

function decimalParts(value: number) {
  const [mantissa = '', exponent = '0'] = String(value).split('e');
  const [whole = '', fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

/** 按配重从小到大处理。相同片数优先多拿当前大规格，保留前一层已确定的次序。 */
function reachableLoads(plates: readonly PairedPlate[], unit: bigint, limit: number) {
  let previous = new Int32Array(limit + 1).fill(UNREACHABLE);
  previous[0] = 0;
  const decisions: Int32Array[] = [];
  const queue = new Int32Array(limit + 1);
  for (const plate of plates) {
    const weight = Number(plate.units / unit);
    const costs = new Int32Array(limit + 1).fill(UNREACHABLE);
    const used = new Int32Array(limit + 1);
    // 每条等余数组只需保留可用数量窗口内的最优前态。
    for (let residue = 0; residue < weight && residue <= limit; residue += 1) {
      let head = 0;
      let tail = 0;
      for (let mass = residue, index = 0; mass <= limit; mass += weight, index += 1) {
        while (head < tail && queue[head]! < index - plate.pairs) head += 1;
        if (previous[mass]! !== UNREACHABLE) {
          const score = previous[mass]! - index;
          while (head < tail) {
            const last = queue[tail - 1]!;
            if (previous[residue + last * weight]! - last <= score) break;
            tail -= 1;
          }
          queue[tail] = index;
          tail += 1;
        }
        if (head === tail) continue;
        const best = queue[head]!;
        used[mass] = index - best;
        costs[mass] = previous[residue + best * weight]! + used[mass]!;
      }
    }
    decisions.push(used);
    previous = costs;
  }
  return { costs: previous, decisions };
}

/** 精确值、下邻与上邻都独立选最少片。不可对称分配的单片只作提示。 */
export function solveBarbellPlates(input: BarbellPlateInput): PlateCalculation {
  const { targetKg, barKg, plates } = input;
  const blocked = (message: string): PlateCalculation => ({ status: 'blocked', message });
  if (!nonnegativeFinite(targetKg) || !nonnegativeFinite(barKg)) return blocked('目标重量和杆重须填写有限的非负千克数。');
  if (targetKg < barKg) return blocked('目标总重量低于杆重，无法用该杠铃配到目标。');
  if (plates.length > MAX_PLATE_ROWS) return blocked('最多可同时计算 32 条库存规格。');
  const aggregated = new Map<number, number>();
  for (const { weightKg, count } of plates) {
    if (!Number.isFinite(weightKg) || weightKg <= 0 || !Number.isSafeInteger(count) || count < 0) {
      return blocked('杠铃片须填写大于 0 的千克数与非负整数片数。');
    }
    const total = (aggregated.get(weightKg) ?? 0) + count;
    if (!Number.isSafeInteger(total)) return blocked('同规格的总片数超出可精确记录的范围。');
    aggregated.set(weightKg, total);
  }
  const weights = [targetKg, barKg, ...aggregated.keys()].map(decimalParts);
  const precision = Math.max(...weights.map(({ places }) => places));
  const toUnits = ({ digits, places }: ReturnType<typeof decimalParts>) => digits * 10n ** BigInt(precision - places);
  const target = toUnits(weights[0]!);
  const bar = toUnits(weights[1]!);
  const difference = target - bar;
  const toKg = (value: bigint) => Number(`${value}e${-precision}`);
  const notices: string[] = [];
  const available = [...aggregated].flatMap(([weightKg, total], index): PairedPlate[] => {
    if (total % 2) notices.push(`${weightKg} kg 有 1 片未能配对，未计入。`);
    return total >= 2 ? [{ weightKg, units: toUnits(weights[index + 2]!), pairs: Math.floor(total / 2) }] : [];
  }).sort((left, right) => left.weightKg - right.weightKg);
  if (!Number.isSafeInteger(available.reduce((sum, { pairs }) => sum + pairs, 0))) {
    return blocked('可用片对合计超出可精确记录的范围。');
  }
  if (!available.length) notices.push('没有可用的成对杠铃片，只能使用空杆。');
  const build = (side: bigint, platesPerSide: BarbellPlateCount[]): BarbellLoad | null => {
    const total = bar + 2n * side;
    const totalKg = toKg(total);
    if (!Number.isFinite(totalKg)) return null;
    return { totalKg, deltaKg: toKg(total - target), platesPerSide, plateCountPerSide: platesPerSide.reduce((sum, { count }) => sum + count, 0) };
  };
  const ready = (exact: BarbellLoad | null, lower: BarbellLoad | null, upper: BarbellLoad | null): PlateCalculation =>
    ({ status: 'ready', exact, lower, upper, notices });
  const bare = build(0n, []);
  if (!difference) return ready(bare, null, null);
  const exactPlate = available.find(({ units }) => 2n * units === difference);
  if (exactPlate) return ready(build(exactPlate.units, [{ weightKg: exactPlate.weightKg, count: 1 }]), null, null);
  const all = available.reduce((sum, { units, pairs }) => sum + units * BigInt(pairs), 0n);
  if (2n * all <= difference) {
    const load = build(all, [...available].reverse().map(({ weightKg, pairs }) => ({ weightKg, count: pairs })));
    return 2n * all === difference ? ready(load, null, null) : ready(null, load, null);
  }
  const smaller = available.filter(({ units }) => 2n * units <= difference);
  const heavier = available.find(({ units }) => 2n * units > difference);
  const singlePlate = heavier ? build(heavier.units, [{ weightKg: heavier.weightKg, count: 1 }]) : null;
  if (!smaller.length) return ready(null, bare, singlePlate);
  if (smaller.length === 1) {
    // 单规格只需整数除法，不随库存量增加内存。
    const [plate] = smaller;
    const { units, weightKg, pairs } = plate!;
    const wanted = difference / (2n * units);
    const lowerCount = wanted < BigInt(pairs) ? wanted : BigInt(pairs);
    const lower = build(units * lowerCount, [{ weightKg, count: Number(lowerCount) }]);
    if (2n * units * lowerCount === difference) return ready(lower, null, null);
    const upperCount = lowerCount + 1n;
    const upperUnits = units * upperCount;
    const upper = upperCount <= BigInt(pairs) && (!heavier || upperUnits < heavier.units)
      ? build(upperUnits, [{ weightKg, count: Number(upperCount) }]) : singlePlate;
    return ready(null, lower, upper);
  }

  // 大于目标的单片只有单独使用才可能是最小上邻。
  // 其余解的最小上邻不会超过目标加上一个最大可用规格。
  const unit = smaller.reduce((divisor, { units }) => greatestCommonDivisor(divisor, units), 0n);
  const floor = difference / (2n * unit);
  const totalSmall = smaller.reduce((sum, { units, pairs }) => sum + units / unit * BigInt(pairs), 0n);
  const bounds = [totalSmall, floor + smaller.at(-1)!.units / unit];
  if (heavier) bounds.push((heavier.units - 1n) / unit);
  const limitUnits = bounds.reduce((left, right) => left < right ? left : right);
  if (limitUnits >= BigInt(MAX_STATES) || (limitUnits + 1n) * BigInt(smaller.length) > BigInt(MAX_TRACKED_CELLS)) {
    return blocked('当前重量精度和库存组合超出离线计算范围，请减少规格或缩小重量范围。');
  }
  const limit = Number(limitUnits);
  const { costs, decisions } = reachableLoads(smaller, unit, limit);
  const loadAt = (mass: number) => {
    const side = BigInt(mass) * unit;
    const perSide: BarbellPlateCount[] = [];
    for (let index = smaller.length - 1; index >= 0; index -= 1) {
      const plate = smaller[index]!;
      const count = decisions[index]![mass]!;
      if (count) perSide.push({ weightKg: plate.weightKg, count });
      mass -= Number(plate.units / unit) * count;
    }
    return build(side, perSide);
  };
  if (difference % (2n * unit) === 0n && floor <= limitUnits && costs[Number(floor)] !== UNREACHABLE) {
    return ready(loadAt(Number(floor)), null, null);
  }
  let lower = Number(floor < limitUnits ? floor : limitUnits);
  while (costs[lower] === UNREACHABLE) lower -= 1;
  let upper = floor < limitUnits ? Number(floor + 1n) : limit + 1;
  while (upper <= limit && costs[upper] === UNREACHABLE) upper += 1;
  return ready(null, loadAt(lower), upper <= limit ? loadAt(upper) : singlePlate);
}

export function canApplyBarbellLoad(exercise: WorkoutDraftExercise, set: WorkoutSetDraft, catalog = exerciseCatalog()): boolean {
  const definition = catalog.byId.get(exercise.exerciseId);
  return exercise.finish === undefined && set.type !== 'timed' && set.confirmedAt === undefined && !set.split
    && !!definition && barbellEquipment.has(definition.equipment);
}

/** 只写当前仍存在且未被改动的目标组，使用所选可达重量。 */
export function applyBarbellLoadToDraft(
  draft: WorkoutDraft, scope: WorkoutExerciseSetScope & { setId: string }, expectedSet: WorkoutSetDraft,
  input: BarbellPlateInput, choice: BarbellLoadChoice, now: string, catalog = exerciseCatalog(),
): WorkoutDraftEditResult {
  const exercise = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === scope.exerciseInstanceId);
  const set = exercise?.sets.find(({ id }) => id === scope.setId);
  if (draft.id !== scope.draftId || !exercise || !set || set !== expectedSet || !canApplyBarbellLoad(exercise, set, catalog)) {
    return { status: 'blocked', message: '目标组已变更或不可回填，请重新打开配重计算器。' };
  }
  const result = solveBarbellPlates(input);
  if (result.status === 'blocked') return result;
  const load = choice === 'exact' || choice === 'lower' || choice === 'upper' ? result[choice] : null;
  if (!load) return { status: 'blocked', message: '没有所选的可达重量，请重新计算。' };
  return applyWorkoutDraftSetCommand(draft, { ...scope, kind: 'edit', patch: { weightKg: load.totalKg } }, now);
}
