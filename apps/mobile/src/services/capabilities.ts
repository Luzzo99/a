import { API } from '@jarvis/types';
import { useQuery } from '@tanstack/react-query';
import { publicApi } from './session';
import { server } from './server';

/** What this server can do. Changes only when somebody configures it. */
export function useCapabilities() {
  return useQuery({
    queryKey: ['capabilities', server.url],
    queryFn: ({ signal }) => publicApi.call(API.getCapabilities, undefined, { signal }),
    staleTime: 5 * 60_000,
  }).data;
}
