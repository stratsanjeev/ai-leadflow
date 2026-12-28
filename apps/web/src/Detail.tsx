import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import * as S from '@ai-leadflow/shared';
import { Failure, patch, post, useRead, useMemberNames } from './api';
import {
  Avatar,
  Badge,
  Card,
  Empty,
  Icon,
  Load,
  Modal,
  Pager,
  fmt,
  form,
  memberName,
  useAction,
  useSpace,
} from './ui';
import { LeadEditor, Score } from './Leads';

export function Generate({
  id,
  previous,
  close,
}: {
  id: string;
  previous?: S.ApprovalListItem['message'];
  close: () => void;
}) {
  const { org } = useSpace(),
    action = useAction(),
    navigate = useNavigate();
  return (
    <Modal
      title={previous ? 'Regenerate draft' : 'Generate Follow-up'}
      close={close}
      busy={action.busy}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          const values = form(e);
          const path =
            'leads/' +
            org +
            '/' +
            id +
            '/messages' +
            (previous ? '/' + previous.id + '/regenerate' : '');
          void action.run(
            () =>
              post(
                path,
                S.GenerateMessageResponseSchema,
                (previous
                  ? S.RegenerateMessageRequestSchema
                  : S.GenerateMessageRequestSchema
                ).parse(values),
              ),
            'Draft ready for review',
            (r) => {
              close();
              navigate('/approvals/' + r.approval.id);
            },
          );
        }}
      >
        <p>
          {previous
            ? 'Creates a separate draft. The original approval remains in its current state.'
            : 'Generate a draft for human review. Nothing will be sent.'}
        </p>
        <label>
          Message type
          <select name="messageType" defaultValue={previous?.messageType}>
            {Object.values(S.MESSAGE_TYPES).map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </label>
        <label>
          Channel
          <select name="channel" defaultValue={previous?.channel ?? 'email'}>
            <option value="email">Email</option>
            <option value="whatsapp">WhatsApp</option>
          </select>
        </label>
        <label>
          Tone
          <input name="tone" maxLength={120} placeholder="Friendly and concise" />
        </label>
        {action.feedback}
        <button className="primary" disabled={action.busy}>
          {action.busy ? 'Generating…' : 'Generate draft'}
        </button>
      </form>
    </Modal>
  );
}
function Notes({ path }: { path: string }) {
  const [page, set] = useState(1),
    [note, write] = useState(''),
    action = useAction();
  const q = useRead(path + '/notes?pageSize=5&page=' + page, S.LeadNoteListResponseSchema);
  return (
    <Card title="Internal Notes">
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(
            () =>
              post(
                path + '/notes',
                S.LeadNoteResponseSchema,
                S.CreateLeadNoteSchema.parse({ content: note.trim() }),
              ),
            'Note added',
            () => {
              write('');
              set(1);
            },
          );
        }}
      >
        <textarea
          aria-label="Note"
          placeholder="Add a private team note…"
          required
          maxLength={5000}
          value={note}
          onChange={(e) => write(e.target.value)}
        />
        {action.feedback}
        <button className="primary self-end" disabled={action.busy || !note.trim()}>
          Add note
        </button>
      </form>
      <Load q={q}>
        {(r) => (
          <>
            {r.data.map((n) => (
              <div key={n.id} className="item">
                <div>
                  <small>{fmt(n.createdAt)}</small>
                  <div className="prose">{n.content}</div>
                </div>
              </div>
            ))}
            {!r.data.length && <Empty>No notes yet.</Empty>}
            {r.pagination.totalPages > 1 && (
              <Pager page={page} next={r.pagination.hasMore} go={set} />
            )}
          </>
        )}
      </Load>
    </Card>
  );
}
function History({ id, path }: { id: string; path: string }) {
  const { org } = useSpace(),
    [page, set] = useState(1),
    [mp, more] = useState(1);
  const activity = useRead(
    path + '/activity?pageSize=8&page=' + page,
    S.LeadActivityListResponseSchema,
  );
  const messages = useRead(
    'approvals/' + org + '?leadId=' + id + '&pageSize=5&page=' + mp,
    S.ApprovalListResponseSchema,
  );
  return (
    <>
      <Card title="Generated Messages">
        <Load q={messages}>
          {(r) => (
            <>
              {r.items.map(({ message: m, approval: a }) => (
                <Link className="item" key={a.id} to={'/approvals/' + a.id}>
                  <Icon name="mail" />
                  <div className="grow min-w-0">
                    <strong>{m.subject || m.messageType}</strong>
                    <small className="truncate">{m.channel}</small>
                  </div>
                  <Badge value={a.revokedAt ? 'revoked' : a.status} />
                </Link>
              ))}
              {!r.items.length && <Empty>No generated messages yet.</Empty>}
              {r.pagination.totalPages > 1 && (
                <Pager page={mp} next={r.pagination.hasMore} go={more} />
              )}
            </>
          )}
        </Load>
      </Card>
      <Card title="Activity Timeline & Follow-up History">
        <Load q={activity}>
          {(r) => (
            <>
              {r.data.map((a) => (
                <div key={a.id} className="item">
                  <Icon name="history" />
                  <div>
                    {a.description || a.activityType}
                    <small>{fmt(a.createdAt)}</small>
                  </div>
                </div>
              ))}
              {!r.data.length && <Empty>No activity recorded.</Empty>}
              {r.pagination.totalPages > 1 && (
                <Pager page={page} next={r.pagination.hasMore} go={set} />
              )}
            </>
          )}
        </Load>
      </Card>
    </>
  );
}
function Qualification({
  lead,
  path,
  refresh,
}: {
  lead: S.LeadDetailResponse;
  path: string;
  refresh: () => Promise<unknown>;
}) {
  const a = useAction(),
    [conflict, set] = useState(false),
    q = lead.qualification,
    ev = q?.scoreBreakdown;
  const current = lead.qualificationState === 'completed' && q;
  return (
    <Card title="AI Qualification Summary" action={<Icon name="auto_awesome" />}>
      {a.busy ? (
        <p role="status">Qualification pending…</p>
      ) : conflict ? (
        <div className="problem">
          Qualification is in progress or this lead changed. Refresh for the latest result.{' '}
          <button
            onClick={async () => {
              await refresh();
              set(false);
            }}
          >
            Refresh result
          </button>
        </div>
      ) : current ? (
        <div className="stack">
          <div className="between">
            <Score lead={lead} />
            <small>{fmt(q.analyzedAt)}</small>
          </div>
          <progress max="100" value={q.aiScore} aria-label="AI score" />
          <p>{q.qualificationSummary}</p>
          <strong>Customer intent</strong>
          <p>{q.customerIntent}</p>
          {q.reasoning && (
            <>
              <strong>Reasoning</strong>
              <p>{q.reasoning}</p>
            </>
          )}
          {ev && Array.isArray(ev.positiveSignals) && Array.isArray(ev.concerns) ? (
            <>
              <div className="two">
                <div className="signals">
                  <h3>Positive signals</h3>
                  {ev.positiveSignals.map((x, i) => (
                    <p key={i}>{x}</p>
                  ))}
                </div>
                <div className="signals warn">
                  <h3>Concerns</h3>
                  {ev.concerns.map((x, i) => (
                    <p key={i}>{x}</p>
                  ))}
                </div>
              </div>
              <div className="callout">
                <strong>Recommended next action</strong>
                <p>{ev.recommendedNextAction}</p>
              </div>
            </>
          ) : ev ? (
            <div>
              <strong>Historical score breakdown</strong>
              {Object.entries(ev).map(([k, v]) => (
                <p key={k}>
                  {k} · {String(v)}
                </p>
              ))}
            </div>
          ) : (
            <small>Scoring evidence unavailable.</small>
          )}
        </div>
      ) : (
        <p>
          {
            {
              stale: 'Stale qualification. Re-analyze the latest enquiry.',
              missing: 'Not yet qualified.',
              pending: 'Qualification pending.',
              failed: 'Qualification failed.',
              completed: 'No current result.',
            }[lead.qualificationState]
          }
        </p>
      )}
      {!conflict && a.feedback}
      <div className="row mt-4">
        <button
          disabled={a.busy || conflict}
          onClick={() =>
            void a.run(
              async () => {
                await post(
                  path + '/qualify',
                  S.QualificationResponseSchema,
                  S.QualifyLeadRequestSchema.parse({ force: !!current }),
                );
                await refresh();
              },
              'Qualification updated',
              undefined,
              (e) => set(e instanceof Failure && e.status === 409),
            )
          }
        >
          <Icon name="auto_awesome" />
          {current || lead.qualificationState === 'stale' ? 'Re-analyze' : 'Qualify lead'}
        </button>
        <button onClick={refresh} disabled={a.busy}>
          Refresh
        </button>
      </div>
    </Card>
  );
}
export default function Detail() {
  const { id } = useParams(),
    { org, user, admin, members: self } = useSpace(),
    loc = useLocation();
  const path = 'leads/' + org + '/' + encodeURIComponent(id ?? '');
  const q = useRead(
    path,
    S.LeadDetailResponseSchema,
    undefined,
    60000,
    S.OrgLeadParamsSchema.safeParse({ orgId: org, leadId: id }).success,
  );
  const members = useMemberNames(org, self, [q.data?.assignedTo]);
  const [archive, setArchive] = useState<S.LeadResponse>();
  const [modal, set] = useState(''),
    action = useAction();
  if (!S.OrgLeadParamsSchema.safeParse({ orgId: org, leadId: id }).success)
    return <Empty>Invalid lead link.</Empty>;
  const back = String(loc.state?.back || '');
  return (
    <>
      <Link to={back.startsWith('/leads?') ? back : '/leads'}>← Back to leads</Link>
      <Load q={q}>
        {(l) => {
          const owner = members.find((m) => m.userId === l.assignedTo);
          if (l.organizationId !== org || l.id !== id) return <Empty>Lead unavailable.</Empty>;
          return (
            <>
              <div className="panel between">
                <div className="row">
                  <Avatar name={l.fullName} />
                  <div>
                    <h1>{l.fullName}</h1>
                    <p>{l.company}</p>
                  </div>
                  <Badge value={l.status} />
                  <Score lead={l} />
                </div>
                <div className="row">
                  {admin && (
                    <button
                      onClick={() => {
                        setArchive(l);
                        set('suppress');
                      }}
                    >
                      Record opt-out
                    </button>
                  )}
                  {(admin || l.assignedTo === user) && (
                    <button onClick={() => set('edit')}>Edit lead</button>
                  )}
                  {admin && (
                    <button
                      onClick={() => {
                        setArchive(l);
                        set('archive');
                      }}
                    >
                      {l.isArchived ? 'Restore' : 'Archive'}
                    </button>
                  )}
                  {!l.isArchived && (
                    <button className="primary" onClick={() => set('message')}>
                      <Icon name="auto_awesome" />
                      Generate Follow-up
                    </button>
                  )}
                </div>
              </div>
              <div className="split">
                <div className="stack">
                  <Card title="Contact & Company Details">
                    <dl>
                      {Object.entries({
                        Email: l.email,
                        Phone: l.phone,
                        Company: l.company,
                        Source: l.leadSource,
                        Service: l.interestedService,
                        Priority: l.priority,
                        'Assigned to': owner ? memberName(owner) : (l.assignedTo ?? 'Unassigned'),
                        Created: fmt(l.createdAt),
                      }).map(([k, v]) => (
                        <div key={k}>
                          <dt>{k}</dt>
                          <dd>{v || '—'}</dd>
                        </div>
                      ))}
                    </dl>
                  </Card>
                  <Card title="Original Enquiry">
                    <p className="prose">{l.enquiryMessage || 'No enquiry recorded.'}</p>
                  </Card>
                  <Notes path={path} />
                </div>
                <div className="stack">
                  <Qualification lead={l} path={path} refresh={q.refetch} />
                  <History path={path} id={l.id} />
                </div>
              </div>
              {modal === 'edit' && <LeadEditor lead={l} close={() => set('')} />}
              {modal === 'message' && <Generate id={l.id} close={() => set('')} />}
              {modal === 'suppress' && archive && (
                <Modal title="Record opt-out?" busy={action.busy} close={() => set('')}>
                  <p>
                    Permanently block outreach to {archive.fullName} and their current email and
                    phone in this organization. Submissions already in progress cannot be recalled.
                  </p>
                  {action.feedback}
                  <button
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(
                        () =>
                          post(path + '/suppress', S.SuppressionResponseSchema, {
                            expectedUpdatedAt: archive.updatedAt,
                          }),
                        'Opt-out recorded',
                        () => set(''),
                      )
                    }
                  >
                    Confirm opt-out
                  </button>
                </Modal>
              )}
              {modal === 'archive' && archive && (
                <Modal
                  title={archive.isArchived ? 'Restore lead?' : 'Archive lead?'}
                  busy={action.busy}
                  close={() => set('')}
                >
                  <div className="stack">
                    <p>
                      {archive.fullName} will {archive.isArchived ? 'return to' : 'be hidden from'}{' '}
                      the active lead list.
                    </p>
                    {action.feedback}
                    <button
                      disabled={action.busy}
                      onClick={() =>
                        void action.run(
                          () =>
                            patch(
                              path,
                              S.LeadResponseSchema,
                              S.UpdateLeadSchema.parse({
                                expectedUpdatedAt: archive.updatedAt,
                                is_archived: !archive.isArchived,
                              }),
                            ),
                          'Lead updated',
                          () => set(''),
                        )
                      }
                    >
                      Confirm
                    </button>
                  </div>
                </Modal>
              )}
            </>
          );
        }}
      </Load>
    </>
  );
}
