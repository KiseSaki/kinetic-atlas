import { useState } from 'react';
import { confirmPlanAction } from './use-plan-editor-navigation';
import { useExerciseCatalog } from './use-exercise-catalog';
import type { ExerciseCatalog } from '@/services/custom-exercise-service';
import { validatePlanEditor, type PlanEditorInput, type PlanEditorIssue } from '@/services/plan-editor-service';
import type { PlanSession, SplitCount } from '@/types/training';

export function usePlanEditorForm(initial: PlanEditorInput) {
  const catalog = useExerciseCatalog();
  const [baseline, setBaseline] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [splitCount, setSplitCount] = useState(initial.splitCount);
  const [sessions, setSessions] = useState(initial.sessions);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(() => firstSession(initial.sessions));
  const [inputIssue, setInputIssue] = useState<PlanEditorIssue | null>(null);
  const [issue, setIssue] = useState<PlanEditorIssue | null>(null);
  const dirty = !!inputIssue || name !== baseline.name || splitCount !== baseline.splitCount || sessions !== baseline.sessions;

  const showIssue = (next: PlanEditorIssue | null) => {
    setIssue(next);
    if (next?.sessionId) setExpandedSessionId(next.sessionId);
  };

  const changeSplitCount = (count: SplitCount) => {
    if (count === splitCount) return;
    const apply = () => {
      const next = sessions.slice(0, count);
      const originalIds = new Set([...baseline.sessions, ...sessions].map(({ id }) => id));
      const stamp = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      for (let index = next.length; index < count; index += 1) {
        const baseId = `plan-unit-${stamp}-${index}`;
        let id = baseId;
        for (let suffix = 1; originalIds.has(id); suffix += 1) id = `${baseId}-${suffix}`;
        next.push({ id, name: `第 ${index + 1} 练`, order: index, exercises: [] });
      }
      setSplitCount(count);
      setSessions(next);
      setIssue(null);
      if (inputIssue?.sessionId && !next.some(({ id }) => id === inputIssue.sessionId)) setInputIssue(null);
      if (!next.some(({ id }) => id === expandedSessionId)) setExpandedSessionId(firstSession(next));
    };
    const removed = sessions.slice(count);
    if (removed.some((session) => session.exercises.length > 0)) {
      confirmPlanAction('减少训练单元？', `本次编辑将移除末尾 ${removed.length} 个单元及其中的动作。预览保存前仍可放弃本次修改。`, '移除单元', apply, true);
    } else {
      apply();
    }
  };

  const reset = (input: PlanEditorInput) => {
    setBaseline(input);
    setName(input.name);
    setSplitCount(input.splitCount);
    setSessions(input.sessions);
    setExpandedSessionId(firstSession(input.sessions));
    setInputIssue(null);
    setIssue(null);
  };

  const read = () => {
    const input = { name, sessions, splitCount };
    const problem = inputIssue ? describeInputIssue(inputIssue, sessions, catalog) : validatePlanEditor(input, catalog, baseline);
    showIssue(problem);
    return problem ? null : input;
  };

  return { name, setName, splitCount, changeSplitCount, sessions, setSessions, expandedSessionId, setExpandedSessionId, setInputIssue, issue, showIssue, dirty, reset, read };
}

function firstSession(sessions: PlanSession[]) {
  return (sessions.find(({ exercises }) => !exercises.length) ?? sessions[0])?.id ?? null;
}

function describeInputIssue(issue: PlanEditorIssue, sessions: PlanSession[], catalog: ExerciseCatalog): PlanEditorIssue {
  if (issue.sessionIndex === undefined) return issue;
  const session = sessions[issue.sessionIndex];
  const row = issue.exerciseIndex === undefined ? undefined : session?.exercises[issue.exerciseIndex];
  const exercise = row ? catalog.byId.get(row.exerciseId) : undefined;
  const location = [`第 ${issue.sessionIndex + 1} 练`, exercise?.chineseName].filter(Boolean).join(' · ');
  return { ...issue, message: `${location}。${issue.message}。` };
}
