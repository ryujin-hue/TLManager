import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { ROLE_LABELS } from '@/lib/roles';
import { NavLinks, type NavItem } from '@/components/nav';
import { signOutAction } from '@/app/actions/auth';
import { switchWorkspaceAction } from '@/app/actions/workspace';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireWorkspace();
  const { count: unreadCount } = await ctx.supabase
    .from('notification_records')
    .select('id', { count: 'exact', head: true })
    .eq('workspace_id', ctx.workspace.id)
    .or(`user_id.is.null,user_id.eq.${ctx.user.id}`)
    .is('read_at', null);

  const items: NavItem[] = [
    { href: '/dashboard', label: 'Dashboard' },
    { href: '/bots', label: 'Bots' },
    { href: '/chats', label: 'Chats' },
    { href: '/moderation', label: 'Moderation' },
    { href: '/templates', label: 'Templates' },
    { href: '/schedule', label: 'Schedule' },
    { href: '/broadcasts', label: 'Broadcasts' },
    { href: '/members', label: 'Members' },
    { href: '/notifications', label: 'Notifications', badge: unreadCount ?? 0 },
    { href: '/settings', label: 'Settings' },
  ];

  return (
    <div className="min-h-screen lg:flex">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white px-3 py-4 lg:flex">
        <Link href="/dashboard" className="mb-4 block px-2 text-lg font-semibold tracking-tight text-slate-900 hover:text-slate-900">
          TLManager
        </Link>
        <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="truncate text-sm font-medium text-slate-900" title={ctx.workspace.name}>
            {ctx.workspace.name}
          </p>
          <p className="text-xs text-slate-500">{ROLE_LABELS[ctx.role]} · {ctx.user.email}</p>
          {ctx.memberships.length > 1 ? (
            <form action={switchWorkspaceAction} className="mt-2">
              <label htmlFor="workspace-switch" className="sr-only">
                Switch workspace
              </label>
              <select
                id="workspace-switch"
                name="workspace_id"
                defaultValue={ctx.workspace.id}
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
              >
                {ctx.memberships.map((membership) => (
                  <option key={membership.workspace_id} value={membership.workspace_id}>
                    {membership.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-100">
                Switch workspace
              </button>
            </form>
          ) : null}
        </div>
        <NavLinks items={items} />
        <form action={signOutAction} className="mt-auto pt-4">
          <button type="submit" className="w-full rounded-md px-3 py-2 text-left text-sm text-slate-600 hover:bg-slate-100">
            Sign out
          </button>
        </form>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex items-center justify-between gap-3">
            <Link href="/dashboard" className="text-base font-semibold text-slate-900 hover:text-slate-900">
              TLManager
            </Link>
            <span className="truncate text-xs text-slate-500">{ctx.workspace.name}</span>
          </div>
          <div className="mt-2">
            <NavLinks items={items} />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}
