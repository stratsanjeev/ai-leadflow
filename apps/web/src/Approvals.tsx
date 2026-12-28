import { useState, useEffect } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as S from '@ai-leadflow/shared';
import { api, Failure, patch, post, useRead, useMemberNames } from './api';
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
  Problem,
  fmt,
  form,
  useAction,
  useParamsList,
  useSpace,
  memberName,
} from './ui';
import { Generate } from './Detail';
import { Score } from './Leads';

function localInstant(value: string) {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (
    !Number.isFinite(+date) ||
    +date <= Date.now() ||
    date.getHours() !== Number(value.slice(11, 13))
  )
    throw new Failure(400, 'Choose a valid future time.');
  const offset = -date.getTimezoneOffset();
  return (
    value +
    ':00' +
    (offset >= 0 ? '+' : '-') +
    pad(Math.floor(Math.abs(offset) / 60)) +
    ':' +
    pad(Math.abs(offset) % 60)
  );
}
function Content({ message: m }: { message: S.ApprovalDetailResponse['message'] }) {
  return (
    <div className="stack">
      <div className="row">
        <Badge value={m.channel || 'Unknown channel'} />
        <strong>{m.recipient || 'Missing recipient'}</strong>
      </div>
      {m.subject != null && (
        <div className="prose">
          <strong>{m.subject}</strong>
        </div>
      )}
      <div className="prose message" dir="auto">
        {m.body}
      </div>
    </div>
  );
}
function Review({ id, reload }: { id: string; reload: () => void }) {
  const { org, admin, user, members: self } = useSpace(),
    navigate = useNavigate();
  const [snapshot, pin] = useState<S.ApprovalDetailResponse>(),
    [error, fail] = useState<unknown>(),
    [mode, setMode] = useState(''),
    [stale, block] = useState(false);
  const action = useAction();
  const path = 'approvals/' + org + '/' + encodeURIComponent(id);
  // This snapshot belongs to this review only. Background queue updates cannot replace it.
  useEffect(() => {
    const controller = new AbortController();
    void api(path, S.ApprovalDetailResponseSchema, { signal: controller.signal })
      .then((r) => {
        const { approval: a, message: m, lead: l } = r;
        if (
          r.history.some(
            (h) =>
              h.organizationId !== org ||
              h.approvalId !== id ||
              h.messageId !== m.id ||
              h.leadId !== l.id,
          ) ||
          a.id !== id ||
          a.organizationId !== org ||
          m.organizationId !== org ||
          a.messageId !== m.id ||
          m.leadId !== l.id ||
          a.leadId !== l.id
        )
          throw new Failure(409, 'The review references are inconsistent. Actions blocked.');
        if (!controller.signal.aborted) pin(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e);
      });
    return () => controller.abort();
  }, [path, id, org]);
  const lead = useRead(
    'leads/' + org + '/' + snapshot?.lead.id,
    S.LeadDetailResponseSchema,
    undefined,
    undefined,
    !!snapshot,
  );
  const members = useMemberNames(org, self, [
    snapshot?.message.createdBy,
    snapshot?.approval.reviewedBy,
    ...(snapshot?.history.map((h) => h.changedBy) ?? []),
  ]);
  if (error) return <Problem error={error} retry={reload} />;
  if (!snapshot) return <div className="skeleton" role="status" aria-label="Loading review" />;
  const { approval: a, message: m, lead: l, history } = snapshot;
  const pending = a.status === 'pending' && !a.revokedAt,
    approved = a.status === 'approved' && !a.revokedAt;
  const edit = admin || m.createdBy === user || lead.data?.assignedTo === user;
  const close = () => setMode('');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const conflict = (e: unknown) => {
    if (e instanceof Failure && [409, 0, 502].includes(e.status)) {
      block(true);
      close();
    }
  };
  const actor = (id?: string | null) => {
    const who = members.find((x) => x.userId === id);
    return who ? memberName(who) : (id?.slice(0, 8) ?? 'System');
  };
  return (
    <div className="stack">
      <Card>
        <div className="between">
          <Link className="row" to={'/leads/' + l.id}>
            <Avatar name={l.fullName} />
            <div>
              <h2>{l.fullName}</h2>
              <small>{l.company}</small>
            </div>
          </Link>
          <Badge value={a.revokedAt ? 'revoked' : a.status} />
        </div>
        <div className="item">
          <span className="grow">{m.messageType}</span>
          {lead.data && <Score lead={lead.data} />}
        </div>
        <Content message={m} />
        <small className="mt-3">
          Draft from {actor(m.createdBy)} · {fmt(m.updatedAt)}
        </small>
        {a.reviewedAt && (
          <p>
            Reviewed by {actor(a.reviewedBy)} · {fmt(a.reviewedAt)}
          </p>
        )}
        {a.reviewNotes && <p>{a.reviewNotes}</p>}
        {a.expiresAt && <small>Approval expires {fmt(a.expiresAt)}</small>}
        {a.revokedAt && <small>Revoked {fmt(a.revokedAt)}</small>}
        {stale ? (
          <div className="problem mt-4" role="alert">
            This review is out of date or its outcome is unknown. Check the updated content before
            taking any further action.<button onClick={reload}>Load updated review</button>
          </div>
        ) : (
          <div className="row mt-5">
            {pending && edit && (
              <button onClick={() => setMode('Edit draft')}>
                <Icon name="edit" />
                Edit
              </button>
            )}
            {pending && (
              <>
                <button onClick={() => setMode('generate')}>Regenerate</button>
                <button className="danger" onClick={() => setMode('Reject draft')}>
                  Reject
                </button>
                {admin && (
                  <button
                    disabled={!m.recipient || !m.channel}
                    className="primary"
                    onClick={() => setMode('Approve draft')}
                  >
                    Approve
                  </button>
                )}
              </>
            )}
            {approved && admin && (
              <>
                <button className="danger" onClick={() => setMode('Revoke approval')}>
                  Revoke
                </button>
                <button
                  className="primary"
                  disabled={!a.expiresAt || Date.parse(a.expiresAt) <= Date.now()}
                  onClick={() => setMode('Schedule delivery')}
                >
                  Schedule delivery
                </button>
              </>
            )}
            <button className="plain" onClick={reload}>
              Refresh review
            </button>
          </div>
        )}
      </Card>
      <Card title="Review history">
        {history.length ? (
          history.map((h) => (
            <div className="item" key={h.id}>
              <Badge value={h.newStatus} />
              <div>
                {actor(h.changedBy)} · {fmt(h.createdAt)}
                <small>{h.changeNotes}</small>
              </div>
            </div>
          ))
        ) : (
          <Empty>No review decisions yet.</Empty>
        )}
      </Card>
      {mode === 'generate' ? (
        <Generate previous={m} id={l.id} close={close} />
      ) : (
        mode && (
          <Modal title={mode} close={close} busy={action.busy}>
            <form
              className="stack"
              onSubmit={(e) => {
                const f = form(e);
                if (mode === 'Schedule delivery') {
                  void action.run(
                    () =>
                      post(
                        'automations/' + org + '/execute',
                        S.DeliveryCommandSchema,
                        S.ExecuteAutomationRequestSchema.parse({
                          approvalId: a.id,
                          idempotencyKey: 'approval-' + a.id,
                          ...(f.at ? { scheduledAt: localInstant(f.at), timeZone: zone } : {}),
                        }),
                      ),
                    'Execution recorded',
                    (x) => navigate('/automations/' + x.executionId),
                    conflict,
                  );
                  return;
                }
                if (mode === 'Revoke approval') {
                  void action.run(
                    () => post(path + '/revoke', S.RevokeApprovalResponseSchema),
                    'Approval revoked',
                    reload,
                    conflict,
                  );
                  return;
                }
                void action.run(
                  () => {
                    if (mode === 'Edit draft')
                      return patch(
                        path,
                        S.ApprovalMutationResponseSchema,
                        S.EditApprovalRequestSchema.parse({
                          expectedVersion: m.reviewVersion,
                          body: f.body,
                          subject: f.subject,
                        }),
                      );
                    if (mode === 'Reject draft')
                      return post(
                        path + '/reject',
                        S.ApprovalMutationResponseSchema,
                        S.RejectApprovalRequestSchema.parse({
                          expectedVersion: m.reviewVersion,
                          reason: f.notes,
                        }),
                      );
                    if (mode !== 'Approve draft' || !f.confirm)
                      throw new Failure(400, 'Confirm the displayed version first.');
                    return post(
                      path + '/approve',
                      S.ApprovalMutationResponseSchema,
                      S.ApproveApprovalRequestSchema.parse({
                        expectedVersion: m.reviewVersion,
                        notes: f.notes,
                      }),
                    );
                  },
                  mode === 'Approve draft'
                    ? 'Approved. Delivery is a separate action.'
                    : 'Review updated',
                  reload,
                  conflict,
                );
              }}
            >
              {mode === 'Edit draft' ? (
                <>
                  {m.channel === 'email' && (
                    <label>
                      Subject
                      <input name="subject" defaultValue={m.subject ?? ''} maxLength={200} />
                    </label>
                  )}
                  <label>
                    Message
                    <textarea
                      name="body"
                      rows={10}
                      defaultValue={m.body}
                      required
                      maxLength={5000}
                    />
                  </label>
                </>
              ) : (
                <Content message={m} />
              )}
              {mode === 'Schedule delivery' ? (
                <>
                  <label>
                    Local time · {zone}
                    <input type="datetime-local" name="at" />
                  </label>
                  <p>
                    Leave blank to queue immediately. A running worker will submit this message.
                  </p>
                </>
              ) : mode === 'Revoke approval' ? (
                <p>Stop eligible work. Submissions already authorized cannot be recalled.</p>
              ) : (
                mode !== 'Edit draft' && (
                  <label>
                    Review notes
                    <textarea name="notes" maxLength={2000} />
                  </label>
                )
              )}
              {mode === 'Approve draft' && (
                <label className="row">
                  <input type="checkbox" name="confirm" required />I reviewed this recipient,
                  channel and exact message.
                </label>
              )}
              {action.feedback}
              <button
                disabled={action.busy || (mode === 'Approve draft' && !admin)}
                className="primary"
              >
                {mode === 'Edit draft'
                  ? 'Save draft'
                  : mode === 'Schedule delivery'
                    ? 'Confirm queue submission'
                    : mode}
              </button>
            </form>
          </Modal>
        )
      )}
    </div>
  );
}
export default function Approvals() {
  const { org } = useSpace(),
    { params, change, page, go } = useParamsList(),
    { id } = useParams(),
    [version, bump] = useState(0);
  const status = params.get('status') || 'pending';
  const list = useRead(
    'approvals/' +
      org +
      '?pageSize=10&page=' +
      page +
      (status === 'all' ? '' : '&status=' + encodeURIComponent(status)),
    S.ApprovalListResponseSchema,
  );
  const nav = useNavigate();
  const selected = id || list.data?.items[0]?.approval.id;
  const reload = () => {
    bump((v) => v + 1);
    void list.refetch();
  };
  return (
    <>
      <Heading
        title="Approval Center"
        sub="Review personalized outreach before it enters the delivery queue."
      >
        <button onClick={reload}>
          <Icon name="refresh" />
          Refresh
        </button>
      </Heading>
      <div className="tabs">
        {['pending', 'approved', 'rejected', 'executed', 'failed', 'all'].map((s) => (
          <button
            key={s}
            aria-pressed={status === s}
            onClick={() => {
              if (id) nav('/approvals?status=' + s);
              else change({ status: s });
            }}
          >
            {s}
            {status === s && list.data ? ' (' + list.data.pagination.total + ')' : ''}
          </button>
        ))}
      </div>
      <div className={'split review ' + (id ? 'selected' : '')}>
        <Card className="flush queue">
          <Load q={list}>
            {(r) => (
              <>
                {r.items.map(({ approval: a, lead: l, message: m }) => (
                  <Link
                    key={a.id}
                    className={'queueItem ' + (a.id === selected ? 'chosen' : '')}
                    to={'/approvals/' + a.id + '?' + params}
                  >
                    <div className="between">
                      <strong>{l.fullName}</strong>
                      <small>{fmt(a.createdAt)}</small>
                    </div>
                    <p className="truncate">{m.subject || m.messageType}</p>
                    <div className="between">
                      <small>
                        {l.company} · {m.channel}
                      </small>
                      <Badge value={a.revokedAt ? 'revoked' : a.status} />
                    </div>
                  </Link>
                ))}
                {!r.items.length && <Empty>No matching approvals.</Empty>}
                <Pager
                  page={page}
                  next={r.pagination.hasMore}
                  total={r.pagination.total}
                  go={(n) => {
                    if (id) nav('/approvals?status=' + status + '&page=' + n);
                    else go(n);
                  }}
                />
              </>
            )}
          </Load>
        </Card>
        <div className="stack inspector">
          {id && <Link to={'/approvals?' + params}>← Back to queue</Link>}
          {selected &&
          S.OrgApprovalParamsSchema.safeParse({ orgId: org, approvalId: selected }).success ? (
            <Review key={selected + ':' + version} id={selected} reload={reload} />
          ) : (
            <Empty>Select a draft to review.</Empty>
          )}
        </div>
      </div>
    </>
  );
}
