import { requireWorkspace } from '@/lib/auth';
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from '@/components/ui';
import { Button } from '@/components/ui';
import { markAllNotificationsReadAction, markNotificationReadAction } from '@/app/actions/notifications';
import { formatDateTime } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Notifications' };

interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
  user_id: string | null;
}

export default async function NotificationsPage() {
  const ctx = await requireWorkspace('/notifications');
  const { data } = await ctx.supabase
    .from('notification_records')
    .select('id, type, title, body, read_at, created_at, user_id')
    .eq('workspace_id', ctx.workspace.id)
    .or(`user_id.is.null,user_id.eq.${ctx.user.id}`)
    .order('created_at', { ascending: false })
    .limit(100);
  const notifications = (data ?? []) as NotificationRow[];
  const unread = notifications.filter((n) => !n.read_at);

  return (
    <div>
      <PageHeader
        title="Notifications"
        description="In-app alerts for bot errors, permission changes, join requests, failed jobs and completed campaigns."
        actions={
          unread.length > 0 ? (
            <form action={markAllNotificationsReadAction}>
              <Button variant="secondary">Mark all as read</Button>
            </form>
          ) : undefined
        }
      />

      <Card>
        <CardHeader title="Inbox" description={`${unread.length} unread of ${notifications.length} shown (latest 100). Older read notifications are cleaned up after 60 days.`} />
        <CardBody>
          {notifications.length === 0 ? (
            <EmptyState title="No notifications" description="Alerts about your bots, chats and background jobs appear here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {notifications.map((notification) => (
                <li key={notification.id} className={`flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between ${notification.read_at ? '' : 'bg-brand-50/40 -mx-2 rounded-md px-2'}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {notification.title}
                      {!notification.read_at ? <span className="ml-2 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white">new</span> : null}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-700">{notification.body}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {notification.type} · {formatDateTime(notification.created_at)}
                    </p>
                  </div>
                  {!notification.read_at ? (
                    <form action={markNotificationReadAction} className="shrink-0">
                      <input type="hidden" name="notification_id" value={notification.id} />
                      <Button variant="secondary">Mark read</Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
