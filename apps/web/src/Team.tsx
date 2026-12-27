import { useState } from 'react';
import * as S from '@ai-leadflow/shared';
import { patch, useMemberPage } from './api';
import { Avatar, Card, Heading, Modal, Pager, form, memberName, useAction, useSpace } from './ui';
export default function Team({ refresh }: { refresh: () => void }) {
  const { org, user, role, admin } = useSpace(),
    [page, set] = useState(1),
    [selected, select] = useState('');
  const q = useMemberPage(org, page),
    members = q.data?.data ?? [],
    total = q.data?.pagination.total ?? 0;
  const target = members.find((m) => m.id === selected);
  const action = useAction();
  if (q.isError) return <button onClick={() => void q.refetch()}>Retry members</button>;
  if (!q.data) return <p role="status">Loading members…</p>;
  const allowed =
    role === 'Owner'
      ? Object.values(S.USER_ROLES)
      : Object.values(S.USER_ROLES).filter((r) => r !== 'Owner');
  return (
    <>
      <Heading title="Team Members" sub={total + ' members · Your role is ' + role} />
      <Card>
        {members.map((m) => (
          <div className="item" key={m.id}>
            <Avatar name={memberName(m)} />
            <div className="grow">
              {memberName(m)} {m.userId === user ? '(you)' : ''}
              <small>Joined {new Date(m.joinedAt).toLocaleDateString()}</small>
            </div>
            {m.role}
            {admin && allowed.includes(m.role) && (
              <button onClick={() => select(m.id)}>Change role</button>
            )}
          </div>
        ))}
        <Pager page={page} next={q.data.pagination.hasMore} total={total} go={set} />
      </Card>
      {target && (
        <Modal
          title={'Change role · ' + memberName(target)}
          close={() => select('')}
          busy={action.busy}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              const data = form(e);
              void action.run(
                () =>
                  patch(
                    'orgs/' + org + '/members/' + target.userId + '/role',
                    S.MemberMutationResponseSchema,
                    S.UpdateMemberRoleSchema.parse(data),
                  ),
                'Role updated',
                () => {
                  select('');
                  refresh();
                },
              );
            }}
          >
            <label>
              New role
              <select name="role" defaultValue={target.role}>
                {allowed.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <p>Changes take effect immediately.</p>
            {action.feedback}
            <button className="primary" disabled={action.busy}>
              Confirm role change
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
