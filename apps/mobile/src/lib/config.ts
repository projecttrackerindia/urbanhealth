// Runtime config from EXPO_PUBLIC_* env vars (inlined at build time by Expo).
export const config = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000/v1',
  mock: process.env.EXPO_PUBLIC_API_MOCK === '1' || process.env.EXPO_PUBLIC_API_MOCK === 'true',
  /** 'test' calls POST /v1/payments/test/complete; 'razorpay' opens native Razorpay checkout. */
  paymentsMode: (process.env.EXPO_PUBLIC_PAYMENTS_MODE === 'razorpay' ? 'razorpay' : 'test') as 'test' | 'razorpay',
  razorpayKeyId: process.env.EXPO_PUBLIC_RAZORPAY_KEY_ID || '',
  supportPhone: '+914847100100',
};
