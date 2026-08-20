/**
 * 生成全库中文动作名称的策展 enrichment。
 *
 * 用法：node scripts/generate-chinese-enrichment.mjs
 *
 * 策略（对应中文名称专项审计的 3 层架构）：
 * 1. 第 1 层（策展，source of truth）：把每个动作的最终中文名写入
 *    exercise-enrichment.zh-CN.json。已有 18 条手工丰富条目原样保留，
 *    其余动作由数据驱动的翻译器生成「最小条目」{exerciseId, chineseName, confidence}。
 * 2. 第 2 层（fallback）：import-dataset.mjs 对不在 enrichment 中的动作
 *    回退到 chinese-name-translator.mjs 的 inferChineseName。
 * 3. 第 3 层（rule-derived）：fallback 结果在 normalized 数据中被标记为
 *    rule-derived（见 import-dataset.mjs 的 confidence 字段）。
 *
 * 本脚本可用 OVERRIDES 表对翻译器无法正确处理的动作做人工覆盖。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateChineseName } from './chinese-name-translator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourcePath = path.join(root, 'dataset', 'data', 'exercises.json');
const enrichmentPath = path.join(root, 'src', 'data', 'enrichment', 'exercise-enrichment.zh-CN.json');

// 人工覆盖表：exerciseId -> 最终中文名（用于翻译器无法正确处理的边缘动作）
const OVERRIDES = {
  // 数据源名称有误：步骤实为单臂壶铃肩上推举
  '0543': '壶铃单臂推举',
  // 数据源名称堆叠：健身球单腿腿弯举 + 对角踢腿
  '1417': '健身球单腿对角踢腿弯举',
};

const raw = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const existing = JSON.parse(fs.readFileSync(enrichmentPath, 'utf8'));
const existingById = new Map(existing.map((entry) => [entry.exerciseId, entry]));

const generated = raw.map((exercise) => {
  const id = String(exercise.id);
  // 已有人工丰富条目则原样保留，不做覆盖
  if (existingById.has(id)) return existingById.get(id);

  const chineseName = OVERRIDES[id] ?? translateChineseName({ name: exercise.name, equipment: exercise.equipment }).chineseName;
  return { exerciseId: id, chineseName, confidence: 'curated' };
});

// 按 exerciseId 排序，保证输出稳定
generated.sort((a, b) => a.exerciseId.localeCompare(b.exerciseId));

fs.writeFileSync(enrichmentPath, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
console.log(`已生成 ${generated.length} 条策展名称，输出：${path.relative(root, enrichmentPath)}`);

// 快速自检：重复中文名分组
const byName = new Map();
for (const entry of generated) {
  if (!byName.has(entry.chineseName)) byName.set(entry.chineseName, []);
  byName.get(entry.chineseName).push(entry.exerciseId);
}
const dupGroups = [...byName.entries()].filter(([, ids]) => ids.length > 1);
console.log(`重复中文名分组数：${dupGroups.length}`);
