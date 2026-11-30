# Security and Tenant Isolation Design

**Parent:** ADSP Unified Workspace  ·  **Area:** Security  ·  **Status:** DRAFT  ·  **Review Required:** Security team, Privacy team, Architecture review

**Critical:** This page documents the security model and known risks for the Unified Workspace. Production deployment requires a formal security review and sign-off. The risks listed here must be mitigated or formally accepted before go-live.

# Security Principles

1. **The UI is never the security boundary.** All access decisions are enforced by the backend service on every request. Frontend role-based rendering is a usability feature, not a security control.
2. **No tenant's data is ever returned to a user who does not have access to that tenant,** regardless of which platform role they hold. Platform roles grant elevated read access to metadata and aggregate data — not to tenant business data.
3. **The service account token is never sent to the client.** Backend-to-backend elevated calls use a server-side service account; the user's browser only ever holds its own token.
4. **All cross-tenant access is auditable.** Every call that touches data across tenants (operator reads, aggregate queries) is logged with the acting user's identity, the data accessed, and a timestamp.
5. **Principle of least privilege for all new roles.** Each platform role grants only what is strictly needed for the stated use case. No role is a catch-all.

## Threat Model

| # | Threat | Likelihood | Impact | Mitigation | Residual Risk |
| --- | --- | --- | --- | --- | --- |
| T1 | **Horizontal privilege escalation:** User A queries tenant B's data by crafting a request to `/api/tenants/{tenantB}/services` | Medium | High | workspace-service calls tenant-service to verify user sub has access to tenantB before returning data; 403 if not authorized | Low — if tenant-service check is correct |
| T2 | **Role claim spoofing:** User crafts a JWT with `platform:operator` claim | Low | Critical | JWTs are signed by Keycloak; workspace-service validates signature and issuer on every request via adsp-service-sdk middleware | Negligible — standard JWT validation |
| T3 | **Service account token leakage:** Platform service account token is exposed via logs, error messages, or response bodies | Low | Critical | Service account token stored in environment variable; never logged or returned to client; structured logging redacts Authorization headers | Low — requires operational discipline |
| T4 | **Aggregate data de-anonymization:** Platform metrics with per-tenant breakdown allow identification of individual users' behavior | Medium | Medium | Metrics API returns aggregate counts only (no user IDs or submission content); minimum threshold applied before returning per-tenant breakdowns (e.g. suppress if \<3 tenants) | Medium — needs privacy review |
| T5 | **Cross-tenant audit log exposure:** Operator reads audit events from a tenant they should not investigate | Low | High | Audit log access logged with actor identity; operator access policy reviewed and enforced at authorization level; privacy review required for what fields are included in cross-tenant audit events | Medium — residual risk of inappropriate operator access; mitigation: audit log review process |
| T6 | **SSRF via service discovery:** Workspace service fetches arbitrary URLs from directory-service response | Low | High | directory-service responses are validated against known ADSP service URN patterns; no user-controlled URLs are fetched; allowlist of valid service domains | Low |
| T7 | **Redis cache poisoning:** Corrupted or malicious data injected into Redis cache keys | Low | High | Redis is not publicly accessible; only workspace-service writes to its cache keys (prefixed `uw:`); cache data validated on read against expected schema | Low |
| T8 | **Denial of service via cache bypass:** Attacker floods workspace service with requests that miss cache, causing cascade to upstream services | Medium | Medium | Rate limiting per user IP; circuit breaker on upstream service calls; cache miss handling with exponential backoff | Medium — needs rate limit configuration |

## Authorization Controls

### Middleware Stack (workspace-service)

```typescript

// Every route uses this middleware stack:
// 1. JWT verification (adsp-service-sdk tokenHandler)
// 2. Tenant context resolution (tenantHandler — optional for platform routes)
// 3. Platform role check (custom platformRoleHandler)

function platformRoleHandler(requiredRole: string): RequestHandler {
  return (req, res, next) => {
    const user = req.user;
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (!user.roles?.includes(requiredRole)) {
      // Log unauthorized access attempt for audit
      logger.warn({ userId: user.sub, requiredRole, path: req.path }, 'Unauthorized access attempt');
      return res.status(403).json({ error: `Requires ${requiredRole} role` });
    }
    next();
  };
}

// Applied per route:
router.get('/api/metrics/platform', platformRoleHandler('platform:metrics-reader'), metricsHandler);
router.get('/api/audit',            platformRoleHandler('platform:audit-reader'),    auditHandler);
router.get('/api/feedback',         platformRoleHandler('platform:feedback-reader'), feedbackHandler);
```

### Tenant Access Verification

```typescript

// Called before returning any per-tenant data to a non-operator user
async function verifyTenantAccess(userSub: string, tenantId: string): Promise<boolean> {
  const userTenants = await tenantRepository.getUserTenants(userSub);
  return userTenants.some(t => t.id === tenantId);
  // This must call tenant-service, not just check a local cache
  // A stale cache that grants access to a removed user is a security defect
}
```

## Audit Logging Requirements

All cross-tenant data access must be logged with the following fields:

| Field | Source | Notes |
| --- | --- | --- |
| `actor.sub` | JWT claim | GoA user UUID |
| `actor.email` | JWT claim | Included for operator accountability |
| `action` | Route handler | e.g. `platform:tenant-list-accessed`, `platform:metrics-queried` |
| `resource` | Request params | Tenant ID or "all" for platform-level queries |
| `timestamp` | System clock | ISO 8601 UTC |
| `ip` | Request headers | X-Forwarded-For (trust first proxy only) |
| `result` | Response status | `allowed` / `denied` |

## Privacy Considerations

- **No personal data in platform metrics.** Aggregate counts (submissions per service, active tenants) must not include user names, email addresses, or any PII.
- **Feedback submissions may contain PII.** The feedback reader role and cross-tenant feedback view requires a privacy impact assessment before production deployment. Consider pseudonymizing or redacting submitter names in the platform view.
- **Audit log entries contain user identity.** The cross-tenant audit log (operator view) shows actor email/sub for each event. Operators are pre-authorized GoA employees, but the audit log retention policy and access controls must be reviewed with the Privacy team.
- **Tenant names may be sensitive.** Some government programs are politically sensitive. The operator view shows all tenant names. Access to the operator view must be restricted appropriately.

## Security Testing Requirements

The following tests must pass before production deployment:

| Test | Type | Pass Criteria |
| --- | --- | --- |
| T1: User A cannot access tenant B's data via direct API call | Integration / pen test | 403 returned for all endpoints when user lacks tenant access |
| T2: User without platform role cannot access platform-role-gated endpoints | Automated integration test | 403 for `/api/metrics/platform`, `/api/audit`, `/api/feedback` without role |
| T3: Service account token does not appear in response bodies or logs | Code review + log inspection | Zero occurrences of service account token in any logs or API responses |
| T4: JWT with forged claims is rejected | Automated test | 401 / 403 for self-signed JWTs or tokens with modified claims |
| T5: Unauthenticated request to any protected endpoint returns 401 | Automated test | All endpoints except public shell return 401 without token |
| T6: Cross-tenant access attempts are logged to event-service | Integration test | Audit log entry created for every 403 on cross-tenant endpoint |

## Suggested Stories

| Story | Points | Notes |
| --- | --- | --- |
| Implement platform role middleware and wire to all protected routes | 3 | Includes unit tests for each role |
| Implement tenant access verification (T1 mitigation) in all per-tenant endpoints | 3 |  |
| Implement access audit logging to event-service for all cross-tenant reads | 3 |  |
| Write automated security tests (T1–T6 matrix above) | 5 | Required for security review pass |
| Conduct privacy impact assessment for feedback and operator audit log views | 3 | Owner: Privacy team; output: approved data fields list |
| Conduct architecture security review (threat model review) | 2 | Owner: Security/architecture team |
| Implement rate limiting per user IP on all workspace-service endpoints | 3 | T8 mitigation |
| Add circuit breaker pattern for upstream service calls (tenant-service, value-service) | 3 | T8 mitigation; use opossum or similar |
