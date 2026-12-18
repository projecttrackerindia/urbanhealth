import { UH_ROLES, type Role } from '@uh/shared';

export type Area = 'hospital' | 'desk' | 'doctor' | 'lab' | 'collector';

/** Which roles may open each app area (§2). */
export const AREA_ROLES: Record<Area, Role[]> = {
  hospital: ['hospital_admin'],
  desk: ['front_desk', 'hospital_admin'],
  doctor: ['doctor', 'dietitian'],
  lab: ['lab_staff', 'hospital_admin'],
  collector: ['collector'], // GET /lab/collector/today is collector-only
};

export const KNOWN_WEB_ROLES: Role[] = ['hospital_admin', 'front_desk', 'doctor', 'dietitian', 'lab_staff', 'collector'];
/** Urban Health staff use the separate admin console (apps/admin). */
export const isUhRole = (r?: Role) => !!r && UH_ROLES.includes(r);

export function homeFor(role: Role | string | undefined): string {
  switch (role) {
    case 'hospital_admin': return '/hospital';
    case 'front_desk': return '/desk';
    case 'doctor': case 'dietitian': return '/doctor';
    case 'lab_staff': return '/lab';
    case 'collector': return '/lab/collector';
    default: return '/403';
  }
}

export const canAccess = (role: Role | undefined, allowed: readonly Role[]) => !!role && allowed.includes(role);


export const ROLE_LABEL: Record<Role, string> = {
  customer: 'Customer', hospital_admin: 'Hospital admin', front_desk: 'Front desk', doctor: 'Doctor', dietitian: 'Dietitian',
  lab_staff: 'Lab staff', collector: 'Home collector', uh_ops: 'UH Operations', uh_support: 'UH Support', uh_finance: 'UH Finance',
  uh_super: 'UH Super admin', system: 'System',
};
export const HOSPITAL_STAFF_ROLES: Role[] = ['hospital_admin', 'front_desk', 'doctor', 'dietitian', 'lab_staff', 'collector'];
