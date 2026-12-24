import { exerciseById, getExerciseSourceConflict, getExerciseTeaching } from '@/data';
import { aiWorkoutGroup } from '@/services/ai-workout-context-service';
import { exerciseCatalog, type ExerciseCatalog } from '@/services/custom-exercise-service';
import { recommendationNotice } from '@/services/recommendation-service';
import {
  workoutExerciseSetProgress, workoutLogWasBefore, workoutSetReference, workoutSetSequence, workoutSetSideReference, type WorkoutExerciseReference,
} from '@/services/training-cycle-service';
import { findWorkoutExerciseCandidates, workoutConditionsProfile } from '@/services/workout-exercise-eligibility';
import { currentWorkoutFocus } from '@/services/workout-focus-service';
import { formatWorkoutSetSides } from '@/services/workout-set-sides';
import {
  assessWorkoutTarget, draftWorkoutTargetBasis, type WorkoutTargetAssessmentOptions, type WorkoutTargetRule,
} from '@/services/workout-target-service';
import type { AIWorkoutGroup } from '@/types/ai';
import type { UserProfile } from '@/types/profile';
import type { WorkoutDraft, WorkoutDraftExercise, WorkoutLog, WorkoutSet } from '@/types/training';

const GROUP_LIMIT = 4;
export const WORKOUT_ASSISTANT_DATA_MARKER = '本机当前动作（JSON）';

export interface WorkoutAssistantScope {
  readonly draftId: string;
  readonly exerciseInstanceId: string;
}

interface WorkoutAssistantData {
  exercise: { id?: string; name: string; sourceConflict?: true };
  confirmedGroups: AIWorkoutGroup[];
  omittedGroups: number;
}

const scopeSnapshots = new WeakMap<WorkoutAssistantScope, {
  focus: string | undefined;
  exerciseId: string;
  confirmations: ReadonlyMap<string, { confirmation: string; content: string }>;
  data: WorkoutAssistantData;
}>();

function focusForAssistant(draft: WorkoutDraft) {
  return currentWorkoutFocus(draft.exercises, draft.source === 'plan' ? draft.supersets : undefined);
}

/** 只捕获该动作已确认的组。作用域的草稿、动作实例和组身份仅留在本机。 */
export function previewWorkoutAssistant(draft: WorkoutDraft, exerciseInstanceId: string): WorkoutAssistantScope | null {
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === exerciseInstanceId);
  if (!exercise || exercise.finish === 'skipped') return null;
  const builtin = exerciseById.get(exercise.exerciseId);
  const confirmed = workoutExerciseSetProgress(exercise).confirmedSets;
  const recent = [...confirmed].sort((a, b) => Date.parse(a.confirmedAt!) - Date.parse(b.confirmedAt!)).slice(-GROUP_LIMIT);
  const scope = Object.freeze({ draftId: draft.id, exerciseInstanceId });
  scopeSnapshots.set(scope, {
    focus: focusForAssistant(draft)?.exerciseInstanceId, exerciseId: exercise.exerciseId,
    confirmations: new Map(confirmed.map((set) => [set.id, { confirmation: set.confirmedAt!, content: JSON.stringify(aiWorkoutGroup(set)) }])),
    data: {
      exercise: builtin ? {
        id: builtin.id, name: builtin.chineseName, ...(getExerciseSourceConflict(builtin.id) ? { sourceConflict: true } : {}),
      } : { name: '本机自定义或未知动作' },
      confirmedGroups: recent.map(aiWorkoutGroup), omittedGroups: confirmed.length - recent.length,
    },
  });
  return scope;
}

export function workoutAssistantRequestData(scope: WorkoutAssistantScope) {
  const data = scopeSnapshots.get(scope)?.data;
  return data ? { count: data.confirmedGroups.length, omitted: data.omittedGroups, json: JSON.stringify(data) } : null;
}

/** 可以继续确认同一动作的下一组。撤销或改动已有成绩、切动作或离开草稿时当前响应失效。 */
export function isWorkoutAssistantCurrent(scope: WorkoutAssistantScope, draft: WorkoutDraft | null | undefined): boolean {
  const snapshot = scopeSnapshots.get(scope);
  if (!snapshot || !draft || draft.id !== scope.draftId || focusForAssistant(draft)?.exerciseInstanceId !== snapshot.focus) return false;
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === scope.exerciseInstanceId);
  if (!exercise || exercise.exerciseId !== snapshot.exerciseId || exercise.finish === 'skipped') return false;
  const current = new Map(exercise.sets.map((set) => [set.id, set]));
  return [...snapshot.confirmations].every(([id, prior]) => {
    const set = current.get(id);
    return set?.confirmedAt === prior.confirmation && JSON.stringify(aiWorkoutGroup(set)) === prior.content;
  });
}

/** 训练能继续做下一组，但答复只能展示在同一次提问和同一批已确认组下。 */
export function isWorkoutAssistantReplyCurrent(
  sent: WorkoutAssistantScope, current: WorkoutAssistantScope | null, draft: WorkoutDraft | null,
) {
  if (current !== sent || !draft || draft.pausedAt || !isWorkoutAssistantCurrent(sent, draft)) return false;
  const exercise = draft.exercises.find((item) => item.exerciseInstanceId === sent.exerciseInstanceId);
  return !!exercise && scopeSnapshots.get(sent)?.confirmations.size === workoutExerciseSetProgress(exercise).confirmedSets.length;
}

function readableSet(set: WorkoutSet): string | undefined {
  const sides = formatWorkoutSetSides(set);
  if (sides) return sides;
  const values = [set.weightKg === undefined ? undefined : `${set.weightKg} kg`,
    set.reps === undefined ? undefined : `${set.reps} 次`, set.durationSeconds === undefined ? undefined : `${set.durationSeconds} 秒`].filter(Boolean);
  return values.length ? values.join(' · ') : undefined;
}

/** 本地提示和参考允许离线查看，替换仍交给原有 B41 入口。 */
export function localWorkoutAssistant(
  draft: WorkoutDraft, exercise: WorkoutDraftExercise, profile: UserProfile, recent: WorkoutExerciseReference | undefined,
  logs: readonly WorkoutLog[], rule: WorkoutTargetRule | undefined, catalog: ExerciseCatalog = exerciseCatalog(),
  options: WorkoutTargetAssessmentOptions = {},
) {
  const builtin = exerciseById.get(exercise.exerciseId);
  const teaching = builtin && !getExerciseSourceConflict(builtin.id) ? getExerciseTeaching(builtin) : undefined;
  const specific = teaching?.coachingCues.find(({ source }) => source === 'exercise-specific');
  const technique = specific ? { label: '专项提示', text: specific.value }
    : teaching?.steps.values[0] ? { label: '原始教学提示', text: teaching.steps.values[0] } : undefined;
  const source = recent && logs.find(({ id }) => id === recent.logId);
  const previous = source && (source.sourceDraftId === draft.id || !workoutLogWasBefore(source, draft.startedAt)) ? undefined : recent;
  const focus = focusForAssistant(draft);
  const index = focus?.exerciseInstanceId === exercise.exerciseInstanceId
    ? exercise.sets.findIndex(({ id }) => id === focus.setId)
    : exercise.sets.findIndex(({ confirmedAt }) => confirmedAt === undefined);
  const working = exercise.sets[index];
  const sequence = working ? workoutSetSequence({ draftId: draft.id, exerciseInstanceId: exercise.exerciseInstanceId }, working.id) ?? index : index;
  const comparable = working && !working.split ? workoutSetReference(previous, sequence, working.type) : undefined;
  const side = working?.split ? workoutSetSideReference(previous, sequence, working.type, 'left')
    ?? workoutSetSideReference(previous, sequence, working.type, 'right') : undefined;
  const matched = comparable ?? side;
  const last = matched ? previous?.sets.find((set) => set.id === matched.sourceSetId) : previous?.sets.at(-1);
  const targetAssessment = working && draft.source === 'plan'
    ? assessWorkoutTarget(logs, draftWorkoutTargetBasis(draft, exercise, working.id), rule, options) : undefined;
  const reference = targetAssessment?.reference ?? null;
  const { conditions } = draft;
  const alternatives = findWorkoutExerciseCandidates({
    kind: 'replace', originalExerciseId: exercise.exerciseId, profile, ...(conditions ? { conditions } : {}),
  }, '', catalog).candidates.slice(0, 3);
  const notice = builtin ? recommendationNotice(builtin, workoutConditionsProfile(profile, conditions), conditions?.facilities) : '';
  return { technique, last: last ? readableSet(last) : undefined, comparable, reference, targetAssessment, alternatives, notice };
}
