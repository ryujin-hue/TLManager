import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * RLS integration test. Runs only when SUPABASE_TEST_URL and
 * SUPABASE_TEST_SERVICE_ROLE_KEY are set. Requires the migrations to be applied.
 */
const url = process.env.SUPABASE_TEST_URL;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;
const anonKey = process.env.SUPABASE_TEST_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);

const suite = enabled ? describe : describe.skip;

suite('workspace isolation (RLS integration)', () => {
  const password = `Test-${randomUUID()}-pass`;
  const emailA = `tlmanager-test-a-${randomUUID()}@example.com`;
  const emailB = `tlmanager-test-b-${randomUUID()}@example.com`;
  let admin: SupabaseClient;
  let clientA: SupabaseClient;
  let clientB: SupabaseClient;
  let userAId = '';
  let userBId = '';
  let workspaceAId = '';
  let workspaceBId = '';
  let templateAId = '';
  const createdWorkspaces: string[] = [];
  const createdUsers: string[] = [];

  beforeAll(async () => {
    admin = createClient(url as string, serviceKey as string, { auth: { autoRefreshToken: false, persistSession: false } });

    const createdA = await admin.auth.admin.createUser({ email: emailA, password, email_confirm: true });
    const createdB = await admin.auth.admin.createUser({ email: emailB, password, email_confirm: true });
    if (createdA.error || !createdA.data.user) throw new Error(`createUser A failed: ${createdA.error?.message}`);
    if (createdB.error || !createdB.data.user) throw new Error(`createUser B failed: ${createdB.error?.message}`);
    userAId = createdA.data.user.id;
    userBId = createdB.data.user.id;
    createdUsers.push(userAId, userBId);

    clientA = createClient(url as string, anonKey as string, { auth: { autoRefreshToken: false, persistSession: false } });
    clientB = createClient(url as string, anonKey as string, { auth: { autoRefreshToken: false, persistSession: false } });

    const signInA = await clientA.auth.signInWithPassword({ email: emailA, password });
    const signInB = await clientB.auth.signInWithPassword({ email: emailB, password });
    if (signInA.error) throw new Error(`signIn A failed: ${signInA.error.message}`);
    if (signInB.error) throw new Error(`signIn B failed: ${signInB.error.message}`);

    const wsA = await clientA.from('workspaces').insert({ name: 'RLS Test A', owner_id: userAId }).select('id').single();
    const wsB = await clientB.from('workspaces').insert({ name: 'RLS Test B', owner_id: userBId }).select('id').single();
    if (wsA.error || !wsA.data) throw new Error(`workspace A insert failed: ${wsA.error?.message}`);
    if (wsB.error || !wsB.data) throw new Error(`workspace B insert failed: ${wsB.error?.message}`);
    workspaceAId = (wsA.data as { id: string }).id;
    workspaceBId = (wsB.data as { id: string }).id;
    createdWorkspaces.push(workspaceAId, workspaceBId);

    const tpl = await clientA
      .from('message_templates')
      .insert({ workspace_id: workspaceAId, name: 'Secret template', body: 'Only workspace A can see this' })
      .select('id')
      .single();
    if (tpl.error || !tpl.data) throw new Error(`template insert failed: ${tpl.error?.message}`);
    templateAId = (tpl.data as { id: string }).id;
  });

  afterAll(async () => {
    if (admin) {
      for (const workspaceId of createdWorkspaces) {
        await admin.from('workspaces').delete().eq('id', workspaceId);
      }
      for (const userId of createdUsers) {
        await admin.auth.admin.deleteUser(userId);
      }
    }
  });

  it('does not let a user create a workspace for someone else', async () => {
    const { error } = await clientB.from('workspaces').insert({ name: 'Forged', owner_id: userAId });
    expect(error).not.toBeNull();
  });

  it('hides another workspace and its rows', async () => {
    const workspaces = await clientB.from('workspaces').select('id').eq('id', workspaceAId);
    expect(workspaces.data ?? []).toHaveLength(0);

    const templates = await clientB.from('message_templates').select('id').eq('workspace_id', workspaceAId);
    expect(templates.data ?? []).toHaveLength(0);

    const logs = await clientB.from('activity_logs').select('id').eq('workspace_id', workspaceAId);
    expect(logs.data ?? []).toHaveLength(0);
  });

  it('does not let a user update or delete another workspace row', async () => {
    const update = await clientB.from('message_templates').update({ name: 'Hacked' }).eq('id', templateAId).select('id');
    expect(update.data ?? []).toHaveLength(0);

    const remove = await clientB.from('message_templates').delete().eq('id', templateAId).select('id');
    expect(remove.data ?? []).toHaveLength(0);

    const stillThere = await clientA.from('message_templates').select('id, name').eq('id', templateAId).single();
    expect(stillThere.error).toBeNull();
    expect((stillThere.data as { name: string }).name).toBe('Secret template');
  });

  it('does not let a user insert rows into another workspace', async () => {
    const insert = await clientB.from('message_templates').insert({ workspace_id: workspaceAId, name: 'Injected', body: 'nope' }).select('id');
    expect(insert.error).not.toBeNull();
    expect(insert.data ?? []).toHaveLength(0);
  });

  it('does not expose encrypted bot token columns to the client role', async () => {
    const { error } = await clientA.from('telegram_bots').select('token_ciphertext').limit(1);
    expect(error).not.toBeNull();
  });

  it('lets a member read its own workspace', async () => {
    const own = await clientA.from('workspaces').select('id, name').eq('id', workspaceAId).single();
    expect(own.error).toBeNull();
    expect((own.data as { name: string }).name).toBe('RLS Test A');

    const ownTemplate = await clientA.from('message_templates').select('id').eq('id', templateAId);
    expect(ownTemplate.data ?? []).toHaveLength(1);

    // Workspace B is independent.
    const ownB = await clientB.from('workspaces').select('id').eq('id', workspaceBId).single();
    expect(ownB.error).toBeNull();
  });
});
