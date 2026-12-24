/** 清理用户粘贴和模型回显的凭据。调用方只保留脱敏文本。 */
export function redactAISecret(text: string, apiKey: string): string {
  const exact = apiKey.trim();
  const sanitized = exact ? text.replaceAll(exact, '［凭据已隐藏］') : text;
  return sanitized.replace(/\bsk-[a-zA-Z0-9_-]{16,}\b/gu, '［凭据已隐藏］');
}
