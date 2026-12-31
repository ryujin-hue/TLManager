import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { envStatus } from '@/lib/env';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, Field, Input, PageHeader, Td, Th } from '@/components/ui';
import { deleteAccountAction, deleteWorkspaceAction, updateWorkspaceAction } from '@/app/actions/workspace';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Settings' };

interface ActivityRow {
  id: string;
  action: string;
  summary: string;
  created_at: string;
  actor_user_id: string | null;
}

interface UsageRow {
  bots_count: number;
  chats_count: number;
  messages_sent_this_month: number;
  jobs_this_month: number;
  period_start: string;
}

interface WebhookRow {
  status: string;
  last_received_at: string | null;
}

export default async function SettingsPage() {
  const ctx = await requireWorkspace('/settings');
  const ws = ctx.workspace.id;
  const status = envStatus();
  const [{ data: usageData }, { data: activityData }, { data: webhooksData }, { count: deadJobs }] = await Promise.all([
    ctx.supabase.from('subscription_usage').select('bots_count, chats_count, messages_sent_this_month, jobs_this_month, period_start').eq('workspace_id', ws).maybeSingle(),
    ctx.supabase.from('activity_logs').select('id, action, summary, created_at, actor_user_id').eq('workspace_id', ws).order('created_at', { ascending: false }).limit(50),
    ctx.supabase.from('bot_webhooks').select('status, last_received_at').eq('workspace_id', ws),
    ctx.supabase.from('job_queue').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', 'dead'),
  ]);
  const usage = usageData as UsageRow | null;
  const activity = (activityData ?? []) as ActivityRow[];
  const webhooks = (webhooksData ?? []) as WebhookRow[];
  const canUpdate = can(ctx.role, 'workspace:update');
  const isOwner = can(ctx.role, 'workspace:delete');

  return (
    <div>
      <PageHeader title="Settings" description="Workspace configuration, server configuration status, usage and your audit history." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Workspace" description={`Workspace ID ${ctx.workspace.id}`} />
          <CardBody className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-slate-500">Owner user ID</dt>
                <dd className="break-all text-xs">{ctx.workspace.owner_id}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Created</dt>
                <dd>{formatDateTime(ctx.workspace.created_at)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Your role</dt>
                <dd>{ctx.role}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Members</dt>
                <dd>
                  <Link href="/members">Manage members</Link>
                </dd>
              </div>
            </dl>
            {canUpdate ? (
              <ActionForm action={updateWorkspaceAction}>
                <Field label="Workspace name" htmlFor="workspace_name">
                  <Input id="workspace_name" name="name" defaultValue={ctx.workspace.name} required maxLength={120} />
                </Field>
                <SubmitButton variant="secondary">Rename workspace</SubmitButton>
              </ActionForm>
            ) : (
              <Alert tone="amber">Your role ({ctx.role}) cannot rename the workspace.</Alert>
            )}
            {ctx.memberships.length > 1 ? (
              <p className="text-xs text-slate-500">Use the workspace switcher in the sidebar to open another workspace.</p>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Server configuration" description="Presence checks only. Secret values are never displayed." />
          <CardBody className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone={status.publicOk ? 'green' : 'red'}>Supabase public env: {status.publicOk ? 'configured' : 'missing'}</Badge>
              <Badge tone={status.serverOk ? 'green' : 'red'}>Server secrets: {status.serverOk ? 'configured' : 'missing'}</Badge>
              <Badge tone={(deadJobs ?? 0) > 0 ? 'red' : 'green'}>Dead jobs: {deadJobs ?? 0}</Badge>
              <Badge tone={webhooks.some((w) => w.status === 'active') ? 'green' : 'amber'}>
                Active webhooks: {webhooks.filter((w) => w.status === 'active').length}
              </Badge>
            </div>
            {status.missing.length > 0 ? <Alert tone="red">Missing environment variables: {status.missing.join(', ')}</Alert> : null}
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              <p className="font-medium text-slate-900">Background worker</p>
              <p className="mt-1">
                Schedule a POST request to <code>/api/jobs/process</code> every minute with header <code>Authorization: Bearer &lt;CRON_SECRET&gt;</code>. The worker
                delivers scheduled and recurring messages, runs broadcasts, retries transient failures and applies retention cleanup.
              </p>
            </div>
            <p className="text-xs text-slate-500">
              Setup, webhook and deployment instructions are in <code>docs/DEPLOYMENT.md</code>, <code>docs/TELEGRAM_SETUP.md</code> and{' '}
              <code>docs/SUPABASE_FREE_PLAN.md</code>.
            </p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Measured usage" description="Counters stored in subscription_usage for this workspace. Supabase dashboard metrics (database size, storage, egress) are authoritative for provider limits." />
          <CardBody>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-slate-500">Bots</dt>
                <dd className="font-medium">{usage?.bots_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Chats</dt>
                <dd className="font-medium">{usage?.chats_count ?? 0}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Messages sent (current period)</dt>
                <dd className="font-medium">{usage?.messages_sent_this_month ?? 0}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Jobs queued (current period)</dt>
                <dd className="font-medium">{usage?.jobs_this_month ?? 0}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-slate-500">Counters reset at the start of each month when the worker runs.</p>
          </CardBody>
        </Card>

        {isOwner ? (
          <Card className="border-red-200">
            <CardHeader title="Danger zone" description="These actions cannot be undone." />
            <CardBody className="space-y-5">
              <div>
                <p className="text-sm font-medium text-red-900">Delete workspace</p>
                <p className="mb-2 text-xs text-red-800">
                  Deletes all bots, chats, rules, templates, schedules, broadcasts, jobs and logs in this workspace. Type the exact workspace name
                  <strong> {ctx.workspace.name}</strong> to confirm.
                </p>
                <ActionForm action={deleteWorkspaceAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label htmlFor="delete_workspace_confirmation" className="sr-only">
                      Workspace name
                    </label>
                    <Input id="delete_workspace_confirmation" name="confirmation" placeholder={ctx.workspace.name} autoComplete="off" required />
                  </div>
                  <SubmitButton variant="danger">Delete workspace</SubmitButton>
                </ActionForm>
              </div>
              <div className="border-t border-red-100 pt-4">
                <p className="text-sm font-medium text-red-900">Delete my account</p>
                <p className="mb-2 text-xs text-red-800">
                  Deletes your TLManager account and every workspace you own. Type <strong>DELETE</strong> to confirm. You will be signed out.
                </p>
                <ActionForm action={deleteAccountAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label htmlFor="delete_account_confirmation" className="sr-only">
                      Type DELETE
                    </label>
                    <Input id="delete_account_confirmation" name="confirmation" placeholder="DELETE" autoComplete="off" required />
                  </div>
                  <SubmitButton variant="danger">Delete account</SubmitButton>
                </ActionForm>
              </div>
            </CardBody>
          </Card>
        ) : null}
      </div>

      <Card className="mt-6">
        <CardHeader title="Activity history" description="Latest 50 owner-visible audit entries. Entries older than 90 days are removed by the worker." />
        <CardBody>
          {activity.length === 0 ? (
            <EmptyState title="No activity recorded yet" />
          ) : (
            <DataTable caption="Activity history">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Action</Th>
                  <Th>Summary</Th>
                </tr>
              </thead>
              <tbody>
                {activity.map((entry) => (
                  <tr key={entry.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(entry.created_at)}</Td>
                    <Td>
                      <code className="text-xs">{entry.action}</code>
                    </Td>
                    <Td>{entry.summary}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
