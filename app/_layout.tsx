import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { setBackgroundColorAsync } from 'expo-system-ui';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, AppState, Appearance, StyleSheet, View, type AppStateStatus } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AchievementToast } from '@/components/AchievementToast';
import { StatePanel } from '@/components/StatePanel';
import { PlanReminderListener } from '@/components/training/PlanReminderListener';
import { WorkoutSaveNotice } from '@/components/training/WorkoutSaveNotice';
import { useAutomaticPersonalMedia } from '@/hooks/use-personal-media';
import { playWorkoutRestFeedback, reconcileWorkoutRestNotification, supportsWorkoutRestFeedback, supportsWorkoutRestNotifications } from '@/services/notification-service';
import { isPersonalMediaBuild } from '@/services/personal-media';
import { createWorkoutRestFeedback, workoutRestNotification, workoutRestReminderPreference } from '@/services/workout-rest-reminders';
import { USER_STATE_STORAGE_KEY } from '@/stores/user-persistence';
import { useUserStore } from '@/stores/user-store';
import { observeWorkoutTargetRules } from '@/stores/workout-target-rules';
import { resolveTheme } from '@/theme/appearance';
import { AppearanceContext } from '@/theme/appearance-context';
import { createAppearancePreference } from '@/theme/appearance-preference';

const appearancePreference = createAppearancePreference(AsyncStorage);
const restFeedback = createWorkoutRestFeedback(AsyncStorage, playWorkoutRestFeedback);

function subscribeToSystemScheme(notify: () => void) {
  const subscription = Appearance.addChangeListener(notify);
  return () => subscription.remove();
}

const getSystemScheme = () => Appearance.getColorScheme();
const getServerSystemScheme = () => null;

function subscribeToHydration(notify: () => void) {
  const unsubscribeStart = useUserStore.persist.onHydrate(notify);
  const unsubscribeFinish = useUserStore.persist.onFinishHydration(notify);
  return () => {
    unsubscribeStart();
    unsubscribeFinish();
  };
}

function PersonalMediaListener({ ready }: { ready: boolean }) {
  useAutomaticPersonalMedia(ready);
  return null;
}

/** 根部观察休息段，离开训练页及冷启动后仍与系统通知对齐。 */
function WorkoutRestReminderListener({ ready, failed }: { ready: boolean; failed: boolean }) {
  const enabled = useSyncExternalStore(
    workoutRestReminderPreference.subscribe, workoutRestReminderPreference.getSnapshot, workoutRestReminderPreference.getServerSnapshot,
  );
  const draftId = useUserStore((state) => state.activeWorkout?.id);
  const paused = useUserStore((state) => !!state.activeWorkout?.pausedAt);
  const rest = useUserStore((state) => state.pendingWorkoutSave || state.activeWorkout?.pausedAt ? undefined : state.activeWorkout?.rest);
  const notification = useMemo(() => ready && draftId && rest ? workoutRestNotification(draftId, rest) : null,
    [ready, draftId, rest]);

  useEffect(() => {
    if (supportsWorkoutRestNotifications()) void workoutRestReminderPreference.restore();
  }, []);

  useEffect(() => {
    if (!ready && !failed) return;
    if (!supportsWorkoutRestNotifications() && !supportsWorkoutRestFeedback()) return;
    const syncNotification = () => {
      if (failed || paused || enabled !== null) void reconcileWorkoutRestNotification(enabled ? notification : null);
    };
    const refresh = (appState: AppStateStatus | null) => {
      restFeedback.update(notification, appState === 'active');
    };
    const subscription = AppState.addEventListener('change', (appState) => {
      refresh(appState);
      if (appState === 'active') syncNotification();
    });
    refresh(AppState.currentState);
    syncNotification();
    return () => {
      subscription.remove();
      restFeedback.stop();
    };
  }, [enabled, failed, notification, paused, ready]);

  return null;
}

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  const isHydrated = useSyncExternalStore(subscribeToHydration, useUserStore.persist.hasHydrated, () => false);
  const hydrationStarted = useRef(false);
  const persistenceError = useUserStore((state) => state.persistenceError);
  const browserStorageConflict = useUserStore((state) => state.browserStorageConflict);
  const onboardingCompleted = useUserStore((state) => state.onboardingCompleted);
  const segments = useSegments();
  const router = useRouter();
  const navigationKey = useRootNavigationState()?.key;
  const systemScheme = useSyncExternalStore(subscribeToSystemScheme, getSystemScheme, getServerSystemScheme);
  const preference = useSyncExternalStore(
    appearancePreference.subscribe, appearancePreference.getSnapshot, appearancePreference.getServerSnapshot,
  );
  const theme = resolveTheme(preference.mode ?? 'system', systemScheme);
  const appearance = useMemo(() => ({
    ...preference,
    theme,
    setMode: appearancePreference.setMode,
  }), [preference, theme]);
  const canNavigate = isHydrated && !persistenceError && preference.mode !== null;
  const onActiveWorkout = segments[0] === 'workout' && segments[1] === 'active';
  const backgroundColor = theme.colors.page;
  const navigationTheme = useMemo(() => {
    const base = theme.scheme === 'light' ? DefaultTheme : DarkTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: backgroundColor,
        card: backgroundColor,
        text: theme.colors.textPrimary,
        border: theme.colors.divider,
        primary: theme.colors.actionPrimary,
        notification: theme.colors.danger,
      },
    };
  }, [backgroundColor, theme]);

  // 预渲染只显示等待状态，由客户端读取设备内的数据。
  useEffect(() => {
    const { persist } = useUserStore;
    void appearancePreference.restore(persist.getOptions().name);
    if (!persist.hasHydrated() && !hydrationStarted.current) {
      hydrationStarted.current = true;
      void persist.rehydrate();
    }
  }, []);

  useEffect(observeWorkoutTargetRules, []);

  useEffect(() => {
    if (!isHydrated || persistenceError) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopMonitoring: (() => void) | undefined;
    const refresh = (state: AppStateStatus | null) => {
      if (timer) clearTimeout(timer);
      if (state === 'background' || state === 'inactive' || (typeof document !== 'undefined' && document.hidden)) {
        stopMonitoring?.();
        stopMonitoring = undefined;
        return;
      }
      const store = useUserStore.getState();
      stopMonitoring ??= store.monitorDailyBackupWrites();
      void store.checkDailyBackup();
      const now = new Date();
      const nextDay = new Date(now);
      nextDay.setHours(24, 0, 0, 0);
      timer = setTimeout(() => refresh(AppState.currentState), Math.max(1, nextDay.getTime() - now.getTime()));
    };
    const visibility = () => refresh(AppState.currentState);
    const subscription = AppState.addEventListener('change', refresh);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
    refresh(AppState.currentState);
    return () => {
      if (timer) clearTimeout(timer);
      stopMonitoring?.();
      subscription.remove();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
    };
  }, [isHydrated, persistenceError]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const checkSharedStorage = (event: StorageEvent) => {
      if (event.key === USER_STATE_STORAGE_KEY || event.key === null) useUserStore.getState().checkBrowserDataFreshness();
    };
    window.addEventListener('storage', checkSharedStorage);
    return () => window.removeEventListener('storage', checkSharedStorage);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.style.backgroundColor = backgroundColor;
      document.documentElement.style.colorScheme = theme.scheme;
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', backgroundColor);
    }
    void setBackgroundColorAsync(backgroundColor).catch(() => {
      console.warn('无法更新系统窗口背景');
    });
  }, [backgroundColor, theme.scheme]);

  // 未完成引导时重定向到引导页
  useEffect(() => {
    if (!canNavigate || !navigationKey) return;
    const currentRoute = segments[0] as string;
    const onOnboardingScreen = currentRoute === 'onboarding';
    if (!useUserStore.getState().onboardingCompleted && !onOnboardingScreen) {
      router.replace('/onboarding');
    }
  }, [canNavigate, navigationKey, onboardingCompleted, segments, router]);

  return (
    <GestureHandlerRootView style={[styles.root, { backgroundColor }]}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AppearanceContext.Provider value={appearance}>
            <ThemeProvider value={navigationTheme}>
              <StatusBar style={theme.scheme === 'light' ? 'dark' : 'light'} />
              <WorkoutRestReminderListener ready={isHydrated && !persistenceError} failed={persistenceError !== null} />
              <PlanReminderListener ready={isHydrated && !persistenceError} />
              {isPersonalMediaBuild ? <PersonalMediaListener ready={isHydrated && !persistenceError} /> : null}
              {persistenceError ? (
                <View style={styles.restore}>
                  <StatePanel kind="error" title={browserStorageConflict ? '训练数据已在另一标签页更新' : '无法恢复训练数据'}
                    message={persistenceError} actionLabel="重新读取" onAction={() => { void useUserStore.persist.rehydrate(); }} />
                </View>
              ) : !canNavigate ? (
                <View style={styles.restore}>
                  <ActivityIndicator accessibilityLabel={isHydrated ? '正在读取外观设置' : '正在读取训练数据'} color={theme.colors.actionPrimary} />
                </View>
              ) : (
                <>
                  <WorkoutSaveNotice onWorkoutPage={onActiveWorkout} />
                  <Stack
                    screenOptions={{
                      contentStyle: { backgroundColor },
                      headerStyle: { backgroundColor },
                      headerTintColor: theme.colors.textPrimary,
                      headerShadowVisible: false,
                      headerBackTitle: '返回',
                    }}
                  >
                    <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                    <Stack.Screen name="onboarding" options={{ headerShown: false }} />
                    <Stack.Screen name="exercise/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="exercise/custom/index" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="exercise/custom/edit" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="exercise/history/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="muscle/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="compare" options={{ headerShown: false, presentation: 'modal', contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="favorites" options={{ headerShown: false }} />
                    <Stack.Screen name="body-data" options={{ headerShown: false }} />
                    <Stack.Screen name="templates" options={{ headerShown: false }} />
                    <Stack.Screen name="templates/preview" options={{ headerShown: false }} />
                    <Stack.Screen name="personalization" options={{ headerShown: false }} />
                    <Stack.Screen name="plans/index" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="plans/create" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="plans/import" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="plans/ai-generate" options={{ headerShown: false }} />
                    <Stack.Screen name="plans/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="workout/active" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="workout/questions" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="workout/log/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="workout/summary/index" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="workout/summary/[id]" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="progress/index" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="training-tools" options={{ headerShown: false }} />
                    <Stack.Screen name="tools/barbell-plates" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="calendar" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/index" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/license" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/offline-media" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="settings/ai" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/backup" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/sync" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/sync-conflict" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/achievements" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/reminders" options={{ headerShown: false }} />
                    <Stack.Screen name="settings/health-safety" options={{ headerShown: false, contentStyle: { backgroundColor: appearance.theme.colors.page } }} />
                    <Stack.Screen name="ai/chat" options={{ headerShown: false }} />
                    <Stack.Screen name="ai/analysis" options={{ headerShown: false }} />
                    <Stack.Screen name="+not-found" options={{ headerShown: false }} />
                  </Stack>
                  <AchievementToast />
                </>
              )}
            </ThemeProvider>
          </AppearanceContext.Provider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  restore: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 20 },
});
