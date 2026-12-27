import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import * as S from '@ai-leadflow/shared';
import { post, useRead } from './api';
import {
  Badge,
  Card,
  Empty,
  Heading,
  Icon,
  Load,
  Modal,
  Pager,
  fmt,
  form,
  useAction,
  useSpace,
  useParamsList,
} from './ui';
import { Metric } from './Dashboard';
export function eligible(e: S.AutomationExecutionView) {
  if (!e.approvalId || e.result?.reconciliation) return '';
  if (e.status === 'pending') return 'cancel';
  if (
    e.status === 'failed' &&
    e.retryable === true &&
    e.attemptCount != null &&
    e.attemptCount < 5 &&
    (!e.retryAfter || Date.parse(e.retryAfter) <= Date.now())
  )
    return 'retry';
  if (e.status === 'uncertain') return 'reconcile';
  return '';
}
function Execution({ id }: { id: string }) {
  const { org, admin } = useSpace(),
    a = useAction(),
    [mode, set] = useState('');
  const base = 'automations/' + org + '/';
  const q = useRead(base + 'executions/' + id, S.ExecutionStatusResponseSchema, undefined, 15000);
  return (
    <Load q={q}>
      {({ execution: e, approvalStatus, messageStatus }) => {
        if (e.organizationId !== org || e.id !== id) return <Empty>Execution unavailable.</Empty>;
        const command = admin ? eligible(e) : '';
        const resolution = e.result?.reconciliation;
        return (
          <>
            <Card title="Execution details" action={<Badge value={e.status} />}>
              <code>{e.id}</code>
              {e.status === 'uncertain' && (
                <div className="problem">
                  Submission outcome uncertain. Never retry this execution.{' '}
                  {resolution === 'accepted'
                    ? 'Provider acceptance confirmed.'
                    : resolution === 'not_accepted'
                      ? 'Provider non-acceptance confirmed.'
                      : 'Check provider records before reconciling.'}
                </div>
              )}
              {e.status === 'success' && (
                <p>Accepted by the provider. Final delivery is unverified.</p>
              )}
              <dl>
                {Object.entries({
                  Started: fmt(e.startedAt),
                  Scheduled: fmt(e.scheduledAt),
                  'Time zone': e.timeZone,
                  Due: fmt(e.dueAt),
                  'Retry after': fmt(e.retryAfter),
                  Completed: fmt(e.completedAt),
                  Duration: e.durationMs != null ? e.durationMs + ' ms' : null,
                  Attempts: e.attemptCount,
                  Approval: approvalStatus,
                  Message: messageStatus,
                  Resolved:
                    typeof e.result?.resolvedAt === 'string' ? fmt(e.result.resolvedAt) : null,
                  'Resolved by':
                    typeof e.result?.resolvedBy === 'string' ? e.result.resolvedBy : null,
                }).map(([k, v]) =>
                  v != null && v !== '—' ? (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ) : null,
                )}
              </dl>
              {e.errorMessage && <div className="problem">{e.errorMessage}</div>}
              <div className="row mt-4">
                {e.approvalId && <Link to={'/approvals/' + e.approvalId}>View approval</Link>}
                {command && (
                  <button
                    onClick={() => set(command)}
                    className={command === 'cancel' ? 'danger' : 'primary'}
                  >
                    {command === 'cancel'
                      ? 'Cancel job'
                      : command === 'retry'
                        ? 'Retry job'
                        : 'Reconcile'}
                  </button>
                )}
              </div>
            </Card>
            <Card title="Attempt history">
              {e.attempts?.length ? (
                e.attempts.map((t) => (
                  <div key={t.number} className="item">
                    <div className="grow">
                      Attempt {t.number} ·{' '}
                      {t.outcome === 'success' ? 'Provider accepted' : t.outcome}
                      <small>
                        Started {fmt(t.startedAt)} · Finished {fmt(t.finishedAt)}
                      </small>
                      {t.sendingAt && <small>Submission {fmt(t.sendingAt)}</small>}
                      {t.code && <p>{t.code}</p>}
                      {t.providerId && <code>{t.providerId}</code>}
                    </div>
                  </div>
                ))
              ) : (
                <Empty>No recorded attempts.</Empty>
              )}
            </Card>
            {mode && mode === command && (
              <Modal title={'Confirm ' + mode} close={() => set('')} busy={a.busy}>
                <form
                  className="stack"
                  onSubmit={(ev) => {
                    const fields = form(ev);
                    void a.run(
                      () =>
                        post(
                          base + id + '/' + command,
                          S.DeliveryCommandSchema,
                          command === 'reconcile' ? S.ReconcileDeliverySchema.parse(fields) : {},
                        ),
                      'Execution updated',
                      () => {
                        set('');
                        void q.refetch();
                      },
                      () => void q.refetch(),
                    );
                  }}
                >
                  {mode === 'reconcile' ? (
                    <>
                      <p>This decision is permanent. Use verified provider evidence only.</p>
                      <label>
                        Provider finding
                        <select required name="decision" defaultValue="">
                          <option value="" disabled>
                            Select finding
                          </option>
                          <option value="accepted">Accepted</option>
                          <option value="not_accepted">Not accepted</option>
                        </select>
                      </label>
                      <label>
                        Non-sensitive evidence reference
                        <input name="evidenceRef" required minLength={4} maxLength={128} />
                      </label>
                    </>
                  ) : (
                    <p>
                      {mode === 'cancel'
                        ? 'Cancel this pending job?'
                        : 'This will requeue the approved submission. Confirm the cause of failure has been resolved.'}
                    </p>
                  )}
                  <code>{e.id}</code>
                  {a.feedback}
                  <button disabled={a.busy} className="primary">
                    Confirm {command}
                  </button>
                </form>
              </Modal>
            )}
          </>
        );
      }}
    </Load>
  );
}
export default function Automations() {
  const cache = useQueryClient();
  const { org } = useSpace(),
    { id } = useParams(),
    { params, page } = useParamsList(),
    nav = useNavigate();
  const status = params.get('status') ?? '',
    base = 'automations/' + org + '/';
  const workflows = useRead(base + 'workflows', S.WorkflowListResponseSchema);
  const stats = useRead(base + 'stats', S.AutomationStatsSchema, undefined, 20000);
  const list = useRead(
    base +
      'executions?limit=15&offset=' +
      (page - 1) * 15 +
      (status ? '&status=' + encodeURIComponent(status) : ''),
    S.ExecutionListResponseSchema,
    undefined,
    20000,
  );
  const [workflow, pick] = useState('');
  const selected = workflow ? workflows.data?.find((w) => w.id === workflow) : workflows.data?.[0];
  const active = id || list.data?.executions[0]?.id;
  return (
    <>
      <Heading title="Automations" sub="Native workflows, scheduled jobs and submission history.">
        <button
          onClick={() => {
            void cache.invalidateQueries({
              predicate: (q) => String(q.queryKey[0]).startsWith(base),
            });
          }}
        >
          <Icon name="refresh" />
          Refresh
        </button>
      </Heading>
      <Load q={stats}>
        {(s) => (
          <>
            <div className="metrics">
              <Metric icon="account_tree" label="Workflows" value={workflows.data?.length ?? '—'} />
              <Metric
                icon="bolt"
                label="Active workflows"
                value={workflows.data?.filter((w) => w.is_active).length ?? '—'}
              />
              <Metric icon="check_circle" label="Provider accepted" value={s.success} />
              <Metric icon="error" label="Failed executions" value={s.failed} />
            </div>
            <div className="row">
              <strong>Queue</strong>
              <Badge value="pending" />
              {s.pending}
              <Badge value="running" />
              {s.running}
              <Badge value="uncertain" />
              {s.uncertain}
              <small>
                {s.total} executions · {s.overdue} overdue
              </small>
            </div>
            {s.overdue > 0 && (
              <div className="problem">
                Overdue jobs detected. Check worker availability and provider configuration. Queued
                work persists while the worker is offline.
              </div>
            )}
          </>
        )}
      </Load>
      <Card title="Workflows">
        <Load q={workflows}>
          {(rows) =>
            rows.length ? (
              <table className="summaryTable" aria-label="Workflows">
                <thead>
                  <tr>
                    <th>Workflow</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <button
                          className="plain"
                          aria-expanded={selected?.id === w.id}
                          onClick={() => pick(selected?.id === w.id ? 'closed' : w.id)}
                        >
                          <Icon name="account_tree" />
                          {w.name}
                        </button>
                      </td>
                      <td>{w.workflow_type}</td>
                      <td>
                        <Badge value={w.is_active ? 'Active' : 'Inactive'} />
                      </td>
                      <td>{fmt(w.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <Empty>No workflow definitions yet.</Empty>
            )
          }
        </Load>
      </Card>
      {selected && (
        <Card
          title={selected.name}
          action={<button onClick={() => pick('closed')}>Close details</button>}
        >
          <div className="stack">
            <Badge value={selected.is_active ? 'Active' : 'Inactive'} />
            <p>{selected.description || selected.workflow_type}</p>
            <p>
              Created {fmt(selected.created_at)} · Updated {fmt(selected.updated_at)}
            </p>
            <code>{selected.id}</code>
          </div>
        </Card>
      )}
      <div className={'two review ' + (id ? 'selected' : '')}>
        <Card
          className="queue"
          title="Execution history"
          action={
            <select
              aria-label="Execution status"
              value={status}
              onChange={(e) => nav('/automations?status=' + e.target.value)}
            >
              <option value="">All statuses</option>
              {['pending', 'running', 'success', 'failed', 'uncertain', 'cancelled', 'skipped'].map(
                (s) => (
                  <option value={s} key={s}>
                    {s === 'success' ? 'Provider accepted' : s}
                  </option>
                ),
              )}
            </select>
          }
        >
          <Load q={list}>
            {(r) => (
              <>
                {r.executions.map((e) => (
                  <Link
                    key={e.id}
                    className={'item ' + (e.id === active ? 'chosen' : '')}
                    to={'/automations/' + e.id + '?' + params}
                  >
                    <div className="grow">
                      <strong>
                        {workflows.data?.find((w) => w.id === e.workflowId)?.name ?? 'Execution'} ·{' '}
                        {e.id.slice(0, 8)}
                      </strong>
                      <small>
                        {e.status === 'pending'
                          ? 'Due ' + fmt(e.dueAt || e.scheduledAt)
                          : fmt(e.startedAt)}
                      </small>
                    </div>
                    <Badge value={e.status} />
                  </Link>
                ))}
                {!r.executions.length && <Empty>No matching executions.</Empty>}
                <Pager
                  page={page}
                  next={r.executions.length === r.limit}
                  go={(n) => nav('/automations?status=' + status + '&page=' + n)}
                />
              </>
            )}
          </Load>
        </Card>
        <div className="stack inspector">
          {id && <Link to={'/automations?' + params}>← Execution history</Link>}
          {active &&
          S.ExecutionParamsSchema.safeParse({ orgId: org, executionId: active }).success ? (
            <Execution id={active} key={active} />
          ) : (
            <Empty>Select an execution to see details.</Empty>
          )}
        </div>
      </div>
    </>
  );
}
