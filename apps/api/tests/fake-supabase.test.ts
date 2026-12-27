import { describe, expect, it } from 'vitest';
import { FakeSupabase } from './fake-supabase.js';

describe('Supabase projection fidelity', () => {
  it('filters and sorts on hidden fields before projecting the requested page', async () => {
    const db = new FakeSupabase();
    db.seed('leads',
      { id: 'a', organization_id: 'org', priority: 1 },
      { id: 'b', organization_id: 'org', priority: 2 },
      { id: 'c', organization_id: 'other', priority: 3 },
    );
    const page = await db.from('leads').select('id', { count: 'exact' })
      .eq('organization_id', 'org').order('priority', { ascending: false }).range(0, 0);
    expect(page).toEqual({ data: [{ id: 'b' }], count: 2, error: null });
    const head = await db.from('leads').select('*', { head: true, count: 'exact' });
    expect(head.data).toBeNull();
    expect(head.count).toBe(3);
  });

  it('projects returned rows without removing stored columns', async () => {
    const db = new FakeSupabase();
    const created = await db.from('follow_up_messages')
      .insert({ id: 'draft', lead_id: 'lead', body: 'Hello' }).select('id, lead_id').single();
    expect(created.data).toEqual({ id: 'draft', lead_id: 'lead' });
    const selected = await db.from('follow_up_messages').select(['body']).maybeSingle();
    expect(selected.data).toEqual({ body: 'Hello' });
    const full = await db.from('follow_up_messages').select('*').single();
    expect(full.data).toMatchObject({ id: 'draft', lead_id: 'lead', body: 'Hello' });
  });

  it('projects the organization relation used by the membership query', async () => {
    const db = new FakeSupabase();
    db.seed('organizations', { id: 'org', name: 'Example', slug: 'private' });
    db.seed('organization_members', { organization_id: 'org', user_id: 'user' });
    const result = await db.from('organization_members').select('organizations(id, name)');
    expect(result.data).toEqual([{ organizations: { id: 'org', name: 'Example' } }]);
  });
});
