import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, PageHeader, Td, Th, statusTone } from '@/components/ui';
import { cancelBroadcastAction, pauseBroadcastAction, resumeBroadcastAction, startBroadcastAction } from '@/app/actions/messaging';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface CampaignRow {
  id: string;
  name: string;
  message_text: string;
  status: string;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
}

interface RecipientRow {
  id: string;
  status: string;
  attempts: number;
  telegram_message_id: number | null;
  error: string | null;
  updated_at: string;
  telegram_chats: { title: string; type: string } | Array<{ title: string; type: string }> | null;
}

export default async function BroadcastDetailPage({ params }: { params: Promise<{ campaignId: string }> }) {
  const { campaignId } = await params;
  const ctx = await requireWorkspace('/broadcasts');
  const ws = ctx.workspace.id;
  const [{ data: campaignData }, { data: recipientsData }] = await Promise.all([
    ctx.supabase
      .from('broadcast_campaigns')
      .select('id, name, message_text, status, total_recipients, sent_count, failed_count, created_at, started_at, completed_at')
      .eq('id', campaignId)
      .eq('workspace_id', ws)
      .maybeSingle(),
    ctx.supabase
      .from('broadcast_recipients')
      .select('id, status, attempts, telegram_message_id, error, updated_at, telegram_chats(title, type)')
      .eq('campaign_id', campaignId)
      .eq('workspace_id', ws)
      .order('updated_at', { ascending: false }),
  ]);
  const campaign = campaignData as CampaignRow | null;
  if (!campaign) notFound();
  const recipients = ((recipientsData ?? []) as RecipientRow[]).map((row) => ({
    ...row,
    chat: Array.isArray(row.telegram_chats) ? row.telegram_chats[0] ?? null : row.telegram_chats,
  }));
  const canManage = can(ctx.role, 'broadcasts:manage');
  const canStart = campaign.status === 'draft';
  const canPause = campaign.status === 'queued' || campaign.status === 'running';
  const canResume = campaign.status === 'paused';
  const canCancel = ['draft', 'queued', 'running', 'paused'].includes(campaign.status);

  return (
    <div>
      <PageHeader
        title={campaign.name}
        description={`Created ${formatDateTime(campaign.created_at)} · ${campaign.total_recipients} destination(s)`}
        actions={
          <Link href="/broadcasts" className="text-sm">
            ← All broadcasts
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Preview"
            description="This is the exact text that will be sent to every selected chat."
            action={<Badge tone={statusTone(campaign.status)}>{campaign.status}</Badge>}
          />
          <CardBody>
            <pre className="whitespace-pre-wrap break-words rounded-md border border-slate-200 bg-slate-50 p-3 font-sans text-sm text-slate-800">{campaign.message_text}</pre>
            <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-slate-500">Delivered</dt>
                <dd className="text-lg font-semibold">{campaign.sent_count}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Failed</dt>
                <dd className="text-lg font-semibold">{campaign.failed_count}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Total</dt>
                <dd className="text-lg font-semibold">{campaign.total_recipients}</dd>
              </div>
            </dl>
            {campaign.started_at ? <p className="mt-3 text-xs text-slate-500">Started {formatDateTime(campaign.started_at)}</p> : null}
            {campaign.completed_at ? <p className="text-xs text-slate-500">Finished {formatDateTime(campaign.completed_at)}</p> : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Controls" description="The worker checks for pause and cancel between every destination." />
          <CardBody className="space-y-3">
            {campaign.status === 'draft' ? (
              <Alert tone="blue">This campaign is a draft. Confirm the preview, then start it. You can cancel remaining destinations at any time while it runs.</Alert>
            ) : null}
            {!canManage ? <Alert tone="amber">Your role ({ctx.role}) cannot control campaigns.</Alert> : null}
            {canManage && canStart ? (
              <ActionForm action={startBroadcastAction} confirmMessage="Start this campaign and send the message to all selected chats?">
                <input type="hidden" name="campaign_id" value={campaign.id} />
                <SubmitButton className="w-full">Start campaign</SubmitButton>
              </ActionForm>
            ) : null}
            {canManage && canPause ? (
              <ActionForm action={pauseBroadcastAction}>
                <input type="hidden" name="campaign_id" value={campaign.id} />
                <SubmitButton variant="secondary" className="w-full">
                  Pause campaign
                </SubmitButton>
              </ActionForm>
            ) : null}
            {canManage && canResume ? (
              <ActionForm action={resumeBroadcastAction}>
                <input type="hidden" name="campaign_id" value={campaign.id} />
                <SubmitButton className="w-full">Resume campaign</SubmitButton>
              </ActionForm>
            ) : null}
            {canManage && canCancel ? (
              <ActionForm action={cancelBroadcastAction} confirmMessage="Cancel this campaign? Pending destinations will not receive the message.">
                <input type="hidden" name="campaign_id" value={campaign.id} />
                <SubmitButton variant="danger" className="w-full">
                  Cancel campaign
                </SubmitButton>
              </ActionForm>
            ) : null}
            {campaign.status === 'completed' || campaign.status === 'failed' || campaign.status === 'cancelled' ? (
              <p className="text-sm text-slate-600">This campaign is finished. See the per-chat results below.</p>
            ) : null}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Per-chat results" description="Delivery is marked “sent” only after Telegram confirms the API call." />
        <CardBody>
          {recipients.length === 0 ? (
            <EmptyState title="No destinations" />
          ) : (
            <DataTable caption="Broadcast recipients">
              <thead>
                <tr>
                  <Th>Chat</Th>
                  <Th>Status</Th>
                  <Th>Attempts</Th>
                  <Th>Message ID</Th>
                  <Th>Last error</Th>
                  <Th>Updated</Th>
                </tr>
              </thead>
              <tbody>
                {recipients.map((recipient) => (
                  <tr key={recipient.id}>
                    <Td>
                      {recipient.chat?.title ?? 'Removed chat'}
                      {recipient.chat ? <span className="block text-xs text-slate-500">{recipient.chat.type}</span> : null}
                    </Td>
                    <Td>
                      <Badge tone={statusTone(recipient.status)}>{recipient.status}</Badge>
                    </Td>
                    <Td>{recipient.attempts}</Td>
                    <Td>{recipient.telegram_message_id ?? '—'}</Td>
                    <Td className="max-w-xs text-xs">{recipient.error ?? '—'}</Td>
                    <Td className="whitespace-nowrap">{formatDateTime(recipient.updated_at)}</Td>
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
