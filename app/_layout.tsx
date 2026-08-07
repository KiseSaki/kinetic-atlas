import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AchievementToast } from '@/components/AchievementToast';
import { useUserStore } from '@/stores/user-store';
import { colors } from '@/theme/tokens';

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
  const [isHydrated, setIsHydrated] = useState(useUserStore.persist.hasHydrated());
  const onboardingCompleted = useUserStore((state) => state.onboardingCompleted);
  const segments = useSegments();
  const router = useRouter();

  // 监听持久化hydration完成
  useEffect(() => {
    const unsub = useUserStore.persist.onFinishHydration(() => setIsHydrated(true));
    return unsub;
  }, []);

  // 未完成引导时重定向到引导页
  useEffect(() => {
    if (!isHydrated) return;
    const currentRoute = segments[0] as string;
    const onOnboardingScreen = currentRoute === 'onboarding';
    if (!onboardingCompleted && !onOnboardingScreen) {
      router.replace('/onboarding');
    }
  }, [isHydrated, onboardingCompleted, segments, router]);

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <View style={styles.root}>
            <StatusBar style="light" />
            <Stack
              screenOptions={{
                contentStyle: { backgroundColor: colors.ink },
                headerStyle: { backgroundColor: colors.ink },
                headerTintColor: colors.text,
                headerShadowVisible: false,
                headerBackTitle: '返回',
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="onboarding" options={{ headerShown: false }} />
              <Stack.Screen name="exercise/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="muscle/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="compare" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="favorites" options={{ headerShown: false }} />
              <Stack.Screen name="body-data" options={{ headerShown: false }} />
              <Stack.Screen name="templates" options={{ headerShown: false }} />
              <Stack.Screen name="personalization" options={{ headerShown: false }} />
              <Stack.Screen name="plans/index" options={{ headerShown: false }} />
              <Stack.Screen name="plans/create" options={{ headerShown: false }} />
              <Stack.Screen name="plans/ai-generate" options={{ headerShown: false }} />
              <Stack.Screen name="plans/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="workout/active" options={{ headerShown: false }} />
              <Stack.Screen name="workout/log/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="calendar" options={{ headerShown: false }} />
              <Stack.Screen name="settings/license" options={{ headerShown: false }} />
              <Stack.Screen name="settings/ai" options={{ headerShown: false }} />
              <Stack.Screen name="settings/backup" options={{ headerShown: false }} />
              <Stack.Screen name="settings/sync" options={{ headerShown: false }} />
              <Stack.Screen name="settings/sync-conflict" options={{ headerShown: false }} />
              <Stack.Screen name="settings/achievements" options={{ headerShown: false }} />
              <Stack.Screen name="settings/reminders" options={{ headerShown: false }} />
              <Stack.Screen name="settings/health-safety" options={{ headerShown: false }} />
              <Stack.Screen name="ai/chat" options={{ headerShown: false }} />
              <Stack.Screen name="ai/analysis" options={{ headerShown: false }} />
            </Stack>
            <AchievementToast />
          </View>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.ink } });
