import { calendarOpeningDate, toLocalDateKey } from '@/services/calendar-service';
import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { applyWorkoutExerciseSetCommand, countUnfinishedWorkoutSideSets, createWorkoutExerciseSetState, reviewWorkoutDraftCompletion, validateWorkoutSetForConfirmation, workoutExerciseSetProgress } from '@/services/training-cycle-service';
import { canUseWorkoutSetSides, workoutSetSplitSnapshot } from '@/services/workout-set-sides';
import type { ExercisePrescription, LocalDateKey, ManualWorkoutDraft, ManualWorkoutLog, PlanSession, WorkoutDraftExercise, WorkoutExerciseResult, WorkoutExerciseSetCommand, WorkoutSet } from '@/types/training';

type ManualWorkoutEditResult = { status: 'changed' | 'unchanged'; draft: ManualWorkoutDraft } | { status: 'blocked'; message: string };

export function isManualWorkoutDateAvailable(date: LocalDateKey, today: LocalDateKey): boolean {
  return calendarOpeningDate(date, '') === date && date !== '' && date <= today;
}

function manualExercise(entryId: string, sequence: number, exerciseId: string, prescription: ExercisePrescription, catalog: ExerciseCatalog): WorkoutDraftExercise {
  const known = catalog.byId.get(exerciseId);
  const exerciseInstanceId = `manual-exercise-${sequence}`;
  const sets = createWorkoutExerciseSetState({ draftId: entryId, exerciseInstanceId }, prescription);
  return {
    exerciseInstanceId, exerciseId, chineseNameSnapshot: known?.chineseName ?? exerciseId, englishNameSnapshot: known?.name ?? '',
    source: { kind: 'temporary' }, sets: sets.sets, plannedSetCount: sets.plannedSetCount, nextSetSequence: sets.nextSetSequence,
  };
}

/** 计划单元只提供动作和组次的起草参考，补录状态从不进入实时草稿。 */
export function createManualWorkoutDraft(localDate: LocalDateKey, reference?: PlanSession, entryId = `event-${new Date().toISOString()}-${Math.random().toString(36).slice(2, 12)}`, catalog = exerciseCatalog()): ManualWorkoutDraft {
  const exercises = [...(reference?.exercises ?? [])].sort((left, right) => left.order - right.order)
    .map((item, index) => manualExercise(entryId, index, item.exerciseId, item.prescription, catalog));
  return { entryId, localDate, exercises, nextExerciseSequence: exercises.length };
}

export function appendManualWorkoutExercise(draft: ManualWorkoutDraft, exerciseId: string, catalog = exerciseCatalog()): ManualWorkoutEditResult {
  const exercise = catalog.selectableById.get(exerciseId);
  if (!exercise) return { status: 'blocked', message: '这个动作已不可用，请重新选择。' };
  const sequence = draft.nextExerciseSequence;
  if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence >= Number.MAX_SAFE_INTEGER) return { status: 'blocked', message: '无法再添加动作。' };
  const timed = exercise.exerciseType === 'cardio' || exercise.exerciseType === 'mobility';
  const item = manualExercise(draft.entryId, sequence, exerciseId, timed ? { sets: 1, durationSeconds: 30 } : { sets: 1 }, catalog);
  if (timed) {
    // 空白补录只预选计时组型，不预填训练秒数。
    item.sets = item.sets.map(({ id }) => ({ id, type: 'timed' }));
  }
  return { status: 'changed', draft: { ...draft, exercises: [...draft.exercises, item], nextExerciseSequence: sequence + 1 } };
}

/** 沿用组校验和确认命令，不进入自动休息或计划流转。 */
export function applyManualWorkoutSetCommand(draft: ManualWorkoutDraft, command: WorkoutExerciseSetCommand, catalog = exerciseCatalog()): ManualWorkoutEditResult {
  const exercise = draft.exercises.find(({ exerciseInstanceId }) => exerciseInstanceId === command.exerciseInstanceId);
  if (!exercise || draft.entryId !== command.draftId) return { status: 'blocked', message: '这份补录或训练组已变化。' };
  const set = command.kind === 'set-side-mode' && command.enabled ? exercise.sets.find(({ id }) => id === command.setId) : undefined;
  const result = applyWorkoutExerciseSetCommand({ ...exercise, draftId: draft.entryId }, command, !!set && canUseWorkoutSetSides(exercise.exerciseId, set.type, catalog));
  if (result.status === 'blocked') return { status: 'blocked', message: '该组无法执行此操作，请检查组型和输入。' };
  if (result.status === 'unchanged') return { status: 'unchanged', draft };
  const updated = { ...exercise, sets: result.state.sets, nextSetSequence: result.state.nextSetSequence };
  if (result.state.finish === undefined) delete updated.finish;
  else updated.finish = result.state.finish;
  return { status: 'changed', draft: { ...draft, exercises: draft.exercises.map((item) => item === exercise ? updated : item) } };
}

export function reviewManualWorkoutDraft(draft: ManualWorkoutDraft) {
  return reviewWorkoutDraftCompletion({ id: draft.entryId, source: 'free', exercises: draft.exercises });
}

function confirmedManualResults(draft: ManualWorkoutDraft): WorkoutExerciseResult[] {
  return draft.exercises.flatMap((exercise) => {
    if (exercise.finish === 'skipped') return [];
    const { confirmedSets } = workoutExerciseSetProgress(exercise);
    const sets: WorkoutSet[] = confirmedSets.filter((set) => !validateWorkoutSetForConfirmation(set)).map(({ id, type, reps, weightKg, durationSeconds, effort, split }) => ({
      id, type,
      ...(effort ? { effort } : {}),
      ...(split ? { split: workoutSetSplitSnapshot(split) } : type === 'timed'
        ? { durationSeconds: durationSeconds! }
        : { reps: reps!, ...(weightKg === undefined ? {} : { weightKg }) }),
    }));
    if (!sets.length) return [];
    const { exerciseInstanceId, exerciseId, chineseNameSnapshot, englishNameSnapshot } = exercise;
    return [{ exerciseInstanceId, exerciseId, chineseNameSnapshot, englishNameSnapshot, source: { kind: 'temporary' }, completed: true, setModel: 'manual', sets }];
  });
}

/** 补录只写场次、训练日及明确确认的实际组，不能借用原计划身份或发生时刻。 */
export function createManualWorkoutLog(draft: ManualWorkoutDraft, recordedAt: Date): { status: 'ready'; log: ManualWorkoutLog } | { status: 'blocked'; message: string } {
  if (!draft.entryId.trim() || !Number.isFinite(recordedAt.getTime()) || !isManualWorkoutDateAvailable(draft.localDate, toLocalDateKey(recordedAt))) {
    return { status: 'blocked', message: '请选择今天或过去的有效训练日期。' };
  }
  if (countUnfinishedWorkoutSideSets(draft.exercises)) return { status: 'blocked', message: '请完成另一侧，或明确仅按已做的一侧结束本组。' };
  const exercises = confirmedManualResults(draft);
  if (!exercises.length) return { status: 'blocked', message: '请至少确认一组有效训练数据。' };
  if (new Set(exercises.map(({ exerciseInstanceId }) => exerciseInstanceId)).size !== exercises.length
    || exercises.some((item) => !item.exerciseInstanceId?.trim() || !item.exerciseId.trim()
      || new Set(item.sets?.map(({ id }) => id)).size !== item.sets?.length || item.sets?.some(({ id }) => !id.trim()))) {
    return { status: 'blocked', message: '补录动作或训练组身份冲突，请返回编辑。' };
  }
  return { status: 'ready', log: { source: 'manual', id: `manual-${draft.entryId}`, entryId: draft.entryId, localDate: draft.localDate, recordedAt: recordedAt.toISOString(), exercises } };
}
