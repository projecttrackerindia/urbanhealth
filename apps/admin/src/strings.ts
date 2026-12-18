// All shared UI copy for the admin console lives here (contract §11: one strings file per app).
export const S = {
  appName: 'Urban Health Admin',
  signIn: { title: 'Sign in', sub: 'Use your Urban Health work email or phone. We will send a one-time code.' },
  nav: {
    live: 'Live operations', bookings: 'Bookings', support: 'Support', refunds: 'Refunds', partners: 'Partners',
    settlements: 'Settlements', diet: 'Diet library', users: 'Team', settings: 'Settings', audit: 'Audit log',
  },
  sections: { ops: 'OPERATIONS', money: 'MONEY', platform: 'PLATFORM' },
  common: { retry: 'Try again', open: 'Open', cancel: 'Cancel', signOut: 'Sign out', loadMore: 'Next page', prev: 'Previous page' },
  forbidden: { title: 'Not available for your role', body: 'Ask a super admin if you need access to this page.' },
  notFound: { title: 'Page not found', body: 'Check the address, or go back to live operations.' },
} as const;
