import path from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { defaultCatalog, defaultDataset, pathsFromArgs, projectRoot, readJson, uniqueById, writeJson } from './dataset-files.mjs';

const inputs = pathsFromArgs({
  normalized: path.join(projectRoot, 'src/data/normalized/exercises.normalized.json'),
  enrichment: defaultCatalog,
  review: path.join(projectRoot, 'src/data/enrichment/teaching-review.json'),
  'dataset-dir': '',
  'output-dir': path.join(projectRoot, '.expo/teaching-audit'),
  inspect: '',
});
const exercises = readJson(inputs.normalized);
const catalog = readJson(inputs.enrichment);
uniqueById(exercises, 'id', '标准化动作');
const catalogById = uniqueById(catalog, 'exerciseId', '中文名称与教学目录');

// 复用已安装的 Vitest/Vite 转译和生产模块，在进程内加载，不监听端口。
const require = createRequire(import.meta.url);
const loadFromVitest = createRequire(require.resolve('vitest/package.json'));
const { createServer } = await import(pathToFileURL(loadFromVitest.resolve('vite')).href);
const vite = await createServer({
  root: projectRoot, configFile: false, appType: 'custom', logLevel: 'error',
  resolve: { alias: { '@': path.join(projectRoot, 'src') } },
  server: { middlewareMode: true, watch: null, hmr: false, ws: false },
  cacheDir: path.join(inputs['output-dir'], '.vite'),
});
try {
  const { buildTeachingQuality } = await vite.ssrLoadModule('/scripts/teaching-quality.ts');
  const { buildTeachingPriority } = await vite.ssrLoadModule('/scripts/teaching-priority.ts');
  const report = buildTeachingQuality({
    exercises, catalog,
    inactiveRelations: readJson(path.join(projectRoot, 'src/data/enrichment/exercise-relations.json')),
    ledger: readJson(inputs.review), inspectIds: inputs.inspect.split(',').map((id) => id.trim()).filter(Boolean),
  });
  const priority = buildTeachingPriority(exercises);
  writeJson(path.join(inputs['output-dir'], 'teaching-quality.json'), report);
  writeJson(path.join(inputs['output-dir'], 'teaching-priority.json'), priority);
  const dataset = inputs['dataset-dir'] || defaultDataset;
  const originalFile = path.join(dataset, 'data/exercises.json');
  const packsDir = path.join(projectRoot, 'src/data/enrichment/teaching-packs');
  let packAudit = { status: 'original-data-unavailable' };
  if (inputs['dataset-dir'] || existsSync(originalFile)) {
    const { auditTeachingPacks } = await vite.ssrLoadModule('/scripts/teaching-pack-audit.ts');
    const packs = readdirSync(packsDir).filter((file) => /^b34[a-e]\.json$/.test(file)).sort().map((file) => ({
      name: path.basename(file, '.json').replace(/^b/, 'B'),
      data: readJson(path.join(packsDir, file)),
    }));
    const audit = auditTeachingPacks({
      packs,
      priority: readJson(path.join(projectRoot, 'docs/v2/teaching-priority.json')).entries,
      raw: uniqueById(readJson(originalFile), 'id', '原始动作'),
      catalog: catalogById,
      conflicts: readJson(path.join(projectRoot, 'src/data/enrichment/exercise-source-conflicts.json')),
      mediaExists: (file) => existsSync(path.join(dataset, file)),
    });
    writeJson(path.join(inputs['output-dir'], 'teaching-packs.json'), {
      ...audit,
      exercisesWithConfirmedField: report.review.exercisesWithConfirmedField,
      fullyConfirmedExercises: report.review.fullyConfirmedExercises,
    });
    if (audit.issues.length > 0) process.exitCode = 1;
    packAudit = { status: 'audited', processedActions: audit.processedActions, issues: audit.issues };
  }
  console.log(JSON.stringify({
    denominator: report.denominator,
    confirmedFields: report.review.confirmedFields,
    exercisesWithConfirmedField: report.review.exercisesWithConfirmedField,
    fullyConfirmedExercises: report.review.fullyConfirmedExercises,
    priorityCount: priority.entries.length,
    templateSlots: priority.slotCount,
    reachableTemplateSlots: priority.reachableSlots,
    uncoveredTemplateSlots: priority.uncoveredReachableSlots,
    packAudit,
    output: path.resolve(inputs['output-dir']),
  }, null, 2));
} finally {
  await vite.close();
}
