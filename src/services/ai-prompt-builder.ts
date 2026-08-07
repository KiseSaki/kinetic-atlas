import type { NormalizedExercise } from '@/types/exercise';
import type { UserProfile } from '@/types/profile';
import type { BodyWeightRecord } from '@/types/body-weight';
import type { SplitCount, WorkoutLog } from '@/types/training';
import { rankExercises } from '@/services/recommendation-service';
import { bodyPartLabels, difficultyLabels, equipmentLabel, goalLabels, targetLabel } from '@/utils/labels';

/** 发送给 AI 的上下文数据 */
export interface AIContext {
  profile: UserProfile;
  latestWeight: BodyWeightRecord | null;
  workoutLogs: WorkoutLog[];
  exercises: NormalizedExercise[];
}

/** 构建发送给 AI 的上下文数据（偏好 + 身体 + 历史摘要 + 动作库子集） */
export function buildAIContext(
  profile: UserProfile,
  latestWeight: BodyWeightRecord | null,
  workoutLogs: WorkoutLog[],
  exercises: NormalizedExercise[],
): AIContext {
  return { profile, latestWeight, workoutLogs, exercises };
}

/** 按用户偏好筛选动作库子集（控制发送数量） */
export function filterExercisesForAI(
  exercises: NormalizedExercise[],
  profile: UserProfile,
  limit: number,
): NormalizedExercise[] {
  // 排除用户排除的器械和回避的动作模式
  const filtered = exercises.filter(
    (exercise) =>
      !profile.excludedEquipment.includes(exercise.equipment) &&
      !exercise.movementPatterns.some((pattern) => profile.avoidedPatterns.includes(pattern)),
  );

  // 按用户偏好部位优先排序，再按推荐评分排序
  const preferred = filtered.filter((exercise) => profile.preferredBodyParts.includes(exercise.bodyPart));
  const others = filtered.filter((exercise) => !profile.preferredBodyParts.includes(exercise.bodyPart));

  const rankedPreferred = rankExercises(preferred, profile.goal, profile, limit);
  const rankedOthers = rankExercises(others, profile.goal, profile, limit);

  const result = [...rankedPreferred.map((item) => item.exercise), ...rankedOthers.map((item) => item.exercise)];
  return result.slice(0, limit);
}

/** 格式化用户偏好摘要 */
function formatProfileSummary(profile: UserProfile): string {
  const lines: string[] = [];
  lines.push(`- 训练目标：${goalLabels[profile.goal]}`);
  lines.push(`- 训练经验：${profile.experience === 'beginner' ? '初级' : profile.experience === 'intermediate' ? '中级' : '高级'}`);
  lines.push(`- 训练地点：${profile.location === 'home' ? '居家' : profile.location === 'gym' ? '健身房' : '户外'}`);
  lines.push(`- 可用器械：${profile.availableEquipment.map((item) => equipmentLabel(item)).join('、') || '无'}`);
  lines.push(`- 偏好部位：${profile.preferredBodyParts.map((item) => bodyPartLabels[item] ?? item).join('、') || '无'}`);
  if (profile.excludedEquipment.length > 0) {
    lines.push(`- 排除器械：${profile.excludedEquipment.map((item) => equipmentLabel(item)).join('、')}`);
  }
  if (profile.avoidedPatterns.length > 0) {
    lines.push(`- 回避动作模式：${profile.avoidedPatterns.join('、')}`);
  }
  if (profile.availableDaysPerWeek) {
    lines.push(`- 每周可练天数：${profile.availableDaysPerWeek}`);
  }
  if (profile.preferredSessionDurationMin) {
    lines.push(`- 每次训练时长：${profile.preferredSessionDurationMin} 分钟`);
  }
  return lines.join('\n');
}

/** 格式化身体数据摘要 */
function formatBodySummary(profile: UserProfile, latestWeight: BodyWeightRecord | null): string {
  const lines: string[] = [];
  if (profile.gender) {
    lines.push(`- 性别：${profile.gender === 'male' ? '男' : '女'}`);
  }
  if (profile.age) {
    lines.push(`- 年龄：${profile.age} 岁`);
  }
  if (profile.heightCm) {
    lines.push(`- 身高：${profile.heightCm} cm`);
  }
  if (latestWeight) {
    lines.push(`- 最近体重：${latestWeight.weightKg} kg`);
  }
  return lines.length > 0 ? lines.join('\n') : '- 身体数据：未提供';
}

/** 格式化历史训练摘要（最近 20 条打卡记录） */
function formatWorkoutSummary(workoutLogs: WorkoutLog[]): string {
  if (workoutLogs.length === 0) return '- 历史训练：暂无记录';
  const recent = workoutLogs.slice(-20);
  const lines = recent.map((log) => {
    const exerciseCount = log.exercises.filter((ex) => ex.completed).length;
    const totalSets = log.exercises.reduce((sum, ex) => sum + (ex.actualSets ?? 0), 0);
    return `  • ${log.localDate} 「${log.sessionNameSnapshot}」完成 ${exerciseCount} 个动作、${totalSets} 组`;
  });
  return `- 历史训练摘要（最近 ${recent.length} 条）：\n${lines.join('\n')}`;
}

/** 格式化动作库子集（只发送必要字段，不含图片和 GIF 路径） */
function formatExerciseList(exercises: NormalizedExercise[]): string {
  if (exercises.length === 0) return '- 动作库：无可用动作';
  const lines = exercises.map((ex) => {
    const parts = [
      `ID: ${ex.id}`,
      `中文名: ${ex.chineseName}`,
      `英文名: ${ex.name}`,
      `目标肌肉: ${targetLabel(ex.target)}`,
      `器械: ${equipmentLabel(ex.equipment)}`,
      `难度: ${difficultyLabels[ex.difficulty]}`,
    ];
    if (ex.movementPatterns.length > 0) {
      parts.push(`动作模式: ${ex.movementPatterns.join('、')}`);
    }
    return `  • ${parts.join('，')}`;
  });
  return `- 可用动作列表（共 ${exercises.length} 个）：\n${lines.join('\n')}`;
}

/** 构建计划生成的系统提示词 */
export function buildPlanGenerationPrompt(context: AIContext, splitCount?: SplitCount): string {
  const { profile, latestWeight, workoutLogs, exercises } = context;
  const exerciseSubset = filterExercisesForAI(exercises, profile, 50);

  const sections: string[] = [];
  sections.push('你是一位专业的健身教练，帮助用户设计循环训练计划。');
  sections.push('请根据以下用户信息生成一份完整的训练计划。');
  sections.push('');
  sections.push('## 用户信息');
  sections.push(formatProfileSummary(profile));
  sections.push('');
  sections.push('## 身体数据');
  sections.push(formatBodySummary(profile, latestWeight));
  sections.push('');
  sections.push(formatWorkoutSummary(workoutLogs));
  sections.push('');
  sections.push(formatExerciseList(exerciseSubset));
  sections.push('');
  sections.push('## 约束条件');
  sections.push('1. 只能使用上方"可用动作列表"中的动作，动作名必须与列表中的中文名完全一致；');
  sections.push('2. 每个训练单元包含 4-8 个动作，每个动作指定组数、次数范围或时长、休息时间；');
  sections.push('3. 训练计划应为循环训练，分化数为 3-7；');
  if (splitCount) {
    sections.push(`4. 分化数必须为 ${splitCount}；`);
  }
  if (profile.availableDaysPerWeek) {
    sections.push(`${splitCount ? '5' : '4'}. 每周可练 ${profile.availableDaysPerWeek} 天，计划应匹配此频率；`);
  }
  sections.push('');
  sections.push('## 输出格式');
  sections.push('请严格返回以下 JSON 格式（不要包含其他文本）：');
  sections.push('```json');
  sections.push(JSON.stringify({
    name: '计划名称',
    splitCount: 4,
    sessions: [
      {
        name: '训练单元名称',
        exercises: [
          {
            exerciseName: '动作中文名（必须与可用动作列表一致）',
            sets: 4,
            repMin: 8,
            repMax: 12,
            restSeconds: 90,
            note: '可选备注',
          },
        ],
      },
    ],
  }, null, 2));
  sections.push('```');

  return sections.join('\n');
}

/** 构建健身问答的系统提示词 */
export function buildChatSystemPrompt(context: AIContext): string {
  const { profile, latestWeight, workoutLogs } = context;
  const sections: string[] = [];
  sections.push('你是一位专业的健身助手，帮助用户解答训练相关问题。');
  sections.push('');
  sections.push('## 用户信息');
  sections.push(formatProfileSummary(profile));
  sections.push('');
  sections.push('## 身体数据');
  sections.push(formatBodySummary(profile, latestWeight));
  sections.push('');
  sections.push(formatWorkoutSummary(workoutLogs));
  sections.push('');
  sections.push('## 回答要求');
  sections.push('1. 回答简洁实用，使用简体中文；');
  sections.push('2. 不涉及医疗诊断或治疗承诺，如有伤病建议咨询专业医生；');
  sections.push('3. 如果用户询问计划调整，可以建议但最终决策由用户做出；');
  sections.push('4. 如果需要生成完整训练计划，请使用与计划生成相同的 JSON 格式输出。');

  return sections.join('\n');
}

/** 构建训练数据分析的提示词 */
export function buildAnalysisPrompt(context: AIContext): string {
  const { profile, latestWeight, workoutLogs } = context;
  const sections: string[] = [];
  sections.push('你是一位专业的健身数据分析教练，请分析用户的训练历史并给出建议。');
  sections.push('');
  sections.push('## 用户信息');
  sections.push(formatProfileSummary(profile));
  sections.push('');
  sections.push('## 身体数据');
  sections.push(formatBodySummary(profile, latestWeight));
  sections.push('');
  sections.push(formatWorkoutSummary(workoutLogs));
  sections.push('');
  sections.push('## 分析要求');
  sections.push('1. 分析训练频率、动作选择、训练量趋势；');
  sections.push('2. 指出训练中的优点和可改进之处；');
  sections.push('3. 给出周期调整、动作替换或渐进超负荷的具体建议；');
  sections.push('4. 不涉及医疗诊断或治疗承诺；');
  sections.push('5. 使用简体中文，以 Markdown 格式输出。');

  return sections.join('\n');
}
