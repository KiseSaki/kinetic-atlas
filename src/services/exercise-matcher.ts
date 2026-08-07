import type { NormalizedExercise } from '@/types/exercise';
import type { AIGeneratedPlan, AIGeneratedPlanPreview, ExerciseMatchResult } from '@/types/ai';

/** 模糊匹配置信度阈值（相似度低于此值视为未匹配） */
const FUZZY_THRESHOLD = 0.6;

/** 将字符串归一化用于比较：去首尾空格、转小写、合并连续空格 */
function normalizeString(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** 计算两个字符串的 Levenshtein 编辑距离 */
function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= n; j += 1) dp[0]![j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[m]![n]!;
}

/** 计算两个字符串的相似度（0 到 1） */
function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

/**
 * 将单个动作名匹配到动作库。
 * 匹配策略：精确匹配中文名 > 精确匹配英文名 > 模糊匹配 > 标记为未匹配。
 */
export function matchExerciseByName(
  name: string,
  exercises: NormalizedExercise[],
): ExerciseMatchResult {
  const normalizedInput = normalizeString(name);
  if (!normalizedInput) {
    return { exerciseId: null, exerciseName: name, matched: false, confidence: 'none', normalizedName: null };
  }

  // 1. 精确匹配中文名
  for (const ex of exercises) {
    if (normalizeString(ex.chineseName) === normalizedInput) {
      return { exerciseId: ex.id, exerciseName: name, matched: true, confidence: 'exact', normalizedName: ex };
    }
  }

  // 2. 精确匹配英文名
  for (const ex of exercises) {
    if (normalizeString(ex.name) === normalizedInput) {
      return { exerciseId: ex.id, exerciseName: name, matched: true, confidence: 'exact', normalizedName: ex };
    }
  }

  // 3. 模糊匹配：包含关系或相似度
  let bestMatch: { ex: NormalizedExercise; score: number } | null = null;
  for (const ex of exercises) {
    const cn = normalizeString(ex.chineseName);
    const en = normalizeString(ex.name);

    // 包含关系（一方包含另一方）
    if (cn.includes(normalizedInput) || normalizedInput.includes(cn)) {
      if (!bestMatch || 0.85 > bestMatch.score) {
        bestMatch = { ex, score: 0.85 };
      }
      continue;
    }
    if (en.includes(normalizedInput) || normalizedInput.includes(en)) {
      if (!bestMatch || 0.85 > bestMatch.score) {
        bestMatch = { ex, score: 0.85 };
      }
      continue;
    }

    // 相似度
    const maxSim = Math.max(similarity(normalizedInput, cn), similarity(normalizedInput, en));
    if (maxSim >= FUZZY_THRESHOLD && (!bestMatch || maxSim > bestMatch.score)) {
      bestMatch = { ex, score: maxSim };
    }
  }

  if (bestMatch) {
    return { exerciseId: bestMatch.ex.id, exerciseName: name, matched: true, confidence: 'fuzzy', normalizedName: bestMatch.ex };
  }

  // 4. 未匹配
  return { exerciseId: null, exerciseName: name, matched: false, confidence: 'none', normalizedName: null };
}

/**
 * 将 AI 生成的计划中所有动作名匹配到动作库，返回预览结果。
 */
export function matchExercisesByName(
  plan: AIGeneratedPlan,
  exercises: NormalizedExercise[],
): AIGeneratedPlanPreview {
  const matches: ExerciseMatchResult[][] = [];
  let unmatchedCount = 0;
  const warnings: string[] = [];

  for (const session of plan.sessions) {
    const sessionMatches: ExerciseMatchResult[] = [];
    for (const exercise of session.exercises) {
      const result = matchExerciseByName(exercise.exerciseName, exercises);
      sessionMatches.push(result);
      if (!result.matched) {
        unmatchedCount += 1;
        warnings.push(`「${session.name}」中的「${exercise.exerciseName}」未匹配到动作库`);
      }
    }
    matches.push(sessionMatches);
  }

  return { plan, matches, unmatchedCount, warnings };
}
