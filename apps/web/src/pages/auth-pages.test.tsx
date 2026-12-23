import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routes } from '@/router';

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown };

function mockFetch(handler: Handler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { status, body } = handler(String(input), init);
    return new Response(status === 204 ? null : JSON.stringify(body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function renderAt(path: string | { pathname: string; search?: string; state?: unknown }) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

const signedOut: Handler = (url) =>
  url.endsWith('/auth/me') ? { status: 401, body: { error: { code: 'UNAUTHENTICATED', message: 'x' } } } : { status: 404 };

const user = {
  id: 'u1',
  email: 'ana@example.com',
  name: 'Ana',
  emailVerified: true,
  createdAt: new Date().toISOString(),
  memberships: [{ organizationId: 'o1', organizationName: 'Acme', organizationSlug: 'acme', role: 'TEAM_LEAD' }],
};

afterEach(() => vi.unstubAllGlobals());

describe('route guards', () => {
  it('redirects a signed-out visitor from /app to /login', async () => {
    mockFetch(signedOut);
    const router = renderAt('/app');
    await screen.findByRole('heading', { name: 'Sign in' });
    expect(router.state.location.pathname).toBe('/login');
  });

  it('shows the app home with memberships and role labels for a signed-in user', async () => {
    mockFetch((url) => (url.endsWith('/auth/me') ? { status: 200, body: { user } } : { status: 404 }));
    renderAt('/app');
    expect(await screen.findByRole('heading', { name: 'Welcome, Ana' })).toBeInTheDocument();
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Team Lead')).toBeInTheDocument();
  });
});

describe('login page', () => {
  it('shows validation errors from the shared Zod schema without calling the API', async () => {
    const fetchMock = mockFetch(signedOut);
    renderAt('/login');
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/auth/login'))).toBe(false);
  });

  it('logs in and navigates to /app', async () => {
    let loggedIn = false;
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/auth/login')) {
        loggedIn = true;
        return { status: 200, body: { user } };
      }
      if (url.endsWith('/auth/me')) return loggedIn ? { status: 200, body: { user } } : signedOut(url);
      return { status: 404 };
    });
    const router = renderAt('/login');
    await userEvent.type(await screen.findByLabelText('Email'), 'ANA@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse-42');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/auth/login'))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ email: 'ana@example.com', password: 'correct-horse-42' });
    expect(call[1]!.credentials).toBe('include');
  });

  it('returns to the page that required sign-in (e.g. an invitation link) after login', async () => {
    let loggedIn = false;
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) {
        loggedIn = true;
        return { status: 200, body: { user } };
      }
      if (url.endsWith('/auth/me')) return loggedIn ? { status: 200, body: { user } } : signedOut(url);
      if (url.endsWith('/invitations/preview'))
        return { status: 200, body: { invitation: { organizationName: 'Acme', email: 'ana@example.com', role: 'AGENT', invitedBy: 'Raj', expiresAt: '' } } };
      return { status: 404 };
    });
    const target = '/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';
    const router = renderAt({ pathname: '/login', state: { from: target } });
    await userEvent.type(await screen.findByLabelText('Email'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse-42');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe(target));
    expect(await screen.findByRole('button', { name: 'Accept and join Acme' })).toBeInTheDocument();
  });

  it('ignores a return path that points to another site', async () => {
    let loggedIn = false;
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) { loggedIn = true; return { status: 200, body: { user } }; }
      if (url.endsWith('/auth/me')) return loggedIn ? { status: 200, body: { user } } : signedOut(url);
      return { status: 404 };
    });
    const router = renderAt({ pathname: '/login', state: { from: '//evil.example/phish' } });
    await userEvent.type(await screen.findByLabelText('Email'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse-42');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
  });

  it('offers to resend the verification email when the account is unverified', async () => {
    mockFetch((url) => {
      if (url.endsWith('/auth/login')) return { status: 403, body: { error: { code: 'EMAIL_NOT_VERIFIED', message: 'Verify' } } };
      return signedOut(url);
    });
    renderAt('/login');
    await userEvent.type(await screen.findByLabelText('Email'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse-42');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
  });
});

describe('register page', () => {
  it('rejects mismatched password confirmation', async () => {
    mockFetch(signedOut);
    renderAt('/register');
    await userEvent.type(await screen.findByLabelText('Full name'), 'Ana');
    await userEvent.type(screen.getByLabelText('Email'), 'ana@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'correct-horse-42');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'different-pass-42');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
  });
});

describe('verify email page', () => {
  it('posts the token from the link exactly once and reports success', async () => {
    const fetchMock = mockFetch((url) =>
      url.endsWith('/auth/verify-email') ? { status: 200, body: { message: 'ok' } } : signedOut(url),
    );
    renderAt('/verify-email?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    expect(await screen.findByText(/Your email is verified/)).toBeInTheDocument();
    const calls = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/auth/verify-email'));
    expect(calls).toHaveLength(1);
  });
});

describe('accept invitation page', () => {
  const preview = { organizationName: 'Acme', email: 'ana@example.com', role: 'MANAGER', invitedBy: 'Raj', expiresAt: new Date().toISOString() };

  it('asks a signed-out visitor to sign in, keeping the invitation link for after login', async () => {
    mockFetch((url) => (url.endsWith('/invitations/preview') ? { status: 200, body: { invitation: preview } } : signedOut(url)));
    const router = renderAt('/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    expect(await screen.findByRole('heading', { name: 'Join Acme' })).toBeInTheDocument();
    expect(screen.getByText(/Raj invited ana@example.com to join as Manager/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in to accept' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(router.state.location.state).toEqual({ from: '/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' });
  });

  it('warns when signed in with a different email and offers no accept button', async () => {
    mockFetch((url) => {
      if (url.endsWith('/invitations/preview')) return { status: 200, body: { invitation: { ...preview, email: 'other@example.com' } } };
      if (url.endsWith('/auth/me')) return { status: 200, body: { user } };
      return { status: 404 };
    });
    renderAt('/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    expect(await screen.findByText(/but this invitation is for other@example.com/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept and join/ })).toBeNull();
  });

  it('accepts for the matching signed-in user and goes to the app', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/invitations/preview')) return { status: 200, body: { invitation: preview } };
      if (url.endsWith('/invitations/accept')) return { status: 200, body: { organization: { id: 'o2', role: 'MANAGER' } } };
      if (url.endsWith('/auth/me')) return { status: 200, body: { user } };
      return { status: 404 };
    });
    const router = renderAt('/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    await userEvent.click(await screen.findByRole('button', { name: 'Accept and join Acme' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/app'));
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/invitations/accept'))).toBe(true);
  });

  it('shows an error for an invalid or expired invitation', async () => {
    mockFetch((url) =>
      url.endsWith('/invitations/preview')
        ? { status: 400, body: { error: { code: 'INVALID_TOKEN', message: 'This invitation is invalid, expired or has already been used' } } }
        : signedOut(url),
    );
    renderAt('/invitations/accept?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    expect(await screen.findByText(/invalid, expired or has already been used/)).toBeInTheDocument();
  });
});

describe('create organization', () => {
  it('validates the time zone and posts the new organization', async () => {
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/auth/me')) return { status: 200, body: { user } };
      if (url.endsWith('/orgs') && init?.method === 'POST') return { status: 201, body: { organization: { id: 'o9', name: 'Globex', role: 'ADMIN' } } };
      return { status: 404 };
    });
    renderAt('/app');
    const name = await screen.findByLabelText('Organization name');
    const tz = screen.getByLabelText('Time zone');
    await userEvent.type(name, 'Globex');
    await userEvent.clear(tz);
    await userEvent.type(tz, 'Mars/Base');
    await userEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    expect(await screen.findByText('Unknown time zone')).toBeInTheDocument();

    await userEvent.clear(tz);
    await userEvent.type(tz, 'Asia/Kolkata');
    await userEvent.click(screen.getByRole('button', { name: 'Create organization' }));
    expect(await screen.findByText('Created Globex.')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([u, i]) => String(u).endsWith('/orgs') && i?.method === 'POST')!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ name: 'Globex', timezone: 'Asia/Kolkata' });
  });
});
