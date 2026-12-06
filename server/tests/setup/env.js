// Runs before app code is required. Values set here win over server/.env,
process.env.DOTENV_CONFIG_QUIET = 'true';
// because dotenv never overrides variables that already exist.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.JWT_EXPIRE = '1h';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.MONGO_URI = 'mongodb://invalid-host-tests-must-not-use-this:1/none';
process.env.RESEND_API_KEY = 'test-resend-key';
process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
// Empty (not unset), so a real Upstash URL/token in server/.env can never be picked up:
// tests always use the in-memory rate-limit store.
process.env.UPSTASH_REDIS_REST_URL = '';
process.env.UPSTASH_REDIS_REST_TOKEN = '';
process.env.VERCEL = '';
