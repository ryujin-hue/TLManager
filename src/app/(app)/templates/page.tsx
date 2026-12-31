import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Textarea } from '@/components/ui';
import { createTemplateAction, deleteTemplateAction } from '@/app/actions/messaging';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Templates' };

interface TemplateRow {
  id: string;
  name: string;
  body: string;
  created_at: string;
}

export default async function TemplatesPage() {
  const ctx = await requireWorkspace('/templates');
  const { data } = await ctx.supabase
    .from('message_templates')
    .select('id, name, body, created_at')
    .eq('workspace_id', ctx.workspace.id)
    .order('name');
  const templates = (data ?? []) as TemplateRow[];
  const canManage = can(ctx.role, 'templates:manage');

  return (
    <div>
      <PageHeader title="Message templates" description="Reusable message bodies for scheduled posts and broadcasts." />

      {!canManage ? <Alert tone="amber">Your role ({ctx.role}) can view templates but cannot change them.</Alert> : null}

      {canManage ? (
        <Card className="mb-6">
          <CardHeader title="New template" description="Templates are limited to 4096 characters, the Telegram message limit." />
          <CardBody>
            <ActionForm action={createTemplateAction}>
              <Field label="Name" htmlFor="template_name">
                <Input id="template_name" name="name" required maxLength={120} placeholder="Weekly announcement" />
              </Field>
              <Field label="Message body" htmlFor="template_body">
                <Textarea id="template_body" name="body" required maxLength={4096} placeholder="Write the reusable message…" />
              </Field>
              <SubmitButton>Save template</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      ) : null}

      {templates.length === 0 ? (
        <EmptyState title="No templates yet" description="Create a template to reuse it when scheduling messages and creating broadcasts." />
      ) : (
        <div className="space-y-4">
          {templates.map((template) => (
            <Card key={template.id}>
              <CardHeader title={template.name} description={`Created ${formatDateTime(template.created_at)}`} />
              <CardBody className="space-y-3">
                <pre className="whitespace-pre-wrap break-words rounded-md bg-slate-50 p-3 font-sans text-sm text-slate-800">{template.body}</pre>
                {canManage ? (
                  <ActionForm action={deleteTemplateAction} confirmMessage={`Delete template "${template.name}"?`}>
                    <input type="hidden" name="template_id" value={template.id} />
                    <SubmitButton variant="danger">Delete template</SubmitButton>
                  </ActionForm>
                ) : null}
              </CardBody>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
