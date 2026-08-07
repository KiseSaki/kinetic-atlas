import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AchievementToast } from '@/components/AchievementToast';
import { colors } from '@/theme/tokens';

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1 } } }));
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
              <Stack.Screen name="exercise/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="muscle/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="compare" options={{ headerShown: false, presentation: 'modal' }} />
              <Stack.Screen name="personalization" options={{ headerShown: false }} />
              <Stack.Screen name="plans/index" options={{ headerShown: false }} />
              <Stack.Screen name="plans/create" options={{ headerShown: false }} />
              <Stack.Screen name="plans/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="workout/active" options={{ headerShown: false }} />
              <Stack.Screen name="workout/log/[id]" options={{ headerShown: false }} />
              <Stack.Screen name="calendar" options={{ headerShown: false }} />
              <Stack.Screen name="settings/license" options={{ headerShown: false }} />
              <Stack.Screen name="settings/backup" options={{ headerShown: false }} />
              <Stack.Screen name="settings/sync" options={{ headerShown: false }} />
              <Stack.Screen name="settings/sync-conflict" options={{ headerShown: false }} />
              <Stack.Screen name="settings/achievements" options={{ headerShown: false }} />
              <Stack.Screen name="settings/reminders" options={{ headerShown: false }} />
            </Stack>
            <AchievementToast />
          </View>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1, backgroundColor: colors.ink } });
