import { exerciseById } from '@/data';

export const MIN_COMPARE_EXERCISES = 2;
export const MAX_COMPARE_EXERCISES = 3;

/** 保留原选择顺序，过滤已失效动作和重复项。 */
export function normalizeCompareIds(ids: readonly unknown[], isKnown = (id: string) => exerciseById.has(id)): string[] {
  const validIds = new Set<string>();
  for (const id of ids) {
    if (typeof id === 'string' && isKnown(id)) validIds.add(id);
    if (validIds.size === MAX_COMPARE_EXERCISES) break;
  }
  return [...validIds];
}
