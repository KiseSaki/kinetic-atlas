import { redactAISecret } from '@/services/ai-secret';
import {
  parseTrainingAdjustmentIntent, TRAINING_INTENT_MAX_LENGTH, trainingAdjustmentIntentOptions, trainingIntentAliases,
  validateTrainingAdjustmentIntent, type TrainingAdjustmentIntent,
} from '@/services/training-adjustment-intent';

export interface AITrainingIntentInput {
  text: string;
  rowCount: number;
  privateTerms: readonly (string | undefined)[];
  isCurrent: () => boolean;
}

export const staleTrainingIntent = '短句、本次条件、场地或当前训练已变化，请重新识别。';

// 仅放行条件词和常用连接词。无法区分人名、地址和自由备注的片段请用户先改写。
const conditionWords = [
  '今天 今日 今晚 这次 本次 现在 临时 这回 目前 刚好 还是 又 刚 只 只有 只用 只要 就 就剩 仅 仅有 剩 剩下 还有 最多 至多 不到 大约 大概 左右 不超过 挤出 腾出 空出 差不多 最好',
  '我 我们 的 地 得 在 是 用 使用 能 可以 不能 没 没有 没了 没带 无 缺少 带了 带 有 有个 不 不用 不要 不想 不太 不确定 不知道 未确认 似乎 可能 也许 看起来 好像',
  '想 希望 希望能 想要 要 也 并 且 和 跟 跟着 或 或者 而 但是 但 不过 可 还 都 全 全部 所有 每 各 个 项 第 这 那 上 下 前 后 最后 前面 后面',
  '时间 分 分钟 钟头 小时 刻钟 刻 半 一 两 二 三 四 五 六 七 八 九 十 百 零 〇 多 点',
  '训练 练 动作 主项 主练 原 本来 原来 组数 组 锁住 锁定 保持 不变 照旧 照常 完整 优先 先 兼顾 均衡 适当 尽可能 尽量 尽量多 覆盖 保留 留 留下 练到 做到 做完 做 完 成 做点 少 减少 减 缩短 压缩 省 略过 跳过',
  '别 把 给 让 帮 请 再 加 加上 加入 增加 去掉 除了 不限 以外 之外 其他 其它 以 为 主 换成 改成 仅限 限于 可用 能用 不可用 用不了 能找到 找不到 已经 被 人 占了 占用 有人 坏了 空着 空的 空闲 空 出来 了 也行 就行 行 吧 啊 呢 着 到 下来 可以的话 的话 如果 这样 就好',
].join(' ').split(' ');

function privacyKey(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

type IntentOptions = ReturnType<typeof trainingAdjustmentIntentOptions>;

function isConditionPhrase(text: string, options: IntentOptions): boolean {
  const words = [...conditionWords, ...Object.keys(trainingIntentAliases),
    ...Object.values(options.equipment), ...Object.values(options.facilities), ...Object.values(options.strategies)]
    .filter(Boolean).sort((a, b) => b.length - a.length);
  let rest = text;
  while (rest) {
    const token = rest.match(/^(?:[，、。！？,.!?；;：:\s]+|\d{1,3}(?!\d))/u)?.[0] ?? words.find((word) => rest.startsWith(word));
    if (!token) return false;
    rest = rest.slice(token.length);
  }
  return true;
}

/** 只构造模型有权阅读的两个字段，不向请求快照复制私有词表。 */
export function trainingIntentData(input: AITrainingIntentInput, key: string) {
  if (!input.isCurrent() || !Number.isSafeInteger(input.rowCount) || input.rowCount < 1) throw new Error(staleTrainingIntent);
  if (input.text.length > TRAINING_INTENT_MAX_LENGTH) {
    throw new Error('短句最多 ' + TRAINING_INTENT_MAX_LENGTH + ' 字，请缩短后再识别。');
  }
  const text = input.text.trim().replace(/\s*[\r\n]+\s*/gu, '，').replace(/\s+/gu, ' ');
  const options = trainingAdjustmentIntentOptions(input.rowCount);
  const normalized = privacyKey(text);
  if (!normalized || redactAISecret(text, key) !== text
    || input.privateTerms.some((term) => term && privacyKey(term) && normalized.includes(privacyKey(term)))
    || !isConditionPhrase(text, options)) {
    throw new Error('短句含私有名称或无法安全发送的内容。请改用第几项、分钟数和器械或设施描述，或在本机手动填写。');
  }
  const blocked = parseTrainingAdjustmentIntent(text, input.rowCount).unresolved.find(({ allowAI }) => !allowAI);
  if (blocked) throw new Error(blocked.reason);
  return { text, options };
}

const timePhrase = /半个?(?:小时|钟头)|[一二两三四1234]刻钟|[零〇一二两三四五六七八九十百\d]+分钟/u;

// 时间只能与原句中唯一可核对的时长一致。完整中文数字沿用本地解析。
function matchesIntentTime(minutes: number | undefined, local: number | undefined, extra: string, rowCount: number) {
  const times = new Set<number | undefined>();
  if (local !== undefined) times.add(local);
  for (const match of extra.matchAll(new RegExp(timePhrase, 'gu'))) {
    const phrase = match[0];
    if (/(?:不|没|无|别)(?:想|要|有|到|满|够|用|练|打算|超过|足)*$/u.test(extra.slice(0, match.index))) return false;
    if (phrase.startsWith('半')) times.add(30);
    else if (phrase.endsWith('刻钟')) {
      const count = parseTrainingAdjustmentIntent(phrase.replace('刻钟', '分钟'), rowCount).intent.minutes;
      times.add(count && count * 15);
    }
    else times.add(parseTrainingAdjustmentIntent(phrase, rowCount).intent.minutes);
  }
  return times.size ? times.size === 1 && minutes !== undefined && times.has(minutes) : minutes === undefined;
}

// 从原句出发逐一核销枚举，避免模型少回一个条件。先取长名称，防止把牧师凳再当作普通训练凳。
function mentionedItems(phrases: readonly string[], options: IntentOptions) {
  const names = [
    ...Object.entries(options.equipment), ...Object.entries(options.facilities),
    ...Object.entries(trainingIntentAliases).map(([name, id]) => [id, name] as const),
  ].sort(([, a], [, b]) => b.length - a.length);
  const mentioned = new Map<string, string>();
  for (const phrase of phrases) {
    let rest = phrase;
    for (const [id, name] of names) {
      if (!rest.includes(name)) continue;
      if (mentioned.has(id) || rest.indexOf(name) !== rest.lastIndexOf(name)) return null;
      mentioned.set(id, phrase);
      rest = rest.replace(name, ' ');
    }
  }
  return mentioned;
}

/** 模型不得覆盖明确条件、替用户选择歧义项，或仅凭序号自行锁定。 */
export function readTrainingIntentReply(raw: string, text: string, rowCount: number): TrainingAdjustmentIntent | null {
  // 枚举和字段名都使用原始 ASCII，拒绝转义拼写及重复键被 JSON.parse 静默覆盖。
  if (raw.length > 4096 || raw.includes('\\')) return null;
  const keys = Array.from(raw.matchAll(/"([^"]*)"\s*:/gu), (match) => match[1]);
  if (new Set(keys).size !== keys.length) return null;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return null; }
  const accepted = validateTrainingAdjustmentIntent(value, rowCount);
  if (!accepted) return null;
  const { intent, unresolved } = parseTrainingAdjustmentIntent(text, rowCount);
  if (unresolved.some(({ allowAI }) => !allowAI)) return null;
  const phrases = unresolved.map(({ phrase }) => phrase);
  const extra = phrases.join('，');
  if (accepted.keepCount !== intent.keepCount || !matchesIntentTime(accepted.minutes, intent.minutes, extra, rowCount)) return null;
  const hints = { priority: /主项/, balanced: /兼顾|均衡|适当减组/, coverage: /覆盖|都练|都留|每项|保留动作|所有动作|全部保留/ };
  const strategies = Object.entries(hints).filter(([, hint]) => hint.test(extra));
  if (strategies.length > 1 || (intent.strategy && strategies.length)
    || accepted.strategy !== (intent.strategy ?? strategies[0]?.[0])) return null;
  if (/锁|原组数|组数不变|(?:不|没|别)(?:要|想|想要)?(?:主项|兼顾|均衡|覆盖|保留)/.test(extra)) return null;
  const locks = intent.lockPositions ?? [];
  if ((accepted.lockPositions?.length ?? 0) !== locks.length || locks.some((position) => !accepted.lockPositions?.includes(position))) return null;
  const mentioned = mentionedItems(phrases, trainingAdjustmentIntentOptions(rowCount));
  if (!mentioned) return null;
  // 有整条短语未找到可核对的条件，保留原文让用户手选。
  const itemPhrases = new Set(mentioned.values());
  if (phrases.some((phrase) => !itemPhrases.has(phrase) && !timePhrase.test(phrase)
    && !strategies.some(([, hint]) => hint.test(phrase)))) return null;
  for (const field of ['equipment', 'facilities'] as const) {
    const local: Record<string, readonly string[]> = { ...intent[field] };
    const result: Record<string, readonly string[]> = { ...accepted[field] };
    for (const [kind, ids] of Object.entries(local)) {
      if (ids.some((id) => !result[kind]?.includes(id))) return null;
    }
    for (const [kind, ids] of Object.entries(result)) {
      for (const id of ids) {
        if (local[kind]?.includes(id)) continue;
        const phrase = mentioned.get(id);
        if (!phrase) return null;
        mentioned.delete(id);
        const absent = /没有|没带|没了|无|缺少|不用|不要|不可用|不能|占用|占了|坏了|用不了|找不到/.test(phrase);
        const expected = field === 'facilities'
          ? /不确定|不知道|未确认/.test(phrase) ? 'unknown' : absent ? 'unavailable' : 'available'
          : absent ? 'remove' : /只|仅/.test(phrase) ? 'only' : 'add';
        if (kind !== expected) return null;
      }
    }
  }
  return mentioned.size ? null : accepted;
}
