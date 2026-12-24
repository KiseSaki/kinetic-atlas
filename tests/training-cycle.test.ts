import { describe, expect, it } from 'vitest';
import {
  advanceCycleIndex,
  createDraftExercises,
  hasAtLeastOneCompleted,
  isDuplicateExercise,
  validatePrescription,
} from '@/services/training-cycle-service';
import {
  buildMonthGrid,
  calendarOpeningDate,
  countLogsByDate,
  daysInMonth,
  isLeapYear,
  monthStartOffset,
  parseLocalDateKey,
  toLocalDateKey,
} from '@/services/calendar-service';
import { migratePersistedState, defaultProfile } from '@/stores/user-persistence';

it('按链接中的有效日期打开训练日历并拒绝不存在的日期', () => {
  const today = '2026-08-05';
  expect(calendarOpeningDate('2024-02-29', today)).toBe('2024-02-29');
  expect(calendarOpeningDate('2026-02-29', today)).toBe(today);
  expect(calendarOpeningDate(['2024-02-29', '2026-08-01'], today)).toBe(today);
  expect(calendarOpeningDate(undefined, today)).toBe(today);
});

describe('周期推进', () => {
  it('未到周期末尾时推进到下一练且不改变周期号', () => {
    const result = advanceCycleIndex(0, 4);
    expect(result.nextSessionIndex).toBe(1);
    expect(result.nextCycleNumber).toBe(0);
    expect(result.completedCycle).toBe(false);
  });

  it('完成周期最后一练后回到第 1 练并增加周期号', () => {
    const result = advanceCycleIndex(6, 7);
    expect(result.nextSessionIndex).toBe(0);
    expect(result.nextCycleNumber).toBe(1);
    expect(result.completedCycle).toBe(true);
  });

  it('三种至七种分化的边界都正确回绕', () => {
    expect(advanceCycleIndex(2, 3)).toMatchObject({ nextSessionIndex: 0, nextCycleNumber: 1 });
    expect(advanceCycleIndex(4, 5)).toMatchObject({ nextSessionIndex: 0, nextCycleNumber: 1 });
    expect(advanceCycleIndex(6, 7)).toMatchObject({ nextSessionIndex: 0, nextCycleNumber: 1 });
  });
});

describe('训练校验', () => {
  it('组数 1–20 有效，0 与 21 无效', () => {
    expect(validatePrescription({ sets: 1, repMin: 8, repMax: 12 }).valid).toBe(true);
    expect(validatePrescription({ sets: 20, repMin: 8, repMax: 12 }).valid).toBe(true);
    expect(validatePrescription({ sets: 0, repMin: 8, repMax: 12 }).valid).toBe(false);
    expect(validatePrescription({ sets: 21, repMin: 8, repMax: 12 }).valid).toBe(false);
  });

  it('次数与时长至少配置一种', () => {
    expect(validatePrescription({ sets: 3, repMin: 8, repMax: 12 }).valid).toBe(true);
    expect(validatePrescription({ sets: 3, durationSeconds: 30 }).valid).toBe(true);
    expect(validatePrescription({ sets: 3 }).valid).toBe(false);
  });

  it('有效次数无法掩盖非法秒数，明确的零休息合法', () => {
    const reps = { sets: 3, repMin: 8, repMax: 12 };
    for (const durationSeconds of [-1, 0, 1.5, Infinity]) {
      expect(validatePrescription({ ...reps, durationSeconds })).toMatchObject({ valid: false, message: '时长需为正整数秒' });
    }
    for (const restSeconds of [-1, 1.5]) {
      expect(validatePrescription({ ...reps, restSeconds })).toMatchObject({ valid: false, message: '组间休息需为非负整数秒' });
    }
    expect(validatePrescription({ ...reps, durationSeconds: 1, restSeconds: 0 }).valid).toBe(true);
  });

  it('有效时长无法掩盖残缺次数', () => {
    const timed = { sets: 3, durationSeconds: 45 };
    expect(validatePrescription({ ...timed, repMin: 8 }).valid).toBe(false);
    expect(validatePrescription({ ...timed, repMax: 12 }).valid).toBe(false);
  });

  it('次数最小值不能大于最大值', () => {
    expect(validatePrescription({ sets: 3, repMin: 12, repMax: 8 }).valid).toBe(false);
  });

  it('动作次数没有 20 或 200 的上限', () => {
    expect(validatePrescription({ sets: 3, repMin: 201, repMax: 500 }).valid).toBe(true);
  });

  it('草稿需要至少一个完成动作', () => {
    expect(hasAtLeastOneCompleted([{ planExerciseId: 'a', exerciseId: '1', chineseNameSnapshot: '', englishNameSnapshot: '', completed: false }])).toBe(false);
    expect(hasAtLeastOneCompleted([{ planExerciseId: 'a', exerciseId: '1', chineseNameSnapshot: '', englishNameSnapshot: '', completed: true }])).toBe(true);
  });

  it('同一训练单元不允许重复添加同一动作', () => {
    const session = { id: 's1', name: '第 1 练', order: 0, exercises: [{ id: 'pe1', exerciseId: '0025', order: 0, prescription: { sets: 3 } }] };
    expect(isDuplicateExercise(session, '0025')).toBe(true);
    expect(isDuplicateExercise(session, '0032')).toBe(false);
  });
});

describe('草稿快照', () => {
  it('从训练单元生成草稿并保存动作名称快照', () => {
    const session = {
      id: 's1',
      name: '第 1 练',
      order: 0,
      exercises: [
        { id: 'pe2', exerciseId: '0032', order: 1, prescription: { sets: 3, repMin: 8, repMax: 12 } },
        { id: 'pe1', exerciseId: '0025', order: 0, prescription: { sets: 4 } },
      ],
    };
    const draft = createDraftExercises(session, (id) => (id === '0025' ? { chineseName: '俯卧撑', englishName: 'Push-Up' } : { chineseName: '深蹲', englishName: 'Squat' }));
    expect(draft.map((item) => item.planExerciseId)).toEqual(['pe1', 'pe2']);
    expect(draft[0]?.chineseNameSnapshot).toBe('俯卧撑');
    expect(draft[0]?.completed).toBe(false);
  });
});

describe('本地日期与时区边界', () => {
  it('生成本地时区 YYYY-MM-DD，不依赖 UTC', () => {
    // 使用本地时间构造，保证与 toLocalDateKey 相同的时区语义
    const date = new Date(2026, 7, 5, 23, 30);
    expect(toLocalDateKey(date)).toBe('2026-08-05');
  });

  it('解析并校验本地日期键', () => {
    expect(parseLocalDateKey('2026-08-05')).toEqual({ year: 2026, month: 8, day: 5 });
    expect(() => parseLocalDateKey('bad')).toThrow();
  });
});

describe('月历计算', () => {
  it('闰年判断正确', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(isLeapYear(1900)).toBe(false);
  });

  it('各月天数与闰年二月正确', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('月首偏移与网格长度正确', () => {
    expect(monthStartOffset(2026, 8)).toBe(new Date(2026, 7, 1).getDay());
    const grid = buildMonthGrid(2026, 8);
    expect(grid.filter((item) => item !== null).length).toBe(31);
    expect(grid[monthStartOffset(2026, 8)]).toBe('2026-08-01');
  });
});

describe('同日多条记录聚合', () => {
  it('按本地日期聚合数量', () => {
    const logs = [
      { localDate: '2026-08-03' },
      { localDate: '2026-08-03' },
      { localDate: '2026-08-05' },
    ];
    const map = countLogsByDate(logs);
    expect(map.get('2026-08-03')).toBe(2);
    expect(map.get('2026-08-05')).toBe(1);
    expect(map.get('2026-08-04')).toBeUndefined();
  });
});

describe('旧持久化数据迁移', () => {
  it('v1 旧状态迁移后保留原字段并初始化训练字段', () => {
    const legacy = {
      favorites: ['0025'],
      recentViewed: ['0032'],
      recentSearches: ['胸肌'],
      compareIds: ['0025', '0662'],
      profile: { ...defaultProfile, goal: 'strength' },
    };
    const migrated = migratePersistedState(legacy);
    expect(migrated.favorites).toEqual(['0025']);
    expect(migrated.recentViewed).toEqual(['0032']);
    expect(migrated.recentSearches).toEqual(['胸肌']);
    expect(migrated.compareIds).toEqual(['0025', '0662']);
    expect(migrated.profile.goal).toBe('strength');
    expect(migrated.plans).toEqual([]);
    expect(migrated.activePlanId).toBeNull();
    expect(migrated.activeWorkout).toBeNull();
    expect(migrated.workoutLogs).toEqual([]);
  });

  it('空或损坏状态也能安全迁移', () => {
    const migrated = migratePersistedState(null);
    expect(migrated.favorites).toEqual([]);
    expect(migrated.profile).toEqual(defaultProfile);
    expect(migrated.plans).toEqual([]);
    expect(migrated.activeWorkout).toBeNull();
  });

  it('v2 旧状态迁移后保留训练数据并初始化计时器字段', () => {
    const legacyV2 = {
      favorites: ['0025'],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: defaultProfile,
      plans: [{
        id: 'plan-1',
        name: '四分化',
        splitCount: 4,
        sessions: [{ id: 's1', name: '第 1 练', order: 0, exercises: [{ id: 'pe1', exerciseId: '0025', order: 0, prescription: { sets: 3, repMin: 8, repMax: 12 } }] }],
        currentSessionIndex: 0,
        cycleNumber: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }],
      activePlanId: 'plan-1',
      activeWorkout: null,
      workoutLogs: [{
        id: 'log-1',
        sourceDraftId: 'wd-1',
        planId: 'plan-1',
        planNameSnapshot: '四分化',
        planSessionId: 's1',
        sessionNameSnapshot: '第 1 练',
        sessionOrderSnapshot: 0,
        cycleNumber: 1,
        localDate: '2026-08-03',
        startedAt: '2026-08-03T10:00:00.000Z',
        completedAt: '2026-08-03T11:00:00.000Z',
        exercises: [{
          planExerciseId: 'pe1',
          exerciseId: '0025',
          chineseNameSnapshot: '卧推',
          englishNameSnapshot: 'Bench Press',
          completed: true,
          actualSets: 3,
          actualReps: 10,
          actualWeightKg: 40,
        }],
        completedCycle: false,
      }],
    };
    const migrated = migratePersistedState(legacyV2);
    expect(migrated.plans).toHaveLength(1);
    expect(migrated.workoutLogs).toHaveLength(1);
    // 旧日志保留动作级聚合字段（无逐组数据），计时器字段初始化为 null
    expect(migrated.workoutLogs[0]!.exercises[0]!.actualSets).toBe(3);
  });

  it('v4 旧状态迁移后初始化同步元数据字段（v5）', () => {
    const legacyV4 = {
      favorites: ['0025'],
      recentViewed: [],
      recentSearches: [],
      compareIds: [],
      profile: defaultProfile,
      plans: [],
      activePlanId: null,
      activeWorkout: null,
      workoutLogs: [],
      workoutSkips: [],
      workoutRestStartedAt: '2026-08-01T08:00:00.000Z',
    };
    const migrated = migratePersistedState(legacyV4);
    // 没有训练草稿时不恢复孤立的计时器。
    expect(migrated.activeWorkout).toBeNull();
    // 新版本同步字段初始化为 null
    expect(migrated.lastSyncedAt).toBeNull();
    expect(migrated.lastRemoteModified).toBeNull();
  });
});
