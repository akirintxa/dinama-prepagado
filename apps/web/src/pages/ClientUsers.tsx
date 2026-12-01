import { useQuery } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import { useMe } from '../auth';
import { get, type UserRow } from '../api';
import { PageHead } from '../ui';
import { UserManager } from './UserManager';

export function ClientUsers() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const users = useQuery({
    queryKey: ['users', '/api/company/users'],
    queryFn: () => get<UserRow[]>('/api/company/users'),
  });
  const active = users.data?.filter((u) => u.active).length ?? 0;
  return (
    <>
      <PageHead
        title="Usuarios de mi empresa"
        subtitle="Quién puede entrar al portal. Solo el admin de empresa gestiona esta lista."
      />
      <UserManager
        listUrl="/api/company/users"
        createUrl="/api/company/users"
        itemUrl="/api/company/users"
        currentUserId={me?.id}
        seats={users.data && me?.company ? { active, max: me.company.maxUsers } : undefined}
        onChanged={() => void qc.invalidateQueries({ queryKey: ['users'] })}
      />
    </>
  );
}
