import type { Role } from '@carebridge/shared';

declare global {
  namespace Express {
    interface Request {
      /** Set by the `authenticate` middleware when a valid session cookie is present. */
      auth?: {
        sessionId: string;
        user: {
          id: string;
          email: string;
          name: string;
          emailVerifiedAt: Date | null;
        };
      };
      /** Set by `orgContext` for /api/orgs/:orgId routes: the caller's ACTIVE membership. */
      membership?: { id: string; organizationId: string; role: Role };
    }
  }
}

export {};
