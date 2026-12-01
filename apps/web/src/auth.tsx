import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, get, post, type Me } from './api';

export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async (): Promise<Me | null> => {
      try {
        return await get<Me>('/api/auth/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return async () => {
    await post('/api/auth/logout');
    qc.clear();
    window.location.assign('/login');
  };
}
