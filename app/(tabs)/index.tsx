import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { HomeTrainingOverview } from '@/components/home/HomeTrainingOverview';
import { Screen } from '@/components/Screen';
import { appearanceTokens } from '@/theme/tokens';

const maxWidth = 680;

export default function HomeScreen() {
  const { width } = useWindowDimensions();
  const { spacing } = appearanceTokens;
  const gutter = width < 344 ? spacing.lg : spacing.page;

  return (
    <Screen scroll>
      <View style={styles.page}>
        <HomeTrainingOverview width={Math.min(width, maxWidth)} gutter={gutter} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth, alignSelf: 'center' },
});
