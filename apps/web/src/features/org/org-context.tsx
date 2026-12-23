import { can as canDo, isStaffRole, type OrganizationSummary, type Permission } from '@carebridge/shared';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, type ReactNode } from 'react';
import { api } from '@/lib/api';

interface OrgCtx {
  org: OrganizationSummary;
  isStaff: boolean;
  can: (p: Permission) => boolean;
  /** Prefix for API paths of this organization. */
  base: string;
}

const Ctx = createContext<OrgCtx | null>(null);

export const orgQueryKey = (orgId: string) => ['org', orgId] as const;

export function useOrgQuery(orgId: string) {
  return useQuery({
    queryKey: orgQueryKey(orgId),
    queryFn: async () => (await api<{ organization: OrganizationSummary }>(`/orgs/${orgId}`)).organization,
    retry: false,
  });
}

export function OrgProvider({ org, children }: { org: OrganizationSummary; children: ReactNode }) {
  const value: OrgCtx = {
    org,
    isStaff: isStaffRole(org.role),
    // UI convenience only: the API enforces every permission itself.
    can: (p) => canDo(org.role, p),
    base: `/orgs/${org.id}`,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useOrg(): OrgCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useOrg must be used inside <OrgProvider>');
  return v;
}

/** In-app link helper: `/app/o/:orgId/...`. */
export function useOrgPath() {
  const { org } = useOrg();
  return (p = '') => `/app/o/${org.id}${p}`;
}
