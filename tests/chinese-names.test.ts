import { describe, expect, it } from 'vitest';
import rawExercises from '@/../dataset/data/exercises.json';
import audit from '@/data/normalized/dataset-audit.json';
import { enrichmentPatches, exercises } from '@/data';
import { inferChineseName, normalize } from '../scripts/chinese-name-translator.mjs';

const rawById = new Map(rawExercises.map((exercise) => [String(exercise.id), exercise]));
const zhById = new Map(exercises.map((exercise) => [exercise.id, exercise.chineseName]));

describe('中文动作名称专项审计与清洗', () => {
  it('ID 与英文名数量不减少，且每个原始动作都有中文名', () => {
    expect(exercises).toHaveLength(rawExercises.length);
    for (const raw of rawExercises) {
      const id = String(raw.id);
      expect(zhById.get(id)).toBeTruthy();
    }
  });

  it('策展（curated）名称不被 fallback 覆盖：enrichment 与 normalized 完全一致', () => {
    for (const patch of enrichmentPatches) {
      expect(zhById.get(patch.exerciseId)).toBe(patch.chineseName);
    }
    // 全部 1324 条均已策展，fallback 仅用于未来新增动作
    expect(audit.curatedCount).toBe(rawExercises.length);
    expect(audit.derivedCount).toBe(0);
  });

  it('关键动作得到准确且可区分的中文名（不被过度泛化）', () => {
    const cases: [string, string][] = [
      ['hyght dumbbell fly', 'Hyght 式哑铃飞鸟'],
      ['dumbbell rotation reverse fly', '哑铃旋转反向飞鸟'],
      ['dumbbell reverse fly', '哑铃反向飞鸟'],
      ['dumbbell rear fly', '哑铃后束飞鸟'],
      ['archer push up', '弓箭手俯卧撑'],
      ['air bike', '空中单车'],
      ['45° side bend', '45 度体侧屈'],
      ['dumbbell hammer curl', '哑铃锤式弯举'],
      ['dumbbell goblet squat', '哑铃高脚杯深蹲'],
      ['dumbbell arnold press', '哑铃阿诺德推举'],
      ['dumbbell rear lateral raise', '哑铃后束侧平举'],
      ['cable standing cross-over high reverse fly', '拉力器站姿交叉反向高位飞鸟'],
    ];
    for (const [name, expected] of cases) {
      const raw = rawExercises.find((exercise) => exercise.name.toLowerCase() === name);
      expect(raw, `未找到动作：${name}`).toBeTruthy();
      expect(zhById.get(String(raw!.id)), `动作「${name}」`).toBe(expected);
    }
  });

  it('区分限定词不会丢失（reverse/rear/incline/seated/single arm/alternating 等）', () => {
    // 同一动作族内，限定词不同则中文名必须不同
    expect(zhById.get(rawById.get('0383')!.id)).not.toBe(zhById.get(rawById.get('0378')!.id)); // reverse fly vs rear fly
    expect(zhById.get(rawById.get('0386')!.id)).not.toBe(zhById.get(rawById.get('0383')!.id)); // rotation reverse fly vs reverse fly
    expect(zhById.get(rawById.get('0314')!.id)).not.toBe(zhById.get(rawById.get('0301')!.id)); // incline vs decline bench press
    expect(zhById.get(rawById.get('0334')!.id)).not.toBe(zhById.get(rawById.get('0323')!.id)); // lateral raise vs incline one arm lateral raise
  });

  it('过度泛化名称已被消除（不再出现整类动作共用同一模糊中文名）', () => {
    // 这些英文名此前都被错误归并，现在应各自区分
    const rotationReverseFly = zhById.get(rawById.get('0386')!.id);
    const reverseFly = zhById.get(rawById.get('0383')!.id);
    const rearFly = zhById.get(rawById.get('0378')!.id);
    const plainFly = zhById.get(rawById.get('0308')!.id); // dumbbell fly
    expect(new Set([rotationReverseFly, reverseFly, rearFly, plainFly]).size).toBe(4);
  });

  it('翻译器 fallback 与 normalize 行为稳定（供未来新增动作使用）', () => {
    expect(normalize('45° side bend')).toContain('45 degree');
    expect(normalize('Dumbbell Reverse Fly')).toContain('reverse');
    expect(inferChineseName({ name: 'dumbbell reverse fly', equipment: 'dumbbell' })).toBe(
      '哑铃反向飞鸟',
    );
    expect(inferChineseName({ name: 'reverse fly', equipment: 'dumbbell' })).not.toBe('哑铃飞鸟');
  });

  it('审计：重复中文名分组（仅报告，不失败）', () => {
    const byName = new Map<string, string[]>();
    for (const exercise of exercises) {
      const list = byName.get(exercise.chineseName) ?? [];
      list.push(exercise.name);
      byName.set(exercise.chineseName, list);
    }
    const dupGroups = [...byName.entries()]
      .filter(([, names]) => names.length > 1)
      .sort((a, b) => b[1].length - a[1].length);
    // 仅打印审计结果，不设失败阈值：同义词/机位/版本重复共享中文名是预期行为
    console.log(
      `[审计] 唯一中文名 ${byName.size} 个，重复分组 ${dupGroups.length} 个（前 10：${dupGroups
        .slice(0, 10)
        .map(([zh, names]) => `${zh}(${names.length})`)
        .join('、')}）`,
    );
    expect(byName.size).toBeGreaterThan(1200); // 绝大多数动作名应保持唯一
  });
});
