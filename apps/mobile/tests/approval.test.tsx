import { API, DEFAULT_SETTINGS, type Approval } from '@jarvis/types';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, userEvent, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { ApprovalCard } from '@/components/approval-card';
import { i18n } from '@/i18n';
import { queryClient } from '@/services/query';
import { useFeedback } from '@/stores/feedback';
import { signIn } from './support';

jest.mock('expo-local-authentication', () => ({
  SecurityLevel: { NONE: 0 },
  authenticateAsync: jest.fn(async () => ({ success: true })),
}));
const authenticate = jest.mocked(LocalAuthentication.authenticateAsync);

const approval: Approval = {
  id: '5d1a3f9e-6c0b-4b3e-9a55-0000000000cc',
  runId: '5d1a3f9e-6c0b-4b3e-9a55-0000000000ee',
  goalId: null,
  conversationId: null,
  agentId: 'personal',
  tool: 'email_send',
  toolTitle: 'Inviare un’email',
  risk: 'sensitive',
  reason: 'sensitive_action',
  summary: 'Email a marco@example.com: «Arrivo tardi»',
  args: { to: ['marco@example.com'], subject: 'Arrivo tardi', body: '' },
  grantScopes: [],
  status: 'pending',
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  decidedAt: null,
  createdAt: new Date().toISOString(),
};

const decisions = () => server.received(API.decideApproval).map(({ body }) => body);

async function show(biometricApprovals: boolean, change: Partial<Approval> = {}) {
  queryClient.clear();
  server
    .on(API.getSettings, { ...DEFAULT_SETTINGS, biometricApprovals })
    .on(API.decideApproval, approval);
  queryClient.setQueryData([API.getSettings.path], { ...DEFAULT_SETTINGS, biometricApprovals });
  await render(
    <QueryClientProvider client={queryClient}>
      <ApprovalCard approval={{ ...approval, ...change }} />
    </QueryClientProvider>,
  );
}
const press = (name: string) => userEvent.press(screen.getByRole('button', { name }));

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
afterAll(() => queryClient.clear());
beforeEach(() => {
  server.reset();
  useFeedback.setState({ toasts: [] });
});

describe('an action that waits for the user', () => {
  it('shows what would happen, in full', async () => {
    await show(false);
    expect(screen.getByText('Email a marco@example.com: «Arrivo tardi»')).toBeTruthy();
    await press(i18n.t('approvals.details'));
    expect(screen.getByText('["marco@example.com"]')).toBeTruthy();
    // What is sensitive is asked every time.
    expect(screen.queryByLabelText(i18n.t('approvals.remember'))).toBeNull();
  });

  it('runs only after the face, the finger or the code of the phone', async () => {
    await show(true);
    authenticate.mockResolvedValueOnce({ success: false, error: 'user_cancel' } as never);
    await press(i18n.t('approvals.approve'));
    await waitFor(() => expect(useFeedback.getState().toasts[0]?.tone).toBe('error'));
    expect(decisions()).toEqual([]);

    await press(i18n.t('approvals.approve'));
    await waitFor(() => expect(decisions()).toEqual([{ decision: 'approve', remember: false }]));
    expect(authenticate).toHaveBeenCalledTimes(2);
  });

  it('can be refused by anybody who holds the phone', async () => {
    await show(true);
    await press(i18n.t('approvals.deny'));
    await waitFor(() => expect(decisions()).toEqual([{ decision: 'deny', remember: false }]));
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('that is not sensitive can be allowed for the next times too', async () => {
    await show(false, { risk: 'write_internal', reason: 'mode_requires_confirmation' });
    await fireEvent(screen.getByLabelText(i18n.t('approvals.remember')), 'valueChange', true);
    await press(i18n.t('approvals.approve'));
    await waitFor(() => expect(decisions()).toEqual([{ decision: 'approve', remember: true }]));
  });
});
