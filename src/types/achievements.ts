/** 成就系统领域类型。成就不设排名、不设惩罚，仅作正向激励。 */

export type AchievementId =
  | 'first-workout'
  | 'workouts-10'
  | 'workouts-100'
  | 'cycles-1'
  | 'cycles-5'
  | 'cycles-20'
  | 'streak-7'
  | 'streak-30'
  | 'exercises-100'
  | 'volume-10k';

export interface AchievementDef {
  id: AchievementId;
  name: string;
  description: string;
  emoji: string;
}

/** 已解锁成就：保存解锁时间，供“我的 → 成就”网格展示。 */
export interface UnlockedAchievement {
  id: AchievementId;
  unlockedAt: string;
}

/** 全部成就定义；解锁条件在 achievement-service 中由历史数据重算。 */
export const ACHIEVEMENT_DEFS: AchievementDef[] = [
  { id: 'first-workout', name: '第一次打卡', description: '完成你的第一次训练', emoji: '🌱' },
  { id: 'workouts-10', name: '十次打卡', description: '累计完成 10 次训练', emoji: '🏃' },
  { id: 'workouts-100', name: '百次打卡', description: '累计完成 100 次训练', emoji: '💪' },
  { id: 'cycles-1', name: '第一个周期', description: '末练打卡后回到首练 1 次', emoji: '🔁' },
  { id: 'cycles-5', name: '五个周期', description: '末练打卡后回到首练 5 次', emoji: '🔄' },
  { id: 'cycles-20', name: '二十个周期', description: '末练打卡后回到首练 20 次', emoji: '🏆' },
  { id: 'streak-7', name: '连续一周', description: '连续 7 天都有训练', emoji: '📅' },
  { id: 'streak-30', name: '连续一月', description: '连续 30 天都有训练', emoji: '🔥' },
  { id: 'exercises-100', name: '百变动作', description: '尝试过 100 个不同动作', emoji: '🎯' },
  { id: 'volume-10k', name: '万公斤容量', description: '累计训练容量达到 10,000 公斤', emoji: '⚖️' },
];
