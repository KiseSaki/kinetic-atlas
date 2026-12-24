import { calendarOpeningDate } from '@/services/calendar-service';
import type { ExerciseCatalog } from '@/services/custom-exercise-service';
import { workoutLogWasBefore } from '@/services/training-cycle-service';
import { createWorkoutCombinationDraft, previewWorkoutCombination } from '@/services/workout-combination-service';
import { freeWorkoutAdditionEligibility } from '@/services/workout-exercise-eligibility';
import type { WorkoutLogHistory, WorkoutLogRevisionView } from '@/services/workout-log-revision-service';
import type { UserProfile } from '@/types/profile';
import type { FreeWorkoutLog, WorkoutCombinationSet } from '@/types/training';

export interface RepeatWorkoutContext {
  history: WorkoutLogHistory;
  profile: UserProfile;
  catalog: ExerciseCatalog;
}

interface RepeatRow {
  readonly row: number;
  readonly exerciseId: string;
  readonly exerciseName: string;
  readonly sets: readonly WorkoutCombinationSet[];
  readonly eligible: boolean;
  readonly reason: string;
  readonly omittedGroups: number;
}

export interface RepeatWorkoutPreview {
  readonly logId: string;
  readonly localDate: string;
  readonly completedAt: string;
  readonly rows: readonly RepeatRow[];
}

const sources = new WeakMap<RepeatWorkoutPreview, {
  log: FreeWorkoutLog; headId: string | null; profile: UserProfile; catalog: ExerciseCatalog;
}>();

function logIssue(view: WorkoutLogRevisionView | undefined, now: string) {
  const log = view?.effective;
  if (log?.source !== 'free') return '未找到已保存的自由训练。';
  if (view?.duplicateLogId || (view && (view.branches.length > 1 || view.diagnostics.length))) return '训练记录有重复或更正分歧，请先核对原记录。';
  if (!calendarOpeningDate(log.localDate, '') || !workoutLogWasBefore(log, now)) return '训练记录的日期或完成时间有误，请先核对。';
}

export function prepareRepeatWorkout(logId: string, context: RepeatWorkoutContext, now: string):
  { status: 'ready'; preview: RepeatWorkoutPreview } | { status: 'blocked'; message: string } {
  const view = context.history.byLog.get(logId);
  const issue = logIssue(view, now);
  if (issue || view?.effective.source !== 'free') return { status: 'blocked', message: issue ?? '未找到已保存的自由训练。' };
  const log = view.effective;
  // 组合沿用普通组、热身、递减与计时目标。分侧组不转换成普通组。
  const originalRows = log.exercises.map((exercise) => exercise.sets ? { ...exercise, sets: exercise.sets.filter(({ split }) => !split) } : exercise);
  const reusable = new Map(previewWorkoutCombination({ ...log, exercises: originalRows }, context.catalog).map((row) => [row.row, row]));
  const rows = log.exercises.flatMap((exercise, row) => {
    if (!exercise.completed || exercise.skipped) return [];
    const target = reusable.get(row);
    const { exerciseId } = exercise;
    const exerciseName = target?.exerciseName || exercise.chineseNameSnapshot.trim() || context.catalog.byId.get(exerciseId)?.chineseName || exerciseId;
    const sets = Object.freeze((target?.sets ?? []).map((set) => Object.freeze(set)));
    const eligibility = target ? freeWorkoutAdditionEligibility({ candidateExerciseId: exerciseId, profile: context.profile }, context.catalog)
      : { eligible: false, reason: '没有可带入的组目标。分侧组和缺少目标的旧记录按原样保留。' };
    const omittedGroups = (exercise.sets?.filter(({ confirmedAt }) => confirmedAt && Number.isFinite(Date.parse(confirmedAt))).length ?? 0) - sets.length;
    return [Object.freeze({ row, exerciseId, exerciseName, sets, ...eligibility, omittedGroups })];
  });
  const preview = Object.freeze({ logId, localDate: log.localDate, completedAt: log.completedAt, rows: Object.freeze(rows) });
  sources.set(preview, { log, headId: view.headId, profile: context.profile, catalog: context.catalog });
  return { status: 'ready', preview };
}

export function discardRepeatWorkout(preview: RepeatWorkoutPreview) {
  sources.delete(preview);
}

export function repeatWorkoutIssue(preview: RepeatWorkoutPreview, context: RepeatWorkoutContext, now: string) {
  const source = sources.get(preview);
  if (!source) return '这份再练预览已结束，请重新打开。';
  const view = context.history.byLog.get(preview.logId);
  const issue = logIssue(view, now);
  if (issue) return issue;
  if (!view || view.headId !== source.headId || (view.effective !== source.log && JSON.stringify(view.effective) !== JSON.stringify(source.log))) {
    return '原训练记录已变化，请关闭后重新预览。';
  }
  if (context.profile !== source.profile || context.catalog !== source.catalog) return '器械、训练偏好或动作库已变化，请关闭后重新预览。';
}

export function createRepeatedWorkoutDraft(
  preview: RepeatWorkoutPreview, rows: readonly number[], context: RepeatWorkoutContext, id: string, now: string,
) {
  const issue = repeatWorkoutIssue(preview, context, now);
  if (issue) return { status: 'blocked', message: issue } as const;
  const selected = new Set(rows);
  const exercises = preview.rows.filter(({ row, eligible }) => eligible && selected.has(row))
    .map(({ exerciseId, exerciseName, sets }) => ({ exerciseId, exerciseName, sets: sets.map((set) => ({ ...set })) }));
  if (!exercises.length || exercises.length !== rows.length) return { status: 'blocked', message: '请至少选择一个当前可用的动作。' } as const;
  return createWorkoutCombinationDraft({ exercises }, {}, context.profile, id, now, context.catalog);
}
