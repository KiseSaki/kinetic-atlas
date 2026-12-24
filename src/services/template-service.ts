import type { ExerciseFacilityAvailability } from '@/services/exercise-facility-service';
import { exercisePurpose } from '@/services/exercise-service';
import { compareRecommendationRank, isRecommendationCandidate, scoreExercise, type RecommendationRank } from '@/services/recommendation-service';
import type { ExerciseType, NormalizedExercise, TrainingGoal } from '@/types/exercise';
import type { ExercisePrescription, PlanCreationInput } from '@/types/training';
import type { UserProfile } from '@/types/profile';

/**
 * 计划模板与智能辅助纯函数。
 * 模板只提供骨架与目标肌群，动作由动作库按用户偏好筛选并给出可解释原因；
 * 生成结果必须由用户确认后才保存。
 */

export type TemplateKind = 'push-pull-legs' | 'upper-lower' | 'full-body' | 'upper-body' | 'lower-body';

export type TemplateGoal = 'hypertrophy' | 'strength' | 'beginner';

interface TemplateSlotRequirement {
  target: string;
  exerciseTypes: readonly ExerciseType[];
  movementPatterns: readonly string[];
}

interface TemplateSlot {
  label: string;
  prescription: ExercisePrescription;
  /** 主目标、类型和模式必须同时符合至少一种要求。 */
  requirements: TemplateSlotRequirement[];
}

export interface TemplateSessionPreset {
  name: string;
  slots: TemplateSlot[];
}

export interface PlanTemplate {
  id: string;
  kind: TemplateKind;
  splitCount: 3 | 4 | 5 | 6 | 7;
  name: string;
  description: string;
  sessions: TemplateSessionPreset[];
  /** 面向的用户目标。 */
  goals: TemplateGoal[];
}

const resistanceTypes = ['compound', 'isolation'] as const;
const compoundOnly = ['compound'] as const;

function defineSlot(
  label: string,
  prescription: ExercisePrescription,
  ...requirements: TemplateSlotRequirement[]
): TemplateSlot {
  return { label, prescription, requirements };
}

// 依据动作库的 target 和已有中文模式。其他类别包含无法确认模式的动作，不能通配。
const chestPress = { target: 'pectorals', exerciseTypes: compoundOnly, movementPatterns: ['水平推'] };
const shoulderPress = { target: 'delts', exerciseTypes: compoundOnly, movementPatterns: ['垂直推'] };
const shoulders = { target: 'delts', exerciseTypes: resistanceTypes, movementPatterns: ['垂直推', '肩外展'] };
const triceps = { target: 'triceps', exerciseTypes: resistanceTypes, movementPatterns: ['伸肘', '水平推'] };
const verticalLatPull = { target: 'lats', exerciseTypes: compoundOnly, movementPatterns: ['垂直拉'] };
const latPull = { target: 'lats', exerciseTypes: compoundOnly, movementPatterns: ['垂直拉', '水平拉'] };
const upperBackRow = { target: 'upper back', exerciseTypes: compoundOnly, movementPatterns: ['水平拉'] };
const biceps = { target: 'biceps', exerciseTypes: resistanceTypes, movementPatterns: ['屈肘'] };
const quads = { target: 'quads', exerciseTypes: resistanceTypes, movementPatterns: ['蹲', '伸膝'] };
const quadSquat = { target: 'quads', exerciseTypes: compoundOnly, movementPatterns: ['蹲'] };
const hamstrings = { target: 'hamstrings', exerciseTypes: resistanceTypes, movementPatterns: ['髋铰链', '屈膝'] };
const glutes = { target: 'glutes', exerciseTypes: resistanceTypes, movementPatterns: ['髋铰链', '蹲'] };
const gluteHinge = { target: 'glutes', exerciseTypes: resistanceTypes, movementPatterns: ['髋铰链'] };
const gluteSquat = { target: 'glutes', exerciseTypes: compoundOnly, movementPatterns: ['蹲'] };
const calves = { target: 'calves', exerciseTypes: resistanceTypes, movementPatterns: ['踝跖屈'] };
const core = { target: 'abs', exerciseTypes: resistanceTypes, movementPatterns: ['核心', '核心抗伸展'] };
const forearms = { target: 'forearms', exerciseTypes: resistanceTypes, movementPatterns: ['屈肘'] };

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: 'ppl-3',
    kind: 'push-pull-legs',
    splitCount: 3,
    name: '推拉腿三分化',
    description: '一个周期包含推力、拉力和腿部三个训练单元，每单元 3 个动作槽位。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      {
        name: '推力',
        slots: [
          defineSlot('胸部推', { sets: 4, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('肩部推', { sets: 3, repMin: 8, repMax: 12 }, shoulderPress),
          defineSlot('肱三头肌', { sets: 3, repMin: 8, repMax: 12 }, triceps),
        ],
      },
      {
        name: '拉力',
        slots: [
          defineSlot('背部拉', { sets: 4, repMin: 8, repMax: 12 }, latPull),
          defineSlot('上背', { sets: 3, repMin: 8, repMax: 12 }, upperBackRow),
          defineSlot('肱二头肌', { sets: 3, repMin: 8, repMax: 12 }, biceps),
        ],
      },
      {
        name: '腿部',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 8, repMax: 12 }, quads),
          defineSlot('后链', { sets: 3, repMin: 8, repMax: 12 }, hamstrings, gluteHinge),
          defineSlot('小腿', { sets: 3, repMin: 12, repMax: 15 }, calves),
        ],
      },
    ],
  },
  {
    id: 'upper-lower-4',
    kind: 'upper-lower',
    splitCount: 4,
    name: '上下肢四分化',
    description: '上肢与下肢交替，每单元 3–4 个动作槽位。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      {
        name: '上肢 A',
        slots: [
          defineSlot('胸部', { sets: 4, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('背部', { sets: 3, repMin: 8, repMax: 12 }, latPull),
          defineSlot('肩部', { sets: 3, repMin: 8, repMax: 12 }, shoulders),
          defineSlot('手臂', { sets: 3, repMin: 10, repMax: 12 }, triceps, biceps),
        ],
      },
      {
        name: '下肢 A',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 8, repMax: 12 }, quads),
          defineSlot('后链', { sets: 3, repMin: 8, repMax: 12 }, hamstrings, gluteHinge),
          defineSlot('小腿与核心', { sets: 3, repMin: 12, repMax: 15 }, calves, core),
        ],
      },
      {
        name: '上肢 B',
        slots: [
          defineSlot('背部', { sets: 4, repMin: 8, repMax: 12 }, latPull, upperBackRow),
          defineSlot('胸部', { sets: 3, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('手臂', { sets: 3, repMin: 10, repMax: 12 }, biceps, triceps),
        ],
      },
      {
        name: '下肢 B',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 8, repMax: 12 }, quads),
          defineSlot('后链', { sets: 4, repMin: 8, repMax: 12 }, hamstrings, gluteHinge),
          defineSlot('核心', { sets: 3, repMin: 12, repMax: 15 }, core),
        ],
      },
    ],
  },
  {
    id: 'upper-body-3',
    kind: 'upper-body',
    splitCount: 3,
    name: '上肢三分化',
    description: '分练胸肩、背部和综合上肢，每单元 2–3 个动作槽位。',
    goals: ['hypertrophy', 'beginner'],
    sessions: [
      {
        name: '胸部与肩前',
        slots: [
          defineSlot('胸部', { sets: 4, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('肩部', { sets: 3, repMin: 8, repMax: 12 }, shoulderPress),
          defineSlot('肱三头肌', { sets: 3, repMin: 8, repMax: 12 }, triceps),
        ],
      },
      {
        name: '背部与肩后',
        slots: [
          defineSlot('背部', { sets: 4, repMin: 8, repMax: 12 }, latPull, upperBackRow),
          defineSlot('肱二头肌', { sets: 3, repMin: 8, repMax: 12 }, biceps),
        ],
      },
      {
        name: '综合上肢',
        slots: [
          defineSlot('复合上肢', { sets: 3, repMin: 8, repMax: 12 }, chestPress, latPull),
          defineSlot('肩与手臂', { sets: 3, repMin: 8, repMax: 12 }, shoulders, triceps, biceps),
        ],
      },
    ],
  },
  {
    id: 'lower-body-3',
    kind: 'lower-body',
    splitCount: 3,
    name: '下肢三分化',
    description: '专注下肢与核心，每单元 2–3 个动作槽位。',
    goals: ['hypertrophy', 'beginner'],
    sessions: [
      {
        name: '股四头肌为主',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 8, repMax: 12 }, quads),
          defineSlot('臀肌', { sets: 3, repMin: 8, repMax: 12 }, glutes),
          defineSlot('小腿', { sets: 3, repMin: 12, repMax: 15 }, calves),
        ],
      },
      {
        name: '后链为主',
        slots: [
          defineSlot('后链', { sets: 4, repMin: 8, repMax: 12 }, hamstrings, gluteHinge),
          defineSlot('股四头肌', { sets: 3, repMin: 8, repMax: 12 }, quads),
          defineSlot('核心', { sets: 3, repMin: 12, repMax: 15 }, core),
        ],
      },
      {
        name: '下肢综合',
        slots: [
          defineSlot('腿部综合', { sets: 3, repMin: 8, repMax: 12 }, quads, hamstrings, glutes),
          defineSlot('核心与小腿', { sets: 3, repMin: 12, repMax: 15 }, core, calves),
        ],
      },
    ],
  },
  {
    id: 'full-body-3',
    kind: 'full-body',
    splitCount: 3,
    name: '全身三分化',
    description: '在轮内分配全身主要肌群，每单元 3–5 个动作槽位。',
    goals: ['beginner', 'hypertrophy'],
    sessions: [
      {
        name: '全身 A',
        slots: [
          defineSlot('腿部', { sets: 3, repMin: 8, repMax: 12 }, quads),
          defineSlot('胸部', { sets: 3, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('背部', { sets: 3, repMin: 8, repMax: 12 }, latPull),
          defineSlot('肩部', { sets: 3, repMin: 8, repMax: 12 }, shoulders),
          defineSlot('核心', { sets: 3, repMin: 10, repMax: 15 }, core),
        ],
      },
      {
        name: '全身 B',
        slots: [
          defineSlot('后链', { sets: 3, repMin: 8, repMax: 12 }, gluteHinge, hamstrings),
          defineSlot('背部', { sets: 3, repMin: 8, repMax: 12 }, latPull, upperBackRow),
          defineSlot('手臂', { sets: 3, repMin: 8, repMax: 12 }, triceps, biceps),
        ],
      },
      {
        name: '全身 C',
        slots: [
          defineSlot('腿臀', { sets: 3, repMin: 8, repMax: 12 }, quads, glutes),
          defineSlot('胸肩', { sets: 3, repMin: 8, repMax: 12 }, chestPress, shoulders),
          defineSlot('背与手臂', { sets: 3, repMin: 8, repMax: 12 }, latPull, biceps),
        ],
      },
    ],
  },
  {
    id: 'strength-full-body-3',
    kind: 'full-body',
    splitCount: 3,
    name: '全身力量三分化',
    description: '用深蹲、推、拉和后链模式构成三个力量训练单元，采用偏低次数区间。',
    goals: ['strength'],
    sessions: [
      {
        name: '力量 A',
        slots: [
          defineSlot('蹲类', { sets: 5, repMin: 3, repMax: 6 }, quadSquat, gluteSquat),
          defineSlot('水平推', { sets: 5, repMin: 3, repMax: 6 }, chestPress),
          defineSlot('上肢拉', { sets: 4, repMin: 5, repMax: 8 }, latPull, upperBackRow),
        ],
      },
      {
        name: '力量 B',
        slots: [
          defineSlot('后链', { sets: 5, repMin: 3, repMax: 6 }, hamstrings, gluteHinge),
          defineSlot('垂直推', { sets: 5, repMin: 3, repMax: 6 }, shoulderPress),
          defineSlot('垂直拉', { sets: 4, repMin: 5, repMax: 8 }, verticalLatPull),
        ],
      },
      {
        name: '力量 C',
        slots: [
          defineSlot('腿部力量', { sets: 4, repMin: 4, repMax: 6 }, quadSquat),
          defineSlot('推力辅助', { sets: 4, repMin: 5, repMax: 8 }, chestPress, triceps),
          defineSlot('拉力辅助', { sets: 4, repMin: 5, repMax: 8 }, upperBackRow, biceps),
        ],
      },
    ],
  },
  {
    id: 'beginner-upper-lower-4',
    kind: 'upper-lower',
    splitCount: 4,
    name: '新手上下肢四分化',
    description: '上下肢交替并控制每次动作数量，适合已经熟悉全身训练的新手。',
    goals: ['beginner'],
    sessions: [
      {
        name: '上肢基础 A',
        slots: [
          defineSlot('胸部', { sets: 3, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('背部', { sets: 3, repMin: 8, repMax: 12 }, latPull, upperBackRow),
          defineSlot('肩部', { sets: 2, repMin: 10, repMax: 12 }, shoulders),
        ],
      },
      {
        name: '下肢基础 A',
        slots: [
          defineSlot('股四头肌', { sets: 3, repMin: 8, repMax: 12 }, quads),
          defineSlot('后链', { sets: 3, repMin: 8, repMax: 12 }, gluteHinge, hamstrings),
          defineSlot('核心', { sets: 2, repMin: 10, repMax: 15 }, core),
        ],
      },
      {
        name: '上肢基础 B',
        slots: [
          defineSlot('背部', { sets: 3, repMin: 8, repMax: 12 }, latPull),
          defineSlot('胸肩', { sets: 3, repMin: 8, repMax: 12 }, chestPress, shoulders),
          defineSlot('手臂', { sets: 2, repMin: 10, repMax: 15 }, biceps, triceps),
        ],
      },
      {
        name: '下肢基础 B',
        slots: [
          defineSlot('臀腿后侧', { sets: 3, repMin: 8, repMax: 12 }, gluteHinge, hamstrings),
          defineSlot('腿部', { sets: 3, repMin: 8, repMax: 12 }, quads),
          defineSlot('小腿', { sets: 2, repMin: 12, repMax: 15 }, calves),
        ],
      },
    ],
  },
  {
    id: 'body-part-5',
    kind: 'upper-body',
    splitCount: 5,
    name: '经典五分化',
    description: '胸、背、腿、肩和手臂各占一个训练单元，适合更细致地分配训练容量。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      {
        name: '胸部',
        slots: [
          defineSlot('胸部主项', { sets: 4, repMin: 6, repMax: 10 }, chestPress),
          defineSlot('胸部辅助', { sets: 3, repMin: 8, repMax: 12 }, chestPress, triceps),
        ],
      },
      {
        name: '背部',
        slots: [
          defineSlot('背阔肌', { sets: 4, repMin: 6, repMax: 10 }, latPull),
          defineSlot('上背', { sets: 3, repMin: 8, repMax: 12 }, upperBackRow),
        ],
      },
      {
        name: '腿部',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 6, repMax: 10 }, quads),
          defineSlot('后链', { sets: 4, repMin: 6, repMax: 10 }, hamstrings, gluteHinge),
          defineSlot('小腿', { sets: 3, repMin: 12, repMax: 15 }, calves),
        ],
      },
      {
        name: '肩部',
        slots: [
          defineSlot('三角肌', { sets: 4, repMin: 8, repMax: 12 }, shoulders),
          defineSlot('肩胛稳定', { sets: 3, repMin: 10, repMax: 15 }, upperBackRow),
        ],
      },
      {
        name: '手臂',
        slots: [
          defineSlot('肱二头肌', { sets: 3, repMin: 8, repMax: 12 }, biceps),
          defineSlot('肱三头肌', { sets: 3, repMin: 8, repMax: 12 }, triceps),
          defineSlot('前臂', { sets: 2, repMin: 10, repMax: 15 }, forearms),
        ],
      },
    ],
  },
  {
    id: 'ppl-6',
    kind: 'push-pull-legs',
    splitCount: 6,
    name: '推拉腿六分化',
    description: '用 A/B 两套推、拉、腿单元形成六练循环，兼顾主要模式与动作变化。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      {
        name: '推力 A',
        slots: [
          defineSlot('胸部', { sets: 4, repMin: 6, repMax: 10 }, chestPress),
          defineSlot('肩部', { sets: 3, repMin: 8, repMax: 12 }, shoulderPress),
          defineSlot('肱三头肌', { sets: 3, repMin: 8, repMax: 12 }, triceps),
        ],
      },
      {
        name: '拉力 A',
        slots: [
          defineSlot('背阔肌', { sets: 4, repMin: 6, repMax: 10 }, latPull),
          defineSlot('上背', { sets: 3, repMin: 8, repMax: 12 }, upperBackRow),
          defineSlot('肱二头肌', { sets: 3, repMin: 8, repMax: 12 }, biceps),
        ],
      },
      {
        name: '腿部 A',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 6, repMax: 10 }, quads),
          defineSlot('臀部', { sets: 3, repMin: 8, repMax: 12 }, glutes),
          defineSlot('小腿', { sets: 3, repMin: 12, repMax: 15 }, calves),
        ],
      },
      {
        name: '推力 B',
        slots: [
          defineSlot('肩部', { sets: 4, repMin: 6, repMax: 10 }, shoulderPress),
          defineSlot('胸部', { sets: 3, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('肱三头肌', { sets: 3, repMin: 10, repMax: 15 }, triceps),
        ],
      },
      {
        name: '拉力 B',
        slots: [
          defineSlot('上背', { sets: 4, repMin: 6, repMax: 10 }, upperBackRow),
          defineSlot('背阔肌', { sets: 3, repMin: 8, repMax: 12 }, latPull),
          defineSlot('手臂拉力', { sets: 3, repMin: 10, repMax: 15 }, biceps, forearms),
        ],
      },
      {
        name: '腿部 B',
        slots: [
          defineSlot('后链', { sets: 4, repMin: 6, repMax: 10 }, hamstrings, gluteHinge),
          defineSlot('股四头肌', { sets: 3, repMin: 8, repMax: 12 }, quads),
          defineSlot('核心', { sets: 3, repMin: 10, repMax: 15 }, core),
        ],
      },
    ],
  },
  {
    id: 'body-part-7',
    kind: 'upper-body',
    splitCount: 7,
    name: '精细七分化',
    description: '将主要肌群拆成七个训练单元，适合偏好短时、单重点训练的进阶训练者。',
    goals: ['hypertrophy'],
    sessions: [
      {
        name: '胸部',
        slots: [
          defineSlot('胸部', { sets: 4, repMin: 8, repMax: 12 }, chestPress),
          defineSlot('推力辅助', { sets: 3, repMin: 10, repMax: 15 }, triceps),
        ],
      },
      {
        name: '背部',
        slots: [
          defineSlot('背阔肌', { sets: 4, repMin: 8, repMax: 12 }, latPull),
          defineSlot('上背', { sets: 3, repMin: 10, repMax: 15 }, upperBackRow),
        ],
      },
      {
        name: '股四头肌',
        slots: [
          defineSlot('股四头肌', { sets: 4, repMin: 8, repMax: 12 }, quads),
          defineSlot('小腿', { sets: 3, repMin: 12, repMax: 15 }, calves),
        ],
      },
      {
        name: '肩部',
        slots: [
          defineSlot('三角肌', { sets: 4, repMin: 8, repMax: 12 }, shoulders),
          defineSlot('肩胛稳定', { sets: 3, repMin: 10, repMax: 15 }, upperBackRow),
        ],
      },
      {
        name: '手臂',
        slots: [
          defineSlot('肱二头肌', { sets: 3, repMin: 8, repMax: 12 }, biceps),
          defineSlot('肱三头肌', { sets: 3, repMin: 8, repMax: 12 }, triceps),
          defineSlot('前臂', { sets: 2, repMin: 12, repMax: 15 }, forearms),
        ],
      },
      {
        name: '臀腿后侧',
        slots: [
          defineSlot('腘绳肌', { sets: 4, repMin: 8, repMax: 12 }, hamstrings),
          defineSlot('臀肌', { sets: 4, repMin: 8, repMax: 12 }, glutes),
        ],
      },
      {
        name: '核心与小腿',
        slots: [
          defineSlot('核心', { sets: 4, repMin: 10, repMax: 15 }, core),
          defineSlot('小腿', { sets: 4, repMin: 12, repMax: 20 }, calves),
        ],
      },
    ],
  },
];

/** 目标按钮使用严格筛选，避免不匹配模板继续混在列表中。 */
export function filterTemplatesByGoal(templates: PlanTemplate[], goal: TemplateGoal): PlanTemplate[] {
  return templates.filter((template) => template.goals.includes(goal));
}

export interface TemplateSlotChoice {
  slotIndex: number;
  exercise: NormalizedExercise;
  prescription: ExercisePrescription;
  reason: string;
  limitation: string | null;
}

export interface TemplateGeneratedSession {
  name: string;
  exercises: TemplateSlotChoice[];
}

export interface TemplateGenerationResult {
  template: PlanTemplate;
  sessions: TemplateGeneratedSession[];
  excludedSlots: { sessionIndex: number; slotIndex: number; label: string; reason: string }[];
  /** 筛选后可用候选不足时的说明。 */
  note: string | null;
}

export function templateResultToCreateInput(result: TemplateGenerationResult): PlanCreationInput {
  return {
    name: `${result.template.name}计划`,
    splitCount: result.template.splitCount,
    sessions: result.sessions.map((session, sessionIndex) => ({
      name: session.name,
      exercises: session.exercises.map((choice, order) => ({
        id: `pe-${result.template.id}-${sessionIndex}-${choice.slotIndex}`,
        exerciseId: choice.exercise.id,
        order,
        prescription: choice.prescription,
      })),
    })),
  };
}

/** 动作是否匹配目标肌群区域（主目标、肌群或次要肌群命中）。 */
export function matchesRegions(exercise: NormalizedExercise, regions: string[]): boolean {
  const terms = [exercise.target, exercise.muscleGroup, ...exercise.secondaryMuscles];
  return regions.some((region) => terms.includes(region));
}

function matchesTemplateSlot(exercise: NormalizedExercise, slot: TemplateSlot): boolean {
  return slot.requirements.some(({ exerciseTypes, target, movementPatterns }) =>
    exerciseTypes.includes(exercise.exerciseType) &&
    exercise.target === target &&
    movementPatterns.some((pattern) => exercise.movementPatterns.includes(pattern)),
  );
}

interface AssignmentEdge {
  to: number;
  cost: number;
  capacity: number;
  reverseIndex: number;
}

function exerciseGroup(exercise: NormalizedExercise): string {
  return JSON.stringify([exercise.target, [...new Set(exercise.movementPatterns)].sort()]);
}

/** 每次找可重新分配已有动作的最低代价路径，直到无法再填更多槽位。 */
function assignSessionSlots(
  candidatesBySlot: RecommendationRank[][],
  reserved: RecommendationRank[],
  isPreferred: (slotIndex: number, exerciseId: string) => boolean,
  requiredSlot: number,
): (RecommendationRank | undefined)[] {
  const source = 0;
  const sink = 1;
  const graph: AssignmentEdge[][] = [[], []];
  const connect = (from: number, to: number, cost: number) => {
    const edge = { to, cost, capacity: 1, reverseIndex: graph[to]!.length };
    graph[to]!.push({ to: from, cost: -cost, capacity: 0, reverseIndex: graph[from]!.length });
    graph[from]!.push(edge);
    return edge;
  };
  const slotCount = candidatesBySlot.length;
  const unique = new Map(candidatesBySlot.flat().map((candidate) => [candidate.exercise.id, candidate]));
  const actionNodes = new Map<string, { node: number; tieCost: number }>();
  const groupNodes = new Map<string, { node: number; actions: number }>();
  const reservedGroups = reserved.map(({ exercise }) => exerciseGroup(exercise));
  // 填充数优先，同批候选先比较设施和难度，再比较总分与动作多样性。
  const groupCost = unique.size * slotCount + 1;
  const scoreCost = groupCost * (slotCount * (slotCount + reserved.length) + 1);
  const priorityCost = scoreCost * (slotCount * 100 + 1);
  const maxPenalty = Math.max(0, ...[...unique.values()].map(({ priorityPenalty }) => priorityPenalty));
  const preferenceCost = priorityCost * (slotCount * maxPenalty + 1);
  const requiredCost = preferenceCost * (slotCount + 1);

  for (const [tieCost, id] of [...unique.keys()].sort((a, b) => a.localeCompare(b)).entries()) {
    const node = graph.push([]) - 1;
    const { exercise } = unique.get(id)!;
    const key = exerciseGroup(exercise);
    let group = groupNodes.get(key);
    if (!group) {
      group = { node: graph.push([]) - 1, actions: 0 };
      groupNodes.set(key, group);
    }
    group.actions += 1;
    connect(node, group.node, 0);
    actionNodes.set(id, { node, tieCost });
  }
  for (const [key, { node, actions }] of groupNodes) {
    const occupied = reservedGroups.filter((group) => group === key).length;
    for (let count = 0; count < Math.min(actions, slotCount); count += 1) {
      connect(node, sink, (occupied + count) * groupCost);
    }
  }

  const edgesBySlot: { edge: AssignmentEdge; candidate: RecommendationRank }[][] = [];
  for (const [slotIndex, candidates] of [...candidatesBySlot.entries()].sort((a, b) => a[1].length - b[1].length)) {
    const slotNode = graph.push([]) - 1;
    connect(source, slotNode, 0);
    edgesBySlot[slotIndex] = candidates.map((candidate) => {
      const { node, tieCost } = actionNodes.get(candidate.exercise.id)!;
      const preferencePenalty = isPreferred(slotIndex, candidate.exercise.id) ? 0 : preferenceCost;
      const requiredPenalty = requiredSlot >= 0 && slotIndex !== requiredSlot ? requiredCost : 0;
      const cost = candidate.priorityPenalty * priorityCost + (100 - candidate.score) * scoreCost + tieCost + preferencePenalty + requiredPenalty;
      return { candidate, edge: connect(slotNode, node, cost) };
    });
  }

  for (let filled = 0; filled < slotCount; filled += 1) {
    const distances = Array<number>(graph.length).fill(Infinity);
    const path: (AssignmentEdge | undefined)[] = [];
    const queue = [source];
    const queued = new Set(queue);
    distances[source] = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const node = queue[index]!;
      queued.delete(node);
      for (const edge of graph[node]!) {
        const distance = distances[node]! + edge.cost;
        if (!edge.capacity || distance >= distances[edge.to]!) continue;
        distances[edge.to] = distance;
        path[edge.to] = edge;
        if (queued.has(edge.to)) continue;
        queue.push(edge.to);
        queued.add(edge.to);
      }
    }
    if (!path[sink]) break;
    for (let node = sink; node !== source;) {
      const edge = path[node]!;
      const reverse = graph[node]![edge.reverseIndex]!;
      edge.capacity -= 1;
      reverse.capacity += 1;
      node = reverse.to;
    }
  }

  return edgesBySlot.map((choices) => choices.find(({ edge }) => edge.capacity === 0)?.candidate);
}

interface TemplateCandidateSlot {
  index: number;
  sessionIndex: number;
  slotIndex: number;
  preset: TemplateSlot;
  candidates: RecommendationRank[];
}

interface TemplateCandidates {
  template: PlanTemplate;
  sessions: TemplateCandidateSlot[][];
  slots: TemplateCandidateSlot[];
  hasAvailableExercise: boolean;
}

type TemplateSelection = (string | null)[];
type TemplateLocks = Partial<Record<number, string>>;
type FixedSlots = Partial<Record<number, string | null>>;

interface TemplatePreview {
  result: TemplateGenerationResult;
  selection: TemplateSelection;
  locks: TemplateLocks;
  conflicts: number[];
  history: TemplateSelection[];
  message: string | null;
}

export function getTemplateCandidates(
  template: PlanTemplate,
  exercises: NormalizedExercise[],
  profile: UserProfile,
  goal: TrainingGoal,
  facilities?: ExerciseFacilityAvailability,
): TemplateCandidates {
  const available = exercises.filter((exercise) => isRecommendationCandidate(exercise, profile, facilities));
  const resistanceExercises = [...new Map(available.filter((exercise) => exercisePurpose(exercise) === 'resistance')
    .map((exercise) => [exercise.id, exercise])).values()];
  const scores = new Map<string, RecommendationRank>();
  let index = 0;
  const sessions = template.sessions.map((session, sessionIndex) => session.slots.map((preset, slotIndex) => ({
    index: index++, sessionIndex, slotIndex, preset,
    candidates: resistanceExercises
      .filter((exercise) => matchesTemplateSlot(exercise, preset))
      .map((exercise) => {
        const scored = scores.get(exercise.id) ?? scoreExercise(exercise, goal, profile, facilities);
        scores.set(exercise.id, scored);
        return scored;
      })
      .sort(compareRecommendationRank),
  })));
  return { template, sessions, slots: sessions.flat(), hasAvailableExercise: available.length > 0 };
}

function resolveSlotSelection(
  pool: TemplateCandidates,
  fixed: FixedSlots,
  isPreferred: (index: number, exerciseId: string) => boolean = () => true,
  excluded?: { index: number; ids: ReadonlySet<string | null> },
): TemplateSelection | null {
  const selection: TemplateSelection = [];
  for (const slots of pool.sessions) {
    const reserved: RecommendationRank[] = [];
    const used = new Set<string>();
    for (const { index, candidates } of slots) {
      const id = fixed[index];
      if (id === undefined) continue;
      if (excluded?.index === index && excluded.ids.has(id)) return null;
      if (id !== null) {
        const candidate = candidates.find(({ exercise }) => exercise.id === id);
        if (!candidate || used.has(id)) return null;
        reserved.push(candidate);
        used.add(id);
      }
      selection[index] = id;
    }
    const open = slots.filter(({ index }) => fixed[index] === undefined);
    const requiredSlot = excluded?.ids.has(null) ? open.findIndex(({ index }) => index === excluded.index) : -1;
    const assignments = assignSessionSlots(open.map(({ index, candidates }) => candidates.filter(({ exercise }) =>
      !used.has(exercise.id) && (excluded?.index !== index || !excluded.ids.has(exercise.id)),
    )), reserved, (slotIndex, id) => isPreferred(open[slotIndex]!.index, id), requiredSlot);
    if (requiredSlot >= 0 && !assignments[requiredSlot]) return null;
    open.forEach(({ index }, slotIndex) => { selection[index] = assignments[slotIndex]?.exercise.id ?? null; });
  }
  return selection;
}

function renderTemplateResult(pool: TemplateCandidates, selection: TemplateSelection, conflicts: number[]): TemplateGenerationResult {
  const excludedSlots: TemplateGenerationResult['excludedSlots'] = [];
  const sessions = pool.sessions.map((slots, sessionIndex) => ({
    name: pool.template.sessions[sessionIndex]!.name,
    exercises: slots.flatMap(({ index, slotIndex, preset, candidates }) => {
      const choice = candidates.find(({ exercise }) => exercise.id === selection[index]);
      if (!choice) {
        const reason = conflicts.includes(index)
          ? '锁定的动作已不符合当前条件，请先解锁。'
          : candidates.length
          ? '符合要求的动作已分配给本练的其他槽位。'
          : pool.hasAvailableExercise
            ? '在当前偏好下没有同时符合主练部位、动作类型和模式的非拉伸动作。'
            : '没有动作通过资料、可用器械、场地或回避条件筛选。';
        excludedSlots.push({ sessionIndex, slotIndex, label: preset.label, reason });
        return [];
      }
      return [{
        slotIndex,
        exercise: choice.exercise,
        prescription: preset.prescription,
        reason: choice.reasons.find((reason) => reason !== choice.limitations[0]) ?? '目标肌群匹配',
        limitation: choice.limitations[0] ?? null,
      }];
    }),
  }));
  return {
    template: pool.template,
    sessions,
    excludedSlots,
    note: excludedSlots.length ? '部分槽位缺少可分配的动作，请查看各练的缺项。' : null,
  };
}

/** 预览换条件后先保留仍合格的锁定项，再优先保留其余仍可分配的原推荐。 */
export function createTemplatePreview(pool: TemplateCandidates, previous?: TemplatePreview): TemplatePreview {
  const locks = previous?.locks ?? {};
  const fixed: FixedSlots = {};
  const conflicts: number[] = [];
  for (const { index, candidates } of pool.slots) {
    const id = locks[index];
    if (!id) continue;
    if (candidates.some(({ exercise }) => exercise.id === id)) fixed[index] = id;
    else {
      conflicts.push(index);
      fixed[index] = null;
    }
  }
  const selection = resolveSlotSelection(pool, fixed, (index, id) => !previous || previous.selection[index] === id)!;
  return { result: renderTemplateResult(pool, selection, conflicts), selection, locks, conflicts, history: [selection], message: null };
}

export function generateFromTemplate(
  template: PlanTemplate,
  exercises: NormalizedExercise[],
  profile: UserProfile,
  goal: TrainingGoal,
  facilities?: ExerciseFacilityAvailability,
): TemplateGenerationResult {
  return createTemplatePreview(getTemplateCandidates(template, exercises, profile, goal, facilities)).result;
}

export function toggleTemplateSlotLock(pool: TemplateCandidates, preview: TemplatePreview, index: number): TemplatePreview {
  const locks = { ...preview.locks };
  if (locks[index]) {
    delete locks[index];
    if (preview.conflicts.includes(index)) return createTemplatePreview(pool, { ...preview, locks });
  } else if (preview.selection[index]) {
    locks[index] = preview.selection[index];
  }
  return { ...preview, locks, message: null };
}

export function templateSlotAlternatives(pool: TemplateCandidates, preview: TemplatePreview, index: number): NormalizedExercise[] {
  const slot = pool.slots[index];
  if (!slot || preview.locks[index]) return [];
  const used = new Set(pool.sessions[slot.sessionIndex]!.map(({ index }) => preview.selection[index]));
  return slot.candidates.map(({ exercise }) => exercise).filter(({ id }) => !used.has(id));
}

export function replaceTemplateSlot(pool: TemplateCandidates, preview: TemplatePreview, index: number, exerciseId?: string): TemplatePreview {
  const alternatives = templateSlotAlternatives(pool, preview, index);
  if (exerciseId !== undefined) {
    if (!alternatives.some(({ id }) => id === exerciseId)) return { ...preview, message: '该动作不符合这个槽位的条件，或已在同一练中使用。' };
  } else {
    const mostRecent = new Map<string, number>();
    preview.history.forEach((selection, position) => {
      const id = selection[index];
      if (id) mostRecent.set(id, position);
    });
    exerciseId = alternatives.reduce<string | undefined>((best, { id }) =>
      !best || (mostRecent.get(id) ?? -1) < (mostRecent.get(best) ?? -1) ? id : best, undefined);
    if (!exerciseId) return { ...preview, message: '这个槽位没有其他符合条件且未被同练使用的动作。' };
  }
  const selection = preview.selection.slice();
  selection[index] = exerciseId;
  return { ...preview, selection, result: renderTemplateResult(pool, selection, preview.conflicts), history: [...preview.history, selection], message: null };
}

function sameSelection(left: TemplateSelection, right: TemplateSelection): boolean {
  return left.every((id, index) => id === right[index]);
}

function findNewSelection(pool: TemplateCandidates, fixed: FixedSlots, history: TemplateSelection[]): TemplateSelection | null {
  const seenBySlot = pool.slots.map(({ index }) => new Set(history.map((selection) => selection[index])));
  const isPreferred = (index: number, id: string) => !seenBySlot[index]!.has(id);
  const best = resolveSlotSelection(pool, fixed, isPreferred)!;
  const compatible = history.filter((selection) => pool.slots.every(({ index }) => fixed[index] === undefined || fixed[index] === selection[index]));
  if (!compatible.some((selection) => sameSelection(selection, best))) return best;
  const filled = best.filter((id) => id !== null).length;

  // 只遍历已出现过的前缀。排除该前缀下已出现的下一项，即可检验是否还能组成未看方案。
  const checked = new Set<string>();
  for (const previous of compatible) {
    const prefix = { ...fixed };
    for (const { index } of pool.slots) {
      const id = previous[index]!;
      const key = JSON.stringify(previous.slice(0, index));
      if (fixed[index] === undefined && !checked.has(key)) {
        checked.add(key);
        const ids = new Set(compatible.filter((selection) =>
          previous.slice(0, index).every((value, position) => value === selection[position]),
        ).map((selection) => selection[index]!));
        const next = resolveSlotSelection(pool, prefix, isPreferred, { index, ids });
        if (next && next.filter((id) => id !== null).length === filled) return next;
      }
      prefix[index] = id;
    }
  }
  return null;
}

export function regenerateTemplatePreview(pool: TemplateCandidates, preview: TemplatePreview): TemplatePreview {
  const fixed: FixedSlots = {};
  for (const { index } of pool.slots) {
    if (preview.locks[index]) fixed[index] = preview.selection[index] ?? null;
  }
  const unseen = findNewSelection(pool, fixed, preview.history);
  const history = unseen ? preview.history : [preview.selection];
  const selection = unseen ?? findNewSelection(pool, fixed, history);
  if (!selection) return { ...preview, message: '当前条件和锁定设置下没有其他可用组合。' };
  return { ...preview, selection, result: renderTemplateResult(pool, selection, preview.conflicts), history: [...history, selection], message: null };
}

/** 仅传递当前预览的动作 ID，处方仍从同一模板恢复。 */
export function templateInputFromSelection(pool: TemplateCandidates, encoded: string): PlanCreationInput | null {
  let ids: unknown;
  try {
    ids = JSON.parse(encoded);
  } catch {
    return null;
  }
  if (!Array.isArray(ids) || ids.length !== pool.slots.length || !ids.every((id) => id === null || typeof id === 'string')) return null;
  const selection: TemplateSelection = [];
  for (const slots of pool.sessions) {
    const used = new Set<string>();
    for (const { index, candidates } of slots) {
      const id: unknown = ids[index];
      if (typeof id === 'string' && !used.has(id) && candidates.some(({ exercise }) => exercise.id === id)) {
        selection[index] = id;
        used.add(id);
      } else selection[index] = null;
    }
  }
  return templateResultToCreateInput(renderTemplateResult(pool, selection, []));
}
