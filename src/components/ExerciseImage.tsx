import { Image } from 'expo-image';
import { Dumbbell } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { resolveImageUrl } from '@/services/media-resolver';
import { colors, spacing, typography } from '@/theme/tokens';
import type { NormalizedExercise } from '@/types/exercise';

interface ExerciseImageProps {
  exercise: NormalizedExercise;
  style?: StyleProp<ImageStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  sourceOverride?: string | undefined;
  showFailureText?: boolean;
  contentFit?: 'cover' | 'contain';
  fallbackIconSize?: number;
}

export function ExerciseImage({ exercise, style, containerStyle, sourceOverride, showFailureText = false, contentFit = 'cover', fallbackIconSize = 28 }: ExerciseImageProps) {
  const [failed, setFailed] = useState(false);
  const source = sourceOverride || resolveImageUrl(exercise);

  return (
    <View style={[styles.container, containerStyle]}>
      {failed ? (
        <View style={[styles.fallback, showFailureText && { minHeight: 80 }]}>
          <Dumbbell color={colors.textDim} size={fallbackIconSize} />
          {showFailureText ? <Text style={styles.fallbackText}>媒体暂不可用</Text> : null}
        </View>
      ) : (
        <Image
          accessibilityLabel={`${exercise.chineseName}动作缩略图`}
          cachePolicy="memory-disk"
          contentFit={contentFit}
          onError={() => setFailed(true)}
          source={{ uri: source }}
          style={[styles.image, style]}
          transition={180}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden', backgroundColor: colors.surfaceMuted },
  image: { width: '100%', height: '100%' },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm },
  fallbackText: { ...typography.label, color: colors.textDim, fontSize: 12 },
});
