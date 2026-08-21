/**
 * 将全量动作数据拆分为 7 个批次文件供大模型精校。
 *
 * 用法: node scripts/split-batches.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rawPath = path.join(root, 'dataset', 'data', 'exercises.json');
const normPath = path.join(root, 'src', 'data', 'normalized', 'exercises.normalized.json');
const outputDir = path.join(root, '.batches');

// 确保输出目录存在
if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

const raw = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
const norm = JSON.parse(fs.readFileSync(normPath, 'utf8'));
const normById = new Map(norm.map((item) => [String(item.id), item]));

// 抽取精简字段
const extractedExercises = raw.map((item) => {
  const normItem = normById.get(String(item.id));
  return {
    id: item.id,
    name: item.name,
    equipment: item.equipment,
    target: item.target,
    secondary_muscles: item.secondary_muscles ?? [],
    instruction_steps: item.instruction_steps?.en ?? [],
    currentChineseName: normItem?.chineseName ?? '',
  };
});

// 分为 7 个批次，每批约 190 条 (190 * 6 + 184 = 1324)
const TOTAL_BATCHES = 7;
const BATCH_SIZE = Math.ceil(extractedExercises.length / TOTAL_BATCHES);

let totalCount = 0;
const results = [];

for (let i = 0; i < TOTAL_BATCHES; i++) {
  const start = i * BATCH_SIZE;
  const end = Math.min(start + BATCH_SIZE, extractedExercises.length);
  const batchData = extractedExercises.slice(start, end);
  const fileName = `batch_${i + 1}.json`;
  const filePath = path.join(outputDir, fileName);

  fs.writeFileSync(filePath, JSON.stringify(batchData, null, 2), 'utf8');

  totalCount += batchData.length;
  results.push({
    batch: i + 1,
    filePath,
    relativeFilePath: path.relative(root, filePath),
    count: batchData.length,
  });
}

console.log('=== 批次拆分结果 ===');
results.forEach((r) => {
  console.log(`[Batch ${r.batch}] 文件路径: ${r.relativeFilePath} | 动作数量: ${r.count}`);
});
console.log('======================');
console.log(`总批次数: ${results.length}`);
console.log(`总动作数: ${totalCount} (预期 1324: ${totalCount === 1324 ? '✔ 严格一致' : '❌ 不一致'})`);
