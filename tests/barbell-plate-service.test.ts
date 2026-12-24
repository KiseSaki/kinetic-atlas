import { describe, expect, it } from 'vitest';
import { applyBarbellLoadToDraft, canApplyBarbellLoad, solveBarbellPlates } from '@/services/barbell-plate-service';
import { applyWorkoutDraftSetCommand, createWorkoutExerciseSetState } from '@/services/training-cycle-service';
import type { FreeWorkoutDraft } from '@/types/training';

const exactHundred = { targetKg: 100, barKg: 20, plates: [{ weightKg: 20, count: 4 }] };
const thinPlate = { targetKg: 62.5, barKg: 20, plates: [{ weightKg: 20, count: 2 }, { weightKg: 1.25, count: 2 }] };
const now = '2026-12-22T09:00:00.000Z';

describe('杠铃配重计算器', () => {
  it('求出 100 kg 与 62.5 kg 的对称精确组合，小数差额保持精确', () => {
    expect(solveBarbellPlates(exactHundred)).toMatchObject({ status: 'ready', exact: {
      totalKg: 100, deltaKg: 0, platesPerSide: [{ weightKg: 20, count: 2 }], plateCountPerSide: 2,
    }, lower: null, upper: null });
    expect(solveBarbellPlates(thinPlate)).toMatchObject({ status: 'ready', exact: {
      totalKg: 62.5, platesPerSide: [{ weightKg: 20, count: 1 }, { weightKg: 1.25, count: 1 }],
    } });
    expect(solveBarbellPlates({ targetKg: 20.6, barKg: 20, plates: [{ weightKg: 0.1, count: 2 }, { weightKg: 0.2, count: 2 }] }))
      .toMatchObject({ status: 'ready', exact: { totalKg: 20.6, deltaKg: 0 } });
  });

  it('缺片时分别选择最近的下邻和上邻，奇数单片不当作一对', () => {
    const plates = [{ weightKg: 20, count: 2 }, { weightKg: 1.25, count: 1 }, { weightKg: 2.5, count: 2 }];
    expect(solveBarbellPlates({ ...thinPlate, plates })).toMatchObject({
      status: 'ready', exact: null, lower: { totalKg: 60, deltaKg: -2.5 }, upper: { totalKg: 65, deltaKg: 2.5 },
      notices: [expect.stringContaining('1.25 kg 有 1 片未能配对')],
    });
    expect(solveBarbellPlates({ ...thinPlate, plates: [] })).toMatchObject({
      status: 'ready', exact: null, lower: { totalKg: 20, deltaKg: -42.5, platesPerSide: [] }, upper: null,
      notices: [expect.stringContaining('只能使用空杆')],
    });
    expect(solveBarbellPlates({ ...thinPlate, plates: [{ weightKg: 30, count: 2 }] })).toMatchObject({
      status: 'ready', lower: { totalKg: 20 }, upper: { totalKg: 80, platesPerSide: [{ weightKg: 30, count: 1 }] },
    });
    expect(solveBarbellPlates({ ...thinPlate, targetKg: 20, plates: [] })).toMatchObject({
      status: 'ready', exact: { totalKg: 20, platesPerSide: [] },
    });
  });

  it('有限库存下避免贪心漏解，相同重量先少片、再优先大规格', () => {
    expect(solveBarbellPlates({ targetKg: 32, barKg: 20, plates: [{ weightKg: 4, count: 2 }, { weightKg: 3, count: 4 }] }))
      .toMatchObject({ status: 'ready', exact: { platesPerSide: [{ weightKg: 3, count: 2 }] } });
    const plates = [{ weightKg: 2, count: 8 }, { weightKg: 5, count: 4 }, { weightKg: 4, count: 4 }, { weightKg: 7, count: 2 }, { weightKg: 6, count: 2 }];
    const choice = [{ weightKg: 6, count: 1 }, { weightKg: 4, count: 1 }];
    expect(solveBarbellPlates({ targetKg: 40, barKg: 20, plates }))
      .toMatchObject({ status: 'ready', exact: { plateCountPerSide: 2, platesPerSide: choice } });
    expect(solveBarbellPlates({ targetKg: 41, barKg: 20, plates })).toMatchObject({
      status: 'ready', exact: null, lower: { deltaKg: -1, platesPerSide: choice },
      upper: { deltaKg: 1, platesPerSide: [{ weightKg: 7, count: 1 }, { weightKg: 4, count: 1 }] },
    });
    expect(solveBarbellPlates({ targetKg: 60, barKg: 20, plates: [{ weightKg: 20, count: 1 }, { weightKg: 20, count: 1 }] }))
      .toMatchObject({ status: 'ready', exact: { totalKg: 60 }, notices: [] });
  });

  it('拒绝无效重量和片数，并限制极小重量单位造成的状态空间', () => {
    expect(solveBarbellPlates({ ...exactHundred, targetKg: 10 })).toMatchObject({ status: 'blocked', message: expect.stringContaining('低于杆重') });
    expect(solveBarbellPlates({ ...exactHundred, targetKg: NaN }).status).toBe('blocked');
    expect(solveBarbellPlates({ ...exactHundred, barKg: -1 }).status).toBe('blocked');
    expect(solveBarbellPlates({ ...exactHundred, plates: [{ weightKg: 20, count: 0.5 }] }).status).toBe('blocked');
    expect(solveBarbellPlates({ ...exactHundred, plates: [{ weightKg: 0, count: 2 }] }).status).toBe('blocked');
    expect(solveBarbellPlates({ ...exactHundred, plates: [{ weightKg: 0.0000001, count: 1_000_000_000 }, { weightKg: 0.0000003, count: 1_000_000_000 }] }))
      .toMatchObject({ status: 'blocked', message: expect.stringContaining('超出离线计算范围') });
    // 大库存不需展开为单片，普通质量分辨率下仍能精确求解。
    expect(solveBarbellPlates({ ...exactHundred, plates: [{ weightKg: 1.25, count: 1_000_000_000 }] }))
      .toMatchObject({ status: 'ready', exact: { totalKg: 100, plateCountPerSide: 32 } });
    expect(solveBarbellPlates({ ...exactHundred, plates: [{ weightKg: 0.0000001, count: 1_000_000_000 }] }))
      .toMatchObject({ status: 'ready', exact: { totalKg: 100, plateCountPerSide: 400_000_000 } });
  });

  it('仅显式回填快照仍匹配的普通未确认杠铃组，保持次数及其他组', () => {
    const exerciseScope = { draftId: 'barbell-draft', exerciseInstanceId: 'bench' };
    const state = createWorkoutExerciseSetState(exerciseScope, { sets: 2, repMin: 8 });
    const exercise = { ...state, sets: [...state.sets], exerciseId: '0025', chineseNameSnapshot: '杠铃卧推', englishNameSnapshot: 'Bench Press' };
    const draft: FreeWorkoutDraft = { id: exerciseScope.draftId, source: 'free', exercises: [exercise], startedAt: now, updatedAt: now };
    const first = exercise.sets[0]!;
    const scope = { ...exerciseScope, setId: first.id };
    expect(canApplyBarbellLoad(exercise, { ...first, type: 'timed' })).toBe(false);
    expect(canApplyBarbellLoad(exercise, { ...first, split: { left: {}, right: {} } })).toBe(false);
    expect(canApplyBarbellLoad({ ...exercise, exerciseId: '0289' }, first)).toBe(false);
    expect(applyBarbellLoadToDraft(draft, scope, first, thinPlate, 'upper', now).status).toBe('blocked');
    const suggested = { ...thinPlate, plates: thinPlate.plates.slice(0, 1) };
    expect(applyBarbellLoadToDraft(draft, scope, first, suggested, 'exact', now).status).toBe('blocked');
    const result = applyBarbellLoadToDraft(draft, scope, first, suggested, 'lower', now);
    expect(result).toMatchObject({ status: 'changed', draft: { exercises: [{ sets: [{ reps: 8, weightKg: 60 }, exercise.sets[1]!] }] } });
    if (result.status !== 'changed') throw new Error('回填未应用。');
    const next = result.draft.exercises[0]!.sets[0]!;
    expect(next).not.toHaveProperty('confirmedAt');
    expect(first).not.toHaveProperty('weightKg');
    expect(result.draft.exercises[0]!.sets[1]).toBe(exercise.sets[1]);
    expect(applyBarbellLoadToDraft(result.draft, scope, first, exactHundred, 'exact', now).status).toBe('blocked');
    const finished = applyWorkoutDraftSetCommand(result.draft, { ...scope, kind: 'confirm', confirmedAt: now }, now);
    if (finished.status !== 'changed') throw new Error('组未能确认。');
    expect(applyBarbellLoadToDraft(finished.draft, scope, finished.draft.exercises[0]!.sets[0]!, exactHundred, 'exact', now).status)
      .toBe('blocked');
  });
});
