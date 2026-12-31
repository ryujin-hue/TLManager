import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { ChatChecklist, MessageComposer, type TemplateOption } from '@/components/composer';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, Field, Input, PageHeader, Td, Th, statusTone } from '@/components/ui';
import { createBroadcastAction } from '@/app/actions/messaging';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Broadcasts' };

interface ChatRow {
  id: string;
  title: string;
  type: string;
  status: string;
}

interface CampaignRow {
  id: string;
  name: string;
  status: string;
  total_recipients: number;
  sent_count: number;
  failed_count: number;
  created_at: string;
}

export default async function BroadcastsPage() {
  const ctx = await requireWorkspace('/broadcasts');
  const canManage = can(ctx.role, 'broadcasts:manage');
  const ws = ctx.workspace.id;
  const [{ data: chatsData }, { data: templatesData }, { data: campaignsData }] = await Promise.all([
    ctx.supabase.from('telegram_chats').select('id, title, type, status').eq('workspace_id', ws).order('title'),
    ctx.supabase.from('message_templates').select('id, name, body').eq('workspace_id', ws).order('name'),
    ctx.supabase
      .from('broadcast_campaigns')
      .select('id, name, status, total_recipients, sent_count, failed_count, created_at')
      .eq('workspace_id', ws)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);
  const connectedChats = ((chatsData ?? []) as ChatRow[]).filter((chat) => chat.status === 'connected');
  const templates = (templatesData ?? []) as TemplateOption[];
  const campaigns = (campaignsData ?? []) as CampaignRow[];

  return (
    <div>
      <PageHeader title="Broadcasts" description="Create campaigns, preview them, then send to selected chats with per-destination delivery tracking." />

      {!canManage ? <Alert tone="amber">Your role ({ctx.role}) can view broadcasts but cannot create or control them.</Alert> : null}

      {canManage ? (
        <Card className="mb-6">
          <CardHeader title="New campaign" description="Campaigns are saved as drafts first. Nothing is sent until you start the campaign from its preview page." />
          <CardBody>
            {connectedChats.length === 0 ? (
              <Alert tone="amber">Connect at least one chat before creating a campaign.</Alert>
            ) : (
              <ActionForm action={createBroadcastAction}>
                <Field label="Campaign name" htmlFor="campaign_name">
                  <Input id="campaign_name" name="name" required maxLength={120} placeholder="October update" />
                </Field>
                <MessageComposer templates={templates} name="message_text" id="broadcast_message_text" />
                <ChatChecklist chats={connectedChats} />
                <SubmitButton>Save draft campaign</SubmitButton>
              </ActionForm>
            )}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Campaigns" description="Delivery counts come from per-chat recipient rows." />
        <CardBody>
          {campaigns.length === 0 ? (
            <EmptyState title="No campaigns yet" description="Create a draft campaign above." />
          ) : (
            <DataTable caption="Broadcast campaigns">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Status</Th>
                  <Th>Delivered</Th>
                  <Th>Failed</Th>
                  <Th>Total</Th>
                  <Th>Created</Th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr key={campaign.id}>
                    <Td>
                      <Link href={`/broadcasts/${campaign.id}`} className="font-medium">
                        {campaign.name}
                      </Link>
                    </Td>
                    <Td>
                      <Badge tone={statusTone(campaign.status)}>{campaign.status}</Badge>
                    </Td>
                    <Td>{campaign.sent_count}</Td>
                    <Td>{campaign.failed_count}</Td>
                    <Td>{campaign.total_recipients}</Td>
                    <Td className="whitespace-nowrap">{formatDateTime(campaign.created_at)}</Td>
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
