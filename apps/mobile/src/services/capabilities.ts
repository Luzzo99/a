import { API } from '@jarvis/types';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { queryClient } from './query';
import { publicApi } from './session';
import { server } from './server';

/** What this server can do. Changes only when somebody configures it. */
const capabilities = () =>
  queryOptions({
    queryKey: ['capabilities', server.url],
    queryFn: ({ signal }) => publicApi.call(API.getCapabilities, undefined, { signal }),
    staleTime: 5 * 60_000,
  });

export const useCapabilities = () => useQuery(capabilities()).data;
export const readCapabilities = () => queryClient.fetchQuery(capabilities());
