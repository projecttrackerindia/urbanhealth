// Loaded before every test file (before app modules), so config reads these.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://uh@127.0.0.1:54329/uh_test?connection_limit=25';
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:63790/1';
process.env.OTP_MODE = 'test';
process.env.PAYMENTS_MODE = 'test';
process.env.NOTIFY_MODE = 'test';
process.env.RATE_LIMIT = 'false';
process.env.STORAGE = 'local';
process.env.STORAGE_DIR = '/tmp/uh-test-storage';
process.env.SUPPORT_BOT = 'fake';
process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret';
process.env.PUBLIC_BASE_URL = 'http://localhost:4000';
