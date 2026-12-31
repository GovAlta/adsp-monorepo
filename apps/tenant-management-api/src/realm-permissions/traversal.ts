import type { KcGroup, KcRole, KcUser, RealmReader } from './keycloak.types';

export const REALM_MANAGEMENT_CLIENT = 'realm-management';

interface RoleNode {
  id: string;
  name: string;
  // Realm role name, or `<clientId>/<role>` for a client role.
  label: string;
  composite: boolean;
  kind: 'realm' | 'client';
  clientUuid?: string;
  clientId?: string;
  management: boolean;
}

/** A route by which a principal holds a role, and the realm-management roles that role reaches. */
export interface Grant {
  via: string;
  reaches: string[];
}

export interface ScannedUser {
  id: string;
  username: string;
  email?: string;
  enabled?: boolean;
  emailVerified?: boolean;
  serviceAccountClientId?: string;
  grants: Grant[];
}

export interface ScannedGroup {
  id: string;
  path: string;
  memberIds: string[];
  grants: Grant[];
}

export interface ScannedComposite {
  name: string;
  type: 'realm' | 'client';
  client?: string;
  // Path from the role to each realm-management role it reaches, by role name.
  paths: Record<string, string[]>;
  holders: { users: number; groups: number };
}

export interface ScannedDefaultRole {
  name: string;
  paths: Record<string, string[]>;
}

export interface RealmScan {
  realm: string;
  truncated: boolean;
  clientCount: number;
  clientsScanned: number;
  // By the client's internal ID.
  clients: Record<string, { clientId: string; enabled: boolean }>;
  defaultRole: ScannedDefaultRole;
  users: ScannedUser[];
  groups: ScannedGroup[];
  composites: ScannedComposite[];
}

/** The steps of a scan, in order. */
export const SCAN_STEPS = ['list-clients', 'list-roles', 'read-default-role', 'resolve-roles', 'read-holders'] as const;
export type ScanStep = (typeof SCAN_STEPS)[number];

export interface ScanOptions {
  isMonitored: (roleName: string) => boolean;
  builtInClients: string[];
  maxClients: number;
  /** Called when a step completes, with its counts as `key=value` pairs. */
  onStep?: (step: ScanStep, details: string) => void;
}

// One grant per route; roles reached on the same route, such as several direct roles, are merged into it.
function addGrant(grants: Grant[], grant: Grant): void {
  const existing = grants.find(({ via }) => via === grant.via);
  if (existing) {
    existing.reaches = [...new Set([...existing.reaches, ...grant.reaches])];
  } else {
    grants.push({ ...grant, reaches: [...grant.reaches] });
  }
}

/**
 * Finds who holds the monitored realm-management roles in a realm, by every route: directly, through a group or a
 * parent group, and through composite realm and client roles at any depth. The default role is reported on its own
 * and not expanded into users, since every user inherits it.
 */
export async function scanRealm(
  reader: RealmReader,
  realm: string,
  { isMonitored, builtInClients, maxClients, onStep = () => undefined }: ScanOptions,
): Promise<RealmScan> {
  const clients = await reader.listClients();
  const clientsById = new Map(clients.map((client) => [client.id, client]));
  const management = clients.find(({ clientId }) => clientId === REALM_MANAGEMENT_CLIENT);
  if (!management) {
    throw new Error(`Client '${REALM_MANAGEMENT_CLIENT}' not found.`);
  }

  const builtIn = new Set(builtInClients);
  const candidates = clients.filter(({ clientId }) => !builtIn.has(clientId));
  const scannedClients = candidates.slice(0, maxClients);
  onStep(
    'list-clients',
    `clients=${clients.length} candidates=${candidates.length} scanned=${scannedClients.length} ` +
      `truncated=${candidates.length > scannedClients.length}`,
  );

  const nodes = new Map<string, RoleNode>();
  const toNode = (role: KcRole): RoleNode => {
    const existing = nodes.get(role.id);
    if (existing) {
      return existing;
    }
    const client = role.clientRole ? clientsById.get(role.containerId) : undefined;
    const clientLabel = client?.clientId ?? role.containerId;
    const node: RoleNode = {
      id: role.id,
      name: role.name,
      label: role.clientRole ? `${clientLabel}/${role.name}` : role.name,
      composite: !!role.composite,
      kind: role.clientRole ? 'client' : 'realm',
      clientUuid: role.clientRole ? role.containerId : undefined,
      clientId: client?.clientId,
      management: !!role.clientRole && role.containerId === management.id,
    };
    nodes.set(role.id, node);
    return node;
  };
  const clientRoles = async (clientUuid: string) =>
    (await reader.listClientRoles(clientUuid)).map((role) =>
      toNode({ ...role, clientRole: true, containerId: clientUuid }),
    );

  const candidateRoles = [
    ...(await clientRoles(management.id)),
    ...(await reader.listRealmRoles()).map((role) => toNode({ ...role, clientRole: false })),
  ];
  for (const client of scannedClients) {
    candidateRoles.push(...(await clientRoles(client.id)));
  }
  onStep('list-roles', `roles=${candidateRoles.length}`);

  const composites = new Map<string, Promise<RoleNode[]>>();
  const compositesOf = (node: RoleNode): Promise<RoleNode[]> => {
    if (!node.composite) {
      return Promise.resolve([]);
    }
    if (!composites.has(node.id)) {
      composites.set(
        node.id,
        reader.getComposites(node.id).then((roles) => roles.map(toNode)),
      );
    }
    return composites.get(node.id);
  };

  // Breadth first with a visited set, so cycles end and each path is the shortest.
  const reached = new Map<string, Map<string, string[]>>();
  const reach = async (start: RoleNode): Promise<Map<string, string[]>> => {
    if (reached.has(start.id)) {
      return reached.get(start.id);
    }
    const result = new Map<string, string[]>();
    const visited = new Set([start.id]);
    let frontier = [{ node: start, path: [start.label] }];
    while (frontier.length > 0) {
      const next: typeof frontier = [];
      for (const { node, path } of frontier) {
        if (node.management && !result.has(node.name)) {
          result.set(node.name, path);
        }
        for (const child of await compositesOf(node)) {
          if (!visited.has(child.id)) {
            visited.add(child.id);
            next.push({ node: child, path: [...path, child.label] });
          }
        }
      }
      frontier = next;
    }
    reached.set(start.id, result);
    return result;
  };

  const defaultRole = await reader.getDefaultRole();
  const defaultNode = nodes.get(defaultRole.id) ?? toNode({ ...defaultRole, composite: true, clientRole: false });
  const defaultPaths = await reach(defaultNode);
  onStep('read-default-role', `role=${defaultRole.name} reaches=${defaultPaths.size}`);

  const held: RoleNode[] = [];
  const seen = new Set<string>();
  for (const node of candidateRoles) {
    if (seen.has(node.id) || node.id === defaultNode.id) {
      continue;
    }
    seen.add(node.id);
    if ([...(await reach(node)).keys()].some(isMonitored)) {
      held.push(node);
    }
  }
  onStep('resolve-roles', `held=${held.length} composites=${held.filter(({ management }) => !management).length}`);

  const subtrees = new Map<string, KcGroup[]>();
  const subtree = async (root: KcGroup): Promise<KcGroup[]> => {
    if (!subtrees.has(root.id)) {
      const groups = [root];
      const visited = new Set([root.id]);
      for (let i = 0; i < groups.length; i++) {
        for (const child of await reader.listSubGroups(groups[i].id)) {
          if (!visited.has(child.id)) {
            visited.add(child.id);
            groups.push(child);
          }
        }
      }
      subtrees.set(root.id, groups);
    }
    return subtrees.get(root.id);
  };
  const memberLists = new Map<string, KcUser[]>();
  const members = async (group: KcGroup): Promise<KcUser[]> => {
    if (!memberLists.has(group.id)) {
      memberLists.set(group.id, await reader.listGroupMembers(group.id));
    }
    return memberLists.get(group.id);
  };

  const users = new Map<string, ScannedUser>();
  const addUserGrant = (user: KcUser, grant: Grant) => {
    if (!users.has(user.id)) {
      const { id, username, email, enabled, emailVerified, serviceAccountClientId } = user;
      users.set(id, { id, username, email, enabled, emailVerified, serviceAccountClientId, grants: [] });
    }
    addGrant(users.get(user.id).grants, grant);
  };
  const groups = new Map<string, ScannedGroup>();
  const addGroupGrant = (group: KcGroup, memberIds: string[], grant: Grant) => {
    if (!groups.has(group.id)) {
      groups.set(group.id, { id: group.id, path: group.path, memberIds, grants: [] });
    }
    addGrant(groups.get(group.id).grants, grant);
  };

  const compositeRecords: ScannedComposite[] = [];
  for (const node of held) {
    const paths = await reach(node);
    const reaches = [...paths.keys()];
    const composite = node.management ? '' : `composite ${node.label}`;
    const [directUsers, directGroups] =
      node.kind === 'realm'
        ? [await reader.listRealmRoleUsers(node.name), await reader.listRealmRoleGroups(node.name)]
        : [
            await reader.listClientRoleUsers(node.clientUuid, node.name),
            await reader.listClientRoleGroups(node.clientUuid, node.name),
          ];

    for (const user of directUsers) {
      addUserGrant(user, { via: composite || 'direct', reaches });
    }
    for (const holder of directGroups) {
      for (const group of await subtree(holder)) {
        const inherited = group.id !== holder.id;
        const groupMembers = await members(group);
        addGroupGrant(
          group,
          groupMembers.map(({ id }) => id),
          {
            via: [inherited && `inherits ${holder.path}`, composite || (!inherited && 'group role mapping')]
              .filter(Boolean)
              .join(' → '),
            reaches,
          },
        );
        const groupRoute = `group ${group.path}${inherited ? ` (inherits ${holder.path})` : ''}`;
        for (const member of groupMembers) {
          addUserGrant(member, { via: composite ? `${groupRoute} → ${composite}` : groupRoute, reaches });
        }
      }
    }

    if (!node.management) {
      compositeRecords.push({
        name: node.name,
        type: node.kind,
        client: node.clientId,
        paths: Object.fromEntries(paths),
        holders: { users: directUsers.length, groups: directGroups.length },
      });
    }
  }
  onStep('read-holders', `users=${users.size} groups=${groups.size}`);

  return {
    realm,
    truncated: candidates.length > scannedClients.length,
    clientCount: candidates.length,
    clientsScanned: scannedClients.length,
    clients: Object.fromEntries(
      clients.map(({ id, clientId, enabled }) => [id, { clientId, enabled: enabled !== false }]),
    ),
    defaultRole: { name: defaultRole.name, paths: Object.fromEntries(defaultPaths) },
    users: [...users.values()],
    groups: [...groups.values()],
    composites: compositeRecords,
  };
}
