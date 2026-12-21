import { useEffect, useState } from 'react';

export interface Link {
  label: string;
  href: string;
}

export interface LinkGroup {
  id: string;
  label: string;
  icon: string;
  links: Link[];
}

export interface WorkspaceLinks {
  environment: string | null;
  tenantAdminUrl: string | null;
  subscriberAppUrl: string | null;
  formAdminUrl: string | null;
  formAppUrl: string | null;
  // Tenant metrics gateway, which opens a tenant's usage dashboard in tenant Grafana.
  tenantMetricsUrl: string | null;
  groups: LinkGroup[];
}

const NO_LINKS: WorkspaceLinks = {
  environment: null,
  tenantAdminUrl: null,
  subscriberAppUrl: null,
  formAdminUrl: null,
  formAppUrl: null,
  tenantMetricsUrl: null,
  groups: [],
};

let request: Promise<WorkspaceLinks> | null = null;

// One request per page load; the links come from the service's directory lookup for this environment.
function loadLinks(): Promise<WorkspaceLinks> {
  request ??= fetch('/api/links')
    .then((res) => (res.ok ? (res.json() as Promise<WorkspaceLinks>) : NO_LINKS))
    .catch(() => NO_LINKS);
  return request;
}

export function useLinks(): WorkspaceLinks {
  const [links, setLinks] = useState(NO_LINKS);

  useEffect(() => {
    let active = true;
    loadLinks().then((loaded) => active && setLinks(loaded));
    return () => {
      active = false;
    };
  }, []);

  return links;
}
