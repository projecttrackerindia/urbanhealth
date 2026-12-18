// All shared copy for the partner web app lives here (CONTRACT §11: one strings file per app).
export const S = {
  brand: 'Urban Health',
  common: {
    loading: 'Loading…', working: 'Working…', retry: 'Try again', cancel: 'Cancel', confirm: 'Confirm', save: 'Save', close: 'Close', edit: 'Edit', delete: 'Delete',
    search: 'Search', prev: 'Previous', next: 'Next', all: 'All', none: 'None', yes: 'Yes', no: 'No', back: 'Back', add: 'Add',
    emptyTitle: 'Nothing here yet', errorTitle: 'Something went wrong', saved: 'Saved', signOut: 'Sign out', menu: 'Menu',
    showing: (n: number, total: number) => `Showing ${n} of ${total}`, today: 'Today', sampleNote: 'sample data',
  },
  auth: {
    title: 'Sign in to Urban Health partners', sub: 'For hospitals, clinics, labs, doctors and dietitians.',
    target: 'Work phone or email', targetHint: 'Use the phone number or email your admin invited.',
    whatsapp: 'Send code on WhatsApp', email: 'Send code by email', getByEmail: 'Get code by email instead',
    codeLabel: '6-digit code', verify: 'Verify and sign in', resendIn: (s: number) => `Resend in ${s}s`, resend: 'Resend code', change: 'Change number or email',
    sentTo: (t: string, ch: string) => `We sent a 6-digit code to ${t} on ${ch}. It is valid for 5 minutes.`,
    locked: 'Too many wrong tries. Ask for a new code.', demo: 'Demo accounts (mock mode, code 123456)',
    uhRole: 'Urban Health team accounts sign in to the admin console, not the partner app.',
  },
  forbidden: { title: 'You do not have access to this page', body: 'Your role cannot open this part of the partner app. If you think this is wrong, ask your hospital admin.', home: 'Go to my home', signOut: 'Sign in as someone else' },
  notFound: { title: 'Page not found', body: 'This link may be old or mistyped.' },
  nav: {
    hospital: { title: 'Hospital portal', dashboard: 'Dashboard', onboarding: 'Onboarding', doctors: 'Doctors', schedule: 'Schedules and leave', lab: 'Lab tests', staff: 'Staff and access', bookings: 'Bookings', payouts: 'Payouts', desk: 'Front desk', labBoard: 'Lab board' },
    desk: { title: 'Front desk', today: 'Today', calendar: 'Calendar', patients: 'Patients', billing: 'Billing', bookings: 'Search bookings' },
    doctor: { title: 'Doctor app', queue: "Today's queue", leave: 'Leave' },
    lab: { title: 'Lab', board: 'Bookings board', collector: 'Home visits' },
  },
  status: { on_duty: 'On duty', video_only: 'Video only', on_leave: 'On leave', off: 'Off today', active: 'Active', inactive: 'Inactive', disabled: 'Disabled' },
  docs: {
    clinical_establishment: 'Clinical establishment registration', lab_accreditation: 'Lab accreditation (NABL)', gst: 'GST certificate', pan: 'PAN of the hospital',
    cancelled_cheque: 'Cancelled cheque', agreement: 'Signed partner agreement',
    uploaded: 'In review', verified: 'Verified', rejected: 'Rejected', missing: 'Missing',
  },
  modes: { clinic: 'Clinic', video: 'Video', home: 'Home collection', lab_visit: 'At the lab' },
  types: { doctor: 'Doctor', lab: 'Lab', diet: 'Dietitian' },
  affected: {
    title: (n: number) => `${n} booked patient${n === 1 ? '' : 's'} affected`,
    body: 'These bookings fall outside the new times. If you continue, they are cancelled as clinic cancellations: each patient is told on WhatsApp, refunded in full (including the platform fee) and offered the next free slot.',
    apply: (n: number) => `Cancel ${n} and refund in full`, keep: 'Go back and edit',
  },
};
export type Strings = typeof S;
