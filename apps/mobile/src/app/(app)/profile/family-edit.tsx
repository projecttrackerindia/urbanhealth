import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '@/lib/links';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api';
import { qk, usePatients } from '@/api/hooks';
import type { PatientInput } from '@/api/types';
import { Screen, TitleHeader } from '@/components/Screen';
import { SkeletonList, errorMessage } from '@/components/states';
import { Card } from '@/components/ui';
import { PatientForm } from '@/features/forms/PatientForm';
import { t } from '@/strings';

export default function FamilyEdit() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const patients = usePatients();
  const qc = useQueryClient();
  const existing = id ? patients.data?.find((p) => p.id === id) : undefined;
  const save = useMutation({
    mutationFn: (v: PatientInput) => (id ? api.patients.update(id, v) : api.patients.create(v)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.patients }); qc.invalidateQueries({ queryKey: ['reports'] }); goBack('/profile/family'); },
  });
  return (
    <Screen header={<TitleHeader title={id ? t.profile.editMember : t.profile.addMember} fallback="/profile/family" />}>
      {id && patients.isPending ? <SkeletonList count={1} /> : (
        <Card elevated>
          <PatientForm initial={existing} onSubmit={(v) => save.mutate(existing?.relation === 'self' ? { ...v, relation: 'self' } : v)} submitting={save.isPending} error={save.isError ? errorMessage(save.error) : null} />
        </Card>
      )}
    </Screen>
  );
}
