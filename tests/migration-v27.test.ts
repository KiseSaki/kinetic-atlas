import { describe, expect, it } from 'vitest';
import { migratePersistedState, USER_STATE_VERSION } from '@/stores/user-persistence';
import { makePartialWorkoutLog } from './fixtures/correctness-baseline';

const log = makePartialWorkoutLog();
const base = { id: 'old-draft', startedAt: log.startedAt, updatedAt: log.completedAt, exercises: [] };
const draft = { ...base, source: 'plan', planId: log.planId, planSessionId: log.planSessionId, cycleNumber: 1 };
const conditions = { location: 'home', equipment: ['body weight', 'dumbbell'], facilities: { unavailable: ['bench'] } };

describe('v27 仅在调整后的计划草稿保留无名本次条件', () => {
  it('旧稿缺省不补条件，带条件的自由稿、旧版本和历史记录拒绝读取', () => {
    const old = migratePersistedState({ activeWorkout: draft, workoutLogs: [log] }, 26);
    expect(old.activeWorkout).not.toHaveProperty('conditions');
    expect(migratePersistedState(old, USER_STATE_VERSION)).toEqual(old);
    const adjusted = { ...draft, conditions };
    expect(() => migratePersistedState({ ...old, activeWorkout: adjusted }, 26)).toThrow('场地条件');
    expect(migratePersistedState({ ...old, activeWorkout: adjusted }, USER_STATE_VERSION).activeWorkout).toEqual(adjusted);
    expect(() => migratePersistedState({ ...old, activeWorkout: { ...base, source: 'free', conditions } }, USER_STATE_VERSION)).toThrow('场地条件');
    expect(() => migratePersistedState({ ...old, workoutLogs: [{ ...log, conditions }] }, USER_STATE_VERSION)).toThrow('场地条件');
  });

  it('拒绝场地身份、非法枚举、冲突设施和不属于草稿的时长', () => {
    const read = (fields: object) => migratePersistedState({ activeWorkout: { ...draft, ...fields }, workoutLogs: [] }, USER_STATE_VERSION);
    for (const changed of [
      null, {}, { ...conditions, id: 'private' }, { ...conditions, name: '本机私有' }, { ...conditions, minutes: 15 },
      { ...conditions, location: 'unknown' }, { ...conditions, equipment: ['private-equipment'] },
      { ...conditions, equipment: ['body weight', 'body weight'] }, { ...conditions, facilities: { available: ['unknown'] } },
      { ...conditions, facilities: { available: ['bench'], unavailable: ['bench'] } },
    ]) expect(() => read({ conditions: changed })).toThrow('场地条件');
    expect(() => read({ venueId: 'private' })).toThrow('本机场地档案');
  });
});
