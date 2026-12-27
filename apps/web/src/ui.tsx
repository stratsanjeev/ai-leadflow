import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from 'react';
import { useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Failure, explain, type Members } from './api';
export type Workspace = {
  org: string;
  user: string;
  admin: boolean;
  role: string;
  members: Members;
  toast: (msg: string) => void;
};
export const Context = createContext<Workspace | null>(null);
export function useSpace() {
  return useContext(Context)!;
}
export function memberName(m: Members[number]) {
  return m.user?.fullName || m.user?.email || 'Member ' + m.userId.slice(0, 8);
}
export const fmt = (date?: string | null) =>
  date
    ? new Date(date).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
export const number = (v: number) => v.toLocaleString();
export const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return Object.fromEntries(
    [...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v).trim()]),
  );
};
export function Icon({ name }: { name: string }) {
  return (
    <span className="material-symbols-outlined" aria-hidden="true">
      {name}
    </span>
  );
}
export function Avatar({ name }: { name: string }) {
  return (
    <span className="avatar" aria-hidden="true">
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((x) => x[0])
        .join('')
        .toUpperCase()}
    </span>
  );
}
export function Badge({ value }: { value: string }) {
  return (
    <span className={'badge ' + value.toLowerCase().replaceAll(' ', '-')}>
      {value === 'success' ? 'Provider accepted' : value}
    </span>
  );
}
export function Card({
  title,
  action,
  children,
  className = '',
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={'panel ' + className}>
      {title && (
        <div className="between sectionTitle">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Heading({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: ReactNode;
}) {
  return (
    <div className="between heading">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div className="row">{children}</div>
    </div>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Problem({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="problem" role="alert">
      {explain(error)} {retry && <button onClick={retry}>Try again</button>}
    </div>
  );
}
export function Load<T>({
  q,
  children,
}: {
  q: UseQueryResult<T>;
  children: (data: T) => ReactNode;
}) {
  if (q.isError) return <Problem error={q.error} retry={() => void q.refetch()} />;
  if (!q.isSuccess) return <div className="skeleton" role="status" aria-label="Loading" />;
  return children(q.data);
}
export function Modal({
  title,
  close,
  children,
  busy = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const opener = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="between sectionTitle">
        <h2>{title}</h2>
        <button type="button" disabled={busy} onClick={close} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Pager({
  page,
  next,
  total,
  go,
}: {
  page: number;
  next: boolean;
  total?: number;
  go: (n: number) => void;
}) {
  return (
    <div className="between pager">
      <small>
        {total != null ? number(total) + ' results · ' : ''}Page {page}
      </small>
      <div className="row">
        <button disabled={page <= 1} onClick={() => go(page - 1)}>
          Previous
        </button>
        <button disabled={!next} onClick={() => go(page + 1)}>
          Next
        </button>
      </div>
    </div>
  );
}
export function useParamsList() {
  const [params, set] = useSearchParams();
  function change(values: Record<string, string>, replace = false) {
    const p = new URLSearchParams(params);
    p.delete('page');
    for (const [k, v] of Object.entries(values)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    set(p, { replace });
  }
  const page = Number(params.get('page')) || 1;
  return {
    params,
    change,
    page: page > 0 && page <= 10000 && Number.isInteger(page) ? page : 1,
    go: (n: number) => change({ page: String(n) }),
  };
}
export function useAction() {
  const cache = useQueryClient(),
    { toast } = useSpace();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  const lock = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function run<T>(
    fn: () => Promise<T>,
    message: string,
    done?: (value: T) => void,
    onError?: (e: unknown) => void,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      void cache.invalidateQueries();
      if (!alive.current) return;
      toast(message);
      done?.(result);
    } catch (e) {
      if (alive.current) {
        if (e instanceof Failure && e.status === 409)
          void cache.invalidateQueries({
            predicate: (q) => String(q.queryKey[0]).startsWith('leads/'),
          });
        setError(e);
        toast(explain(e));
        onError?.(e);
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return { busy, error, run, feedback: error ? <Problem error={error} /> : null };
}
