import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const defaultDataset = path.join(projectRoot, 'dataset');
export const defaultCatalog = path.join(projectRoot, 'src/data/enrichment/exercise-enrichment.zh-CN.json');

export function pathsFromArgs(defaults) {
  const options = Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, { type: 'string', default: value }]));
  return parseArgs({ options }).values;
}

export function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function uniqueById(records, key, label) {
  if (!Array.isArray(records)) throw new Error(`${label}应为数组。`);
  const index = new Map();
  for (const record of records) {
    const value = record?.[key];
    const id = typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
    if (!id.trim()) throw new Error(`${label}包含缺失 ID 的条目。`);
    if (index.has(id)) throw new Error(`${label}包含重复 ID：${id}`);
    index.set(id, record);
  }
  return index;
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}
