import { defaultProfile, migratePersistedState, type PersistedUserState } from '@/stores/user-persistence';
import type { CustomExercise } from '@/types/exercise';
import type { PlanWorkoutDraft, PlanWorkoutLog, TrainingPlan, WorkoutLogRevision } from '@/types/training';

export const fixtureDate = '2026-08-05';
export const fixtureStart = `${fixtureDate}T10:00:00.000Z`;
export const fixtureEnd = `${fixtureDate}T10:06:00.000Z`;
export const customExerciseId = 'custom-recovery-press';
export const privateNote = '仅演练使用的本机动作备注';
export const localKey = 'mock-recovery-device-key';
export const remoteKey = 'mock-recovery-peer-key';

const definition: CustomExercise = {
  id: customExerciseId, chineseName: '演练单臂推举', englishName: 'Fixture single-arm press',
  muscleId: 'pectoralis-major', exerciseType: 'compound', equipment: 'dumbbell', laterality: 'unilateral',
  createdAt: fixtureStart, updatedAt: fixtureStart, note: privateNote,
};

const plan: TrainingPlan = {
  id: 'recovery-plan', name: '演练三分化', splitCount: 3, currentSessionIndex: 2, cycleNumber: 2,
  createdAt: fixtureStart, updatedAt: fixtureStart, reminderEnabled: true,
  sessions: Array.from({ length: 3 }, (_, order) => ({
    id: `recovery-unit-${order}`, name: `第 ${order + 1} 练`, order,
    exercises: [{ id: `recovery-row-${order}`, order: 0, exerciseId: customExerciseId, prescription: { sets: 1, repMin: 8, restSeconds: 45 } }],
  })),
};

const live: PlanWorkoutDraft = {
  id: 'recovery-live-draft', source: 'plan', planId: plan.id, planSessionId: 'recovery-unit-2', cycleNumber: 2,
  startedAt: fixtureStart, updatedAt: fixtureEnd,
  exercises: [{
    exerciseId: customExerciseId, planExerciseId: 'recovery-row-2', exerciseInstanceId: 'live-press',
    chineseNameSnapshot: definition.chineseName, englishNameSnapshot: 'Fixture single-arm press',
    plannedSetCount: 1, nextSetSequence: 1,
    sets: [{ id: 'live-set', type: 'working', split: { left: { weightKg: 10, reps: 8, confirmed: true }, right: { weightKg: 10, reps: 6 } }, effort: { unit: 'rir', value: 0 } }],
  }],
};

export const original: PlanWorkoutLog = {
  id: 'recovery-original-log', source: 'plan', sourceDraftId: 'recovery-previous-draft', localDate: fixtureDate,
  startedAt: fixtureStart, completedAt: fixtureEnd, planId: plan.id, planSessionId: 'recovery-unit-1',
  planNameSnapshot: plan.name, sessionNameSnapshot: '第 2 练', sessionOrderSnapshot: 1, cycleNumber: 2, completedCycle: false,
  exercises: [{
    exerciseId: customExerciseId, exerciseInstanceId: 'previous-press', planExerciseId: 'recovery-row-1', completed: true,
    chineseNameSnapshot: definition.chineseName, englishNameSnapshot: 'Fixture single-arm press', plannedSetCount: 1,
    setModel: 'confirmed', sets: [{ id: 'history-set', type: 'working', weightKg: 60, reps: 8, confirmedAt: fixtureEnd }],
  }],
};

const baseRevision: WorkoutLogRevision = {
  id: 'recovery-local-change', logId: original.id, parentId: null, createdAt: fixtureEnd,
  changes: { sets: [{ exerciseKey: 'instance:previous-press', setId: 'history-set', weightKg: 62.5 }] },
};

export function currentFixture(): PersistedUserState {
  return {
    ...migratePersistedState({}), activePlanId: plan.id, plans: [plan], activeWorkout: live,
    customExercises: [definition], workoutLogs: [original], workoutLogRevisions: [baseRevision],
    achievements: [{ id: 'first-workout', unlockedAt: fixtureEnd }],
    bodyWeightRecords: [{ id: 'local-body', localDate: fixtureDate, weightKg: 71.4, recordedAt: fixtureStart, source: 'manual' }],
    chatSessions: [{ id: 'local-chat', title: '训练讨论', createdAt: fixtureStart, updatedAt: fixtureEnd,
      messages: [{ id: 'local-message', role: 'user', content: '合成训练问题', timestamp: fixtureStart }] }],
    favorites: [customExerciseId], compareIds: [customExerciseId, '0025'],
    profile: { ...defaultProfile, availableEquipment: ['dumbbell'] },
    aiSettings: { apiKey: localKey, consentAccepted: false, sceneConsent: { analysis: true, chat: false }, enabled: false, selectedModelId: 'deepseek-v4-pro' },
  };
}

export function peerFixture(): PersistedUserState {
  const local = currentFixture();
  return {
    ...local, activeWorkout: { ...live, id: 'recovery-peer-draft' },
    customExercises: [{ ...definition, note: '演练远端私有备注' }],
    workoutLogRevisions: [{ ...baseRevision, id: 'recovery-peer-change', changes: { sets: [{ exerciseKey: 'instance:previous-press', setId: 'history-set', reps: 10 }] } }],
    achievements: [{ id: 'first-workout', unlockedAt: fixtureStart }, { id: 'cycles-1', unlockedAt: fixtureEnd }],
    bodyWeightRecords: [{ id: 'peer-body', localDate: fixtureDate, weightKg: 72.3, recordedAt: fixtureEnd, source: 'workout' }],
    chatSessions: [{ id: 'peer-chat', title: '另一台设备的训练讨论', createdAt: fixtureStart, updatedAt: fixtureEnd,
      messages: [{ id: 'peer-message', role: 'assistant', content: `演练的凭据回显 ${remoteKey}`, timestamp: fixtureStart }] }],
    favorites: ['0662'], profile: { ...local.profile, location: 'gym' },
    aiSettings: { apiKey: remoteKey, consentAccepted: true, sceneConsent: { chat: true, plan: true }, enabled: true, selectedModelId: 'deepseek-v4-flash' },
  };
}

export function legacyFixture() {
  const { achievements, bodyWeightRecords, chatSessions, profile } = currentFixture();
  return {
    plans: [{ ...plan, sessions: plan.sessions.map((session) => ({ ...session, exercises: session.exercises.map((exercise) => ({ ...exercise, exerciseId: '0025' })) })) }],
    activePlanId: plan.id, achievements, bodyWeightRecords, chatSessions, profile,
    activeWorkout: { id: live.id, planId: live.planId, planSessionId: live.planSessionId, cycleNumber: live.cycleNumber,
      startedAt: live.startedAt, updatedAt: live.updatedAt, restSeconds: 20, exercises: [{
      planExerciseId: 'recovery-row-2', exerciseId: '0025', completed: false,
      chineseNameSnapshot: '演练卧推', englishNameSnapshot: 'Fixture bench press',
      sets: [{ id: 'legacy-set', type: 'working', weightKg: 20.5, reps: 8 }],
    }] },
    workoutLogs: [{ id: original.id, sourceDraftId: original.sourceDraftId, planId: original.planId,
      planSessionId: original.planSessionId, cycleNumber: original.cycleNumber, localDate: original.localDate,
      planNameSnapshot: original.planNameSnapshot, sessionNameSnapshot: original.sessionNameSnapshot, sessionOrderSnapshot: original.sessionOrderSnapshot,
      startedAt: original.startedAt, completedAt: original.completedAt, completedCycle: original.completedCycle, exercises: [{
      planExerciseId: 'recovery-row-1', exerciseId: '0025', completed: true,
      chineseNameSnapshot: '演练卧推', englishNameSnapshot: 'Fixture bench press', actualSets: 2,
    }] }],
    workoutRestStartedAt: fixtureEnd, favorites: ['0025'],
    aiSettings: { apiKey: localKey, consentAccepted: true, enabled: true, selectedModelId: 'deepseek-v4-pro' },
  };
}
