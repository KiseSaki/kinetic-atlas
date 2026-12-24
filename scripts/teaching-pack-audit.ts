import type { ExerciseEnrichmentPatch } from '@/types/exercise';

const fields = ['steps', 'coachingCues', 'commonMistakes', 'equipment'] as const;
const relations = ['regressions', 'progressions', 'alternatives'] as const;
const mediaFields = ['image', 'gif_url'];

type ReviewRecord = Record<string, unknown>;
const record = (value: unknown) => (value ?? {}) as ReviewRecord;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const at = (value: unknown, locator: string) => locator.split('.').reduce<unknown>((current, key) => record(current)[key], value);

export function auditTeachingPacks({
  packs, priority, raw, catalog, conflicts, mediaExists,
}: {
  packs: { name: string; data: unknown }[];
  priority: { id: string; pack: string }[];
  raw: ReadonlyMap<string, unknown>;
  catalog: ReadonlyMap<string, ExerciseEnrichmentPatch>;
  conflicts: Readonly<Record<string, unknown>>;
  mediaExists: (file: string) => boolean;
}) {
  const issues: string[] = [];
  const seen = new Set<string>();
  const notices = new Set<string>();
  const detail = packs.map(({ name, data }) => {
    const batch = record(data);
    const entries = list(batch.entries);
    const expected = priority.filter(({ pack }) => pack === name).map(({ id }) => id);
    const ids = entries.map((entry) => record(entry).exerciseId);
    const summary = {
      pack: name, ids, pendingFields: 0, missingByField: { steps: 0, coachingCues: 0, commonMistakes: 0, equipment: 0 },
      relationCandidates: 0, relationsOnHold: 0, publicConflicts: 0,
    };
    if (batch.version !== 1 || batch.pack !== name || batch.status !== 'pending' || !text(batch.origin)) {
      issues.push(`${name} 元数据或待审状态无效。`);
    }
    if (expected.length !== 20 || entries.length !== 20 || expected.some((id, index) => id !== ids[index])) {
      issues.push(`${name} 动作数、ID 或顺序不同于固定清单。`);
    }
    for (const item of entries) {
      const entry = record(item);
      const id = entry.exerciseId;
      if (!text(id)) {
        issues.push(`${name} 有条目缺少动作 ID。`);
        continue;
      }
      const issue = (field: string, message: string) => issues.push(`${name}/${id}/${field} ${message}`);
      if (seen.has(id)) issue('exerciseId', '累计动作重复。');
      seen.add(id);
      const original = raw.get(id);
      const patch = catalog.get(id);
      if (!original || !patch) issue('exerciseId', '原始库或中文目录缺少此动作。');
      function hasEvidenceAt(locator: unknown) {
        if (!text(locator)) return false;
        const [source, field] = locator.split(':');
        if (!field) return false;
        if (source === 'raw') return at(original, field) !== undefined;
        if (source === 'catalog') return at(patch, field) !== undefined;
        const file = at(original, field);
        return source === 'media' && mediaFields.includes(field) && text(file) && mediaExists(file);
      }
      function checkEvidence(field: string, evidence: unknown) {
        const locators = list(evidence);
        if (locators.length === 0) issue(field, '缺少出处。');
        for (const locator of locators) {
          if (!hasEvidenceAt(locator)) issue(field, `找不到出处 ${String(locator)}。`);
        }
      }
      const nameCheck = record(entry.nameCheck);
      const contentCheck = record(entry.contentCheck);
      if (!['consistent', 'needs-review', 'conflict'].includes(String(nameCheck.assessment)) || !text(nameCheck.note)) {
        issue('nameCheck', '缺少名称检查结论。');
      }
      checkEvidence('nameCheck', nameCheck.evidence);
      if (!text(contentCheck.note) || typeof contentCheck.publicConflict !== 'boolean') issue('contentCheck', '缺少内容检查结论。');
      checkEvidence('contentCheck', contentCheck.evidence);

      const notice = conflicts[id];
      if (contentCheck.publicConflict === true) {
        const observed = record(notice);
        const indices = list(observed.stepIndices);
        const media = list(observed.media);
        if (!text(observed.summary) || indices.length === 0 || media.length === 0
          || indices.some((index) => !Number.isInteger(index) || !hasEvidenceAt(`raw:instruction_steps.en.${String(index)}`))
          || media.some((field) => !hasEvidenceAt(`media:${String(field)}`))) issue('contentCheck', '公开冲突缺少原文或媒体定位。');
        notices.add(id);
        summary.publicConflicts += 1;
      } else if (notice) issue('contentCheck', '公开冲突与包内检查不一致。');

      for (const field of fields) {
        const proposal = record(record(entry.fields)[field]);
        if (proposal.status === 'missing') {
          if (!text(proposal.reason)) issue(field, '缺项未注明原因。');
          summary.missingByField[field] += 1;
          continue;
        }
        const values = list(proposal.value);
        const validValues = values.length > 0 && values.every((value) =>
          field === 'commonMistakes'
            ? ['mistake', 'reason', 'correction'].every((part) => text(record(value)[part]))
            : text(value));
        if (proposal.status !== 'pending' || !validValues) issue(field, '需提供完整待审内容或缺项原因。');
        checkEvidence(field, proposal.evidence);
        summary.pendingFields += 1;
      }

      for (const field of relations) {
        const group = record(record(entry.relations)[field]);
        const items = list(group.items);
        const known = patch?.[field] ?? [];
        const found = new Set<string>();
        if (!Array.isArray(group.items) || (items.length === 0 && !text(group.gap))) issue(field, '缺少关系判断或缺项原因。');
        for (const value of items) {
          const relation = record(value);
          const target = relation.id;
          if (!text(target) || target === id || found.has(target)
            || !Number.isInteger(relation.targetStep)
            || !text(at(raw.get(target), `instruction_steps.en.${String(relation.targetStep)}`))) {
            issue(field, `关系目标、自指、重复或原文定位无效 ${String(target)}。`);
            continue;
          }
          found.add(target);
          const origin = known.includes(target) ? 'catalog' : 'new';
          if (relation.origin !== origin || !text(relation.note)) issue(field, `关系 ${target} 缺少实际来源或判断依据。`);
          if (relation.status === 'candidate') summary.relationCandidates += 1;
          else if (relation.status === 'hold') summary.relationsOnHold += 1;
          else issue(field, `关系 ${target} 须为待审候选或暂缓。`);
        }
        if (known.some((target) => !found.has(target))) issue(field, '未核对全部现有关系。');
      }
    }
    return summary;
  });
  for (const id of Object.keys(conflicts)) {
    if (!notices.has(id)) issues.push(`公开冲突 ${id} 没有对应包内记录。`);
  }
  return { version: 1, processedActions: seen.size, packs: detail, issues };
}
