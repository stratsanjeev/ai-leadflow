type Row = Record<string, unknown>;
function match(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error('Response scope mismatch');
}

// Check only contract relationships. Provider payloads and arbitrary metadata are opaque.
export function checkScope(path: string, payload: unknown, user: string, header?: string) {
  const [route, query] = path.split('?');
  const [resource, tenant, id, child, nested] = route.split('/');
  const root = payload as Row;
  if (route === 'auth/me') return match((root.user as Row).id, user);
  const org = header || tenant;
  if (!org) return;
  if (header && resource !== 'analytics') match(tenant, header);
  const memberIds = new URLSearchParams(query).get('userIds')?.split(',');
  const leadId = resource === 'leads' ? id : new URLSearchParams(query).get('leadId');
  function visit(value: unknown) {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const row = value as Row;
    if ('organizationId' in row) match(row.organizationId, org);
    if ('organization_id' in row) match(row.organization_id, org);
    if (leadId && 'leadId' in row) match(row.leadId, leadId);
    if (resource === 'orgs' && memberIds && row.userId)
      match(memberIds.includes(String(row.userId)), true);
    if (row.userId && row.user) match((row.user as Row).id, row.userId);
    if (resource === 'orgs' && child === 'me' && row.userId) match(row.userId, user);
    if (row.approval && row.message) {
      const a = row.approval as Row,
        m = row.message as Row;
      if (resource === 'approvals' && id) match(a.id, id);
      match(a.messageId, m.id);
      match(a.leadId, m.leadId);
      if (row.lead) match((row.lead as Row).id, a.leadId);
      for (const h of (row.history as Row[]) || []) {
        match(h.approvalId, a.id);
        match(h.leadId, a.leadId);
        match(h.messageId, a.messageId);
      }
    }
    for (const key of [
      'data',
      'items',
      'lead',
      'message',
      'approval',
      'history',
      'qualification',
      'execution',
      'executions',
    ])
      visit(row[key]);
  }
  visit(root);
  if (resource === 'leads' && id && !child) match(root.id, id);
  if (resource === 'leads' && child === 'notes' && nested && root?.id) match(root.id, nested);
  if (resource === 'automations' && id === 'executions' && child)
    match((root.execution as Row)?.id ?? root.executionId, child);
  if (resource === 'orgs' && nested === 'role') match(root.userId, child);
}
