// The booking being built: doctor/diet (provider + slot) or lab (tests + slot + address).
import { create } from 'zustand';
import type { BookingMode, BookingType } from '@uh/shared';
import type { LabTest, PayMode, ProviderSummary } from '@/api/types';

export type Draft = {
  type: BookingType;
  mode: BookingMode;
  provider?: Pick<ProviderSummary, 'id' | 'name' | 'kind' | 'specialties' | 'hospital' | 'clinicFeePaise' | 'videoFeePaise' | 'qualification'>;
  labTests?: LabTest[];
  startsAt?: string;
  patientId?: string;
  addressId?: string;
  payMode: PayMode;
  notes?: string;
};

type DraftState = { draft: Draft | null; set: (d: Draft) => void; patch: (p: Partial<Draft>) => void; clear: () => void };
export const useDraft = create<DraftState>((set) => ({
  draft: null,
  set: (draft) => set({ draft }),
  patch: (p) => set((s) => (s.draft ? { draft: { ...s.draft, ...p } } : s)),
  clear: () => set({ draft: null }),
}));
