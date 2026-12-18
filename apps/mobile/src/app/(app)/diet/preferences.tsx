import { useDietPrefs } from '@/api/hooks';
import { Screen, TitleHeader } from '@/components/Screen';
import { SkeletonList } from '@/components/states';
import { DietPreferencesForm } from '@/features/diet/DietPreferencesForm';

export default function DietPreferences() {
  const q = useDietPrefs();
  if (q.isPending) return <Screen header={<TitleHeader title="Diet preferences" gradient="greenHeader" fallback="/diet" />}><SkeletonList count={2} /></Screen>;
  return <DietPreferencesForm initial={q.data} />;
}
