import { useState, useRef, useLayoutEffect } from 'react';
import { Link } from 'react-router-dom';
import * as S from '@ai-leadflow/shared';
import { useRead } from './api';
import { Avatar, Badge, Card, Empty, Heading, Icon, Load, fmt, number, useSpace } from './ui';
export function Metric({
  icon,
  label,
  value,
  hint,
}: {
  icon: string;
  label: string;
  value: string | number;
  hint?: string;
}) {
  return (
    <div className="panel metric">
      <div className="between">
        <span>{label}</span>
        <Icon name={icon} />
      </div>
      <strong>{typeof value === 'number' ? number(value) : value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}
const palette = ['#4263eb', '#8c81ee', '#23ab84', '#eca719', '#8593a8', '#63b0df'];
function Charts({ data }: { data: S.AnalyticsOverviewResponse }) {
  const { daily, sources, pipeline } = data;
  const svg = useRef<SVGSVGElement>(null),
    [width, setWidth] = useState(300);
  useLayoutEffect(() => {
    if (!svg.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(100, entry.contentRect.width)),
    );
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, [daily]);
  const peak = 4 * Math.ceil(Math.max(1, ...daily.flatMap((v) => [v.inbound, v.qualified])) / 4);
  const gutter = 14 + String(peak).length * 8,
    plot = width - gutter - 10;
  const points = (key: 'inbound' | 'qualified') =>
    daily.map((v, i) => [(i * plot) / Math.max(1, daily.length - 1), 166 - (v[key] * 150) / peak]);
  const total = sources.reduce((s, x) => s + x.count, 0);
  let angle = 0;
  const arcs = sources.map((x, i) => {
    const a = angle;
    angle += (360 * x.count) / (total || 1);
    return palette[i % 6] + ' ' + a + 'deg ' + angle + 'deg';
  });
  return (
    <>
      <div className="gridCharts">
        <Card
          title="Lead Activity"
          action={
            <div className="row">
              <small>
                <i className="dot" />
                Inbound
              </small>
              <small>
                <i className="dot green" />
                Qualified
              </small>
            </div>
          }
        >
          {daily.some((d) => d.inbound || d.qualified) ? (
            <>
              <svg
                className="chart"
                ref={svg}
                viewBox={[-gutter, 0, width, 190].join(' ')}
                role="img"
                aria-label="Daily inbound leads and completed qualifications"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((f) => (
                  <g key={f}>
                    <line
                      x1="0"
                      x2={plot}
                      y1={166 - f * 150}
                      y2={166 - f * 150}
                      stroke="#e8eaf0"
                      strokeDasharray="4 4"
                    />
                    <text x="-8" textAnchor="end" y={170 - f * 150}>
                      {+(f * peak).toFixed(1)}
                    </text>
                  </g>
                ))}
                {(['inbound', 'qualified'] as const).map((k, i) => (
                  <g key={k}>
                    <polyline
                      points={points(k)
                        .map((p) => p.join(','))
                        .join(' ')}
                      fill="none"
                      stroke={palette[i * 2]}
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />
                    {points(k).map(([x, y], j) => (
                      <circle key={j} cx={x} cy={y} r="3" fill={palette[i * 2]}>
                        <title>
                          {daily[j].date} · {k} {daily[j][k]}
                        </title>
                      </circle>
                    ))}
                  </g>
                ))}
              </svg>
              <div className="between">
                <small>{daily[0]?.date}</small>
                <small>{daily.at(-1)?.date} UTC</small>
              </div>
              <details>
                <summary>Daily figures</summary>
                {daily.map((d) => (
                  <p key={d.date}>
                    {d.date} · {d.inbound} inbound · {d.qualified} qualified
                  </p>
                ))}
              </details>
            </>
          ) : (
            <Empty>No lead activity in this period.</Empty>
          )}
        </Card>
        <Card title="Lead Sources">
          {total ? (
            <div className="sources">
              <div
                className="ring"
                style={{ background: 'conic-gradient(' + arcs.join(',') + ')' }}
              >
                <div>
                  <strong>{number(total)}</strong>
                  <small>Leads</small>
                </div>
              </div>
              <div className="grow stack">
                {sources.map((s, i) => (
                  <div className="between" key={s.source}>
                    <span>
                      <i className="dot" style={{ background: palette[i % 6] }} />
                      {s.source}
                    </span>
                    <strong>{s.count}</strong>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <Empty>No sources in this period.</Empty>
          )}
        </Card>
      </div>
      <Card title="Pipeline Overview">
        <div className="pipeline">
          {pipeline.map((p) => (
            <div key={p.status}>
              <Badge value={p.status} />
              <strong>{p.count}</strong>
              <progress max={total || 1} value={p.count} aria-label={p.status} />
            </div>
          ))}
          {!pipeline.length && <Empty>No leads in this pipeline.</Empty>}
        </div>
      </Card>
    </>
  );
}
export default function Dashboard({ name }: { name: string }) {
  const { org } = useSpace(),
    [days, setDays] = useState(30);
  const [now] = useState(Date.now);
  const q = useRead(
    'analytics/overview' +
      (days === 30 ? '' : '?from=' + new Date(now - days * 86400000).toISOString()),
    S.AnalyticsOverviewResponseSchema,
    org,
  );
  const recent = useRead('leads/' + org + '?pageSize=5', S.LeadListResponseSchema);
  const pending = useRead(
    'approvals/' + org + '?status=pending&pageSize=4',
    S.ApprovalListResponseSchema,
  );
  const stats = useRead('automations/' + org + '/stats', S.AutomationStatsSchema, undefined, 30000);
  const runs = useRead(
    'automations/' + org + '/executions?limit=5',
    S.ExecutionListResponseSchema,
    undefined,
    30000,
  );
  const hour = new Date().getHours();
  return (
    <>
      <Heading
        title={
          'Good ' +
          (hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening') +
          ', ' +
          name.split(/[ @]/)[0]
        }
        sub="Here’s how your lead pipeline is performing."
      >
        <select
          aria-label="Reporting period"
          value={days}
          onChange={(e) => setDays(+e.target.value)}
        >
          {[7, 30, 90, 365].map((d) => (
            <option key={d} value={d}>
              Last {d} days
            </option>
          ))}
        </select>
        <Link className="btn primary" to="/leads?create=1">
          <Icon name="add" />
          Add Lead
        </Link>
      </Heading>
      <Load q={q}>
        {(data) => {
          const k = data.kpis;
          return (
            <>
              <div className="metrics">
                <Metric
                  icon="group"
                  label="Total Leads"
                  value={k.total_leads}
                  hint="Non-archived"
                />
                <Metric icon="person_add" label="New Leads" value={k.new_leads} hint="New status" />
                <Metric
                  icon="verified"
                  label="Qualified Leads"
                  value={k.qualified_leads}
                  hint="Qualified status"
                />
                <Metric
                  icon="trending_up"
                  label="Conversion Rate"
                  value={(k.conversion_rate * 100).toFixed(1) + '%'}
                  hint={k.converted_leads + ' converted'}
                />
              </div>
              <div className="row">
                <strong>AI qualification</strong>
                {(['hot', 'warm', 'cold'] as const).map((t) => (
                  <Link
                    key={t}
                    to={
                      '/leads?' +
                      new URLSearchParams({
                        aiScoreTier: t[0].toUpperCase() + t.slice(1),
                        createdFrom: new Date(data.range.from).toISOString(),
                        createdTo: new Date(data.range.to).toISOString(),
                      })
                    }
                  >
                    <Badge value={t} />{' '}
                    {k[(t + '_leads') as 'hot_leads' | 'warm_leads' | 'cold_leads']}
                  </Link>
                ))}
              </div>
              <Charts data={data} />
            </>
          );
        }}
      </Load>
      <div className="gridCharts">
        <Card title="Recent Leads" action={<Link to="/leads">View all</Link>}>
          <Load q={recent}>
            {(r) =>
              r.data.length ? (
                <table className="summaryTable" aria-label="Recent leads">
                  <thead>
                    <tr>
                      <th>Lead</th>
                      <th>AI score</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.data.map((l) => (
                      <tr key={l.id}>
                        <td>
                          <Link className="row" to={'/leads/' + l.id}>
                            <Avatar name={l.fullName} />
                            <span>
                              {l.fullName}
                              <small>{l.company}</small>
                            </span>
                          </Link>
                        </td>
                        <td>
                          <strong>{l.aiScore ?? '—'}</strong>
                        </td>
                        <td>
                          <Badge value={l.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <Empty>No leads yet.</Empty>
              )
            }
          </Load>
        </Card>
        <Card title="Pending Approvals" action={<Link to="/approvals">View queue</Link>}>
          <Load q={pending}>
            {(p) => (
              <>
                <p>{p.pagination.total} awaiting review</p>
                {p.items.map((i) => (
                  <Link className="item" to={'/approvals/' + i.approval.id} key={i.approval.id}>
                    <Icon name="mark_email_unread" />
                    <div>
                      {i.lead.fullName}
                      <small>{i.message.messageType}</small>
                    </div>
                  </Link>
                ))}
              </>
            )}
          </Load>
        </Card>
      </div>
      <Card
        title="Recent Automation Activity"
        action={<Link to="/automations">Execution history</Link>}
      >
        <Load q={stats}>
          {(s) => (
            <p>
              All time · {s.success} provider accepted · {s.failed} failed · {s.uncertain} uncertain
            </p>
          )}
        </Load>
        <Load q={runs}>
          {(r) =>
            r.executions.length ? (
              r.executions.map((e) => (
                <Link key={e.id} className="item" to={'/automations/' + e.id}>
                  <Icon name="account_tree" />
                  <span className="grow">Execution {e.id.slice(0, 8)}</span>
                  <small>{fmt(e.startedAt)}</small>
                  <Badge value={e.status} />
                </Link>
              ))
            ) : (
              <Empty>No executions yet.</Empty>
            )
          }
        </Load>
      </Card>
    </>
  );
}
