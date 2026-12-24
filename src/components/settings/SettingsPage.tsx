import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { PageHeader } from '@/components/PageHeader';
import { Screen } from '@/components/Screen';

export function SettingsPage({ title, description, children, onBack }: {
  title: string;
  description?: string;
  children: ReactNode;
  onBack?: () => void;
}) {
  const router = useRouter();
  return (
    <Screen scroll layout="standard">
      <PageHeader title={title} description={description} style={styles.heading}
        onBack={onBack ?? (() => router.canGoBack() ? router.back() : router.replace('/profile'))} />
      {children}
    </Screen>
  );
}

const styles = StyleSheet.create({
  heading: { marginBottom: 0 },
});
