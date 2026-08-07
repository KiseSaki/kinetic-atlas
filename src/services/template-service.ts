import { scoreExercise } from '@/services/recommendation-service';
import type { NormalizedExercise, TrainingGoal } from '@/types/exercise';
import type { ExercisePrescription } from '@/types/training';
import type { UserProfile } from '@/types/profile';

/**
 * 计划模板与智能辅助纯函数。
 * 模板只提供骨架与目标肌群，动作由动作库按用户偏好筛选并给出可解释原因；
 * 生成结果必须由用户确认后才保存。
 */

export type TemplateKind = 'push-pull-legs' | 'upper-lower' | 'full-body' | 'upper-body' | 'lower-body';

export type TemplateGoal = 'hypertrophy' | 'strength' | 'beginner';

export interface TemplateSessionPreset {
  name: string;
  /** 每个槽位定义：目标肌群区域 + 目标组次 + 侧重说明。 */
  slots: { regions: string[]; label: string; prescription: ExercisePrescription }[];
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

export const PLAN_TEMPLATES: PlanTemplate[] = [
  {
    id: 'ppl-3',
    kind: 'push-pull-legs',
    splitCount: 3,
    name: '推拉腿三分化',
    description: '一个周期包含推力、拉力和腿部三个训练单元，每单元安排 5 个动作。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      { name: '推力', slots: [{ regions: ['pectorals'], label: '胸部推', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['delts'], label: '肩部推', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '拉力', slots: [{ regions: ['lats'], label: '背部拉', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['upper back'], label: '上背', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['biceps'], label: '肱二头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '腿部', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
    ],
  },
  {
    id: 'upper-lower-4',
    kind: 'upper-lower',
    splitCount: 4,
    name: '上下肢四分化',
    description: '上肢与下肢交替，每单元 5 个动作，适合上下肢交替循环。',
    goals: ['hypertrophy', 'strength'],
    sessions: [
      { name: '上肢 A', slots: [{ regions: ['pectorals'], label: '胸部', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['lats'], label: '背部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['delts'], label: '肩部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps', 'biceps'], label: '手臂', prescription: { sets: 3, repMin: 10, repMax: 12 } }] },
      { name: '下肢 A', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['calves', 'abs'], label: '小腿与核心', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '上肢 B', slots: [{ regions: ['lats', 'upper back'], label: '背部', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['pectorals'], label: '胸部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['biceps', 'triceps'], label: '手臂', prescription: { sets: 3, repMin: 10, repMax: 12 } }] },
      { name: '下肢 B', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['abs'], label: '核心', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
    ],
  },
  {
    id: 'upper-body-3',
    kind: 'upper-body',
    splitCount: 3,
    name: '上肢三分化',
    description: '专注上肢各肌群，每单元 5 个动作，适合以上肢为主的训练者。',
    goals: ['hypertrophy', 'beginner'],
    sessions: [
      { name: '胸部与肩前', slots: [{ regions: ['pectorals'], label: '胸部', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['delts'], label: '肩部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '背部与肩后', slots: [{ regions: ['lats', 'upper back'], label: '背部', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['biceps'], label: '肱二头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '综合上肢', slots: [{ regions: ['pectorals', 'lats'], label: '复合上肢', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['delts', 'triceps', 'biceps'], label: '肩与手臂', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
    ],
  },
  {
    id: 'lower-body-3',
    kind: 'lower-body',
    splitCount: 3,
    name: '下肢三分化',
    description: '专注下肢与核心，每单元 5 个动作，适合以下肢为主的训练者。',
    goals: ['hypertrophy', 'beginner'],
    sessions: [
      { name: '股四头肌为主', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['glutes'], label: '臀肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '后链为主', slots: [{ regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['quads'], label: '股四头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['abs'], label: '核心', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '下肢综合', slots: [{ regions: ['quads', 'hamstrings', 'glutes'], label: '腿部综合', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['abs', 'calves'], label: '核心与小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
    ],
  },
  {
    id: 'full-body-3',
    kind: 'full-body',
    splitCount: 3,
    name: '全身三分化',
    description: '每次覆盖全身主要肌群，每单元 6 个动作，适合高频全身训练。',
    goals: ['beginner', 'hypertrophy'],
    sessions: [
      { name: '全身 A', slots: [{ regions: ['quads'], label: '腿部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['pectorals'], label: '胸部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['lats'], label: '背部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['delts'], label: '肩部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['abs'], label: '核心', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '全身 B', slots: [{ regions: ['glutes', 'hamstrings'], label: '后链', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['lats', 'upper back'], label: '背部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps', 'biceps'], label: '手臂', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '全身 C', slots: [{ regions: ['quads', 'glutes'], label: '腿臀', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['pectorals', 'delts'], label: '胸肩', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['lats', 'biceps'], label: '背与手臂', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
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
      { name: '力量 A', slots: [{ regions: ['quads', 'glutes'], label: '蹲类', prescription: { sets: 5, repMin: 3, repMax: 6 } }, { regions: ['pectorals'], label: '水平推', prescription: { sets: 5, repMin: 3, repMax: 6 } }, { regions: ['lats', 'upper back'], label: '上肢拉', prescription: { sets: 4, repMin: 5, repMax: 8 } }] },
      { name: '力量 B', slots: [{ regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 5, repMin: 3, repMax: 6 } }, { regions: ['delts'], label: '垂直推', prescription: { sets: 5, repMin: 3, repMax: 6 } }, { regions: ['lats'], label: '垂直拉', prescription: { sets: 4, repMin: 5, repMax: 8 } }] },
      { name: '力量 C', slots: [{ regions: ['quads'], label: '腿部力量', prescription: { sets: 4, repMin: 4, repMax: 6 } }, { regions: ['pectorals', 'triceps'], label: '推力辅助', prescription: { sets: 4, repMin: 5, repMax: 8 } }, { regions: ['upper back', 'biceps'], label: '拉力辅助', prescription: { sets: 4, repMin: 5, repMax: 8 } }] },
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
      { name: '上肢基础 A', slots: [{ regions: ['pectorals'], label: '胸部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['lats', 'upper back'], label: '背部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['delts'], label: '肩部', prescription: { sets: 2, repMin: 10, repMax: 12 } }] },
      { name: '下肢基础 A', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['glutes', 'hamstrings'], label: '后链', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['abs'], label: '核心', prescription: { sets: 2, repMin: 10, repMax: 15 } }] },
      { name: '上肢基础 B', slots: [{ regions: ['lats'], label: '背部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['pectorals', 'delts'], label: '胸肩', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['biceps', 'triceps'], label: '手臂', prescription: { sets: 2, repMin: 10, repMax: 15 } }] },
      { name: '下肢基础 B', slots: [{ regions: ['glutes', 'hamstrings'], label: '臀腿后侧', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['quads'], label: '腿部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 2, repMin: 12, repMax: 15 } }] },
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
      { name: '胸部', slots: [{ regions: ['pectorals'], label: '胸部主项', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['pectorals', 'triceps'], label: '胸部辅助', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '背部', slots: [{ regions: ['lats'], label: '背阔肌', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['upper back'], label: '上背', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '腿部', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '肩部', slots: [{ regions: ['delts'], label: '三角肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['upper back'], label: '肩胛稳定', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '手臂', slots: [{ regions: ['biceps'], label: '肱二头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['forearms'], label: '前臂', prescription: { sets: 2, repMin: 10, repMax: 15 } }] },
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
      { name: '推力 A', slots: [{ regions: ['pectorals'], label: '胸部', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['delts'], label: '肩部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '拉力 A', slots: [{ regions: ['lats'], label: '背阔肌', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['upper back'], label: '上背', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['biceps'], label: '肱二头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }] },
      { name: '腿部 A', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['glutes'], label: '臀部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '推力 B', slots: [{ regions: ['delts'], label: '肩部', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['pectorals'], label: '胸部', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '拉力 B', slots: [{ regions: ['upper back'], label: '上背', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['lats'], label: '背阔肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['biceps', 'forearms'], label: '手臂拉力', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '腿部 B', slots: [{ regions: ['hamstrings', 'glutes'], label: '后链', prescription: { sets: 4, repMin: 6, repMax: 10 } }, { regions: ['quads'], label: '股四头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['abs'], label: '核心', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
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
      { name: '胸部', slots: [{ regions: ['pectorals'], label: '胸部', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '推力辅助', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '背部', slots: [{ regions: ['lats'], label: '背阔肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['upper back'], label: '上背', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '股四头肌', slots: [{ regions: ['quads'], label: '股四头肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 3, repMin: 12, repMax: 15 } }] },
      { name: '肩部', slots: [{ regions: ['delts'], label: '三角肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['upper back'], label: '肩胛稳定', prescription: { sets: 3, repMin: 10, repMax: 15 } }] },
      { name: '手臂', slots: [{ regions: ['biceps'], label: '肱二头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['triceps'], label: '肱三头肌', prescription: { sets: 3, repMin: 8, repMax: 12 } }, { regions: ['forearms'], label: '前臂', prescription: { sets: 2, repMin: 12, repMax: 15 } }] },
      { name: '臀腿后侧', slots: [{ regions: ['hamstrings'], label: '腘绳肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }, { regions: ['glutes'], label: '臀肌', prescription: { sets: 4, repMin: 8, repMax: 12 } }] },
      { name: '核心与小腿', slots: [{ regions: ['abs'], label: '核心', prescription: { sets: 4, repMin: 10, repMax: 15 } }, { regions: ['calves'], label: '小腿', prescription: { sets: 4, repMin: 12, repMax: 20 } }] },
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
  excludedSlots: { sessionIndex: number; slotIndex: number; label: string }[];
  /** 筛选后可用候选不足时的说明。 */
  note: string | null;
}

/** 动作是否匹配目标肌群区域（主目标、肌群或次要肌群命中）。 */
export function matchesRegions(exercise: NormalizedExercise, regions: string[]): boolean {
  const terms = [exercise.target, exercise.muscleGroup, ...exercise.secondaryMuscles];
  return regions.some((region) => terms.includes(region));
}

/**
 * 按模板生成候选计划：每个槽位从动作库筛选符合目标肌群与用户偏好的动作，
 * 使用现有可解释推荐算法评分，返回原因与限制；候选不足时跳过该槽位。
 */
export function generateFromTemplate(
  template: PlanTemplate,
  exercises: NormalizedExercise[],
  profile: UserProfile,
  goal: TrainingGoal,
): TemplateGenerationResult {
  const excluded: { sessionIndex: number; slotIndex: number; label: string }[] = [];
  const sessions: TemplateGeneratedSession[] = template.sessions.map((sessionPreset, sessionIndex) => {
    const slotChoices: TemplateSlotChoice[] = [];
    sessionPreset.slots.forEach((slot, slotIndex) => {
      const candidates = exercises.filter(
        (exercise) =>
          matchesRegions(exercise, slot.regions) &&
          !profile.excludedEquipment.includes(exercise.equipment) &&
          !exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern)),
      );
      if (!candidates.length) {
        excluded.push({ sessionIndex, slotIndex, label: slot.label });
        return;
      }
      const ranked = candidates
        .map((exercise) => scoreExercise(exercise, goal, profile))
        .sort((a, b) => b.score - a.score || a.exercise.id.localeCompare(b.exercise.id));
      const top = ranked[0]!;
      slotChoices.push({
        slotIndex,
        exercise: top.exercise,
        prescription: slot.prescription,
        reason: top.reasons[0] ?? '目标肌群匹配',
        limitation: top.limitations[0] ?? null,
      });
    });
    return { name: sessionPreset.name, exercises: slotChoices };
  });
  return {
    template,
    sessions,
    excludedSlots: excluded,
    note: excluded.length ? '部分肌群在筛选条件下候选不足，已跳过对应槽位。' : null,
  };
}
