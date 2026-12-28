/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory fake of the
 * supabase-js query builder; dynamic typing is inherent to the fluent chain. */
/**
 * Minimal in-memory stand-in for the Supabase (service-role) client used by the
 * mocked HTTP tests. It implements the fluent chain the services use
 * (select/eq/in/gte/lte/or/order/range/limit/single/maybeSingle/insert/update/
 * delete/upsert + count/head) and mutates an in-memory row store. Rows use
 * snake_case DB column names, matching what the real PostgREST layer returns.
 */
import { randomUUID, createHash } from 'crypto';

export interface Row { [k: string]: any }

type QueryResult = { data: any; error: any; count?: number };
type Op = 'select' | 'insert' | 'update' | 'delete' | 'upsert';
type FilterOp = 'eq' | 'in' | 'gte' | 'lte' | 'gt' | 'lt';
interface Filter { col: string; op: FilterOp; value: any }

const nowIso = () => new Date().toISOString();

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Postgres-ilike emulation supporting % (any), _ (single char), and backslash escapes. */
function ilikeTest(value: unknown, pattern: string): boolean {
  if (value === null || value === undefined) return false;
  let re = '^';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '\\') { re += escapeRegex(pattern[i + 1] ?? ''); i += 2; continue; }
    if (c === '%') { re += '.*'; i += 1; continue; }
    if (c === '_') { re += '.'; i += 1; continue; }
    re += escapeRegex(c); i += 1;
  }
  re += '$';
  return new RegExp(re, 'i').test(String(value));
}

class QueryBuilder {
  private table: string;
  private sb: FakeSupabase;
  private op: Op = 'select';
  private filters: Filter[] = [];
  private orPattern: string | null = null;
  private orders: { col: string; ascending: boolean }[] = [];
  private rangeSpec?: [number, number];
  private limitSpec?: number;
  private singleMode = false;
  private maybeSingleMode = false;
  private countMode = false;
  private head = false;
  private project = (row: Row): Row => ({ ...row });
  private values: any = null;
  private inserted: Row | null = null;
  private upsertConflict: string[] | null = null;

  constructor(sb: FakeSupabase, table: string) {
    this.sb = sb;
    this.table = table;
  }

  select(cols: string | string[] = '*', opts?: { count?: string; head?: boolean }) {
    this.countMode = !!opts?.count;
    this.head = !!opts?.head;
    const fields = (Array.isArray(cols) ? cols.join(',') : cols).trim();
    // Project only after filtering, sorting and slicing, including mutation responses.
    const pick = (names: string) => {
      if (names === '*') return (row: Row) => ({ ...row });
      const columns = names.split(',').map(name => name.trim());
      if (columns.some(name => !/^[a-z_][a-z_0-9]*$/i.test(name))) {
        throw new Error('Unsupported fake Supabase projection: ' + names);
      }
      return (row: Row) => Object.fromEntries(columns.map(name => [name, row[name]]));
    };
    const draft = fields.match(/^([a-z_,]+),organizations\(name\),lead_qualifications!qualification_tenant_lead_fk\(([a-z_,]+)\)$/);
    if (this.table === 'leads' && draft) {
      const leadFields = pick(draft[1]!);
      const qualificationFields = pick(draft[2]!);
      this.project = row => {
        const org = this.sb.rows('organizations').find(o => o.id === row.organization_id);
        const qual = this.sb.rows('lead_qualifications').find(q =>
          q.organization_id === row.organization_id && q.lead_id === row.id);
        return { ...leadFields(row), organizations: org ? { name: org.name } : null,
          lead_qualifications: qual ? qualificationFields(qual) : null };
      };
      return this;
    }
    const relation = fields.match(/^organizations\((.+)\)$/);
    if (relation?.[1] && this.table === 'organization_members') {
      const projectOrg = pick(relation[1].trim());
      this.project = row => {
        const org = this.sb.rows('organizations').find(o => o.id === row.organization_id);
        return { organizations: org ? projectOrg(org) : null };
      };
    } else {
      this.project = pick(fields);
    }
    return this;
  }

  private response(rows: Row[], total = rows.length) {
    const data = this.head ? null : this.singleMode || this.maybeSingleMode
      ? (rows[0] ? this.project(rows[0]) : null)
      : rows.map(this.project);
    return { data, error: null, ...(this.countMode ? { count: total } : {}) };
  }

  eq(col: string, v: any) { this.filters.push({ col, op: 'eq', value: v }); return this; }
  in(col: string, v: any[]) { this.filters.push({ col, op: 'in', value: v }); return this; }
  gte(col: string, v: any) { this.filters.push({ col, op: 'gte', value: v }); return this; }
  lte(col: string, v: any) { this.filters.push({ col, op: 'lte', value: v }); return this; }
  gt(col: string, v: any) { this.filters.push({ col, op: 'gt', value: v }); return this; }
  lt(col: string, v: any) { this.filters.push({ col, op: 'lt', value: v }); return this; }
  or(pattern: string) { this.orPattern = pattern; return this; }
  order(col: string, opts?: { ascending?: boolean }) { this.orders.push({ col, ascending: opts?.ascending ?? true }); return this; }
  range(a: number, b: number) { this.rangeSpec = [a, b]; return this; }
  limit(n: number) { this.limitSpec = n; return this; }
  single() { this.singleMode = true; return this.resolve(); }
  maybeSingle() { this.maybeSingleMode = true; return this.resolve(); }
  insert(v: any) { this.op = 'insert'; this.inserted = this.normalizeInsert(v); return this; }
  update(v: any) { this.op = 'update'; this.values = v; return this; }
  upsert(v: any, opts?: { onConflict?: string }) {
    this.op = 'upsert';
    this.values = v;
    this.upsertConflict = opts?.onConflict ? opts.onConflict.split(',').map((s) => s.trim()) : null;
    return this;
  }
  delete() { this.op = 'delete'; return this; }
  then<TResult = QueryResult, TError = never>(
    onFulfilled?: ((value: QueryResult) => TResult | PromiseLike<TResult>) | null,
    onRejected?: ((reason: unknown) => TError | PromiseLike<TError>) | null,
  ) {
    return this.resolve().then(onFulfilled, onRejected);
  }

  private normalizeInsert(v: any): Row {
    const row: Row = (Array.isArray(v) ? v[0] : v) ?? {};
    if (!row.id) row.id = randomUUID();
    if(this.table==='follow_up_messages') row.review_version=randomUUID();
    if (!row.created_at) row.created_at = nowIso();
    if (!row.updated_at) row.updated_at = nowIso();
    return row;
  }

  private matches(row: Row): boolean {
    const base = this.filters.every((f) => {
      const rv = row[f.col];
      switch (f.op) {
        case 'eq': return rv === f.value;
        case 'in': return Array.isArray(f.value) && f.value.includes(rv);
        case 'gte': return rv != null && String(rv) >= String(f.value);
        case 'lte': return rv != null && String(rv) <= String(f.value);
        case 'gt': return rv != null && String(rv) > String(f.value);
        case 'lt': return rv != null && String(rv) < String(f.value);
        default: return false;
      }
    });
    if (!base) return false;
    if (!this.orPattern) return true;
    return this.orPattern.split(',').some((clause) => {
      const m = clause.match(/^([a-z_]+)\.ilike\.(.+)$/i);
      if (!m) return false;
      return ilikeTest(row[m[1]], m[2]);
    });
  }

  private execute(): QueryResult {
    const rows = this.sb.rows(this.table);
    if (this.op === 'insert') {
      const row = this.inserted!;
      this.sb.rows(this.table).push(row);
      return this.response([row]);
    }
    if (this.op === 'update') {
      const updated = rows.filter((r) => this.matches(r)).map((r) => {
        if (this.table === 'leads' && ['full_name','email','phone','company','lead_source','interested_service','enquiry_message']
          .some(key=>key in this.values && r[key]!==this.values[key])) {
          r.qualification_revision=randomUUID();
          delete r.ticket;
        }
        if(this.table==='leads') r.updated_at=new Date(Math.max(Date.now(), Date.parse(r.updated_at)+1)).toISOString();
        return Object.assign(r, this.values);
      });
      return this.response(updated);
    }
    if (this.op === 'upsert') {
      const conflictCols = this.upsertConflict ?? [];
      const existing = conflictCols.length
        ? rows.find((r) => conflictCols.every((c) => r[c] === this.values[c]))
        : undefined;
      const result = existing ? Object.assign(existing, this.values) : this.normalizeInsert(this.values);
      if (!existing) rows.push(result);
      return this.response([result]);
    }
    if (this.op === 'delete') {
      const remaining: Row[] = [];
      const deleted: Row[] = [];
      for (const r of rows) (this.matches(r) ? deleted : remaining).push(r);
      this.sb.rows(this.table).splice(0, this.sb.rows(this.table).length, ...remaining);
      return this.response(deleted);
    }
    // select
    let result = rows.filter((r) => this.matches(r));
    for (const o of [...this.orders].reverse()) {
      result = [...result].sort((a, b) => {
        const av = a[o.col]; const bv = b[o.col];
        if (av === bv) return 0;
        if (av == null || bv == null) return av == null ? 1 : -1;
        if (o.ascending) return av > bv ? 1 : -1;
        return av < bv ? 1 : -1;
      });
    }
    const total = result.length;
    if (this.rangeSpec) result = result.slice(this.rangeSpec[0], this.rangeSpec[1] + 1);
    else if (this.limitSpec != null) result = result.slice(0, this.limitSpec);
    return this.response(result, total);
  }

  private resolve() { return Promise.resolve(this.execute()); }
}

export class FakeSupabase {
  private tables: Record<string, Row[]> = {};
  lastRpc: { fn: string; args: any } | null = null;
  from(table: string): QueryBuilder { return new QueryBuilder(this, table); }
  rows(table: string): Row[] {
    if (table === 'leads') {
      for (const lead of (this.tables.leads ??= [])) lead.qualification_revision ??= randomUUID();
    }
    if(table==='review_snapshot')return this.rows('approval_queue').map(a=>({
      id:a.id,organization_id:a.organization_id,approval:a,
      lead:this.rows('leads').find(l=>l.organization_id===a.organization_id&&l.id===a.lead_id)??null,
      message:this.rows('follow_up_messages').find(m=>m.organization_id===a.organization_id&&m.id===a.message_id&&m.lead_id===a.lead_id)??null,
      history:this.rows('approval_history').filter(h=>h.organization_id===a.organization_id&&h.approval_id===a.id&&h.lead_id===a.lead_id&&h.message_id===a.message_id)
    }));
    if(table==='approval_summaries')return this.rows('approval_queue').map(a=>{
      const l=this.rows('leads').find(r=>r.organization_id===a.organization_id&&r.id===a.lead_id);
      const m=this.rows('follow_up_messages').find(r=>r.organization_id===a.organization_id&&r.id===a.message_id&&r.lead_id===a.lead_id);
      const organizationId=a.organization_id;
      return {...a,approval:{id:a.id,organizationId,leadId:a.lead_id,messageId:a.message_id,status:a.status,createdAt:a.created_at,revokedAt:a.revoked_at??null},
        lead:l?{id:l.id,organizationId,fullName:l.full_name,company:l.company}:null,
        message:m?{id:m.id,organizationId,leadId:m.lead_id,messageType:m.message_type,channel:m.channel??null,subject:m.subject?.slice(0,120)??null}:null};
    });
    if (table === 'leads_with_qualification') {
      return this.rows('leads').map(lead => {
        const q = this.rows('lead_qualifications').find(row => row.organization_id === lead.organization_id
          && row.lead_id === lead.id && row.input_revision === lead.qualification_revision && row.status === 'completed');
        return { ...lead, ai_score: q?.ai_score ?? null, ai_score_tier: q?.ai_score_tier ?? null };
      });
    }
    return (this.tables[table] ??= []);
  }
  seed(table: string, ...rows: Row[]): void { for (const r of rows) this.rows(table).push(r); }
  reset(): void { this.tables = {}; this.lastRpc = null; }
  get(table: string): Row[] { return [...this.rows(table)]; }

  // In-memory implementation of the Phase 4 atomic RPCs (migration 0006), so the
  // mocked HTTP tests exercise the same authz/stale/transition semantics. The body
  // is synchronous (no awaits) so concurrent calls serialize like FOR UPDATE would.
  async rpc(fn: string, args: any): Promise<{ data: any; error: any }> {
    const hash = (s: string | null, b: string) => createHash('sha256').update(`${s ?? ''}\n${b}`).digest('hex');
    const iso = () => new Date().toISOString();
    try {
      this.lastRpc = { fn, args };
      if (fn === 'submit_public_lead') {
        const input = args.p_input;
        const org = this.rows('organizations').find(o =>
          (!input.organization_id || input.organization_id === o.id)
          && (!input.organization_slug || input.organization_slug === o.slug));
        if (!org || input.website?.trim()) return {data:null,error:null};
        return this.rpc('accept_public_lead',{p_org:org.id,p_input:input});
      }
      if (fn === 'accept_public_lead') {
        const input = args.p_input;
        const email = input.email.trim().toLowerCase();
        if (!this.rows('leads').some(l => l.organization_id === args.p_org && l.email.trim().toLowerCase() === email
          && Date.parse(l.created_at) >= Date.now()-86400000)) {
          const id = randomUUID();
          this.seed('leads', { ...input, id, email, organization_id:args.p_org, created_at:iso(), status:'New',
            enquiry_message:input.message, assigned_to:null, priority:'Normal', is_archived:false, lead_source:'Website Form' });
          this.seed('lead_activities',{lead_id:id, organization_id:args.p_org, activity_type:'created'});
        }
        return {data:null,error:null};
      }
      if (fn === 'claim_qualification' || fn === 'finish_qualification') {
        const lead = this.rows('leads').find(l=>l.id===args.p_lead && l.organization_id===args.p_org);
        const denied = {data:null,error:null};
        if (!lead) return denied;
        if (fn === 'claim_qualification') {
          if (lead.ticket || lead.qualification_revision!==args.p_revision) return denied;
          lead.ticket=randomUUID();
          return {data:lead.ticket,error:null};
        }
        if (lead.ticket!==args.p_token) return denied;
        delete lead.ticket;
        if (!args.p_result) return denied;
        const q = this.rows('lead_qualifications').find(r=>r.lead_id===lead.id && r.organization_id===lead.organization_id);
        const data = Object.assign(q ?? {id:randomUUID(), created_at:iso()},args.p_result,{input_revision:lead.qualification_revision, analyzed_at:iso()});
        if (!q) this.seed('lead_qualifications',data);
        return {data,error:null};
      }

      if (fn === 'transition_approval') {
        const { p_approval_id, p_org_id, p_reviewer, p_new_status, p_notes } = args ?? {};
        const a = this.rows('approval_queue').find((r) => r.id === p_approval_id && r.organization_id === p_org_id);
        if (!a) return { data: { ok: false, error: 'not_found' }, error: null };
        const m = this.rows('organization_members').find((r) => r.organization_id === p_org_id && r.user_id === p_reviewer);
        if (!m) return { data: { ok: false, error: 'forbidden' }, error: null };
        if (p_new_status === 'approved' && m.role !== 'Admin' && m.role !== 'Owner') return { data: { ok: false, error: 'forbidden' }, error: null };
        if (a.status !== 'pending') return { data: { ok: false, error: 'invalid_state', current_status: a.status }, error: null };
        const msg = this.rows('follow_up_messages').find((r) => r.id === a.message_id && r.organization_id === p_org_id);
        if (!msg) return { data: { ok: false, error: 'not_found' }, error: null };
        if(args.p_expected_version !== msg.review_version) return {data:{ok:false,error:'stale'},error:null};
        if ((a.content_hash ?? null) !== hash(msg.subject ?? null, msg.body)) return { data: { ok: false, error: 'stale' }, error: null };
        a.status = p_new_status; a.reviewed_by = p_reviewer; a.reviewed_at = iso(); a.review_notes = p_notes ?? null; a.updated_at = iso();
        msg.status = p_new_status; msg.updated_at = iso();
        this.rows('approval_history').push({ id: randomUUID(), organization_id: p_org_id, approval_id: a.id, lead_id: a.lead_id, message_id: a.message_id, old_status: 'pending', new_status: p_new_status, changed_by: p_reviewer, change_notes: p_notes ?? null, created_at: iso() });
        return { data: { ok: true, approval: a, message: msg }, error: null };
      }
      if (fn === 'edit_draft') {
        const { p_approval_id, p_org_id, p_reviewer, p_subject, p_body } = args ?? {};
        const a = this.rows('approval_queue').find((r) => r.id === p_approval_id && r.organization_id === p_org_id);
        if (!a) return { data: { ok: false, error: 'not_found' }, error: null };
        if (a.status !== 'pending') return { data: { ok: false, error: 'invalid_state', current_status: a.status }, error: null };
        const msg = this.rows('follow_up_messages').find((r) => r.id === a.message_id && r.organization_id === p_org_id);
        if (!msg) return { data: { ok: false, error: 'not_found' }, error: null };
        if(args.p_expected_version !== msg.review_version) return {data:{ok:false,error:'stale'},error:null};
        const lead = this.rows('leads').find((r) => r.id === a.lead_id && r.organization_id === p_org_id);
        const m = this.rows('organization_members').find((r) => r.organization_id === p_org_id && r.user_id === p_reviewer);
        if (!m) return { data: { ok: false, error: 'forbidden' }, error: null };
        const isAdmin = m.role === 'Admin' || m.role === 'Owner';
        const isCreator = msg.created_by === p_reviewer;
        const isAssignee = lead?.assigned_to === p_reviewer;
        if (!isAdmin && !isCreator && !isAssignee) return { data: { ok: false, error: 'forbidden' }, error: null };
        const newSubject = p_subject != null ? p_subject : (msg.subject ?? null);
        const newBody = p_body != null ? p_body : msg.body;
        if (!newBody || !newBody.trim()) return { data: { ok: false, error: 'invalid_body' }, error: null };
        const h = hash(newSubject, newBody);
        msg.subject = newSubject; msg.body = newBody; msg.edited_by = p_reviewer; msg.edited_at = iso(); msg.updated_at = iso();
        msg.review_version=randomUUID(); a.content_hash = h; a.updated_at = iso();
        return { data: { ok: true, content_hash: h, approval: a, message: msg }, error: null };
      }
      if (fn === 'analytics_overview') {
              const { p_from, p_to } = args ?? {};
              if (p_from && p_to && String(p_from) > String(p_to)) {
                return { data: { error: 'invalid_range', message: 'p_from must be <= p_to' }, error: null };
              }
              return { data: {
          organizationId: args?.p_organization_id,
          range: { from: p_from ?? nowIso(), to: p_to ?? nowIso() },
          kpis: { total_leads: 0, qualified_leads: 0, new_leads: 0, hot_leads: 0, warm_leads: 0, cold_leads: 0,
                  converted_leads: 0, conversion_rate: 0, pending_approvals: 0, executed_followups: 0 },
          daily: [], sources: [], pipeline: [],
        }, error: null };
      }
      return { data: null, error: { message: `unknown rpc ${fn}` } };
    } catch (e: any) {
      return { data: null, error: { message: e.message } };
    }
  }
}
