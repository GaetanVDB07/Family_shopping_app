import { render, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AuthProvider, useAuth } from '@/hooks/use-auth';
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
    enqueueGroceryMutation('family', { type: 'delete', payload: { id: 8 } }, 'user-1');
    act(() => changeSession('SIGNED_IN', { access_token: 'second', user: { id: 'user-2' } }));
    expect(getActiveUserId()).toBe('user-2');
    expect(localStorage.getItem('family-snapshot:v1:user-1')).toBeNull();
    expect(localStorage.getItem('grocery-items-cache:v2:user-1:family')).toBeNull();
    expect(getQueuedGroceryMutations('family', 'user-2')).toEqual([]);
    expect(getQueuedGroceryMutations('family', 'user-1')).toHaveLength(1);
    act(() => changeSession('SIGNED_OUT', null));
    expect(getActiveUserId()).toBeNull();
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
