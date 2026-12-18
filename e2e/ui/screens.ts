// Screen registry: one entry per row of e2e/SCREENS.md. Specs in ui/specs/<app>/<ID>.spec.ts are generated from this file
// (node ui/gen-specs.mjs). Each test: sign in as `as`, open `route` (or navigate `via`), assert every `see` item is
// visible, run global checks, screenshot, then run `action` and assert its outcome.
export type App = 'mobile' | 'web' | 'admin' | 'site';
export type Matcher = string | RegExp;
export type Action =
  | { click: Matcher; expectUrl?: RegExp; expectSee?: Matcher[]; fill?: { label: Matcher; value: string }[] }
  | { fill: { label: Matcher; value: string }[]; click?: Matcher; expectSee?: Matcher[]; expectUrl?: RegExp };
export type Screen = {
  id: string; app: App; name: string; route: string;
  /** role key from ui/identities.ts; omitted = signed out */
  as?: string;
  /** go here first, then click this to reach a detail screen whose id is unknown */
  /** click steps; { optional: m } is clicked only if present (e.g. "Join call" when the call is not started yet) */
  via?: { route: string; click: Matcher | Array<Matcher | { optional: Matcher }>; fill?: { label: Matcher; value: string }[] };
  /** real-API mode override of `via` (seed data differs from the mock data) */
  viaReal?: { route: string; click: Matcher | Array<Matcher | { optional: Matcher }>; fill?: { label: Matcher; value: string }[] };
  see: Matcher[];
  action?: Action;
  /** also check error + loading states by failing/slowing API calls (real-API mode only) */
  states?: boolean;
  /** viewport override */
  viewport?: { width: number; height: number };
  note?: string;
};

const r = (s: string, f = 'i') => new RegExp(s, f);
/** Tomorrow's weekday as shown on date chips (IST), so slot pickers have free times whatever the time of day. */
const TOMORROW = new Date(Date.now() + 86400e3 + 5.5 * 3600e3).toUTCString().slice(0, 3);

export const SCREENS: Screen[] = [
  // ---------------- A. Customer app (mobile web export) ----------------
  { id: 'M01', app: 'mobile', name: 'Welcome', route: '/welcome', see: ['Urban Health', r('booked in a minute'), r('Get started'), r('Terms'), r('Privacy')], action: { click: r('^Get started$'), expectSee: [r('Mobile number')] } },
  { id: 'M02', app: 'mobile', name: 'Sign in', route: '/sign-in', see: [r('Sign in or create an account'), '+91', r('Mobile number'), r('Send (OTP|code).*WhatsApp'), r('Use email instead'), r('Terms'), r('Privacy Policy')],
    action: { fill: [{ label: r('Mobile number'), value: '9876543210' }], click: r('Send (OTP|code).*WhatsApp'), expectSee: [r('Check WhatsApp|Enter the code')] } },
  { id: 'M03', app: 'mobile', name: 'OTP via WhatsApp', route: '/sign-in', via: { route: '/sign-in', fill: [{ label: r('Mobile number'), value: '9812312345' }], click: r('Send (OTP|code).*WhatsApp') },
    see: [r('Check WhatsApp'), r('Digit 1'), r('Resend'), r('Change number'), r('Use email'), r('Verify and continue')] },
  { id: 'M04', app: 'mobile', name: 'OTP via email', route: '/otp-email', see: [r('Sign in with email'), r('Email address'), r('Use WhatsApp instead')] },
  { id: 'M05', app: 'mobile', name: 'Profile setup', route: '/profile-setup', as: 'new_customer', see: [r('Tell us about you'), r('Full name'), r('Date of birth'), r('City'), r('Gender'), r('Female'), r('Male'), r('Add family member'), r('Continue')] },
  { id: 'M06', app: 'mobile', name: 'Home', route: '/', as: 'customer', states: true,
    see: [r('Good (morning|afternoon|evening)'), r('Search'), r('Doctors'), r('Lab tests'), r('Dietitian'), r('reports'), r('Specialit|Specialt'), r('Home'), r('Bookings'), r('Profile')],
    action: { click: r('^Doctors$'), expectSee: [r('doctor')] } },
  { id: 'M07', app: 'mobile', name: 'Find a doctor', route: '/search?type=doctor', as: 'customer', states: true,
    see: [r('Search'), r('Video'), r('Clinic'), r('Fee'), r('Language'), r('Book')], action: { click: r('^Book$'), expectSee: [r('Continue to pay|Who is this for')] } },
  { id: 'M08', app: 'mobile', name: 'Doctor profile + slots', route: '/search?type=doctor', as: 'customer', via: { route: '/search?type=doctor', click: r('^Book$') },
    see: [r('Clinic visit'), r('Video call'), r('Morning|Evening|Afternoon'), r('Who is this for'), r('Me'), r('Continue to pay')] },
  { id: 'M09', app: 'mobile', name: 'Review and pay', route: '/book/review', as: 'customer', via: { route: '/search?type=doctor', click: [r('^Book$'), r(`^${TOMORROW}`), r('^\\d{1,2}:\\d{2}( ?[AP]M)?$'), r('Continue to pay')] },
    see: [r('Review and pay'), r('Consult fee'), r('Platform fee'), r('Total'), r('UPI'), r('Card'), r('Pay at clinic'), r('Pay and book'), r('4 hours|refund')] },
  { id: 'M11', app: 'mobile', name: 'Booking confirmed', route: '/book/confirmed', as: 'customer', via: { route: '/search?type=doctor', click: [r('^Book$'), r(`^${TOMORROW}`), r('^\\d{1,2}:\\d{2}( ?[AP]M)?$'), r('Continue to pay'), r('Pay at clinic'), r('Pay and book|Book')] }, see: [r("You're booked"), r('Booking ID'), r('When'), r('Where'), r('Add to calendar'), r('View booking')] },
  { id: 'M12', app: 'mobile', name: 'My bookings', route: '/bookings', as: 'customer', states: true, see: [r('My bookings'), r('Upcoming'), r('Past'), r('Cancelled')],
    action: { click: r('^Past$'), expectSee: [r('Completed|Consult done|No past|Missed|Report')] } },
  { id: 'M13', app: 'mobile', name: 'Booking detail', route: '/bookings', as: 'customer', via: { route: '/bookings', click: r('Clinic visit') }, viaReal: { route: '/bookings', click: [r('^Upcoming$'), r('Dr\\. Vikram Gowda|Dr\\. Joseph Varghese')] },
    see: [r('[BLD]\\d{3,}'), r('Reschedule'), r('Cancel'), r('Chat with support')] },
  { id: 'M14', app: 'mobile', name: 'Reschedule or cancel', route: '/bookings', as: 'customer', via: { route: '/bookings', click: r('Clinic visit') }, viaReal: { route: '/bookings', click: [r('^Upcoming$'), r('Dr\\. Vikram Gowda|Dr\\. Joseph Varghese')] },
    see: [r('Reschedule'), r('Cancel')], action: { click: r('^Cancel$'), expectSee: [r('Why are you cancelling|refund'), r('Keep booking'), r('Cancel booking')] } },
  { id: 'M15', app: 'mobile', name: 'Video waiting room', route: '/bookings', as: 'customer', via: { route: '/bookings', click: r('Video call') }, see: [r('Join|waiting room')] },
  { id: 'M17', app: 'mobile', name: 'Lab tests at home', route: '/lab', as: 'customer', states: true,
    see: [r('Lab tests'), r('Search tests'), r('Popular packages|packages'), r('Add')], action: { click: r('^Add$'), expectSee: [r('slot|Slot'), r('Book collection|Continue')] } },
  { id: 'M18', app: 'mobile', name: 'Lab test detail', route: '/lab', as: 'customer', via: { route: '/lab', click: r('Full body|Thyroid|Diabetes|CBC') }, see: [r('fasting|Fasting'), r('₹'), r('Add|Added')] },
  { id: 'M25', app: 'mobile', name: 'Edit profile', route: '/profile/edit', as: 'customer', see: [r('Full name|Name'), r('Save')] },
  { id: 'M33', app: 'mobile', name: 'Rate visit', route: '/bookings', as: 'customer', via: { route: '/bookings', click: [r('^Past$'), r('Consult done')] }, see: [r('Rate your visit|Thanks for your review')] },
  { id: 'M19', app: 'mobile', name: 'Lab tracking', route: '/bookings', as: 'customer', via: { route: '/bookings', click: r('Home collection') },
    see: [r('L\\d{2,}'), r('Collector|collection'), r('Report ready')] },
  { id: 'M20', app: 'mobile', name: 'Reports', route: '/reports', as: 'customer', states: true, see: [r('Reports'), r('Everyone'), r('Me'), r('Prescriptions'), r('not a diagnosis')] },
  { id: 'M21', app: 'mobile', name: 'Prescription', route: '/bookings', as: 'customer', via: { route: '/bookings', click: [r('^Past$'), r('View prescription')] },
    see: [r('prescription'), r('Reg\\. ?no'), r('Download PDF'), r('Share on WhatsApp')] },
  { id: 'M23', app: 'mobile', name: 'Notifications', route: '/notifications', as: 'customer', states: true, see: [r('Notifications'), r('Mark all read')] },
  { id: 'M24', app: 'mobile', name: 'Profile', route: '/profile', as: 'customer',
    see: [r('Profile'), r('Family members'), r('Saved addresses'), r('Share reports with my doctors'), r('Updates on WhatsApp'), r('Language'), r('Help and support'), r('Privacy policy'), r('Delete account'), r('Log out')] },
  { id: 'M26', app: 'mobile', name: 'Family members', route: '/profile/family', as: 'customer', see: [r('Family'), r('Add')] },
  { id: 'M27', app: 'mobile', name: 'Saved addresses', route: '/profile/addresses', as: 'customer', see: [r('address'), r('Add')] },
  { id: 'M28', app: 'mobile', name: 'Delete account', route: '/profile/delete', as: 'customer', see: [r('30 days'), r('Delete')] },
  { id: 'M29', app: 'mobile', name: 'Support chat', route: '/support', as: 'customer', see: [r('assistant'), r("can't give medical advice|cannot give medical advice|not give medical advice"), r('Talk to a person'), r('Message')],
    action: { fill: [{ label: r('Message'), value: 'Where is my refund?' }], click: r('^Send$'), expectSee: [r('Where is my refund')] } },
  { id: 'M30', app: 'mobile', name: 'Diet setup', route: '/diet/preferences', as: 'customer',
    see: [r('diet plan'), r('Stay healthy'), r('Manage sugar'), r('Lose weight'), r('Heart care'), r('Vegetarian'), r('Egg'), r('Non-veg'), r('Vegan'), r('Jain'), r('Dairy'), r('Gluten'), r('Nuts'), r('Create my plan|Update my plan')],
    action: { click: r('Create my plan|Update my plan'), expectSee: [r('Your week of food|Breakfast|Good (morning|afternoon|evening)')] } },
  { id: 'M31', app: 'mobile', name: 'Diet plan', route: '/diet', as: 'customer', via: { route: '/diet', click: r('Create my plan|Update my plan') }, viaReal: { route: '/diet', click: [] }, see: [r('Mon'), r('Sun'), r('Breakfast'), r('Lunch'), r('Dinner'), r('Talk to a dietitian'), r('Book')] },
  { id: 'M32', app: 'mobile', name: 'Diet video', route: '/diet', as: 'customer', via: { route: '/diet', click: [r('Create my plan|Update my plan'), r('min video|WATCH')] }, viaReal: { route: '/diet', click: [r('min video|WATCH')] }, see: [r('min'), r('Book a dietitian')] },
  { id: 'M34', app: 'mobile', name: 'Privacy, terms and language', route: '/profile/legal', as: 'customer', see: [r('Privacy'), r('Terms')] },
  { id: 'M35', app: 'mobile', name: 'Not found', route: '/this-route-does-not-exist', see: [r("not found|couldn.t find|doesn.t exist|unmatched")] },

  // ---------------- B. Partner web ----------------
  { id: 'W01', app: 'web', name: 'Staff sign in', route: '/signin', see: [r('Sign in'), r('email|phone'), r('Send|Get code')] },
  { id: 'W02', app: 'web', name: 'Forbidden', route: '/hospital/payouts', as: 'front_desk', see: [r("don't have access|do not have access|not allowed|forbidden|no access|not available for your role")] },
  { id: 'W03', app: 'web', name: 'Hospital dashboard', route: '/hospital', as: 'hospital_admin', states: true,
    see: [r('Dashboard'), r('Doctors'), r('Front desk'), r('Lab'), r('Payouts'), r('Staff'), r('Add doctor'), r('Bookings today'), r('Checked in'), r('No-shows'), r('Revenue'), r('Next payout'), r('View statement')],
    action: { click: r('View statement'), expectUrl: /payouts/ } },
  { id: 'W04', app: 'web', name: 'Onboarding wizard', route: '/hospital/onboarding', as: 'hospital_admin',
    see: [r('Hospital details'), r('Licences and registrations'), r('Doctors'), r('Lab'), r('Bank and GST'), r('Agreement'), r('Save for later|Save and continue')] },
  { id: 'W05', app: 'web', name: 'Doctors list', route: '/hospital/doctors', as: 'hospital_admin', states: true, see: [r('Doctors'), r('Add doctor|Add')], action: { click: r('Add doctor'), expectSee: [r('Qualification'), r('Clinic fee|fee')] } },
  { id: 'W07', app: 'web', name: 'Schedule', route: '/hospital/schedule', as: 'hospital_admin', states: true,
    see: [r('Schedule'), r('MON|Mon'), r('SUN|Sun'), r('Leave or holiday'), r('Save schedule'), r('Slot length'), r('Patients per slot'), r('Clinic fee'), r('Video fee'), r('follow-up')],
    action: { click: r('Leave or holiday'), expectSee: [r('From'), r('To'), r('Reason')] } },
  { id: 'W08', app: 'web', name: 'Lab tests catalogue', route: '/hospital/lab-tests', as: 'hospital_admin', states: true, see: [r('Lab tests|tests'), r('Price|₹'), r('Fasting|fasting')] },
  { id: 'W09', app: 'web', name: 'Staff and access', route: '/hospital/staff', as: 'hospital_admin', states: true, see: [r('Staff'), r('Invite'), r('Front desk|Doctor|Lab')] },
  { id: 'W10', app: 'web', name: 'Hospital bookings', route: '/hospital/bookings', as: 'hospital_admin', states: true, see: [r('Bookings'), r('[BLD]\\d{3,}'), r('Status|status')] },
  { id: 'W11', app: 'web', name: 'Payouts', route: '/hospital/payouts', as: 'hospital_admin', states: true, see: [r('Payouts'), r('Commission'), r('TDS'), r('Net|net|Payout'), r('statement|CSV')] },
  { id: 'W13', app: 'web', name: 'Front desk today', route: '/desk', as: 'front_desk', states: true,
    see: [r('Today'), r('Find a patient'), r('Add walk-in'), r('Booked today'), r('Waiting now'), r('With a doctor'), r('Done'), r('Arriving next'), r('Waiting room'), r('Check in')],
    action: { click: r('Add walk-in'), expectSee: [r('Phone|phone'), r('Doctor|doctor')] } },
  { id: 'W06', app: 'web', name: 'Add / edit doctor', route: '/hospital/doctors', as: 'hospital_admin', via: { route: '/hospital/doctors', click: r('Add doctor') },
    see: [r('Name'), r('Qualification'), r('Registration'), r('Experience'), r('Languages|Language'), r('Clinic fee'), r('Video fee'), r('follow-up'), r('Save|Add')] },
  { id: 'W12', app: 'web', name: 'Settlement statement', route: '/hospital/payouts', as: 'hospital_admin', via: { route: '/hospital/payouts', click: r('statement|View|Download') }, see: [r('Commission'), r('TDS'), r('[BLD]\\d{3,}|CSV')] },
  { id: 'W14', app: 'web', name: 'Walk-in dialog', route: '/desk', as: 'front_desk', via: { route: '/desk', click: r('Add walk-in') }, see: [r('Phone|phone|Mobile'), r('Doctor'), r('Book|Add|Save|Find|Continue')] },
  { id: 'W15', app: 'web', name: 'Desk calendar', route: '/desk/calendar', as: 'front_desk', see: [r('Calendar'), r('Mon|Today')], note: 'mockup V2Reception nav: Today / Calendar / Patients / Billing' },
  { id: 'W18', app: 'web', name: 'Diet plan form (dietitian)', route: '/doctor', as: 'dietitian', via: { route: '/doctor', click: [r('Start consult|Open consult|Start call|^\\d{1,2}:\\d{2} (AM|PM)$'), { optional: r('^(Start consult|Join call)$') }] }, see: [r('Goal'), r('Breakfast|week|Mon'), r('video|Video'), r('Complete|Save')] },
  { id: 'W16', app: 'web', name: 'Doctor today', route: '/doctor', as: 'doctor', states: true, see: [r('Good (morning|afternoon|evening)'), r('Today'), r('Waiting'), r('Done'), r('Up next|UP NEXT'), r('Start consult|Open consult|History')] },
  { id: 'W17', app: 'web', name: 'Consult + prescription', route: '/doctor', as: 'doctor', via: { route: '/doctor', click: r('Start consult|Open consult') },
    see: [r('Diagnosis|diagnosis'), r('Medicine|medicine'), r('Follow-up|follow-up'), r('Complete|Save')] },
  { id: 'W20', app: 'web', name: 'Doctor leave', route: '/doctor/leave', as: 'doctor', see: [r('Leave'), r('Add leave'), r('refunded|cancelled')], action: { click: r('Add leave'), expectSee: [r('From'), r('Reason')] } },
  { id: 'W21', app: 'web', name: 'Lab bookings', route: '/lab', as: 'lab_staff', states: true, see: [r('L\\d{2,}'), r('Assign|collector'), r('Upload report|Upload')] },
  { id: 'W22', app: 'web', name: 'Collector today', route: '/lab/collector', as: 'collector', states: true, viewport: { width: 390, height: 844 },
    see: [r('Home visits|collections'), r('Collected'), r('Next stop|NEXT STOP'), r('Navigate'), r('On the way|Collected|Arrived')] },
  { id: 'W99', app: 'web', name: 'Not found', route: '/no-such-page', see: [r("not found|couldn.t find|doesn.t exist")] },

  // ---------------- C. Admin console ----------------
  { id: 'A01', app: 'admin', name: 'Admin sign in', route: '/sign-in', see: [r('Sign in'), r('email|phone')] },
  { id: 'A02', app: 'admin', name: 'Live operations', route: '/', as: 'uh_ops', states: true,
    see: [r('Live operations'), r('Bookings'), r('Support'), r('Partners'), r('Diet library'), r('Needs attention|Need attention'), r('support agent|Claude')], action: { click: r('Open support inbox'), expectUrl: /support/ } },
  { id: 'A03', app: 'admin', name: 'Bookings', route: '/bookings', as: 'uh_ops', states: true,
    see: [r('Bookings'), r('Export CSV'), r('Date'), r('Hospital'), r('Type'), r('Status'), r('Search'), r('[BLD]\\d{3,}'), r('No-shows'), r('Cancelled')],
    action: { click: r('^Open\\b'), expectSee: [r('Timeline|timeline')] } },
  { id: 'A04', app: 'admin', name: 'Booking detail', route: '/bookings', as: 'uh_ops', via: { route: '/bookings', click: r('^Open\\b') },
    see: [r('Timeline'), r('Commission'), r('GST'), r('TDS'), r('Refund'), r('Force|status')] },
  { id: 'A05', app: 'admin', name: 'Support escalations', route: '/support', as: 'uh_support', states: true, see: [r('Handed to a person'), r('Summary|summary'), r('Reply'), r('Resolve|Refund')] },
  { id: 'A06', app: 'admin', name: 'Partners pipeline', route: '/partners', as: 'uh_ops', states: true, see: [r('Partner'), r('Invite partner'), r('Live|LIVE'), r('review|Review')] },
  { id: 'A07', app: 'admin', name: 'Partner detail', route: '/partners', as: 'uh_ops', via: { route: '/partners', click: r('^Open\\b') }, see: [r('Document|document|checks|licen'), r('Verif'), r('Commission|commission'), r('Pause|Make live|Go live')] },
  { id: 'A08', app: 'admin', name: 'Settlements', route: '/settlements', as: 'uh_finance', states: true,
    see: [r('Settlements'), r('Week of|week'), r('TCS'), r('TDS'), r('Commission'), r('Payable to partners|Payout'), r('Status|status'), r('Run|Approve|Pay')] },
  { id: 'A09', app: 'admin', name: 'Refunds', route: '/refunds', as: 'uh_support', states: true, see: [r('Refunds'), r('₹2,000|2,000|cap')] },
  { id: 'A10', app: 'admin', name: 'Diet library', route: '/diet', as: 'uh_ops', states: true, see: [r('Diet'), r('YouTube|video'), r('Add|New')] },
  { id: 'A11', app: 'admin', name: 'Admin users', route: '/users', as: 'uh_super', states: true, see: [r('Users|users|Team'), r('Invite'), r('Operations|Finance|Support')] },
  { id: 'A12', app: 'admin', name: 'Settings', route: '/settings', as: 'uh_super', see: [r('Platform fee'), r('Commission'), r('refund', 'i')] },
  { id: 'A13', app: 'admin', name: 'Audit log', route: '/audit', as: 'uh_super', states: true, see: [r('Audit'), r('Actor|actor|Who|WHO'), r('Entity|entity|Action')] },
  { id: 'A14', app: 'admin', name: 'Role gating (support → settlements)', route: '/settlements', as: 'uh_support', see: [r("don't have access|do not have access|not allowed|forbidden|no access|not available for your role")] },

  // ---------------- D. Public website ----------------
  { id: 'P01', app: 'site', name: 'Home', route: '/', see: ['Urban Health', r('Doctors'), r('Lab tests'), r('Diet'), r('partners', 'i'), r('Google Play|App Store|Get the app'), r('Privacy'), r('Terms')] },
  { id: 'P02', app: 'site', name: 'Home (mobile 390px)', route: '/', viewport: { width: 390, height: 844 }, see: ['Urban Health'] },
  { id: 'P03', app: 'site', name: 'For partners', route: '/partners', see: [r('partner', 'i'), r('hospital|clinic', 'i'), r('Join|Apply|Get started')] },
  { id: 'P04', app: 'site', name: 'About', route: '/about', see: [r('About|Urban Health')] },
  { id: 'P04b', app: 'site', name: 'Contact', route: '/contact', see: [r('Contact')] },
  { id: 'P05', app: 'site', name: 'Privacy', route: '/privacy', see: [r('Privacy'), r('data', 'i')] },
  { id: 'P05b', app: 'site', name: 'Terms', route: '/terms', see: [r('Terms')] },
  { id: 'P05c', app: 'site', name: 'Refund policy', route: '/refund-policy', see: [r('Refund'), r('4 hours|4 h'), r('50')] },
  { id: 'P06', app: 'site', name: '404', route: '/does-not-exist', see: [r("not found|404|couldn.t find", 'i')] },
  { id: 'P08', app: 'site', name: 'Doctors', route: '/doctors', see: [r('Doctor', 'i'), r('video|clinic', 'i')] },
  { id: 'P09', app: 'site', name: 'Lab tests', route: '/lab-tests', see: [r('Lab', 'i'), r('home', 'i')] },
  { id: 'P10', app: 'site', name: 'Diet', route: '/diet', see: [r('Diet', 'i'), r('dietitian', 'i')] },
  { id: 'P11', app: 'site', name: 'Help / FAQ', route: '/help', see: [r('Help|FAQ|questions', 'i')] },
];

export const byId = (id: string) => {
  const s = SCREENS.find((x) => x.id === id);
  if (!s) throw new Error(`unknown screen ${id}`);
  return s;
};
