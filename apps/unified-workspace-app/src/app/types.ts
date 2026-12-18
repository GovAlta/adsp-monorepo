export interface SessionResponse {
  authenticated: boolean;
  user?: { sub: string; email: string; name: string };
  tenants: TenantSummary[];
  platformRole?: 'admin' | 'operator' | 'none';
  cookieCheckUrl?: string;
  // The actor audit-service records for the workspace's own reads.
  workspaceActorId?: string;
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

export interface PlatformService {
  id: string;
  name: string;
  description: string;
  documentationUrl?: string;
  currentVersion: string;
  adoptedByTenants: number;
  adoptionPercent: number;
  tags: string[];
}

export interface AuditEvent {
  id: string;
  tenant: string;
  tenantName: string;
  actor: string;
  service: string;
  action: string;
  level: 'info' | 'warn' | 'error';
  timestamp: string;
}

export interface Subscription {
  id: string;
  tenant: string;
  tenantName: string;
  type: string;
  channel: 'email' | 'push' | 'slack';
  status: 'active' | 'paused';
  event: string;
}

export interface FeedbackItem {
  id: string;
  tenant: string;
  tenantName: string;
  service: string;
  rating: number;
  comment: string;
  submittedBy: string;
  submittedAt: string;
  status: 'new' | 'reviewed' | 'resolved';
}
