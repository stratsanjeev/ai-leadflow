import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import * as S from '@ai-leadflow/shared';
import { patch, post, useRead, useMemberNames, useMemberPage } from './api';
import {
  Avatar,
  Badge,
  Card,
  Empty,
  Heading,
  Icon,
  Load,
  Modal,
  Pager,
  form,
  memberName,
  useAction,
  useParamsList,
  useSpace,
} from './ui';
const statuses = Object.values(S.LEAD_STATUSES);
function Assignee({ value, filter = false }: { value?: string; filter?: boolean }) {
  const { org } = useSpace(),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState(value ?? '');
  const q = useMemberPage(org, page),
    members = q.data?.data ?? [];

  return (
    <>
      <select
        aria-label={filter ? 'Assigned member' : 'Assigned to'}
        name={filter ? 'assignedTo' : 'assigned_to'}
        value={selected}
        onChange={(e) => setSelected(e.target.value)}
      >
        {selected && !members.some((m) => m.userId === selected) && (
          <option value={selected}>{selected}</option>
        )}
        <option value="">{filter ? 'All members' : 'Unassigned'}</option>
        {members.map((m) => (
          <option key={m.id} value={m.userId}>
            {memberName(m)}
          </option>
        ))}
      </select>
      {q.isError && (
        <button type="button" onClick={() => void q.refetch()}>
          Retry members
        </button>
      )}
      {page > 1 && (
        <button type="button" onClick={() => setPage(page - 1)}>
          Previous members
        </button>
      )}
      {q.data?.pagination.hasMore && (
        <button type="button" onClick={() => setPage(page + 1)}>
          More members
        </button>
      )}
    </>
  );
}
export function LeadEditor({ lead: initial, close }: { lead?: S.LeadResponse; close: () => void }) {
  const [lead] = useState(initial);
  const { org, admin } = useSpace(),
    action = useAction(),
    navigate = useNavigate();
  return (
    <Modal title={lead ? 'Edit lead' : 'Add Lead'} close={close} busy={action.busy}>
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e);
          const fields = {
            ...f,
            phone: f.phone || (lead ? null : undefined),
            interested_service: f.interested_service || (lead ? null : undefined),
            enquiry_message: f.enquiry_message || (lead ? null : undefined),
            assigned_to: admin ? f.assigned_to || (lead ? null : undefined) : undefined,
          };
          const original: Record<string, unknown> = lead
            ? {
                full_name: lead.fullName,
                email: lead.email,
                company: lead.company,
                phone: lead.phone ?? null,
                lead_source: lead.leadSource ?? 'Manual Entry',
                interested_service: lead.interestedService ?? null,
                enquiry_message: lead.enquiryMessage ?? null,
                status: lead.status,
                priority: lead.priority ?? 'Normal',
                assigned_to: lead.assignedTo ?? null,
              }
            : {};
          const changes = Object.fromEntries(
            Object.entries(fields).filter(
              ([k, v]) =>
                v !== undefined &&
                (typeof original[k] === 'string' ? original[k].trim() : original[k]) !== v,
            ),
          );
          if (lead && !Object.keys(changes).length) {
            close();
            return;
          }
          void action.run(
            () =>
              lead
                ? patch(
                    'leads/' + org + '/' + lead.id,
                    S.LeadResponseSchema,
                    S.UpdateLeadSchema.parse({ ...changes, expectedUpdatedAt: lead.updatedAt }),
                  )
                : post('leads/' + org, S.LeadResponseSchema, S.CreateLeadSchema.parse(fields)),
            lead ? 'Lead saved' : 'Lead created',
            (l) => {
              close();
              if (!lead) navigate('/leads/' + l.id);
            },
          );
        }}
      >
        <div className="two">
          <label>
            Full name
            <input name="full_name" maxLength={120} defaultValue={lead?.fullName} required />
          </label>
          <label>
            Company
            <input name="company" required maxLength={120} defaultValue={lead?.company} />
          </label>
          <label>
            Email
            <input type="email" name="email" required defaultValue={lead?.email} />
          </label>
          <label>
            Phone
            <input type="tel" name="phone" defaultValue={lead?.phone ?? ''} />
          </label>
          <label>
            Lead source
            <input name="lead_source" required defaultValue={lead?.leadSource ?? 'Manual Entry'} />
          </label>
          <label>
            Interested service
            <input name="interested_service" defaultValue={lead?.interestedService ?? ''} />
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={lead?.priority ?? 'Normal'}>
              {Object.values(S.LEAD_PRIORITIES).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </label>
          {lead && (
            <label>
              Status
              <select name="status" defaultValue={lead.status}>
                {statuses.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          )}
          {admin && (
            <label>
              Assigned to
              <Assignee value={lead?.assignedTo ?? ''} />
            </label>
          )}
        </div>
        <label>
          Enquiry
          <textarea
            name="enquiry_message"
            defaultValue={lead?.enquiryMessage ?? ''}
            maxLength={5000}
          />
        </label>
        {action.feedback}
        <button className="primary" disabled={action.busy}>
          {lead ? 'Save changes' : 'Create lead'}
        </button>
      </form>
    </Modal>
  );
}
export function Score({ lead }: { lead: S.LeadResponse }) {
  return lead.aiScoreTier && lead.aiScore != null ? (
    <span className="score">
      <strong>{lead.aiScore}</strong>
      <Badge value={lead.aiScoreTier} />
    </span>
  ) : (
    <small>Unscored</small>
  );
}
export default function Leads() {
  const { org, user, admin, members: self } = useSpace(),
    { params, change, page, go } = useParamsList();
  const [edit, setEdit] = useState<S.LeadResponse>();
  const [filters, show] = useState(false);
  const search = new URLSearchParams(params);
  search.delete('create');
  search.set('page', String(page));
  search.set('pageSize', '15');
  const list = useRead('leads/' + org + '?' + search, S.LeadListResponseSchema);
  const members = useMemberNames(org, self, [
    ...(list.data?.data.map((l) => l.assignedTo) ?? []),
    params.get('assignedTo'),
  ]);
  const sort = params.get('sortBy') || 'created_at',
    order = params.get('sortOrder') || 'desc';
  const extra = ['leadSource', 'assignedTo', 'createdFrom', 'createdTo', 'includeArchived'];
  const create = params.has('create');
  function toggle(on: boolean) {
    change({ create: on ? '1' : '', page: String(page) });
  }
  function head(title: string, key: string) {
    return (
      <th aria-sort={key === sort ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          className="plain"
          onClick={() =>
            change({ sortBy: key, sortOrder: sort === key && order === 'asc' ? 'desc' : 'asc' })
          }
        >
          {title}
          <Icon
            name={
              sort !== key ? 'unfold_more' : order === 'asc' ? 'arrow_upward' : 'arrow_downward'
            }
          />
        </button>
      </th>
    );
  }
  return (
    <>
      <Heading title="Leads" sub="Manage your contacts and follow their progress.">
        <button className="primary" onClick={() => toggle(true)}>
          <Icon name="add" />
          Add Lead
        </button>
      </Heading>
      <Card className="flush">
        <div className="toolbar row">
          <form
            key={params.get('q')}
            className="row grow"
            role="search"
            onSubmit={(e) => change({ q: form(e).q })}
          >
            <input
              aria-label="Search leads"
              name="q"
              defaultValue={params.get('q') ?? ''}
              maxLength={200}
              placeholder="Search name, email, company…"
            />
            <button aria-label="Search">
              <Icon name="search" />
            </button>
          </form>
          <select
            aria-label="Status"
            value={params.get('status') ?? ''}
            onChange={(e) => change({ status: e.target.value })}
          >
            <option value="">All statuses</option>
            {statuses.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <select
            aria-label="AI tier"
            value={params.get('aiScoreTier') ?? ''}
            onChange={(e) => change({ aiScoreTier: e.target.value })}
          >
            <option value="">All AI scores</option>
            {['Hot', 'Warm', 'Cold'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <button onClick={() => show(true)}>
            <Icon name="tune" />
            Filters {extra.some((k) => params.has(k)) ? '•' : ''}
          </button>
          {params.size > 0 && <Link to="/leads">Reset</Link>}
        </div>
        {extra.some((k) => params.has(k)) && (
          <div className="row px-4 pb-3">
            {extra
              .filter((k) => params.has(k))
              .map((k) => (
                <button key={k} onClick={() => change({ [k]: '' })}>
                  {k} ·{' '}
                  {k.startsWith('created')
                    ? params.get(k)?.slice(0, 10)
                    : k === 'assignedTo'
                      ? members
                          .filter((m) => m.userId === params.get(k))
                          .map(memberName)
                          .join('') || params.get('assignedTo')
                      : params.get(k)}{' '}
                  ×
                </button>
              ))}
          </div>
        )}
        <div className="mobileSort row">
          <label>
            Sort by
            <select value={sort} onChange={(e) => change({ sortBy: e.target.value })}>
              {[
                'created_at',
                'updated_at',
                'full_name',
                'email',
                'status',
                'priority',
                'ai_score',
                'lead_source',
              ].map((k) => (
                <option key={k} value={k}>
                  {k.replaceAll('_', ' ')}
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => change({ sortOrder: order === 'desc' ? 'asc' : 'desc' })}>
            {order === 'desc' ? 'Descending' : 'Ascending'}
          </button>
        </div>
        <Load q={list}>
          {(r) => (
            <>
              <div className="tableWrap">
                <table>
                  <thead>
                    <tr>
                      {head('Name', 'full_name')}
                      <th>Company</th>
                      {head('Email', 'email')}
                      {head('Source', 'lead_source')}
                      {head('AI Score', 'ai_score')}
                      {head('Status', 'status')}
                      <th>Assigned to</th>
                      {head('Created', 'created_at')}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.data.map((l) => {
                      const m = members.find((m) => m.userId === l.assignedTo);
                      return (
                        <tr key={l.id}>
                          <td>
                            <Link
                              className="row"
                              state={{ back: '/leads?' + params }}
                              to={'/leads/' + l.id}
                            >
                              <Avatar name={l.fullName} />
                              <span>{l.fullName}</span>
                              {l.isArchived ? ' (archived)' : ''}
                            </Link>
                          </td>
                          <td>{l.company}</td>
                          <td>{l.email}</td>
                          <td>{l.leadSource}</td>
                          <td>
                            <Score lead={l} />
                          </td>
                          <td>
                            <Badge value={l.status} />
                          </td>
                          <td>{m ? memberName(m) : (l.assignedTo?.slice(0, 8) ?? '—')}</td>
                          <td>{new Date(l.createdAt).toLocaleDateString()}</td>
                          <td>
                            {admin || l.assignedTo === user ? (
                              <button
                                className="plain"
                                aria-label={'Edit ' + l.fullName}
                                onClick={() => setEdit(l)}
                              >
                                <Icon name="edit" />
                              </button>
                            ) : (
                              <Link to={'/leads/' + l.id}>Open</Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!r.data.length && (
                <Empty>
                  No matching leads. <Link to="/leads">Clear filters</Link>
                </Empty>
              )}
              <Pager page={page} next={r.pagination.hasMore} go={go} total={r.pagination.total} />
            </>
          )}
        </Load>
      </Card>
      {(edit || create) && (
        <LeadEditor
          lead={edit}
          close={() => {
            setEdit(undefined);
            if (create) toggle(false);
          }}
        />
      )}
      {filters && (
        <Modal title="Filter leads" close={() => show(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              const f = form(e);
              change({
                ...f,
                includeArchived: f.includeArchived || '',
                createdFrom: f.createdFrom ? f.createdFrom + 'T00:00:00.000Z' : '',
                createdTo: f.createdTo ? f.createdTo + 'T23:59:59.999Z' : '',
              });
              show(false);
            }}
          >
            <label>
              Lead sources (comma separated)
              <input name="leadSource" defaultValue={params.get('leadSource') ?? ''} />
            </label>
            <label>
              Assigned to
              <Assignee filter value={params.get('assignedTo') ?? ''} />
            </label>
            <label>
              Created from (UTC)
              <input
                type="date"
                name="createdFrom"
                defaultValue={params.get('createdFrom')?.slice(0, 10)}
              />
            </label>
            <label>
              Created through (UTC)
              <input
                type="date"
                name="createdTo"
                defaultValue={params.get('createdTo')?.slice(0, 10)}
              />
            </label>
            <label className="row">
              <input
                type="checkbox"
                name="includeArchived"
                value="true"
                defaultChecked={params.has('includeArchived')}
              />
              Include archived
            </label>
            <button className="primary">Apply filters</button>
          </form>
        </Modal>
      )}
    </>
  );
}
