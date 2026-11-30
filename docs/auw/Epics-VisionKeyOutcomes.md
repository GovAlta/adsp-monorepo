# 

## ADSP Global Tenant

**Vision**

Create a **global ADSP experience above the individual tenant boundary**, giving users and platform operators a consolidated view of the tenants, services, subscriptions and platform activity relevant to them while preserving strict tenant isolation.

**Epic content**

Today, ADSP management and reporting are heavily tenant-scoped. The team has identified the need for a global view where a user belonging to multiple tenants can see those tenants together and ADSP platform administrators can understand platform-wide adoption and usage.

Cross-tenant reporting has already surfaced three basic questions that ADSP currently struggles to answer reliably: **How many tenants exist? Which services does each tenant use? How many tenants use each ADSP service?**

**Key outcomes / candidate stories**

- Global tenant discovery and inventory.
- “My tenants” view for users associated with multiple tenants.
- Platform-admin view across all tenants.
- Cross-tenant service-adoption metrics.
- Usage summaries across ADSP services.
- Global notification/subscription overview.
- Centralized reporting surface for cross-tenant metrics.
- Define appropriate global roles and authorization.
- Keep tenant-specific data properly isolated.
- Determine which aggregate information can safely be exposed beyond ADSP administrators.
- Provide APIs/backend specifically designed for global/cross-tenant information rather than weakening existing tenant boundaries.
- Centralize relevant lifecycle/audit information where tenant deletion would otherwise remove operational history.

There is an important architectural guardrail here: the backlog discussion specifically raised the danger of opening loopholes into tenant-contexted Value Service data. A dedicated reporting backend or similarly constrained global capability was suggested as a safer direction.

## 
