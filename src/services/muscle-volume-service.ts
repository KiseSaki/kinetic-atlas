import { getExerciseEnrichment, muscleTaxonomy, type MuscleTaxonomyItem } from '@/data';
import { calendarOpeningDate, parseLocalDateKey, toLocalDateKey } from '@/services/calendar-service';
import { exerciseCatalog, isCustomExerciseItem, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { newestWorkoutLogs, readRecordedExercise } from '@/services/training-cycle-service';
import type { CatalogExercise } from '@/types/exercise';
import type { LocalDateKey, WorkoutLog } from '@/types/training';

export type MuscleVolumeRange = 'latest' | '7-days' | '30-days' | 'cycle';

export interface MuscleVolumeCycle {
  planId: string;
  cycleNumber: number;
}

interface MuscleVolumeOptions {
  range: MuscleVolumeRange;
  today: LocalDateKey;
  cycle?: MuscleVolumeCycle | undefined;
  pendingLogId?: string | undefined;
}

export interface MuscleVolumeEntry {
  logId: string;
  localDate: LocalDateKey;
  exerciseId: string;
  name: string;
  sets: number;
}

export interface MuscleVolumeRegion {
  muscle: MuscleTaxonomyItem;
  primarySets: number;
  secondarySets: number;
  primary: MuscleVolumeEntry[];
  secondary: MuscleVolumeEntry[];
  lastPrimary?: MuscleVolumeEntry;
  lastPrimaryDate?: LocalDateKey;
  lastPrimaryDays?: number;
}

export interface MuscleVolumeSnapshot {
  totalSets: number;
  groupCountsKnown: boolean;
  hasKnownGroupCount: boolean;
  timedSeconds: number;
  missingGroupLogIds: string[];
  unclassifiedSets: number;
  logCount: number;
  hasHistory: boolean;
  startDate?: LocalDateKey;
  endDate?: LocalDateKey;
  regions: MuscleVolumeRegion[];
  unclassified: MuscleVolumeEntry[];
}

interface MuscleVolumeTargets {
  primary?: string;
  secondary: string[];
}

const normalize = (name: string) => name.normalize('NFKC').trim().toLowerCase();
const taxonomyById = new Map(muscleTaxonomy.map((item) => [item.id, item]));
const exactMuscleIds = new Map(muscleTaxonomy.flatMap(({ id, zh, en }) => [id, zh, en].map((alias) => [normalize(alias), id] as const)));
const explicitTargets = new Map(Object.entries({
  pectorals: 'pectoralis-major', chest: 'pectoralis-major', lats: 'latissimus', traps: 'trapezius',
  biceps: 'biceps', triceps: 'triceps', forearms: 'forearms', quads: 'quadriceps', hamstrings: 'hamstrings',
  adductors: 'adductors',
}));
const secondaryAliases = new Map(Object.entries({
  'rear deltoids': 'rear-deltoid', 'upper chest': 'upper-chest', 'mid chest': 'mid-chest', 'lower chest': 'lower-chest',
  'wrist flexors': 'forearms', 'wrist extensors': 'forearms', 'inner thighs': 'adductors',
}));
const chestFamily = new Set(['pectoralis-major', 'upper-chest', 'mid-chest', 'lower-chest']);

/** 由实际动作主目标归类。图谱为了画出体表位置的宽泛兜底不进入训练量。 */
export function muscleVolumeTargets(exercise: CatalogExercise | undefined): MuscleVolumeTargets {
  if (!exercise) return { secondary: [] };
  if (isCustomExerciseItem(exercise)) return { primary: exercise.muscleId, secondary: [] };
  const rawTarget = normalize(exercise.target);
  const exact = exactMuscleIds.get(rawTarget);
  const specific = new Set<string>();
  for (const name of getExerciseEnrichment(exercise).targetMuscleRegions) {
    const id = exactMuscleIds.get(normalize(name));
    if (id && taxonomyById.get(id)?.aliases.includes(rawTarget)) specific.add(id);
  }
  const primary = exact ?? (specific.size === 1 ? [...specific][0] : explicitTargets.get(rawTarget));

  const secondary = new Set<string>();
  for (const name of exercise.secondaryMuscles) {
    const alias = normalize(name);
    const id = exactMuscleIds.get(alias) ?? explicitTargets.get(alias) ?? secondaryAliases.get(alias);
    if (!id || id === primary || (id === 'pectoralis-major' && primary && chestFamily.has(primary))
      || (primary === 'pectoralis-major' && chestFamily.has(id))) continue;
    secondary.add(id);
  }
  return { ...(primary ? { primary } : {}), secondary: [...secondary] };
}

function startOfDateWindow(today: LocalDateKey, days: number) {
  const { year, month, day } = parseLocalDateKey(today);
  return toLocalDateKey(new Date(year, month - 1, day - days + 1));
}

function localCalendarDayCount(date: LocalDateKey, today: LocalDateKey): number | undefined {
  if (date > today || !calendarOpeningDate(date, '')) return undefined;
  const first = parseLocalDateKey(date);
  const last = parseLocalDateKey(today);
  // 只把日期键转换为日历日序号，忽略夏令时导致的实际小时数变化。
  return (Date.UTC(last.year, last.month - 1, last.day) - Date.UTC(first.year, first.month - 1, first.day)) / 86_400_000;
}

function collectExerciseVolume(log: WorkoutLog, catalog: ExerciseCatalog) {
  const byExercise = new Map<string, MuscleVolumeEntry>();
  let groupCountsKnown = true;
  let hasKnownGroupCount = false;
  let timedSeconds = 0;
  for (const exercise of log.exercises) {
    const recorded = readRecordedExercise(exercise);
    if (!recorded) continue;
    groupCountsKnown &&= recorded.groupCountsKnown;
    hasKnownGroupCount ||= recorded.groupCountsKnown;
    timedSeconds += recorded.timedSeconds;
    // 计时和热身仍有记录，但不分配肌群有效组，也不刷新最近主练日。
    const sets = recorded.totalSets;
    if (sets <= 0) continue;
    const entry = byExercise.get(exercise.exerciseId);
    if (entry) {
      entry.sets += sets;
    } else {
      const name = (typeof exercise.chineseNameSnapshot === 'string' && exercise.chineseNameSnapshot.trim())
        || catalog.byId.get(exercise.exerciseId)?.chineseName || exercise.exerciseId;
      byExercise.set(exercise.exerciseId, { logId: log.id, localDate: log.localDate, exerciseId: exercise.exerciseId, name, sets });
    }
  }
  return { entries: byExercise.values(), groupCountsKnown, hasKnownGroupCount, timedSeconds };
}

/** 映射后的主练组数与未分类保持总量守恒。参与组数单列，不参与总量。 */
export function buildMuscleVolumeSnapshot(logs: readonly WorkoutLog[], options: MuscleVolumeOptions, catalog = exerciseCatalog()): MuscleVolumeSnapshot {
  const { range, today, cycle, pendingLogId } = options;
  const ordered = newestWorkoutLogs(logs.filter(({ id }) => id !== pendingLogId));
  const seen = new Set<string>();
  const byMuscleId = new Map<string, MuscleVolumeRegion>(muscleTaxonomy.map((muscle) => [muscle.id, {
    muscle, primarySets: 0, secondarySets: 0, primary: [], secondary: [],
  }]));
  const targets = new Map<string, MuscleVolumeTargets>();
  const unclassified: MuscleVolumeEntry[] = [];
  const datedRange = range === '7-days' || range === '30-days';
  let startDate = datedRange ? startOfDateWindow(today, range === '7-days' ? 7 : 30) : undefined;
  let endDate = datedRange ? today : undefined;
  const dateBoundary = startDate;
  let totalSets = 0;
  let hasKnownGroupCount = false;
  let timedSeconds = 0;
  const missingGroupLogIds: string[] = [];
  let unclassifiedSets = 0;
  let logCount = 0;

  for (const log of ordered) {
    if (seen.has(log.id)) continue;
    seen.add(log.id);
    const inRange = range === 'latest' ? log === ordered[0]
      : range === 'cycle' ? log.source === 'plan' && cycle?.planId === log.planId && cycle.cycleNumber === log.cycleNumber
        : dateBoundary !== undefined && log.localDate >= dateBoundary && log.localDate <= today && Boolean(calendarOpeningDate(log.localDate, ''));
    const volume = collectExerciseVolume(log, catalog);
    if (inRange) {
      logCount += 1;
      hasKnownGroupCount ||= volume.hasKnownGroupCount;
      timedSeconds += volume.timedSeconds;
      if (!volume.groupCountsKnown) missingGroupLogIds.push(log.id);
      if (!datedRange) {
        if (startDate === undefined || startDate > log.localDate) startDate = log.localDate;
        if (endDate === undefined || endDate < log.localDate) endDate = log.localDate;
      }
    }

    for (const entry of volume.entries) {
      const source = targets.get(entry.exerciseId) ?? muscleVolumeTargets(catalog.byId.get(entry.exerciseId));
      targets.set(entry.exerciseId, source);
      const primary = source.primary ? byMuscleId.get(source.primary) : undefined;
      if (primary && !primary.lastPrimary) {
        primary.lastPrimary = entry;
        primary.lastPrimaryDate = entry.localDate;
        const days = localCalendarDayCount(entry.localDate, today);
        if (days !== undefined) primary.lastPrimaryDays = days;
      }
      if (!inRange) continue;
      totalSets += entry.sets;
      if (primary) {
        primary.primarySets += entry.sets;
        primary.primary.push(entry);
      } else {
        unclassifiedSets += entry.sets;
        unclassified.push(entry);
      }
      for (const id of source.secondary) {
        const secondary = byMuscleId.get(id);
        if (!secondary) continue;
        secondary.secondarySets += entry.sets;
        secondary.secondary.push(entry);
      }
    }
  }
  return {
    totalSets, logCount, hasHistory: ordered.length > 0, unclassifiedSets, unclassified,
    groupCountsKnown: !missingGroupLogIds.length, hasKnownGroupCount, timedSeconds, missingGroupLogIds,
    regions: [...byMuscleId.values()], ...(startDate === undefined ? {} : { startDate }), ...(endDate === undefined ? {} : { endDate }),
  };
}
