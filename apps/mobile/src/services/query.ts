import { ConnectionError, isAppError, type EndpointRequest } from '@jarvis/shared';
import { API, type Endpoint, type EndpointResponse, type Page } from '@jarvis/types';
import {
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  type InfiniteData,
  type Query,
} from '@tanstack/react-query';
import { showError } from '@/stores/feedback';
import { api, onSessionEnd } from './session';

/** The first part of the key of what the server can do. */
export const CAPABILITIES = 'capabilities';

export const queryClient = new QueryClient({
  // Requests start even when the device believes to be offline: the server may be on the same
  // computer, and an error says more than a wait without end.
  defaultOptions: {
    mutations: { networkMode: 'always' },
    queries: {
      networkMode: 'always',
      refetchOnReconnect: true,
      staleTime: 30_000,
      retry: (count, error) =>
        count < 2 &&
        (error instanceof ConnectionError || (isAppError(error) && error.status >= 500)),
    },
  },
});
onSessionEnd(() => {
  queryClient.getMutationCache().clear();
  // What the server can do belongs to nobody, and decides which page comes next. It is asked again,
  // because an account less can make room for a new one.
  queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== CAPABILITIES });
  void queryClient.invalidateQueries({ queryKey: [CAPABILITIES] });
});

type Call = <E extends Endpoint>(
  endpoint: E,
  input?: EndpointRequest<E>,
  options?: { signal?: AbortSignal },
) => Promise<EndpointResponse<E>>;
/** The generic form of `api.call`, whose tuple types cannot follow a type parameter. */
export const call = api.call.bind(api) as Call;

export const keyOf = <E extends Endpoint>(endpoint: E, input?: EndpointRequest<E>) =>
  input === undefined ? [endpoint.path] : [endpoint.path, input];

const watchers = new Map<string, () => void>();
/** Tells when what an endpoint returned is out of date, even if no screen shows it. */
export function onRefresh({ path }: Endpoint, listener: () => void): void {
  watchers.set(path, listener);
}

/** Marks as out of date everything that was read from these endpoints. */
export function refresh(...endpoints: Endpoint[]): void {
  refreshAfter(null, endpoints);
}

/** What shows the days of the user, wherever the things in them are kept. */
export const AGENDA = [API.getAgenda, API.getBriefing] as const satisfies readonly Endpoint[];

/** The same, for what is shown only by a page that is about to go away. */
export const forget = ({ path }: Endpoint): void =>
  void queryClient.invalidateQueries({ queryKey: [path], refetchType: 'none' });

/** The page of what was just deleted stays open for a moment: it must not ask for it again. */
function refreshAfter(deletedId: string | null, endpoints: Endpoint[]): void {
  for (const { path } of endpoints) {
    const exists = ({ queryKey }: Query) => !deletedId || idOf(queryKey[1]) !== deletedId;
    const arriving = queryClient.getQueryCache().findAll({
      queryKey: [path],
      fetchStatus: 'fetching',
      predicate: (query) => query.state.data === undefined && exists(query),
    });
    void queryClient.invalidateQueries({ queryKey: [path], refetchType: 'none' });
    void queryClient.refetchQueries({ queryKey: [path], type: 'active', predicate: exists });
    if (arriving.length > 0) void readAgain(arriving);
    watchers.get(path)?.();
  }
}

/**
 * What is being read for the first time may be older than the change, and the library does not start it
 * again: it is read once more when it has arrived.
 */
async function readAgain(queries: Query[]): Promise<void> {
  const these = { predicate: (query: Query) => queries.includes(query) };
  await queryClient.refetchQueries(these, { cancelRefetch: false });
  await queryClient.invalidateQueries(these);
}

const idOf = (input: unknown) => (input as { params?: { id?: string } } | undefined)?.params?.id;

export function useApi<E extends Endpoint>(
  endpoint: E,
  input?: EndpointRequest<E>,
  {
    enabled,
    refetchInterval,
  }: {
    enabled?: boolean;
    /** How often to ask again. It can depend on the last answer. */
    refetchInterval?: number | ((data: EndpointResponse<E> | undefined) => number | false);
  } = {},
) {
  return useQuery<EndpointResponse<E>>({
    queryKey: keyOf(endpoint, input),
    queryFn: ({ signal }) => call(endpoint, input, { signal }),
    enabled,
    refetchInterval:
      typeof refetchInterval === 'function'
        ? ({ state }) => refetchInterval(state.data)
        : refetchInterval,
  });
}

/** A list that arrives one page at a time. */
export function usePages<E extends Endpoint>(endpoint: E, input: EndpointRequest<E>) {
  type Item = EndpointResponse<E> extends Page<infer T> ? T : never;
  const query = useInfiniteQuery({
    queryKey: keyOf(endpoint, input),
    queryFn: ({ signal, pageParam }) => {
      const { query: fixed } = input as { query?: object };
      const request = {
        ...input,
        query: { ...fixed, ...(pageParam ? { cursor: pageParam } : {}) },
      };
      return call(endpoint, request, { signal }) as unknown as Promise<Page<Item>>;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
  return { ...query, items: query.data?.pages.flatMap((page) => page.items) ?? [] };
}

/**
 * Changes the pages already read, without asking the server again. It is done once more on those that are
 * arriving, which may be older than the change: to `edit` it must make no difference.
 */
export function editPages<E extends Endpoint, T>(
  endpoint: E,
  input: EndpointRequest<E>,
  edit: (pages: Page<T>[]) => Page<T>[],
): void {
  const queryKey = keyOf(endpoint, input);
  const change = () =>
    queryClient.setQueryData<InfiniteData<Page<T>, string | null>>(queryKey, (data) =>
      data ? { ...data, pages: edit(data.pages) } : data,
    );
  change();
  const reading = { queryKey, exact: true };
  if (queryClient.isFetching(reading) === 0) return;
  void queryClient.refetchQueries(reading, { cancelRefetch: false }).then(change);
}

/** An operation that changes something. `refreshes` lists what is no longer true afterwards. */
export function useAction<E extends Endpoint>(
  endpoint: E,
  {
    refreshes = [],
    onSuccess,
    silent = false,
  }: {
    refreshes?: Endpoint[];
    onSuccess?: (result: EndpointResponse<E>, input: EndpointRequest<E>) => void;
    /** The screen shows the error by itself. */
    silent?: boolean;
  } = {},
) {
  return useMutation<EndpointResponse<E>, unknown, EndpointRequest<E>>({
    mutationFn: (input) => call(endpoint, input),
    onSuccess: (result, input) => {
      refreshAfter((endpoint.method === 'DELETE' && idOf(input)) || null, refreshes);
      onSuccess?.(result, input);
    },
    onError: silent ? undefined : showError,
  });
}
