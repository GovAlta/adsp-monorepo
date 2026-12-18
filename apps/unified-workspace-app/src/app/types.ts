export interface SessionResponse {
  authenticated: boolean;
  user?: { sub: string; email: string; name: string };
  tenants: TenantSummary[];
  platformRole?: 'admin' | 'operator' | 'none';
  cookieCheckUrl?: string;
}

export interface TenantSummary {
  id: string;
  name: string;
  realm: string;
  status: 'active' | 'inactive';
  roles: string[];
  serviceCount: number;
  openUrl: string;
}

export interface TenantDetail extends TenantSummary {
  services: ServiceRef[];
  createdAt: string;
  lastActivityAt?: string;
}

export interface ServiceRef {
  serviceId: string;
  name: string;
  url: string;
  adminUrl?: string;
}
