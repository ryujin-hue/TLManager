import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { MessageComposer, type TemplateOption } from '@/components/composer';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, Field, Input, PageHeader, Select, Td, Th, statusTone } from '@/components/ui';
import {
  cancelScheduledAction,
  createRecurringAction,
  deleteRecurringAction,
  scheduleMessageAction,
  toggleRecurringAction,
} from '@/app/actions/messaging';
import { COMMON_TIMEZONES } from '@/lib/scheduling/timezones';
import { formatDateTime, truncate } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Schedule' };

interface ChatRow {
  id: string;
  title: string;
  type: string;
  status: string;
}

interface ScheduledRow {
  id: string;
  chat_id: string;
  message_text: string;
  scheduled_for: string;
  timezone: string;
  status: string;
  error: string | null;
  telegram_chats: { title: string } | Array<{ title: string }> | null;
}

interface RecurringRow {
  id: string;
  name: string;
  message_text: string;
  recurrence: string;
  time_of_day: string;
  day_of_week: number | null;
  day_of_month: number | null;
  timezone: string;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  telegram_chats: { title: string } | Array<{ title: string }> | null;
}

export default async function SchedulePage() {
  const ctx = await requireWorkspace('/schedule');
  const canManage = can(ctx.role, 'schedule:manage');
  const ws = ctx.workspace.id;

  const [{ data: chatsData }, { data: templatesData }, { data: scheduledData }, { data: recurringData }] = await Promise.all([
    ctx.supabase.from('telegram_chats').select('id, title, type, status').eq('workspace_id', ws).order('title'),
    ctx.supabase.from('message_templates').select('id, name, body').eq('workspace_id', ws).order('name'),
    ctx.supabase
      .from('scheduled_messages')
      .select('id, chat_id, message_text, scheduled_for, timezone, status, error, telegram_chats(title)')
      .eq('workspace_id', ws)
      .order('scheduled_for', { ascending: false })
      .limit(50),
    ctx.supabase
      .from('recurring_tasks')
      .select('id, name, message_text, recurrence, time_of_day, day_of_week, day_of_month, timezone, enabled, next_run_at, last_run_at, telegram_chats(title)')
      .eq('workspace_id', ws)
      .order('created_at', { ascending: false })
      .limit(50),
  ]);

  const connectedChats = ((chatsData ?? []) as ChatRow[]).filter((chat) => chat.status === 'connected');
  const templates = (templatesData ?? []) as TemplateOption[];
  const scheduled = ((scheduledData ?? []) as ScheduledRow[]).map((row) => ({
    ...row,
    chatTitle: Array.isArray(row.telegram_chats) ? row.telegram_chats[0]?.title ?? 'Unknown chat' : row.telegram_chats?.title ?? 'Unknown chat',
  }));
  const recurring = ((recurringData ?? []) as RecurringRow[]).map((row) => ({
    ...row,
    chatTitle: Array.isArray(row.telegram_chats) ? row.telegram_chats[0]?.title ?? 'Unknown chat' : row.telegram_chats?.title ?? 'Unknown chat',
  }));

  return (
    <div>
      <PageHeader
        title="Schedule"
        description="Schedule one-time messages and recurring posts. Times are saved in UTC and jobs run through the durable worker."
      />

      {!canManage ? <Alert tone="amber">Your role ({ctx.role}) can view the schedule but cannot change it.</Alert> : null}
      <div className="mb-4">
        <Alert tone="blue">
          Sending requires the background worker to call <code>/api/jobs/process</code> with the CRON_SECRET (every minute is recommended). See
          docs/DEPLOYMENT.md.
        </Alert>
      </div>

      {canManage ? (
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Schedule a message" description="Pick a chat, write the message (or use a template), choose the local time and timezone." />
            <CardBody>
              {connectedChats.length === 0 ? (
                <Alert tone="amber">Connect a chat on the Chats page first.</Alert>
              ) : (
                <ActionForm action={scheduleMessageAction}>
                  <Field label="Chat" htmlFor="schedule_chat">
                    <Select id="schedule_chat" name="chat_id" required>
                      {connectedChats.map((chat) => (
                        <option key={chat.id} value={chat.id}>
                          {chat.title} ({chat.type})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <MessageComposer templates={templates} name="message_text" id="schedule_message_text" />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Date and time" htmlFor="schedule_at" hint="Local time in the chosen timezone.">
                      <Input id="schedule_at" name="scheduled_at" type="datetime-local" required />
                    </Field>
                    <Field label="Timezone" htmlFor="schedule_timezone">
                      <Select id="schedule_timezone" name="timezone" defaultValue="UTC">
                        {COMMON_TIMEZONES.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <SubmitButton>Schedule message</SubmitButton>
                </ActionForm>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Create a recurring post" description="Daily, weekly or monthly messages at a local time. Monthly days are limited to 1–28." />
            <CardBody>
              {connectedChats.length === 0 ? (
                <Alert tone="amber">Connect a chat on the Chats page first.</Alert>
              ) : (
                <ActionForm action={createRecurringAction}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Name" htmlFor="recurring_name">
                      <Input id="recurring_name" name="name" required maxLength={120} placeholder="Daily rules reminder" />
                    </Field>
                    <Field label="Chat" htmlFor="recurring_chat">
                      <Select id="recurring_chat" name="chat_id" required>
                        {connectedChats.map((chat) => (
                          <option key={chat.id} value={chat.id}>
                            {chat.title} ({chat.type})
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <MessageComposer templates={templates} name="message_text" id="recurring_message_text" />
                  <div className="grid gap-2 sm:grid-cols-3">
                    <Field label="Repeats" htmlFor="recurring_type">
                      <Select id="recurring_type" name="recurrence" defaultValue="daily">
                        <option value="daily">Every day</option>
                        <option value="weekly">Every week</option>
                        <option value="monthly">Every month</option>
                      </Select>
                    </Field>
                    <Field label="Time (HH:mm)" htmlFor="recurring_time">
                      <Input id="recurring_time" name="time_of_day" type="time" required defaultValue="09:00" />
                    </Field>
                    <Field label="Timezone" htmlFor="recurring_timezone">
                      <Select id="recurring_timezone" name="timezone" defaultValue="UTC">
                        {COMMON_TIMEZONES.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Weekday (for weekly)" htmlFor="recurring_dow">
                      <Select id="recurring_dow" name="day_of_week" defaultValue="-1">
                        <option value="-1">Not used</option>
                        <option value="1">Monday</option>
                        <option value="2">Tuesday</option>
                        <option value="3">Wednesday</option>
                        <option value="4">Thursday</option>
                        <option value="5">Friday</option>
                        <option value="6">Saturday</option>
                        <option value="0">Sunday</option>
                      </Select>
                    </Field>
                    <Field label="Day of month (for monthly)" htmlFor="recurring_dom">
                      <Select id="recurring_dom" name="day_of_month" defaultValue="-1">
                        <option value="-1">Not used</option>
                        {Array.from({ length: 28 }, (_, index) => index + 1).map((day) => (
                          <option key={day} value={day}>
                            Day {day}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <SubmitButton>Create recurring post</SubmitButton>
                </ActionForm>
              )}
            </CardBody>
          </Card>
        </div>
      ) : null}

      <Card className="mb-6">
        <CardHeader title="Scheduled messages" description="One-time messages. Cancel removes the queued job before it runs." />
        <CardBody>
          {scheduled.length === 0 ? (
            <EmptyState title="No scheduled messages" />
          ) : (
            <DataTable caption="Scheduled messages">
              <thead>
                <tr>
                  <Th>When (UTC)</Th>
                  <Th>Chat</Th>
                  <Th>Message</Th>
                  <Th>Status</Th>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {scheduled.map((item) => (
                  <tr key={item.id}>
                    <Td className="whitespace-nowrap">
                      {formatDateTime(item.scheduled_for, item.timezone)}
                      <span className="block text-xs text-slate-500">{item.timezone}</span>
                    </Td>
                    <Td>{item.chatTitle}</Td>
                    <Td className="max-w-xs">
                      {truncate(item.message_text, 90)}
                      {item.error ? <span className="block text-xs text-red-700">{item.error}</span> : null}
                    </Td>
                    <Td>
                      <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                    </Td>
                    <Td>
                      {canManage && item.status === 'scheduled' ? (
                        <ActionForm action={cancelScheduledAction} confirmMessage="Cancel this scheduled message?">
                          <input type="hidden" name="scheduled_message_id" value={item.id} />
                          <SubmitButton variant="danger">Cancel</SubmitButton>
                        </ActionForm>
                      ) : (
                        '—'
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Recurring posts" description="Pause stops future runs. Delete removes the task and its queued job." />
        <CardBody>
          {recurring.length === 0 ? (
            <EmptyState title="No recurring posts" />
          ) : (
            <DataTable caption="Recurring posts">
              <thead>
                <tr>
                  <Th>Name</Th>
                  <Th>Chat</Th>
                  <Th>Schedule</Th>
                  <Th>Next run (UTC)</Th>
                  <Th>Status</Th>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {recurring.map((task) => (
                  <tr key={task.id}>
                    <Td>
                      {task.name}
                      <span className="block max-w-xs text-xs text-slate-500">{truncate(task.message_text, 60)}</span>
                    </Td>
                    <Td>{task.chatTitle}</Td>
                    <Td>
                      {task.recurrence} at {task.time_of_day} ({task.timezone})
                    </Td>
                    <Td className="whitespace-nowrap">{task.next_run_at ? formatDateTime(task.next_run_at) : '—'}</Td>
                    <Td>
                      <Badge tone={task.enabled ? 'green' : 'amber'}>{task.enabled ? 'enabled' : 'paused'}</Badge>
                    </Td>
                    <Td>
                      {canManage ? (
                        <div className="flex flex-wrap gap-2">
                          <ActionForm action={toggleRecurringAction}>
                            <input type="hidden" name="task_id" value={task.id} />
                            <input type="hidden" name="enable" value={task.enabled ? 'false' : 'true'} />
                            <SubmitButton variant="secondary">{task.enabled ? 'Pause' : 'Resume'}</SubmitButton>
                          </ActionForm>
                          <ActionForm action={deleteRecurringAction} confirmMessage={`Delete recurring post "${task.name}"?`}>
                            <input type="hidden" name="task_id" value={task.id} />
                            <SubmitButton variant="danger">Delete</SubmitButton>
                          </ActionForm>
                        </div>
                      ) : (
                        '—'
                      )}
                    </Td>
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
