import { useState, useEffect, useRef, type FormEvent } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  NavLink,
  Link,
  useNavigate,
  useLocation,
  Navigate,
} from 'react-router-dom';
import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import * as S from '@ai-leadflow/shared';
import { auth, explain, newCache, useRead, pages, members, post, type Members } from './api';
import { Icon, Avatar, Load, Context, memberName, form, Modal } from './ui';
import Dashboard from './Dashboard';
import Leads from './Leads';
import Detail from './Detail';
import Approvals from './Approvals';
import Automations from './Automations';
import Team from './Team';
import 'material-symbols/outlined.css';
import './App.css';

function Brand() {
  return (
    <div className="brand row">
      <span className="logo">
        <Icon name="hub" />
      </span>
      AI LeadFlow
    </div>
  );
}
function Login() {
  const [signup, setSignup] = useState(false),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  async function enter(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const email = String(fields.get('email')).trim(),
      password = String(fields.get('password'));
    setBusy(true);
    setMessage('');
    try {
      const result = signup
        ? await auth!.signUp({ email, password, options: { emailRedirectTo: location.origin } })
        : await auth!.signInWithPassword({ email, password });
      if (result.error)
        setMessage(
          signup
            ? 'Account creation failed. Check the email and password requirements.'
            : 'Sign-in failed. Check your credentials and confirm your email.',
        );
      else if (!result.data.session)
        setMessage('Check your inbox to confirm your account, then sign in.');
    } catch {
      setMessage('Cannot reach authentication. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="gate">
      <section className="panel stack">
        <Brand />
        <h1>{signup ? 'Create your account' : 'Welcome back'}</h1>
        <p>{signup ? 'Set up your AI LeadFlow workspace.' : 'Sign in to your workspace.'}</p>
        {!auth ? (
          <div role="alert" className="problem">
            Configure the API origin, Supabase URL and public key in apps/web/.env.local.
          </div>
        ) : (
          <>
            <form className="stack" onSubmit={enter}>
              <label>
                Email
                <input type="email" autoComplete="email" name="email" required />
              </label>
              <label>
                Password
                <input
                  name="password"
                  type="password"
                  required
                  minLength={signup ? 8 : 1}
                  autoComplete={signup ? 'new-password' : 'current-password'}
                />
              </label>
              {message && <div role="alert">{message}</div>}
              <button className="primary" disabled={busy}>
                {busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}
              </button>
            </form>
            <button
              className="link"
              disabled={busy}
              onClick={() => {
                setSignup(!signup);
                setMessage('');
              }}
            >
              {signup ? 'Already registered? Sign in' : 'Create an account'}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
async function logout() {
  await auth?.signOut({ scope: 'local' });
}
function CreateOrg({ created }: { created: (id: string) => void }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  return (
    <div className="gate">
      <form
        className="panel stack"
        onSubmit={async (e) => {
          const fields = form(e);
          setBusy(true);
          try {
            const org = await post(
              'orgs',
              S.CreateOrganizationResponseSchema,
              S.CreateOrganizationSchema.parse(fields),
            );
            created(org.id);
          } catch (e) {
            setError(explain(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Brand />
        <h1>Create your workspace</h1>
        <label>
          Organization name
          <input name="name" required />
        </label>
        <label>
          Workspace slug
          <input name="slug" placeholder="example-co" required />
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} className="primary">
          Create workspace
        </button>
        <button type="button" onClick={logout}>
          Sign out
        </button>
      </form>
    </div>
  );
}
type Orgs = ReturnType<typeof S.OrganizationListResponseSchema.parse>;
const links = [
  ['/', 'dashboard', 'Overview'],
  ['/leads', 'group', 'Leads'],
  ['/approvals', 'fact_check', 'Approvals'],
  ['/automations', 'account_tree', 'Automations'],
  ['/team', 'manage_accounts', 'Team Members'],
];
function Shell({
  org,
  orgs,
  list,
  user,
  email,
  choose,
  refreshTeam,
}: {
  refreshTeam: () => void;
  org: string;
  orgs: Orgs;
  list: Members;
  user: string;
  email?: string;
  choose: (id: string) => void;
}) {
  const me = list.find((m) => m.userId === user);
  const navigate = useNavigate(),
    route = useLocation();
  const [open, setOpen] = useState(false),
    [notice, setNotice] = useState(''),
    [help, setHelp] = useState(false);
  const timer = useRef<number>(0);
  const analytics = useRead('analytics/overview', S.AnalyticsOverviewResponseSchema, org, 60000);
  const count = analytics.data?.kpis.pending_approvals;
  useEffect(() => () => clearTimeout(timer.current), []);
  const title =
    links.find(([p]) => (p === '/' ? route.pathname === '/' : route.pathname.startsWith(p)))?.[2] ??
    'Workspace';
  useEffect(() => {
    document.title = title + ' · AI LeadFlow';
    document.getElementById('content')?.focus();
    window.scrollTo(0, 0);
  }, [route.pathname, title]);
  if (!me)
    return (
      <div className="gate">
        <div className="stack">
          Workspace access unavailable.
          <button onClick={() => location.assign('/')}>Reload workspaces</button>
          <button onClick={logout}>Sign out</button>
        </div>
      </div>
    );
  const name = me.user?.fullName || email || memberName(me);
  const menu = (
    <>
      <Brand />
      <div className="workspace">
        <span className="logo">{orgs.find((o) => o.id === org)?.name[0]}</span>
        <select aria-label="Workspace" value={org} onChange={(e) => choose(e.target.value)}>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <nav>
        {links.map(([url, icon, label], i) => (
          <div key={url}>
            {(i === 0 || i === 4) && (
              <div className="eyebrow">{i === 0 ? 'Workspace' : 'Management'}</div>
            )}
            <NavLink to={url} end={url === '/'} onClick={() => setOpen(false)}>
              <Icon name={icon} />
              <span>{label}</span>
              {i === 2 && !!count && <b>{count}</b>}
            </NavLink>
          </div>
        ))}
      </nav>
      <div className="sidebarFoot">
        <button
          className="plain"
          onClick={() => {
            setOpen(false);
            setHelp(true);
          }}
        >
          <Icon name="help_outline" />
          Help &amp; Support
        </button>
        <div className="row identity">
          <Avatar name={name} />
          <div className="grow min-w-0">
            <strong className="truncate block">{name}</strong>
            <small>{me.role}</small>
          </div>
          <button className="plain" aria-label="Sign out" onClick={logout}>
            <Icon name="logout" />
          </button>
        </div>
      </div>
    </>
  );
  return (
    <Context.Provider
      value={{
        org,
        user,
        role: me.role,
        admin: ['Admin', 'Owner'].includes(me.role),
        members: list,
        toast: (msg) => {
          setNotice(msg);
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setNotice(''), 4500);
        },
      }}
    >
      <a href="#content" className="skip">
        Skip to content
      </a>
      <aside>{menu}</aside>
      {open && (
        <Modal title="Navigation" close={() => setOpen(false)}>
          {menu}
        </Modal>
      )}
      <div className="shell">
        <header className="between">
          <div className="row">
            <button
              className="mobileMenu plain"
              aria-label="Open navigation"
              onClick={() => setOpen(true)}
            >
              <Icon name="menu" />
            </button>
            <strong>{title}</strong>
            {route.pathname.startsWith('/leads/') && <small>/ Lead details</small>}
          </div>
          <div className="row">
            <form
              className="topSearch"
              onSubmit={(e) => {
                const v = form(e);
                navigate('/leads?q=' + encodeURIComponent(v.q));
                e.currentTarget.reset();
              }}
            >
              <Icon name="search" />
              <input name="q" placeholder="Search leads…" aria-label="Search all leads" required />
            </form>
            <Link className="bell" aria-label="Pending approvals" to="/approvals">
              <Icon name="notifications" />
              {!!count && <i />}
            </Link>
            <Link to="/team" aria-label="My team">
              <Avatar name={name} />
            </Link>
          </div>
        </header>
        <main id="content" tabIndex={-1}>
          {import.meta.env.VITE_SERVICES_PAUSED === 'true' && <p role="status">AI not configured | Outreach disabled | Scheduler paused</p>}
          <Routes>
            <Route path="/" element={<Dashboard name={name} />} />
            <Route path="/leads" element={<Leads />} />
            <Route path="/leads/:id" element={<Detail key={route.pathname} />} />
            <Route path="/approvals/:id?" element={<Approvals />} />
            <Route path="/automations/:id?" element={<Automations />} />
            <Route path="/team" element={<Team refresh={refreshTeam} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
      {help && (
        <Modal title="Workspace help" close={() => setHelp(false)}>
          <div className="stack">
            <p>
              Open Leads to capture an enquiry and generate a draft. An Admin or Owner reviews the
              exact content in Approvals before scheduling delivery.
            </p>
            <p>
              Automations shows submission attempts. For access or worker issues, contact an Owner
              listed in Team Members.
            </p>
            <Link to="/team" onClick={() => setHelp(false)}>
              View team
            </Link>
          </div>
        </Modal>
      )}
    </Context.Provider>
  );
}
function Tenant({
  org,
  orgs,
  user,
  email,
  choose,
}: {
  org: string;
  orgs: Orgs;
  user: string;
  email?: string;
  choose: (id: string) => void;
}) {
  const [cache] = useState(newCache);
  const team = useQuery({
    queryKey: ['members', org],
    queryFn: members(org),
    refetchInterval: 60000,
  });
  useEffect(
    () => () => {
      cache.clear();
    },
    [cache],
  );
  return (
    <Load q={team}>
      {(list) => (
        <QueryClientProvider client={cache}>
          <Shell
            {...{ org, orgs, user, email, list, choose }}
            refreshTeam={() => void team.refetch()}
          />
        </QueryClientProvider>
      )}
    </Load>
  );
}
function Workspaces({ user, email }: { user: string; email?: string }) {
  const nav = useNavigate(),
    client = useQueryClient();
  const [picked, pick] = useState(() => localStorage.getItem('workspace:' + user));
  const orgs = useQuery({
    queryKey: ['orgs'],
    queryFn: pages('orgs', S.OrganizationListResponseSchema),
  });
  function choose(id: string) {
    localStorage.setItem('workspace:' + user, id);
    nav('/', { replace: true });
    pick(id);
    client.removeQueries({ queryKey: ['members'] });
  }
  return (
    <Load q={orgs}>
      {(rows) => {
        if (!rows.length)
          return (
            <CreateOrg
              created={(id) => {
                choose(id);
                void orgs.refetch();
              }}
            />
          );
        const org = rows.find((o) => o.id === picked)?.id ?? rows[0].id;
        return <Tenant key={org} {...{ org, user, email, choose }} orgs={rows} />;
      }}
    </Load>
  );
}
function Protected({ user }: { user: string }) {
  const me = useRead('auth/me', S.CurrentUserResponseSchema);
  return (
    <>
      <Load q={me}>
        {(data) =>
          data.user.id === user ? (
            <Workspaces user={user} email={data.user.email} />
          ) : (
            <p>Account mismatch. Sign out to continue.</p>
          )
        }
      </Load>
      <button className="fallback" onClick={logout}>
        Sign out
      </button>
    </>
  );
}
function Account({ user }: { user: string }) {
  const [client] = useState(newCache);
  useEffect(() => () => client.clear(), [client]);
  return (
    <QueryClientProvider client={client}>
      <Protected user={user} />
    </QueryClientProvider>
  );
}
export default function App() {
  const [id, setId] = useState<string | null | undefined>(auth ? undefined : null);
  useEffect(() => {
    if (!auth) return;
    const { data } = auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') window.history.replaceState({}, '', '/');
      setId(session?.user.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return id === undefined ? (
    <div role="status" className="gate">
      Restoring session…
    </div>
  ) : id ? (
    <BrowserRouter>
      <Account key={id} user={id} />
    </BrowserRouter>
  ) : (
    <Login />
  );
}
