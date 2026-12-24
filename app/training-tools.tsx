import { useRouter } from 'expo-router';
import { Calculator } from 'lucide-react-native';
import { StyleSheet, Text } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { SimpleMenuRow } from '@/components/shared/SimpleMenuRow';
import { SurfaceGroup } from '@/components/shared/SurfaceGroup';
import { WorkoutCombinationLibrary } from '@/components/training/WorkoutCombinationLibrary';
import { WorkoutEntryDialog } from '@/components/training/WorkoutEntryDialog';
import { WorkoutTargetMemoryManager } from '@/components/training/WorkoutTargetMemoryManager';
import { WorkoutTrialPanel } from '@/components/training/WorkoutTrialPanel';
import { useWorkoutEntry } from '@/hooks/use-workout-entry';
import { useAppearance } from '@/theme/appearance-context';
import { appearanceTokens } from '@/theme/tokens';

const { spacing, typography } = appearanceTokens;

export default function TrainingToolsScreen() {
  const router = useRouter();
  const { theme: { colors } } = useAppearance();
  const { beginWorkout, begin, closeDialog, dialog, startError } = useWorkoutEntry();

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title="训练工具" onBack={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/training')}
        style={styles.header} />
      <WorkoutEntryDialog state={dialog} error={startError} onClose={closeDialog} onBegin={begin} />
      <SurfaceGroup>
        <SimpleMenuRow icon={Calculator} label="杠铃配重计算器" onPress={() => router.push('/tools/barbell-plates')} />
        <WorkoutCombinationLibrary onStarted={() => router.navigate('/workout/active')} onResume={beginWorkout} />
      </SurfaceGroup>
      {startError && !dialog && <Text accessibilityRole="alert" accessibilityLiveRegion="polite"
        style={[typography.supporting, { color: colors.danger }]}>{startError}</Text>}
      <SurfaceGroup style={styles.memory}>
        <WorkoutTargetMemoryManager />
        <WorkoutTrialPanel compact />
      </SurfaceGroup>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
  memory: { paddingHorizontal: spacing.lg, gap: spacing.xs, paddingBottom: spacing.xs },
});
