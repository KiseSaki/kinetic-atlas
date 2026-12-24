export type WorkoutNumberField = 'weightKg' | 'reps' | 'durationSeconds';

const digits = '零一二三四五六七八九';

/** 训练短句的阿拉伯数字和中文整数。单位、可否为零及取值范围由各自场景判定。 */
export function parseTrainingIntegerText(text: string) {
  if (/^[0-9]+$/.test(text)) return Number(text);
  const normalized = text.replaceAll('两', '二').replaceAll('〇', '零');
  const parts = /^(?:([一二三四五六七八九])百)?(?:(?:([一二三四五六七八九]?)十)|零)?([一二三四五六七八九]?)$/.exec(normalized);
  if (!parts || (parts[1] && parts[3] && !/[十零]/.test(normalized)) || normalized.endsWith('零')) return NaN;
  const hundreds = digits.indexOf(parts[1] ?? '');
  const tens = parts[2] === undefined ? 0 : digits.indexOf(parts[2] || '一');
  return hundreds * 100 + tens * 10 + digits.indexOf(parts[3] ?? '');
}

export type WorkoutNumberInputResult =
  | { kind: 'value'; value: number }
  | { kind: 'empty' }
  | { kind: 'invalid'; reason: string };

/** 只解析可保存的值。控件保留编辑中的原文，并仅在可保存时更新草稿。 */
export function parseWorkoutNumberInput(raw: string, field: WorkoutNumberField): WorkoutNumberInputResult {
  const input = raw.trim()
    .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/，/g, ',');
  if (!input) return { kind: 'empty' };

  if (field === 'weightKg') {
    // 逗号同时能解释为千位分隔时，要求用句点明确小数位置。
    if (/^[1-9][0-9]{0,2},[0-9]{3}$/.test(input)) {
      return { kind: 'invalid', reason: '小数请使用小数点，重量无需千位分隔。' };
    }
    const decimal = input.replace(',', '.');
    if (!/^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(decimal)) {
      return { kind: 'invalid', reason: '重量须为非负整数或小数。' };
    }
    const value = Number(decimal);
    if (!Number.isFinite(value) || (value === 0 && /[1-9]/.test(decimal))) {
      return { kind: 'invalid', reason: '重量超出可保存的数值范围。' };
    }
    return { kind: 'value', value };
  }

  const label = field === 'reps' ? '次数' : '时长';
  const value = Number(input);
  if (!/^[0-9]+$/.test(input) || value === 0) {
    return { kind: 'invalid', reason: `${label}须为正整数${field === 'durationSeconds' ? '秒' : ''}。` };
  }
  if (!Number.isSafeInteger(value)) {
    return { kind: 'invalid', reason: `${label}超出可精确保存的数值范围。` };
  }
  return { kind: 'value', value };
}
