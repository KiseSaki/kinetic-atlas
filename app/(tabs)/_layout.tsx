import { Tabs } from 'expo-router';
import { ClipboardCheck, Dumbbell, Home, ScanLine, UserRound } from 'lucide-react-native';
import { Platform } from 'react-native';
import { colors, typography } from '@/theme/tokens';

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.signal,
        tabBarInactiveTintColor: colors.textDim,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: Platform.OS === 'web' ? 72 : 82,
          paddingTop: 8,
          paddingBottom: Platform.OS === 'web' ? 10 : 18,
        },
        tabBarLabelStyle: { ...typography.label, fontSize: 10 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '首页', tabBarIcon: ({ color, size }) => <Home color={color} size={size} /> }} />
      <Tabs.Screen name="library" options={{ title: '动作库', tabBarIcon: ({ color, size }) => <Dumbbell color={color} size={size} /> }} />
      <Tabs.Screen name="muscles" options={{ title: '肌群', tabBarIcon: ({ color, size }) => <ScanLine color={color} size={size} /> }} />
      <Tabs.Screen name="training" options={{ title: '训练', tabBarIcon: ({ color, size }) => <ClipboardCheck color={color} size={size} /> }} />
      <Tabs.Screen name="profile" options={{ title: '我的', tabBarIcon: ({ color, size }) => <UserRound color={color} size={size} /> }} />
    </Tabs>
  );
}
