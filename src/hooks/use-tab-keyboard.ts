import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

export function useTabKeyboard() {
  const [visible, setVisible] = useState(() => Platform.OS !== 'web' && Keyboard.isVisible());

  useEffect(() => {
    if (Platform.OS !== 'web') {
      const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
      const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
      return () => { show.remove(); hide.remove(); };
    }

    const viewport = window.visualViewport;
    const touchPointer = window.matchMedia('(pointer: coarse)');
    let frame = 0;
    function check() {
      const field = document.activeElement;
      const editing = field instanceof HTMLElement
        && (field.isContentEditable || field instanceof HTMLTextAreaElement
          || (field instanceof HTMLInputElement && /^(text|search|email|tel|url|password|number)$/.test(field.type)));
      const resized = viewport && viewport.scale === 1 && window.innerHeight - viewport.height > 100;
      setVisible(Boolean(editing && (touchPointer.matches || resized)));
    }
    function scheduleCheck() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    }
    document.addEventListener('focusin', scheduleCheck);
    document.addEventListener('focusout', scheduleCheck);
    viewport?.addEventListener('resize', scheduleCheck);
    scheduleCheck();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('focusin', scheduleCheck);
      document.removeEventListener('focusout', scheduleCheck);
      viewport?.removeEventListener('resize', scheduleCheck);
    };
  }, []);

  return visible;
}
