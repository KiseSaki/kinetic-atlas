import equipmentTaxonomyJson from '@/data/enrichment/equipment-taxonomy.json';
import muscleAliasesJson from '@/data/enrichment/muscle-aliases.json';
import type { Difficulty, Environment, ExerciseType, Laterality, TrainingGoal } from '@/types/exercise';

interface EquipmentMeta {
  zh: string;
  home: boolean;
  kind: string;
}

export const equipmentTaxonomy = equipmentTaxonomyJson as Record<string, EquipmentMeta>;
export const muscleAliases = muscleAliasesJson as Record<string, string[]>;

export const targetLabels: Record<string, string> = {
  abs: '腹肌',
  pectorals: '胸肌',
  biceps: '肱二头肌',
  triceps: '肱三头肌',
  delts: '三角肌',
  lats: '背阔肌',
  'upper back': '上背部',
  traps: '斜方肌',
  glutes: '臀肌',
  quads: '股四头肌',
  hamstrings: '腘绳肌',
  calves: '小腿肌群',
  forearms: '前臂',
  spine: '竖脊肌',
  adductors: '内收肌',
  abductors: '外展肌',
  'serratus anterior': '前锯肌',
  'cardiovascular system': '心肺系统',
  'levator scapulae': '肩胛提肌',
};

export const bodyPartLabels: Record<string, string> = {
  chest: '胸部',
  back: '背部',
  shoulders: '肩部',
  'upper arms': '上臂',
  'lower arms': '前臂',
  waist: '核心',
  'upper legs': '大腿与臀',
  'lower legs': '小腿',
  cardio: '心肺',
  neck: '颈部',
  unknown: '未分类',
};

export const difficultyLabels: Record<Difficulty, string> = {
  beginner: '新手',
  intermediate: '进阶',
  advanced: '高阶',
};

export const exerciseTypeLabels: Record<ExerciseType, string> = {
  compound: '复合',
  isolation: '孤立',
  cardio: '心肺',
  mobility: '灵活性',
};

export const lateralityLabels: Record<Laterality, string> = {
  bilateral: '双侧',
  unilateral: '单侧',
  alternating: '交替',
};

export const environmentLabels: Record<Environment, string> = {
  home: '居家',
  gym: '健身房',
  outdoor: '户外',
};

export const goalLabels: Record<TrainingGoal, string> = {
  hypertrophy: '综合增肌',
  strength: '最大力量',
  beginner: '新手学习',
  home: '居家训练',
  bodyweight: '徒手训练',
  dumbbell: '哑铃训练',
  gym: '健身房训练',
  isolation: '肌肉孤立',
  'low-stability': '低稳定性要求',
  unilateral: '单侧纠正',
  progression: '动作进阶',
};

export function equipmentLabel(value: string): string {
  return equipmentTaxonomy[value]?.zh ?? value;
}

export function targetLabel(value: string): string {
  return targetLabels[value] ?? bodyPartLabels[value] ?? value;
}
