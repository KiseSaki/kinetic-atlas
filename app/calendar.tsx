import { useLocalSearchParams, useRouter } from 'expo-router';
import { TrainingCalendar } from '@/components/training/TrainingCalendar';

export default function CalendarRoute() {
  const router = useRouter();
  const { date } = useLocalSearchParams<{ date?: string | string[] }>();
  return <TrainingCalendar date={date} onBack={() => router.canGoBack() ? router.back() : router.replace('/progress')} />;
}
