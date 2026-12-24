import { useCallback } from 'react';
import { Platform } from 'react-native';

export function useWebInert(inactive: boolean) {
  return useCallback((node: unknown) => {
    if (Platform.OS === 'web' && node instanceof HTMLElement) node.inert = inactive;
  }, [inactive]);
}
