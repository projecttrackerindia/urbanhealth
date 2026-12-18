import { router } from 'expo-router';
import { Screen, TitleHeader } from '@/components/Screen';
import { EmptyState } from '@/components/states';

export default function NotFound() {
  return (
    <Screen header={<TitleHeader title="Not found" />}>
      <EmptyState icon="search" title="This page doesn't exist" body="The link may be old or mistyped." action="Go home" onAction={() => router.replace('/')} />
    </Screen>
  );
}
