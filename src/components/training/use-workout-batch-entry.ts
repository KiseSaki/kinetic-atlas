import { useNavigation } from 'expo-router';
import { useCallback, useRef, useState, type RefObject } from 'react';
import { Keyboard, type View } from 'react-native';
import {
  workoutBatchEntryIssue, type WorkoutBatchEntryPreview, type WorkoutBatchEntryUndo,
} from '@/services/workout-batch-entry-service';
import { useUserStore } from '@/stores/user-store';
import type { WorkoutDraft, WorkoutDraftExercise } from '@/types/training';

export interface BatchInput {
  issue: () => string | undefined;
  refresh: () => void;
}

interface Receipt {
  draft: WorkoutDraft;
  ids: string[];
  undo: WorkoutBatchEntryUndo;
}

/** 批录与撤销只属于此动作卡，不随训练存储，也不按同名动作复用。 */
export function useWorkoutBatchEntry(draft: WorkoutDraft | undefined, exercise: WorkoutDraftExercise,
  currentId: string | undefined, viewedId: string | undefined, trigger: RefObject<View | null>) {
  const navigation = useNavigation();
  const inputs = useRef(new Map<string, BatchInput>());
  const [source, setSource] = useState<WorkoutDraft>();
  const [last, setLast] = useState<Receipt>();
  const [undoError, setUndoError] = useState('');
  const receipt = last?.draft === draft ? last : undefined;
  const register = useCallback((id: string, input: BatchInput | null) => {
    if (input) inputs.current.set(id, input);
    else inputs.current.delete(id);
  }, []);
  const check = (ids: readonly string[]) => {
    for (const id of ids) {
      const issue = inputs.current.get(id)?.issue();
      if (issue) return issue;
    }
  };
  const open = () => {
    const store = useUserStore.getState();
    if (!draft || !currentId || draft !== store.activeWorkout) return '训练已变化，请返回当前组。';
    if (store.pendingWorkoutTrial || store.pendingWorkoutBatchEntry) return '正在保存输入，请稍后再试。';
    const issue = workoutBatchEntryIssue(draft, exercise.exerciseInstanceId)
      ?? check(viewedId && viewedId !== currentId ? [viewedId, currentId] : [currentId]);
    if (issue) return issue;
    Keyboard.dismiss();
    setSource(draft);
  };
  const backToMenu = () => requestAnimationFrame(() => {
    if (navigation.isFocused()) trigger.current?.focus();
  });
  const close = () => {
    setSource(undefined);
    backToMenu();
  };
  const saved = (preview: WorkoutBatchEntryPreview, undo: WorkoutBatchEntryUndo) => {
    const current = useUserStore.getState().activeWorkout;
    setSource(undefined);
    if (!current || current.id !== preview.draftId) return;
    const ids = preview.rows.map((row) => row.setId);
    ids.forEach((id) => inputs.current.get(id)?.refresh());
    setUndoError('');
    setLast({ draft: current, ids, undo });
    backToMenu();
  };
  const undo = async () => {
    const store = useUserStore.getState();
    if (!receipt || receipt.draft !== store.activeWorkout || store.pendingWorkoutBatchEntry || store.pendingWorkoutTrial) return;
    const result = await store.undoWorkoutBatchEntry(receipt.undo);
    if (result.status === 'blocked') { setUndoError(result.message); return; }
    receipt.ids.forEach((id) => inputs.current.get(id)?.refresh());
    setLast(undefined);
    backToMenu();
  };
  return { source, open, check, close, saved, receipt, undo, undoError, register, invalidate: () => setLast(undefined) };
}
