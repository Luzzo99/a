import { API } from '@jarvis/types';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { CAPABILITIES, queryClient } from './query';
import { publicApi } from './session';
import { server } from './server';

/** What this server can do. Changes only when somebody configures it. */
const capabilities = () =>
  queryOptions({
    queryKey: [CAPABILITIES, server.url],
    queryFn: ({ signal }) => publicApi.call(API.getCapabilities, undefined, { signal }),
    staleTime: 5 * 60_000,
  });

export const useCapabilities = () => useQuery(capabilities()).data;
export const readCapabilities = () => queryClient.fetchQuery(capabilities());
/** The same, when they have just changed. */
export async function readCapabilitiesAgain() {
  await queryClient.invalidateQueries({ queryKey: capabilities().queryKey });
  return readCapabilities();
}
/** What is known now, without asking. */
export const currentCapabilities = () => queryClient.getQueryData(capabilities().queryKey);

/** Whether the server lives inside this very page, for one person and with nothing around it. */
export const useStandalone = () => useCapabilities()?.standalone ?? false;

/** Who answers, for the texts that say where the words of a person go. */
export const useAiName = () => (useCapabilities()?.ai === 'claude' ? 'Claude' : 'OpenAI');
