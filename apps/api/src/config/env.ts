import { z } from 'zod';

/**
 * Environment configuration, validated once at startup. A missing or invalid
 * variable stops the process immediately with a clear message instead of
 * failing later at request time.
 */
const booleanString = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  WEB_APP_URL: z.url().default('http://localhost:5173'),
  CORS_ORIGINS: z.string().optional().default(''),
  SESSION_COOKIE_NAME: z.string().min(1).default('cb_session'),
  SESSION_COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  SESSION_IDLE_DAYS: z.coerce.number().positive().default(7),
  SESSION_ABSOLUTE_DAYS: z.coerce.number().positive().default(30),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  EMAIL_FROM: z.string().default('CareBridge <no-reply@carebridge.local>'),
  /**
   * Proxy hops in front of the API: "false"/"0" = none, "true"/"1" = one (Render),
   * "2" = Vercel rewrite + Render. Needed so req.ip (rate limiting, audit) is the client.
   */
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => (v === 'true' ? 1 : v === undefined || v === '' || v === 'false' ? 0 : Number(v)))
    .pipe(z.number().int().min(0).max(5)),
  /** Run the background worker inside the API process (for hosting plans without worker services). */
  RUN_WORKER_IN_PROCESS: booleanString,
  /** Development/test only: write emails as JSON files to this folder (used by end-to-end tests). */
  MAIL_OUTBOX_DIR: z.string().optional().default(''),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return result.data;
}

/** Origins allowed to call the API with credentials (CORS + CSRF origin check). */
export function allowedOrigins(env: Env): string[] {
  const extra = env.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return [...new Set([new URL(env.WEB_APP_URL).origin, ...extra])];
}
