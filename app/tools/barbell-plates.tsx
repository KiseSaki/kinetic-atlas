import { useRouter } from 'expo-router';
import { useRef } from 'react';
import { StyleSheet, View, type ScrollView } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { BarbellPlateCalculator } from '@/components/training/BarbellPlateCalculator';
import { useWorkoutKeyboardInset } from '@/components/training/use-workout-position';
import { appearanceTokens } from '@/theme/tokens';

const { spacing } = appearanceTokens;

export default function BarbellPlatesScreen() {
  const router = useRouter();
  const scrollRef = useRef<ScrollView>(null);
  const formY = useRef(0);
  const keyboardInset = useWorkoutKeyboardInset();
  return (
    <Screen scroll layout="standard" scrollRef={scrollRef} style={{ marginBottom: keyboardInset }} contentStyle={styles.content}
      scrollProps={{ automaticallyAdjustKeyboardInsets: true, keyboardDismissMode: 'on-drag', keyboardShouldPersistTaps: 'handled' }}
    >
      <PageHeader title="杠铃配重计算器" onBack={() => router.canGoBack() ? router.back() : router.replace('/training-tools')} style={styles.header} />
      <View onLayout={(event) => { formY.current = event.nativeEvent.layout.y; }}>
        <BarbellPlateCalculator onResultLayout={(y) => scrollRef.current?.scrollTo({ y: formY.current + y, animated: false })} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
});
