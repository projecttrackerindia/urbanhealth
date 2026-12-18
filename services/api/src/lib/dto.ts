import type { Booking, User, Patient, Provider, Hospital, LabTest } from '@prisma/client';
import { STATUS_LABEL, nextStatuses, type BookingStatus, type Role } from '@uh/shared';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function userDTO(u: User) {
  return {
    id: u.id, phone: u.phone, email: u.email, name: u.name, role: u.role, hospitalId: u.hospitalId, gender: u.gender,
    dob: u.dob ? u.dob.toISOString().slice(0, 10) : null, city: u.city, profileComplete: u.profileComplete,
  };
}

type BookingWith = Booking & {
  patient?: Pick<Patient, 'id' | 'name' | 'relation'> | null;
  provider?: Pick<Provider, 'id' | 'name' | 'kind' | 'qualification' | 'photoUrl'> | null;
  hospital?: Pick<Hospital, 'id' | 'name' | 'area' | 'city'> | null;
};

export function bookingDTO(b: BookingWith, o: { role?: Role; labTests?: Pick<LabTest, 'id' | 'name' | 'priceP'>[] } = {}) {
  return {
    id: b.id, code: b.code, type: b.type, mode: b.mode, status: b.status, statusLabel: STATUS_LABEL[b.status as BookingStatus],
    patientId: b.patientId, customerId: b.customerId, hospitalId: b.hospitalId, branchId: b.branchId, providerId: b.providerId,
    labTestIds: b.labTestIds, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString(), addressId: b.addressId, payMode: b.payMode,
    feePaise: b.feePaise, platformFeePaise: b.platformFeePaise, discountPaise: b.discountPaise, totalPaise: b.totalPaise, paidAtClinic: b.paidAtClinic,
    notes: b.notes, cancelReason: b.cancelReason, cancelledBy: b.cancelledBy, followUpOfId: b.followUpOfId, rescheduledFromId: b.rescheduledFromId,
    rescheduleCount: b.rescheduleCount, tokenNo: b.tokenNo, isExtra: b.isExtra, clinicPayMethod: b.clinicPayMethod, videoRoomId: b.videoRoomId, collectorUserId: b.collectorUserId, collectorEtaMin: b.collectorEtaMin,
    createdAt: b.createdAt.toISOString(),
    ...(b.patient ? { patient: { id: b.patient.id, name: b.patient.name, relation: b.patient.relation } } : {}),
    ...(b.provider !== undefined ? { provider: b.provider ? { id: b.provider.id, name: b.provider.name, kind: b.provider.kind, qualification: b.provider.qualification, photoUrl: b.provider.photoUrl } : null } : {}),
    ...(b.hospital ? { hospital: { id: b.hospital.id, name: b.hospital.name, area: b.hospital.area, city: b.hospital.city } } : {}),
    ...(o.labTests ? { labTests: o.labTests.map((t) => ({ id: t.id, name: t.name, priceP: t.priceP })) } : {}),
    ...(o.role ? { nextActions: nextStatuses(b.type, b.mode, b.status as BookingStatus, o.role) } : {}),
  };
}

export const bookingInclude = {
  patient: { select: { id: true, name: true, relation: true } },
  provider: { select: { id: true, name: true, kind: true, qualification: true, photoUrl: true } },
  hospital: { select: { id: true, name: true, area: true, city: true } },
} as const;

export { iso };
