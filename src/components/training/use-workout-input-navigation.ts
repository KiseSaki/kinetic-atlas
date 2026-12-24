import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Platform, type TextInput } from 'react-native';
import type { WorkoutNumberField } from '@/services/workout-number-input';
import type { WorkoutDraftExercise } from '@/types/training';
import { workoutInputFields } from './workout-set-input';

export function workoutInputKey(setId: string, field: WorkoutNumberField) {
  return `${setId}/${field}`;
}

/** 左右分开时只挂载当前侧，与普通组共用两格。 */
export function workoutEditableInputs(exercises: readonly WorkoutDraftExercise[]) {
  return exercises.flatMap(({ exerciseInstanceId, sets, finish }) => finish === 'skipped' ? [] : sets.flatMap((set) =>
    set.confirmedAt !== undefined ? [] : workoutInputFields[set.type === 'timed' ? 'timed' : 'repetitions']
      .map((field) => ({ exerciseInstanceId, setId: set.id, key: workoutInputKey(set.id, field) }))));
}

export function useWorkoutInputNavigation(
  exercises: readonly WorkoutDraftExercise[] | undefined, reveal?: (exerciseInstanceId: string, setId: string) => void,
) {
  const inputs = useRef(new Map<string, TextInput>());
  const pending = useRef<string | null>(null);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const fields = useMemo(() => workoutEditableInputs(exercises ?? []), [exercises]);
  const register = useCallback((key: string, node: TextInput | null) => {
    if (node) inputs.current.set(key, node);
    else {
      inputs.current.delete(key);
      setActiveKey((current) => current === key ? null : current);
    }
  }, []);
  const input = useCallback((key: string) => inputs.current.get(key), []);
  const activate = (key: string) => {
    const target = fields.find((item) => item.key === key);
    if (!target) return;
    pending.current = null;
    setActiveKey(key);
    reveal?.(target.exerciseInstanceId, target.setId);
  };
  const focus = (key: string) => {
    const target = fields.find((item) => item.key === key);
    if (!target) return;
    const node = input(key);
    if (node) {
      if (node.isFocused()) reveal?.(target.exerciseInstanceId, target.setId);
      else node.focus();
    } else if (reveal) {
      // 跨行时先让页面切换查看位置，新编辑器挂载后才能聚焦。
      pending.current = key;
      reveal(target.exerciseInstanceId, target.setId);
    }
  };
  useLayoutEffect(() => {
    const key = pending.current;
    if (!key) return;
    pending.current = null;
    if (fields.some((item) => item.key === key)) input(key)?.focus();
  });
  const nextKey = (key: string, backwards = false) => {
    const index = fields.findIndex((item) => item.key === key);
    return index === -1 ? undefined : fields[index + (backwards ? -1 : 1)]?.key;
  };
  const dismiss = (key: string) => {
    pending.current = null;
    inputs.current.get(key)?.blur();
    Keyboard.dismiss();
    setActiveKey((current) => current === key ? null : current);
  };
  return { activeKey, activate, register, focus, input, nextKey, dismiss };
}

export type WorkoutInputNavigation = ReturnType<typeof useWorkoutInputNavigation>;

/** Web 的 TextInput 通过 onKeyPress 传递键盘事件，首尾保留浏览器默认 Tab 退出路径。 */
export function workoutInputTab(
  navigation: Pick<WorkoutInputNavigation, 'nextKey' | 'focus'>, key: string,
  event: { nativeEvent: { key: string; shiftKey?: boolean }; preventDefault: () => void },
) {
  if (Platform.OS !== 'web' || event.nativeEvent.key !== 'Tab') return;
  const next = navigation.nextKey(key, event.nativeEvent.shiftKey);
  if (!next) return;
  event.preventDefault();
  navigation.focus(next);
}
