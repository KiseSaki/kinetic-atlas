import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { CustomExerciseForm } from '@/components/CustomExerciseForm';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';
import { StatePanel } from '@/components/StatePanel';
import { useExerciseCatalog } from '@/hooks/use-exercise-catalog';
import { usePlanEditorNavigation } from '@/hooks/use-plan-editor-navigation';
import { useUserStore } from '@/stores/user-store';
import { appearanceTokens } from '@/theme/tokens';

const { spacing } = appearanceTokens;

export default function EditCustomExerciseScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  const { customById } = useExerciseCatalog();
  const [initial] = useState(() => id ? customById.get(id) : undefined);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const leaveAfterSave = usePlanEditorNavigation(dirty, saving);
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/exercise/custom');

  return (
    <Screen scroll layout="standard" contentStyle={styles.content}>
      <PageHeader title={id ? '编辑自定义动作' : '新增自定义动作'} onBack={goBack} style={styles.header} />
      {id && !initial ? (
        <StatePanel title="未找到自定义动作" message="可返回自定义动作列表查看现有动作。" actionLabel="返回列表" onAction={goBack} />
      ) : (
        <CustomExerciseForm
          {...(initial ? { initialValue: initial } : {})}
          existingExercises={[...customById.values()]}
          onDirtyChange={setDirty}
          onCancel={goBack}
          onSubmit={async (input) => {
            setSaving(true);
            try {
              const store = useUserStore.getState();
              const result = await (initial ? store.updateCustomExercise(initial, input) : store.createCustomExercise(input));
              if (result.status === 'blocked') return result;
              leaveAfterSave(() => {
                if (initial && router.canGoBack()) router.back();
                else router.replace({ pathname: '/exercise/[id]', params: { id: result.exercise.id } });
              });
              return result;
            } finally {
              setSaving(false);
            }
          }}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.lg },
  header: { marginBottom: 0 },
});
