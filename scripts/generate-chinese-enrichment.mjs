import path from 'node:path';
import { translateChineseName } from './chinese-name-translator.mjs';
import { defaultCatalog, defaultDataset, pathsFromArgs, readJson, uniqueById, writeJson } from './dataset-files.mjs';

const inputs = pathsFromArgs({ 'dataset-dir': defaultDataset, enrichment: defaultCatalog, output: '' });
const raw = uniqueById(readJson(path.join(inputs['dataset-dir'], 'data', 'exercises.json')), 'id', '原始动作');
const existing = uniqueById(readJson(inputs.enrichment), 'exerciseId', '中文名称与教学目录');

// 仓库旧脚本明确记录的名称修正。这里只保留名称选择，不据此推断人工复核。
const overrides = new Map([
  ['0543', '壶铃单臂推举'],
  ['1417', '健身球单腿对角踢腿弯举'],
]);

const addedIds = [];
for (const [id, exercise] of raw) {
  if (existing.has(id)) continue;
  const override = overrides.get(id);
  const chineseName = override ?? translateChineseName({ name: exercise.name, equipment: exercise.equipment }).chineseName;
  existing.set(id, {
    exerciseId: id,
    chineseName,
    confidence: override ? 'unverified' : 'rule-derived',
    nameOrigin: override ? 'legacy-override' : 'rule-derived',
  });
  addedIds.push(id);
}

// 上游删除不等于删除本地修订。非活动条目仍保留，导入仅生成上游现存动作。
const inactiveIds = [...existing.keys()].filter((id) => !raw.has(id)).sort();
const destination = inputs.output || inputs.enrichment;
if (addedIds.length || path.resolve(destination) !== path.resolve(inputs.enrichment)) {
  const entries = [...existing.entries()].sort(([left], [right]) => left < right ? -1 : left === right ? 0 : 1);
  writeJson(destination, entries.map(([, entry]) => entry));
}
console.log(JSON.stringify({
  sourceCount: raw.size, catalogCount: existing.size, addedIds: addedIds.sort(), inactiveIds,
}, null, 2));
