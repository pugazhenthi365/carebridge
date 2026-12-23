// Runs in each test worker before test files are imported.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/carebridge_test';
process.env.WEB_APP_URL ??= 'http://localhost:5173';
process.env.LOG_LEVEL = 'silent';
