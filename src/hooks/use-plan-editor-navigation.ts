import { useNavigation } from 'expo-router';
import { useFocusEffect, usePreventRemove } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';

const leaveTitle = '放弃未保存的修改？';
const leaveMessage = '离开后，本次填写的内容会丢失。';

function browserHistoryEntry() {
  return {
    url: window.location.href,
    state: window.history.state as { id?: string } | null,
    entry: window.navigation?.currentEntry,
  };
}

export function confirmPlanAction(title: string, message: string, label: string, onConfirm: () => void, destructive = false) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    if (window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: '取消', style: 'cancel' },
    { text: label, style: destructive ? 'destructive' : 'default', onPress: onConfirm },
  ], { cancelable: true });
}

export function usePlanEditorNavigation(dirty: boolean, saving = false) {
  const navigation = useNavigation();
  const [canLeave, setCanLeave] = useState(false);
  const committedAction = useRef<(() => void) | null>(null);
  const approvedBrowserNavigation = useRef(false);
  const approvedRouteNavigation = useRef(false);
  const blocked = !canLeave && (dirty || saving);

  usePreventRemove(blocked, ({ data }) => {
    if (saving) return;
    if (approvedBrowserNavigation.current) {
      navigation.dispatch(data.action);
      return;
    }
    confirmPlanAction(leaveTitle, leaveMessage, '放弃修改', () => {
      approvedRouteNavigation.current = true;
      navigation.dispatch(data.action);
    }, true);
  });

  useFocusEffect(useCallback(() => {
    if (!blocked || Platform.OS !== 'web' || typeof window === 'undefined') return;
    let editor = browserHistoryEntry();
    let restoring = false;
    const onNavigate = (event: NavigateEvent) => {
      if (!restoring && event.navigationType === 'traverse') editor = browserHistoryEntry();
    };

    const onPopState = (event: PopStateEvent) => {
      const destination = browserHistoryEntry();
      const sameEntry = editor.entry && destination.entry
        ? editor.entry.key === destination.entry.key
        : editor.url === destination.url && editor.state?.id === destination.state?.id;
      if (sameEntry) {
        if (restoring) {
          restoring = false;
          event.stopImmediatePropagation();
        }
        return;
      }
      if (approvedRouteNavigation.current) {
        approvedRouteNavigation.current = false;
        return;
      }
      if (!saving && window.confirm(`${leaveTitle}\n\n${leaveMessage}`)) {
        approvedBrowserNavigation.current = true;
        window.setTimeout(() => { approvedBrowserNavigation.current = false; }, 0);
        return;
      }

      event.stopImmediatePropagation();
      const from = editor.entry?.index ?? -1;
      const to = destination.entry?.index ?? -1;
      if (from >= 0 && to >= 0 && from !== to) {
        restoring = true;
        window.history.go(from - to);
      } else {
        window.history.pushState(editor.state, '', editor.url);
      }
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onHistoryPop = (event: Event) => {
      if (event instanceof CustomEvent && event.detail instanceof PopStateEvent) onPopState(event.detail);
    };
    window.addEventListener('kinetic:history-pop', onHistoryPop);
    window.navigation?.addEventListener('navigate', onNavigate);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('kinetic:history-pop', onHistoryPop);
      approvedRouteNavigation.current = false;
      window.navigation?.removeEventListener('navigate', onNavigate);
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [blocked, saving]));

  // 成功保存后先解除路由拦截，再执行跳转。
  useEffect(() => {
    if (!canLeave) return;
    const action = committedAction.current;
    committedAction.current = null;
    action?.();
  }, [canLeave]);

  return (onSaved: () => void) => {
    committedAction.current = onSaved;
    setCanLeave(true);
  };
}
