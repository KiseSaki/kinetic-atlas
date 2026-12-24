import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';

export default function NotFoundScreen() {
  const router = useRouter();

  return (
    <Screen layout="standard" contentStyle={styles.content}>
      <StatePanel title="找不到这个页面"
        actionLabel="回到首页" onAction={() => router.replace('/')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { justifyContent: 'center' },
});
