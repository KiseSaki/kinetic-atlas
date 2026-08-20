/**
 * chinese-name-translator.mjs 的类型声明（供 vitest 的 .ts 测试导入）。
 * 实现见同目录 chinese-name-translator.mjs（纯 ESM，不参与 tsc 编译）。
 */

export interface ChineseNameTranslatorInput {
  name?: string;
  equipment?: string;
}

export function translateChineseName(exercise: ChineseNameTranslatorInput): { chineseName: string };

export function inferChineseName(exercise: ChineseNameTranslatorInput): string;

export function normalize(name: string): string;
