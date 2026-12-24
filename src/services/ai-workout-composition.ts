import { recordedWorkoutSetSides } from '@/services/workout-set-sides';
import type { WorkoutSet } from '@/types/training';

type Rows = readonly { sets: readonly WorkoutSet[] }[];

function composition(rows: Rows) {
  if (rows.some(({ sets }) => !sets.length)) return [];
  return rows.flatMap(({ sets }) => sets.filter(({ type }) => type !== 'warmup').map((set) => {
    const sides = set.split ? recordedWorkoutSetSides(set).map(({ side }) => side).join('+') : '';
    return `${set.type}:${sides}`;
  })).sort();
}

/** 汇总对照要求实际组构成一致，额外热身不改变正式或计时组。 */
export function sameWorkoutEvidenceComposition(left: Rows, right: Rows) {
  const before = composition(left);
  const after = composition(right);
  return before.length > 0 && before.length === after.length && before.every((key, index) => key === after[index]);
}
