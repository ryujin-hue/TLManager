export const WORKSPACE_ROLES = ['owner', 'admin', 'moderator', 'viewer'] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  moderator: 'Moderator',
  viewer: 'Viewer',
};

export type PermissionAction =
  | 'workspace:update'
  | 'workspace:delete'
  | 'members:manage'
  | 'bots:manage'
  | 'chats:connect'
  | 'chats:operate'
  | 'moderation:configure'
  | 'moderation:operate'
  | 'templates:manage'
  | 'schedule:manage'
  | 'broadcasts:manage'
  | 'settings:manage'
  | 'activity:read';

const MATRIX: Record<PermissionAction, readonly WorkspaceRole[]> = {
  'workspace:update': ['owner', 'admin'],
  'workspace:delete': ['owner'],
  'members:manage': ['owner', 'admin'],
  'bots:manage': ['owner', 'admin'],
  'chats:connect': ['owner', 'admin'],
  'chats:operate': ['owner', 'admin', 'moderator'],
  'moderation:configure': ['owner', 'admin', 'moderator'],
  'moderation:operate': ['owner', 'admin', 'moderator'],
  'templates:manage': ['owner', 'admin'],
  'schedule:manage': ['owner', 'admin'],
  'broadcasts:manage': ['owner', 'admin'],
  'settings:manage': ['owner', 'admin'],
  'activity:read': ['owner', 'admin', 'moderator', 'viewer'],
};

export function isWorkspaceRole(value: string): value is WorkspaceRole {
  return (WORKSPACE_ROLES as readonly string[]).includes(value);
}

export function can(role: WorkspaceRole | null | undefined, action: PermissionAction): boolean {
  if (!role) return false;
  return MATRIX[action].includes(role);
}

export function roleCanManageMembers(role: WorkspaceRole): boolean {
  return can(role, 'members:manage');
}

/** Assignable roles (ownership transfer is intentionally not supported). */
export const ASSIGNABLE_ROLES: readonly WorkspaceRole[] = ['admin', 'moderator', 'viewer'];
