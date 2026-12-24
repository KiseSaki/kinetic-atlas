import {
  buildWorkoutQuestion, type WorkoutQuestionData, type WorkoutQuestionEvidence, type WorkoutQuestionSelection,
} from '@/services/workout-question-service';

export interface AIWorkoutQuestionSelection {
  selection: WorkoutQuestionSelection;
  evidenceIds: readonly string[];
}

export const staleWorkoutQuestion = '所选记录或查询范围已变化，请重新选择证据。';
const titles = {
  last: '末项完成情况', missing: '记录中缺少的数值', exercise: '同一动作的近期记录', cycle: '轮次中已记录的训练',
} as const;

function quantity(value: number | null | undefined, unit: string) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? `${value} ${unit}` : undefined;
}

/** 只从枚举和数字生成外发文字。问题原文、事实文案、动作名和定位字段全部留在本机。 */
function anonymousFact({ metrics }: WorkoutQuestionEvidence) {
  const sets = (value: number | null) => quantity(value, '组') ?? '组数未知';
  switch (metrics.kind) {
    case 'last': {
      const labels = { complete: '做完', partial: '部分完成', skipped: '明确跳过', omitted: '未安排', unknown: '资料不足' };
      if (!Object.hasOwn(labels, metrics.status)) return '';
      if (metrics.target === 'original' && metrics.status === 'omitted' && metrics.replaced === true && (metrics.targetSets ?? 0) > 0) {
        return [
          '原定末项', '已替换', `原定 ${sets(metrics.originalSets)}`,
          `替换后目标 ${sets(metrics.targetSets)}`, `原动作实做 ${sets(metrics.completedSets)}`,
        ].join(' · ');
      }
      return [
        metrics.target === 'original' ? '原定末项' : '本次目标末项', labels[metrics.status],
        metrics.originalSets !== metrics.targetSets && `原定 ${sets(metrics.originalSets)}`,
        `本次目标 ${sets(metrics.targetSets)}`, `实做 ${sets(metrics.completedSets)}`,
        metrics.replaced === true && '发生替换',
      ].filter(Boolean).join(' · ');
    }
    case 'missing': {
      if (metrics.field !== 'weightKg' && metrics.field !== 'reps') return '';
      const number = quantity(metrics.setNumber, '组');
      if (!number) return '';
      return [
        `第 ${number}`, metrics.side === 'left' ? '左侧' : metrics.side === 'right' ? '右侧' : '',
        metrics.field === 'weightKg' ? quantity(metrics.reps, '次') : quantity(metrics.weightKg, 'kg'),
        metrics.field === 'weightKg' ? '重量未记' : '次数未记',
      ].filter(Boolean).join(' · ');
    }
    case 'exercise': {
      const time = quantity(metrics.timedSeconds, '秒');
      const volume = quantity(metrics.volumeKg, 'kg');
      const weight = quantity(metrics.maxWeightKg, 'kg');
      return [
        metrics.effectiveSets === null ? '有效组数未知'
          : `${metrics.groupCountsKnown ? '' : '已知'}${quantity(metrics.effectiveSets, '个有效组') ?? '有效组数未知'}`,
        metrics.timedSeconds > 0 && time && `计时 ${time}`,
        volume ? `${metrics.volumeComplete ? '' : '已知'}容量 ${volume}` : !metrics.volumeComplete && '容量未知',
        weight && `本场最高重量 ${weight}`,
      ].filter(Boolean).join(' · ');
    }
    case 'cycle':
      return [
        `原定 ${sets(metrics.originalSets)}`, `本次目标 ${sets(metrics.targetSets)}`, `实做 ${sets(metrics.completedSets)}`,
        metrics.partialSideSets && `仅做单侧 ${sets(metrics.partialSideSets)}`,
        metrics.extraSets && `额外 ${sets(metrics.extraSets)}`,
      ].filter(Boolean).join(' · ');
  }
}

/** 预览、授权前、发送中与返回时均以当前生效的记录重新查询，绝不采用页面传入的展示文字。 */
export function prepareWorkoutQuestionEvidence(data: WorkoutQuestionData, choice: AIWorkoutQuestionSelection) {
  const { kind } = choice.selection;
  if (typeof kind !== 'string' || !Object.hasOwn(titles, kind)) throw new Error(staleWorkoutQuestion);
  const ids = new Set(choice.evidenceIds);
  if (!ids.size) throw new Error('请至少选择一条可解释的证据。');
  const result = buildWorkoutQuestion(data, choice.selection);
  const rows = result.evidence.filter(({ id }) => ids.has(id));
  if (ids.size !== choice.evidenceIds.length || rows.length !== ids.size || new Set(rows.map(({ id }) => id)).size !== ids.size
    || rows.some((item) => !item.canExplain || item.metrics.kind !== kind)) throw new Error(staleWorkoutQuestion);
  const evidence = rows.map(anonymousFact);
  if (evidence.some((text) => !text)) throw new Error(staleWorkoutQuestion);
  const logIds = new Set(rows.map(({ logId }) => logId));
  const logs = data.logs.filter((log) => logIds.has(log.id));
  if (logs.length !== logIds.size || new Set(logs.map(({ id }) => id)).size !== logIds.size) throw new Error(staleWorkoutQuestion);
  const heads = logs.map(({ id }) => {
    const view = data.byLog?.get(id);
    if (view?.duplicateLogId || (view && view.branches.length > 1)) throw new Error(staleWorkoutQuestion);
    return view?.headId ?? null;
  });
  return {
    title: titles[kind], evidence, body: JSON.stringify({ kind, evidence }),
    // 本地校验包含修订头和原始身份，避免两次相同数值间发生更正或调换场次。
    version: JSON.stringify([rows.map(({ id }) => id), heads, logs]),
  };
}
