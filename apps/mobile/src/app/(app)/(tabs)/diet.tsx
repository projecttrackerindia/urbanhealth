import { useDietPlan, useDietPrefs } from '@/api/hooks';
import { GradientHeader, Screen } from '@/components/Screen';
import { ErrorState, SkeletonList } from '@/components/states';
import { DietPlanView } from '@/features/diet/DietPlanView';
import { DietPreferencesForm } from '@/features/diet/DietPreferencesForm';

export default function DietTab() {
  const prefs = useDietPrefs();
  const hasPrefs = !!prefs.data;
  // Fetch the plan in parallel with the preferences (no waterfall); it is only shown once preferences exist.
  const plan = useDietPlan();
  if (prefs.isPending || (hasPrefs && plan.isPending)) return <Screen header={<GradientHeader gradient="greenHeader" />} tabBarSpace><SkeletonList count={3} /></Screen>;
  if (prefs.isError) return <Screen header={<GradientHeader gradient="greenHeader" />} tabBarSpace><ErrorState error={prefs.error} onRetry={() => prefs.refetch()} /></Screen>;
  if (!hasPrefs) return <DietPreferencesForm inTab />;
  if (plan.isError || !plan.data) return <Screen header={<GradientHeader gradient="greenHeader" />} tabBarSpace><ErrorState error={plan.error} onRetry={() => plan.refetch()} /></Screen>;
  return <DietPlanView plan={plan.data} refreshing={plan.isRefetching} onRefresh={() => { prefs.refetch(); plan.refetch(); }} />;
}
