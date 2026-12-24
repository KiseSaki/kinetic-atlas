import { createHash } from 'node:crypto';
import { getExerciseTeaching } from '@/data';
import type { ExerciseEnrichmentPatch, NormalizedExercise } from '@/types/exercise';

const teachingFields = ['coachingCues', 'commonMistakes', 'breathing', 'tempo', 'cautions'] as const;
const relationFields = ['regressions', 'progressions', 'alternatives'] as const;
const fieldNames = [
  'chineseName', 'englishName', 'steps', 'equipment', 'imagePath', 'gifPath', 'attribution', ...teachingFields, ...relationFields,
] as const;
const requiredReviewFields = [
  'chineseName', 'englishName', 'steps', 'equipment', 'imagePath', 'gifPath', 'attribution',
  'coachingCues', 'commonMistakes', 'breathing', 'cautions',
] as const;
const requiredFields = new Set<string>(requiredReviewFields);
type TeachingField = (typeof fieldNames)[number];
type FieldSource = 'original' | 'catalog' | 'rule' | 'generic' | 'specific' | 'mixed' | 'missing';
type RelationField = (typeof relationFields)[number];
type Relations = Partial<Record<RelationField, readonly string[]>>;

interface FieldRecord {
  exerciseId: string;
  field: TeachingField;
}

interface FieldReview extends FieldRecord {
  status: 'confirmed' | 'correction-needed';
  source: { reference: string; locator: string };
  reviewer: string;
  reviewedOn: string;
  valueSha256: string;
}

interface TeachingLedger {
  version: 1;
  drafts: (FieldRecord & { value: unknown; status: 'pending'; origin: string })[];
  reviews: FieldReview[];
}

const reference = {
  raw: 'dataset/data/exercises.json',
  catalog: 'src/data/enrichment/exercise-enrichment.zh-CN.json',
  generic: 'src/data/index.ts',
  rules: 'scripts/chinese-name-translator.mjs',
  inactiveRelations: 'src/data/enrichment/exercise-relations.json',
};

export function teachingValueDigest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

function fieldStatus(exercise: NormalizedExercise, patch: ExerciseEnrichmentPatch | null, ids: ReadonlySet<string>) {
  const teaching = getExerciseTeaching(exercise, patch, ids);
  const fields = new Map<TeachingField, { source: FieldSource; value: unknown }>();
  const create = (field: TeachingField, value: unknown, source: FieldSource) => fields.set(field, { source, value });
  const nameType = teaching.nameSource === 'naming-catalog' ? 'catalog' : teaching.nameSource === 'rule-derived' ? 'rule' : 'original';
  create('chineseName', exercise.chineseName, exercise.chineseName.trim() ? nameType : 'missing');
  for (const [field, value] of Object.entries({
    englishName: exercise.name, equipment: exercise.equipment, imagePath: exercise.imagePath,
    gifPath: exercise.gifPath, attribution: exercise.attribution,
  }) as [TeachingField, string][]) {
    const available = value.trim() && value !== 'unknown' && !(field === 'englishName' && value === `Exercise ${exercise.id}`);
    create(field, value, available ? 'original' : 'missing');
  }
  create('steps', { language: teaching.steps.language, values: teaching.steps.values }, teaching.steps.values.length ? 'original' : 'missing');
  for (const field of teachingFields) {
    const item = teaching[field];
    const items = Array.isArray(item) ? item : item ? [item] : [];
    const variants = new Set(items.map(({ source }) => source));
    const source = variants.size > 1 ? 'mixed' : variants.has('exercise-specific') ? 'specific' : variants.has('generic') ? 'generic' : 'missing';
    create(field, items.map(({ value }) => value), source);
  }
  for (const field of relationFields) {
    const values = field === 'alternatives'
      ? (patch?.alternatives ?? []).filter((id) => id !== exercise.id && ids.has(id))
      : teaching[field];
    create(field, values, values.length ? 'specific' : 'missing');
  }
  return fields;
}

function checkRelations(entries: ReadonlyMap<string, Relations>, knownIds: ReadonlySet<string>) {
  const invalid: { exerciseId: string; field: RelationField; reference: string; reason: 'unknown-id' | 'self' | 'duplicate' }[] = [];
  const graph = new Map<string, Set<string>>();
  for (const [exerciseId, entry] of entries) {
    if (!knownIds.has(exerciseId)) continue;
    for (const field of relationFields) {
      const seen = new Set<string>();
      for (const id of entry[field] ?? []) {
        const reason = id === exerciseId ? 'self' : !knownIds.has(id) ? 'unknown-id' : seen.has(id) ? 'duplicate' : null;
        if (reason) invalid.push({ exerciseId, field, reference: id, reason });
        else if (field !== 'alternatives') {
          // 将退阶关系反向，两个方向都只记录从易到难的边。
          const start = field === 'regressions' ? id : exerciseId;
          const end = field === 'regressions' ? exerciseId : id;
          const edges = graph.get(start) ?? new Set<string>();
          edges.add(end);
          graph.set(start, edges);
        }
        seen.add(id);
      }
    }
  }

  const finished = new Set<string>();
  const open = new Map<string, number>();
  const trail: string[] = [];
  const cycles: string[][] = [];
  function visit(id: string) {
    const index = open.get(id);
    if (index !== undefined) {
      cycles.push([...trail.slice(index), id]);
      return;
    }
    if (finished.has(id)) return;
    open.set(id, trail.length);
    trail.push(id);
    for (const target of [...(graph.get(id) ?? [])].sort()) visit(target);
    trail.pop();
    open.delete(id);
    finished.add(id);
  }
  for (const id of [...graph.keys()].sort()) visit(id);
  return { invalid, cycles };
}

export function buildTeachingQuality({
  exercises, catalog, inactiveRelations, ledger, inspectIds = [],
}: {
  exercises: NormalizedExercise[];
  catalog: ExerciseEnrichmentPatch[];
  inactiveRelations: Record<string, Relations>;
  ledger: TeachingLedger;
  inspectIds?: string[];
}) {
  if (ledger.version !== 1 || !Array.isArray(ledger.drafts) || !Array.isArray(ledger.reviews)) throw new Error('教学复核台账格式无效。');
  const ids = new Set(exercises.map(({ id }) => id));
  const patches = new Map(catalog.map((patch) => [patch.exerciseId, patch]));
  const ordered = [...exercises].sort((left, right) => left.id < right.id ? -1 : left.id === right.id ? 0 : 1);
  const records = new Map(ordered.map((exercise) => [exercise.id, fieldStatus(exercise, patches.get(exercise.id) ?? null, ids)]));
  const reviewStatus = new Map<string, FieldReview['status']>();
  const reviewIssues: { exerciseId: string; field: TeachingField; issue: string }[] = [];
  const keys = ledger.reviews.map(({ exerciseId, field }) => `${exerciseId}/${field}`);
  ledger.reviews.forEach((review, index) => {
    const key = keys[index]!;
    const record = records.get(review.exerciseId)?.get(review.field);
    const evidence = review.reviewer?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(review.reviewedOn)
      && review.source?.reference?.trim() && review.source?.locator?.trim();
    const issue = keys.indexOf(key) !== keys.lastIndexOf(key) ? '重复复核记录'
      : !record || record.source === 'missing' ? '动作或字段无可复核内容'
        : !evidence || (review.status !== 'confirmed' && review.status !== 'correction-needed') ? '缺少可核对的复核记录'
          : teachingValueDigest(record.value) !== review.valueSha256 ? '内容已变化或散列不匹配' : null;
    if (issue) reviewIssues.push({ exerciseId: review.exerciseId, field: review.field, issue });
    else reviewStatus.set(key, review.status);
  });

  const fieldCoverage = fieldNames.map((field) => {
    const coverage: Record<FieldSource, number> = { original: 0, catalog: 0, rule: 0, generic: 0, specific: 0, mixed: 0, missing: 0 };
    const missingIds: string[] = [];
    let confirmed = 0;
    let correctionNeeded = 0;
    for (const [id, fields] of records) {
      const source = fields.get(field)!.source;
      coverage[source] += 1;
      if (source === 'missing') missingIds.push(id);
      const status = reviewStatus.get(`${id}/${field}`);
      if (status === 'confirmed') confirmed += 1;
      if (status === 'correction-needed') correctionNeeded += 1;
    }
    return { field, denominator: exercises.length, coverage, confirmed, correctionNeeded, missingIds };
  });
  const repeated = teachingFields.flatMap((field) => {
    const values = new Map<string, { ids: Set<string>; sources: Set<FieldSource> }>();
    for (const [id, fields] of records) {
      const { value, source } = fields.get(field)!;
      if (source === 'missing') continue;
      const key = JSON.stringify(value, (_field, text: unknown) =>
        typeof text === 'string' ? text.normalize('NFKC').replace(/[\p{P}\s]/gu, '') : text);
      const group = values.get(key) ?? { ids: new Set(), sources: new Set() };
      group.ids.add(id);
      group.sources.add(source);
      values.set(key, group);
    }
    return [...values.values()].filter((group) => group.ids.size > 1).map((group) => ({
      field, sources: [...group.sources].sort(), count: group.ids.size, exerciseIds: [...group.ids],
    }));
  });
  const inactiveIndex = new Map(Object.entries(inactiveRelations));
  const inactiveDifferences = [...inactiveIndex].flatMap(([id, entry]) => relationFields.flatMap((field) => {
    const active = patches.get(id)?.[field] ?? [];
    const inactive = entry[field] ?? [];
    return active.length === inactive.length && active.every((item, index) => item === inactive[index])
      ? [] : [{ exerciseId: id, field, active, inactive }];
  }));
  const referencesBySource: Record<FieldSource, string[]> = {
    original: [reference.raw], catalog: [reference.catalog], rule: [reference.rules], generic: [reference.generic],
    specific: [reference.catalog], mixed: [reference.catalog, reference.generic], missing: [],
  };

  return {
    version: 1,
    denominator: exercises.length,
    sourceFiles: reference,
    legacyConfidenceLabels: Object.fromEntries(['curated', 'rule-derived', 'unverified'].map((confidence) =>
      [confidence, exercises.filter((exercise) => exercise.confidence === confidence).length])),
    inactiveCatalogIds: [...patches.keys()].filter((id) => !ids.has(id)).sort(),
    activeRelations: checkRelations(patches, ids),
    inactiveRelations: { records: inactiveIndex.size, differences: inactiveDifferences, ...checkRelations(inactiveIndex, ids) },
    fieldCoverage,
    repeatedFields: repeated,
    inspection: inspectIds.map((exerciseId) => ({
      exerciseId,
      fields: [...(records.get(exerciseId) ?? [])].map(([field, { source, value }]) => ({
        field, source, references: referencesBySource[source], value,
        valueSha256: source === 'missing' ? null : teachingValueDigest(value),
        review: reviewStatus.get(`${exerciseId}/${field}`) ?? (source === 'rule' ? 'pending' : 'unreviewed'),
      })),
    })),
    review: {
      confirmedFields: [...reviewStatus.values()].filter((status) => status === 'confirmed').length,
      exercisesWithConfirmedField: [...records.keys()].filter((id) =>
        fieldNames.some((field) => reviewStatus.get(`${id}/${field}`) === 'confirmed')).length,
      fullyConfirmedExercises: [...records].filter(([id, fields]) => fieldNames.every((field) =>
        (!requiredFields.has(field) && fields.get(field)?.source === 'missing') || reviewStatus.get(`${id}/${field}`) === 'confirmed')).length,
      requiredReviewFields,
      drafts: ledger.drafts.map(({ exerciseId, field, origin }) => ({ exerciseId, field, origin, status: 'pending' })),
      issues: reviewIssues,
    },
  };
}
