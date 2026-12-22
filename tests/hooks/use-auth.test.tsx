import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthProvider, useAuth } from '@/hooks/use-auth';
import supabase from '@/lib/supabase';
import { getActiveUserId } from '@/lib/queryClient';
import { enqueueGroceryMutation, getQueuedGroceryMutations } from '@/lib/offline-grocery-queue';

const mockGetSession = vi.fn();
const mockUnsubscribe = vi.fn();
let changeSession: (event: string, session: object | null) => void;

vi.mock('@/lib/supabase', () => ({
  default: {
    auth: {
      getSession: () => mockGetSession(),
      onAuthStateChange: (listener: typeof changeSession) => {
        changeSession = listener;
        return { data: { subscription: { unsubscribe: mockUnsubscribe } } };
      },
      signUp: vi.fn(),
      signInWithPassword: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updateUser: vi.fn(),
    },
  },
}));

function ContextTracker({ onValue }: { onValue: (value: ReturnType<typeof useAuth>) => void }) {
  const value = useAuth();
  onValue(value);
  return null;
}

describe('AuthProvider', () => {
  const session = {
    access_token: 'token',
    user: { id: 'user-1', email: 'user@example.com' },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockGetSession.mockResolvedValue({ data: { session } });
  });

  it('clears local snapshots on an account change but preserves pending work only for its owner', async () => {
    render(<AuthProvider><ContextTracker onValue={() => {}} /></AuthProvider>);
    await act(async () => { await Promise.resolve(); });
    expect(getActiveUserId()).toBe('user-1');
    localStorage.setItem('family-snapshot:v1:user-1', 'saved picker');
    localStorage.setItem('grocery-items-cache:v2:user-1:family', 'saved list');
    localStorage.setItem('shopping-lists:user-1:family', 'saved store names');
    localStorage.setItem('shopping-lists:user-2:family', 'other store names');
    enqueueGroceryMutation('family', { type: 'delete', payload: { id: 8 } }, 'user-1');
    act(() => changeSession('SIGNED_IN', { access_token: 'second', user: { id: 'user-2' } }));
    expect(getActiveUserId()).toBe('user-2');
    expect(localStorage.getItem('family-snapshot:v1:user-1')).toBeNull();
    expect(localStorage.getItem('grocery-items-cache:v2:user-1:family')).toBeNull();
    expect(localStorage.getItem('shopping-lists:user-1:family')).toBeNull();
    expect(localStorage.getItem('shopping-lists:user-2:family')).toBe('other store names');
    expect(getQueuedGroceryMutations('family', 'user-2')).toEqual([]);
    expect(getQueuedGroceryMutations('family', 'user-1')).toHaveLength(1);
    act(() => changeSession('SIGNED_OUT', null));
    expect(getActiveUserId()).toBeNull();
  });

  it('sends a pending invite along with a new account', async () => {
    sessionStorage.setItem('pendingFamilyJoinCode', '482917');
    vi.mocked(supabase.auth.signUp).mockResolvedValue({ data: {}, error: null } as never);
    let auth!: ReturnType<typeof useAuth>;
    render(<AuthProvider><ContextTracker onValue={value => { auth = value; }} /></AuthProvider>);
    await act(async () => { await auth.signUp('noor@example.invalid', 'secret-password', 'Noor'); });
    expect(supabase.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({
      options: { data: { name: 'Noor', user_name: 'Noor', invite_code: '482917' } },
    }));
    sessionStorage.clear();
  });

  it('reports an offline sign-out as done once this device has no session', async () => {
    const error = new Error('Failed to fetch');
    vi.mocked(supabase.auth.signOut).mockResolvedValue({ error } as never);
    let auth!: ReturnType<typeof useAuth>;
    render(<AuthProvider><ContextTracker onValue={value => { auth = value; }} /></AuthProvider>);
    await act(async () => { await Promise.resolve(); });
    expect((await auth.signOut()).error).toBe(error);
    mockGetSession.mockResolvedValue({ data: { session: null } });
    expect((await auth.signOut()).error).toBeNull();
  });

  it('keeps a stable context value when auth state is unchanged', async () => {
    const values: ReturnType<typeof useAuth>[] = [];

    function Wrapper({ tick }: { tick: number }) {
      return (
        <AuthProvider>
          <ContextTracker onValue={(value) => values.push(value)} />
          <span data-testid="tick">{tick}</span>
        </AuthProvider>
      );
    }

    const { rerender } = render(<Wrapper tick={0} />);

    await act(async () => {
      await Promise.resolve();
    });

    const before = values.at(-1);
    expect(before).toBeDefined();

    rerender(<Wrapper tick={1} />);

    await act(async () => {
      await Promise.resolve();
    });

    const after = values.at(-1);
    expect(after).toBe(before);
    expect(after?.signIn).toBe(before?.signIn);
    expect(after?.signOut).toBe(before?.signOut);
  });
});
