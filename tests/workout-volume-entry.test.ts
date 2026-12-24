import { describe, expect, it } from 'vitest';
import { workoutVolumeEntry } from '@/components/training/workout-volume-entry';

describe('从容量缺项进入训练明细', () => {
  const target = { id: 'log-B', exerciseKey: 'instance:0340/第二项', setId: '组/2', field: 'weightKg', side: 'right' };

  it('保留完整且唯一的分侧身份，不把附带的示例值和备注交给更正编辑器', () => {
    const input = { ...target, weightKg: '15', note: '测试备注' };
    expect(workoutVolumeEntry(input)).toEqual({
      logId: 'log-B', exerciseKey: target.exerciseKey, setId: target.setId, field: 'weightKg', side: 'right',
    });
    expect(workoutVolumeEntry({ id: 'log-A', exerciseKey: 'plan:row', setId: '组/2', field: 'reps' })).toEqual({
      logId: 'log-A', exerciseKey: 'plan:row', setId: '组/2', field: 'reps',
    });
  });

  it('普通上次参考照常显示，缺少身份、重复参数、未知侧别和非容量字段不打开更正', () => {
    const history = { id: 'log-B', referenceSet: '组/2', referenceExercise: '0', referenceRow: '1' };
    expect(workoutVolumeEntry(history)).toBeUndefined();
    for (const invalid of [
      { id: 'log-B', field: 'weightKg' }, { id: 'log-B', side: 'left' }, { ...target, exerciseKey: '　' },
      { ...target, setId: ['组/2', '组/3'] }, { ...target, side: ['left', 'right'] }, { ...target, side: 'both' },
      { ...target, field: 'durationSeconds' }, { ...target, id: ['log-A', 'log-B'] },
    ]) expect(workoutVolumeEntry(invalid)).toBeNull();
  });
});
