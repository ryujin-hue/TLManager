'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace } from '@/lib/auth';
import { formString } from '@/lib/validation';

export async function markNotificationReadAction(formData: FormData): Promise<void> {
  const ctx = await requireWorkspace('/notifications');
  const id = formString(formData, 'notification_id');
  if (!z.string().uuid().safeParse(id).success) return;
  await ctx.supabase
    .from('notification_records')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id)
    .eq('workspace_id', ctx.workspace.id)
    .or(`user_id.is.null,user_id.eq.${ctx.user.id}`)
    .is('read_at', null);
  revalidatePath('/notifications');
  revalidatePath('/dashboard');
}

export async function markAllNotificationsReadAction(): Promise<void> {
  const ctx = await requireWorkspace('/notifications');
  await ctx.supabase
    .from('notification_records')
    .update({ read_at: new Date().toISOString() })
    .eq('workspace_id', ctx.workspace.id)
    .or(`user_id.is.null,user_id.eq.${ctx.user.id}`)
    .is('read_at', null);
  revalidatePath('/notifications');
  revalidatePath('/dashboard');
}
