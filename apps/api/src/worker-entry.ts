/**
 * Entry point consumed by apps/worker. The worker process is a thin shell
 * around the API package's job runtime, so the Prisma schema, mailer and
 * email templates exist in exactly one place.
 */
export { createContext } from './bootstrap';
export { WorkerRuntime, handlers } from './jobs/runtime';
export { runSlaCheck } from './jobs/sla-monitor';
