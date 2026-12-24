import { Image } from 'expo-image';
import { Dumbbell } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { isCustomExerciseItem } from '@/services/custom-exercise-service';
import { resolveImageUrl } from '@/services/media-resolver';
import { useScreenTheme } from '@/theme/appearance-context';
import { appearanceTokens, spacing } from '@/theme/tokens';
import type { CatalogExercise } from '@/types/exercise';

interface ExerciseImageProps {
  exercise: CatalogExercise;
  style?: StyleProp<ImageStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  fallbackContainerStyle?: StyleProp<ViewStyle>;
  sourceOverride?: string | undefined;
  showFailureText?: boolean;
  contentFit?: 'cover' | 'contain';
  fallbackIconSize?: number;
  onLoad?: () => void;
  onFailure?: () => void;
}

export function ExerciseImage({
  exercise, style, containerStyle, sourceOverride, showFailureText = false, contentFit = 'cover',
  fallbackIconSize = 28, fallbackContainerStyle, onLoad, onFailure,
}: ExerciseImageProps) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const { colors } = useScreenTheme();
  const custom = isCustomExerciseItem(exercise);
  const source = custom ? null : sourceOverride || resolveImageUrl(exercise);
  const unavailable = source === null || failedSource === source;

  return (
    <View style={[styles.container, { backgroundColor: colors.surfaceInset }, containerStyle, unavailable && fallbackContainerStyle]}>
      {unavailable ? (
        <View style={[styles.fallback, showFailureText && !custom && { minHeight: 80 }]}>
          <Dumbbell color={colors.textTertiary} size={fallbackIconSize} />
          {showFailureText && !custom ? <Text style={[appearanceTokens.typography.label, { color: colors.textTertiary }]}>媒体暂不可用</Text> : null}
        </View>
      ) : (
        <Image
          accessibilityLabel={`${exercise.chineseName}动作缩略图`}
          cachePolicy="memory"
          contentFit={contentFit}
          onError={() => {
            setFailedSource(source);
            onFailure?.();
          }}
          {...(onLoad ? { onLoad } : {})}
          recyclingKey={source}
          source={{ uri: source }}
          style={[styles.image, style]}
          transition={180}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  fallback: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.sm },
});
