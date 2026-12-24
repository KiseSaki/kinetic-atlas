import { createInitialSets } from '@/services/training-cycle-service';
import type { PlanTemplate } from '@/services/template-service';
import type { NormalizedExercise } from '@/types/exercise';
import type { PlanWorkoutLog } from '@/types/training';

const chestPress: NormalizedExercise = {
  id: 'fixture-chest-press',
  name: 'Dumbbell Chest Press',
  chineseName: '哑铃胸推',
  category: 'strength',
  bodyPart: 'chest',
  equipment: 'dumbbell',
  target: 'pectorals',
  muscleGroup: 'chest',
  secondaryMuscles: [],
  instructions: { en: '', zh: '' },
  instructionSteps: { en: [], zh: [] },
  imagePath: '',
  gifPath: '',
  attribution: '',
  mediaId: '',
  createdAt: '',
  difficulty: 'beginner',
  movementPatterns: ['水平推'],
  exerciseType: 'compound',
  laterality: 'bilateral',
  environment: ['home'],
  isBeginnerFriendly: true,
  confidence: 'rule-derived',
  searchText: '',
};

const shoulderPress: NormalizedExercise = {
  ...chestPress,
  id: 'fixture-shoulder-press',
  name: 'Pike Push-up',
  chineseName: '屈髋俯卧撑',
  equipment: 'body weight',
  bodyPart: 'shoulders',
  target: 'delts',
  muscleGroup: 'shoulders',
  movementPatterns: ['垂直推'],
};

const chestSlot: PlanTemplate['sessions'][number]['slots'][number] = {
  label: 'B 胸部',
  prescription: { sets: 3, repMin: 8, repMax: 12 },
  requirements: [{ target: 'pectorals', exerciseTypes: ['compound'], movementPatterns: ['水平推'] }],
};
const shoulderRequirement = { target: 'delts', exerciseTypes: ['compound'] as const, movementPatterns: ['垂直推'] };
const scarcityTemplate: PlanTemplate = {
  id: 'fixture-scarce-slot',
  kind: 'push-pull-legs',
  splitCount: 3,
  name: '稀缺槽样例',
  description: 'A 可用胸推或肩推，B 仅可用胸推',
  goals: ['hypertrophy'],
  sessions: [
    { name: '争用', slots: [{ ...chestSlot, requirements: [...chestSlot.requirements, shoulderRequirement], label: 'A 胸肩' }, chestSlot] },
    { name: '胸部', slots: [chestSlot] },
    { name: '肩部', slots: [{ ...chestSlot, requirements: [shoulderRequirement], label: '肩部' }] },
  ],
};

export const scarcityFixture = {
  template: scarcityTemplate,
  exercises: [chestPress, shoulderPress],
  validChoices: [[shoulderPress, chestPress], [chestPress], [shoulderPress]],
  excludedEquipment: [chestPress.equipment],
  choicesAfterExclusion: [[shoulderPress, null], [null], [shoulderPress]],
};

export const secondaryOnlyCandidate: NormalizedExercise = {
  ...chestPress,
  id: 'fixture-secondary-only',
  name: 'Triceps Push-up',
  chineseName: '窄距俯卧撑',
  equipment: 'body weight',
  bodyPart: 'upper arms',
  target: 'triceps',
  muscleGroup: 'upper arms',
  secondaryMuscles: ['pectorals'],
};

export const consecutiveRestFixture = {
  firstStartedAt: '2026-08-05T10:00:00.000Z',
  firstFinishedAt: '2026-08-05T10:01:30.000Z',
  secondStartedAt: '2026-08-05T10:02:00.000Z',
  secondReadAt: '2026-08-05T10:02:01.000Z',
  targetSeconds: 90,
  firstElapsedSeconds: 90,
  secondElapsedSeconds: 1,
  secondRemainingSeconds: 89,
  cumulativeSeconds: 91,
};

export const partialWorkoutExpected = { exerciseCount: 1, totalSets: 4 };

export function makePartialWorkoutLog(): PlanWorkoutLog {
  return {
    source: 'plan',
    id: 'fixture-partial-workout',
    sourceDraftId: 'fixture-draft',
    planId: 'fixture-plan',
    planNameSnapshot: '部分完成样例',
    planSessionId: 'fixture-session',
    sessionNameSnapshot: '部分完成',
    sessionOrderSnapshot: 0,
    cycleNumber: 1,
    localDate: '2026-08-05',
    startedAt: '2026-08-05T10:00:00.000Z',
    completedAt: '2026-08-05T11:00:00.000Z',
    completedCycle: false,
    exercises: [chestPress, shoulderPress, secondaryOnlyCandidate].map((exercise, index) => {
      const actualSets = index === 0 ? 4 : 3;
      const prescription = { sets: actualSets, repMin: 8, repMax: 12 };
      return {
        planExerciseId: `fixture-plan-${exercise.id}`,
        exerciseId: exercise.id,
        chineseNameSnapshot: exercise.chineseName,
        englishNameSnapshot: exercise.name,
        completed: index === 0,
        // 旧提交会给未完成动作保留预填组行及其汇总字段。
        actualSets,
        sets: createInitialSets({ prescription }).map((set, setIndex) => ({
          ...set,
          id: `fixture-${exercise.id}-${setIndex}`,
        })),
      };
    }),
  };
}
