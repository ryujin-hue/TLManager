import { requireWorkspace } from '@/lib/auth';
import { ASSIGNABLE_ROLES, can, ROLE_LABELS, type WorkspaceRole } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, Field, Input, PageHeader, Select, Td, Th } from '@/components/ui';
import { addMemberAction, removeMemberAction, updateMemberRoleAction } from '@/app/actions/workspace';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Members' };

interface MemberRow {
  id: string;
  user_id: string;
  role: WorkspaceRole;
  created_at: string;
  profiles: { email: string | null; display_name: string | null } | Array<{ email: string | null; display_name: string | null }> | null;
}

const ROLE_HELP: Record<WorkspaceRole, string> = {
  owner: 'Full control, including workspace deletion and member management.',
  admin: 'Manages bots, chats, moderation, messages, broadcasts and members (except admins).',
  moderator: 'Runs chat operations, moderation and join requests.',
  viewer: 'Read-only access to the workspace.',
};

export default async function MembersPage() {
  const ctx = await requireWorkspace('/members');
  const { data } = await ctx.supabase
    .from('workspace_members')
    .select('id, user_id, role, created_at, profiles(email, display_name)')
    .eq('workspace_id', ctx.workspace.id)
    .order('created_at');
  const members = ((data ?? []) as MemberRow[]).map((row) => ({
    ...row,
    profile: Array.isArray(row.profiles) ? row.profiles[0] ?? null : row.profiles,
  }));
  const canManage = can(ctx.role, 'members:manage');

  return (
    <div>
      <PageHeader title="Workspace members" description="People with access to this workspace. Roles are enforced on the server and by Row Level Security." />

      {!canManage ? <Alert tone="amber">Your role ({ctx.role}) can view members but cannot change them.</Alert> : null}

      <Card className="mb-6">
        <CardHeader title="Members" description={`${members.length} member(s) in "${ctx.workspace.name}".`} />
        <CardBody>
          <DataTable caption="Workspace members">
            <thead>
              <tr>
                <Th>Member</Th>
                <Th>Role</Th>
                <Th>Joined</Th>
                {canManage ? <Th>Manage</Th> : null}
              </tr>
            </thead>
            <tbody>
              {members.map((member) => {
                const isOwner = member.role === 'owner';
                const isSelf = member.user_id === ctx.user.id;
                const canEdit = canManage && !isOwner && !isSelf && (member.role !== 'admin' || ctx.role === 'owner');
                return (
                  <tr key={member.id}>
                    <Td>
                      <span className="font-medium text-slate-900">{member.profile?.display_name ?? member.profile?.email ?? 'Unknown user'}</span>
                      <span className="block text-xs text-slate-500">{member.profile?.email ?? 'email not visible'}</span>
                    </Td>
                    <Td>
                      <Badge tone={isOwner ? 'blue' : member.role === 'admin' ? 'green' : member.role === 'moderator' ? 'amber' : 'slate'}>
                        {ROLE_LABELS[member.role]}
                      </Badge>
                      <span className="block max-w-xs text-xs text-slate-500">{ROLE_HELP[member.role]}</span>
                    </Td>
                    <Td className="whitespace-nowrap">{formatDateTime(member.created_at)}</Td>
                    {canManage ? (
                      <Td>
                        {canEdit ? (
                          <div className="flex flex-col gap-2">
                            <ActionForm action={updateMemberRoleAction} className="flex items-end gap-2">
                              <input type="hidden" name="member_id" value={member.id} />
                              <div>
                                <label htmlFor={`role_${member.id}`} className="sr-only">
                                  Role
                                </label>
                                <Select id={`role_${member.id}`} name="role" defaultValue={member.role} className="mt-0">
                                  {ASSIGNABLE_ROLES.filter((role) => role !== 'admin' || ctx.role === 'owner').map((role) => (
                                    <option key={role} value={role}>
                                      {ROLE_LABELS[role]}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <SubmitButton variant="secondary">Save</SubmitButton>
                            </ActionForm>
                            <ActionForm action={removeMemberAction} confirmMessage={`Remove this member from "${ctx.workspace.name}"?`}>
                              <input type="hidden" name="member_id" value={member.id} />
                              <SubmitButton variant="danger">Remove</SubmitButton>
                            </ActionForm>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-500">{isSelf ? 'You' : isOwner ? 'Owner role is fixed' : 'Owner only'}</span>
                        )}
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </DataTable>
        </CardBody>
      </Card>

      {canManage ? (
        <Card>
          <CardHeader
            title="Add a member"
            description="The person must already have a TLManager account with this email. Invitations by email link are not implemented."
          />
          <CardBody>
            <ActionForm action={addMemberAction} className="grid gap-3 sm:grid-cols-[1fr_180px_auto] sm:items-end">
              <Field label="Email" htmlFor="member_email">
                <Input id="member_email" name="email" type="email" required placeholder="member@example.com" />
              </Field>
              <Field label="Role" htmlFor="member_role">
                <Select id="member_role" name="role" defaultValue="moderator">
                  {ASSIGNABLE_ROLES.filter((role) => role !== 'admin' || ctx.role === 'owner').map((role) => (
                    <option key={role} value={role}>
                      {ROLE_LABELS[role]}
                    </option>
                  ))}
                </Select>
              </Field>
              <SubmitButton>Add member</SubmitButton>
            </ActionForm>
            <div className="mt-4">
              <EmptyState title="Role summary" description="Moderators run chat actions, moderation and join requests. Admins manage everything except deleting the workspace and changing admins. Viewers can only read." />
            </div>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
