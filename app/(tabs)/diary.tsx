import { useLocalSearchParams } from 'expo-router';
import { TrainingCalendar } from '@/components/training/TrainingCalendar';

export default function DiaryRoute() {
  const { date } = useLocalSearchParams<{ date?: string | string[] }>();
  return <TrainingCalendar date={date} />;
}
