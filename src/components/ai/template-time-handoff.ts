import type { createTemplatePreview, getTemplateCandidates, TemplateGoal } from '@/services/template-service';
import { trainingAdjustmentSlotId } from '@/services/training-adjustment-service';

interface TemplateTimeHandoff {
  templateId: string;
  templateGoal: TemplateGoal;
  preferredChoices: Readonly<Record<string, string>>;
  lockedChoices: Readonly<Record<string, string>>;
}

// 路由只传模板标识与临时令牌，用户的本次选项留在内存。
const pending = new Map<string, TemplateTimeHandoff>();

export function stageTemplateTimeHandoff(
  candidates: ReturnType<typeof getTemplateCandidates>, preview: ReturnType<typeof createTemplatePreview>, templateGoal: TemplateGoal,
): string {
  const preferredChoices: Record<string, string> = {};
  const lockedChoices: Record<string, string> = {};
  // 位置以原模板为准，缺项不能挤占后一个动作的槽位。
  for (const { index, sessionIndex, slotIndex } of candidates.slots) {
    const key = trainingAdjustmentSlotId(sessionIndex, slotIndex);
    const selected = preview.selection[index];
    const locked = preview.locks[index];
    if (selected) preferredChoices[key] = selected;
    if (locked) lockedChoices[key] = locked;
  }
  const token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  pending.set(token, { templateId: candidates.template.id, templateGoal, preferredChoices, lockedChoices });
  return token;
}

export function readTemplateTimeHandoff(token: string, templateId: string | undefined) {
  const handoff = pending.get(token);
  return handoff?.templateId === templateId ? handoff : undefined;
}

export function discardTemplateTimeHandoff(token: string) {
  pending.delete(token);
}
