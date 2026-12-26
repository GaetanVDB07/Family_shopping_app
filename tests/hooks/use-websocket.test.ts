import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useWebSocket } from '@/hooks/use-websocket';
import { useAuth } from '@/hooks/use-auth';
import realtime from '@/lib/realtime';
import type { GroceryItem } from '@shared/schema';

vi.mock('@/hooks/use-auth', () => ({
  useAuth: vi.fn(),
}));

type PostgresHandler = (payload: { new?: Record<string, unknown>; old?: Record<string, unknown> }) => void;

const channelHandlers: Record<string, PostgresHandler> = {};
let subscribeStatusCallback: ((status: string) => void) | null = null;

const mockChannel = {
  on: vi.fn((_event: string, config: { event: string }, handler: PostgresHandler) => {
    channelHandlers[config.event] = handler;
    return mockChannel;
  }),
  subscribe: vi.fn((callback: (status: string) => void) => {
    subscribeStatusCallback = callback;
    return mockChannel;
  }),
  unsubscribe: vi.fn(async () => undefined),
};

vi.mock('@/lib/realtime', () => ({
  default: {
    setAuth: vi.fn(async () => undefined),
    channel: vi.fn(() => mockChannel),
  },
}));

const mockedUseAuth = vi.mocked(useAuth);

describe('useWebSocket', () => {
  const onItemAdded = vi.fn();
  const onItemUpdated = vi.fn();
  const onItemDeleted = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    subscribeStatusCallback = null;
    for (const key of Object.keys(channelHandlers)) {
      delete channelHandlers[key];
    }

    mockedUseAuth.mockReturnValue({
      user: { id: 'user-1', email: 'user1@test.dev' } as any,
      session: { access_token: 'token' } as any,
      loading: false,
      isPasswordRecovery: false,
      signUp: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updatePassword: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays disconnected without an authenticated session', async () => {
    mockedUseAuth.mockReturnValue({ ...mockedUseAuth(), user: null, session: null });

    renderHook(() =>
      useWebSocket({ familyId: 'family-1', onItemAdded, onItemUpdated, onItemDeleted }),
    );
    // Connecting is asynchronous: let it finish before checking that nothing happened.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(realtime.setAuth).not.toHaveBeenCalled();
    expect(mockChannel.subscribe).not.toHaveBeenCalled();
  });

  it('calls onResync after a realtime reconnect', async () => {
    const onResync = vi.fn();

    renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
        onResync,
      }),
    );

    await waitFor(() => {
      expect(mockChannel.subscribe).toHaveBeenCalled();
    });

    subscribeStatusCallback?.('SUBSCRIBED');
    subscribeStatusCallback?.('CLOSED');
    subscribeStatusCallback?.('SUBSCRIBED');

    await waitFor(() => {
      expect(onResync).toHaveBeenCalledTimes(1);
    });
  });

  it('reconnects the realtime channel after transient subscription failures', async () => {
    renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
      }),
    );

    await waitFor(() => {
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    });

    vi.useFakeTimers();
    subscribeStatusCallback?.('CHANNEL_ERROR');

    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();

    await waitFor(() => {
      expect(mockChannel.unsubscribe).toHaveBeenCalledTimes(1);
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(2);
    });
  });

  it('normalizes INSERT payloads before calling onItemAdded', async () => {
    renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
      }),
    );

    await waitFor(() => {
      expect(channelHandlers.INSERT).toBeDefined();
    });

    channelHandlers.INSERT({
      new: {
        id: 12,
        name: 'Melk',
        completed: false,
        added_by: 'user-abc',
        family_id: 'family-1',
        created_at: '2026-01-15T10:00:00.000Z',
      },
    });

    expect(onItemAdded).toHaveBeenCalledWith({
      id: 12,
      listId: null,
      priceCents: null,
      barcode: null,
      name: 'Melk',
      quantity: null,
      unit: null,
      notes: null,
      completed: false,
      addedBy: 'user-abc',
      addedByName: null,
      familyId: 'family-1',
      addedAt: new Date('2026-01-15T10:00:00.000Z'),
      sortOrder: 0,
      completedAt: null,
      archivedAt: null,
      createdAt: new Date('2026-01-15T10:00:00.000Z'),
    } satisfies GroceryItem);
  });

  it('normalizes DELETE payloads before calling onItemDeleted', async () => {
    renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
      }),
    );

    await waitFor(() => {
      expect(channelHandlers.DELETE).toBeDefined();
    });

    channelHandlers.DELETE({
      old: {
        id: 7,
        name: 'Brood',
        completed: true,
        added_by: 'user-abc',
        family_id: 'family-1',
        created_at: '2026-01-15T10:00:00.000Z',
      },
    });

    expect(onItemDeleted).toHaveBeenCalledWith(7);
  });

  it('does not reconnect when auth object identity changes but token and user id stay the same', async () => {
    const { rerender } = renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
      }),
    );

    await waitFor(() => {
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    });

    mockedUseAuth.mockReturnValue({
      user: { id: 'user-1', email: 'user1@test.dev' } as any,
      session: { access_token: 'token' } as any,
      loading: false,
      isPasswordRecovery: false,
      signUp: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updatePassword: vi.fn(),
    });

    rerender();

    expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    expect(mockChannel.unsubscribe).not.toHaveBeenCalled();
  });

  it('reconnects when the access token changes', async () => {
    const { rerender } = renderHook(() =>
      useWebSocket({
        familyId: 'family-1',
        onItemAdded,
        onItemUpdated,
        onItemDeleted,
      }),
    );

    await waitFor(() => {
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    });

    mockedUseAuth.mockReturnValue({
      user: { id: 'user-1', email: 'user1@test.dev' } as any,
      session: { access_token: 'new-token' } as any,
      loading: false,
      isPasswordRecovery: false,
      signUp: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
      resetPasswordForEmail: vi.fn(),
      updatePassword: vi.fn(),
    });

    rerender();

    await waitFor(() => {
      expect(mockChannel.unsubscribe).toHaveBeenCalled();
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(2);
    });
  });

  it('resyncs after a token refresh, but not for a different family or user', async () => {
    const onResync = vi.fn();
    const signIn = (id: string, token: string) =>
      mockedUseAuth.mockReturnValue({ ...mockedUseAuth(), user: { id } as any, session: { access_token: token } as any });
    const { rerender } = renderHook(
      ({ familyId }) => useWebSocket({ familyId, onItemAdded, onItemUpdated, onItemDeleted, onResync }),
      { initialProps: { familyId: 'family-1' } },
    );
    const subscribed = async (count: number) => {
      await waitFor(() => expect(mockChannel.subscribe).toHaveBeenCalledTimes(count));
      subscribeStatusCallback?.('SUBSCRIBED');
    };

    await subscribed(1);
    expect(onResync).not.toHaveBeenCalled();

    signIn('user-1', 'new-token');
    rerender({ familyId: 'family-1' });
    await subscribed(2);
    expect(onResync).toHaveBeenCalledTimes(1);

    rerender({ familyId: 'family-2' });
    await subscribed(3);
    signIn('user-2', 'other-token');
    rerender({ familyId: 'family-2' });
    await subscribed(4);
    expect(onResync).toHaveBeenCalledTimes(1);
  });

  it('ignores a delayed CLOSED and row event after unsubscribe', async () => {
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useWebSocket({
      familyId: 'family-1', onItemAdded, onItemUpdated, onItemDeleted,
    }));
    await vi.advanceTimersByTimeAsync(0);
    const previousHandler = channelHandlers.UPDATE;
    unmount();
    subscribeStatusCallback?.('CLOSED');
    previousHandler({ new: { family_id: 'family-1', id: 2 } });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    expect(onItemUpdated).not.toHaveBeenCalled();
  });

  it('unsubscribes from the previous channel when the family changes', async () => {
    const { rerender } = renderHook(
      ({ familyId }) =>
        useWebSocket({
          familyId,
          onItemAdded,
          onItemUpdated,
          onItemDeleted,
        }),
      { initialProps: { familyId: 'family-1' as string | null } },
    );

    await waitFor(() => {
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(1);
    });

    rerender({ familyId: 'family-2' });

    await waitFor(() => {
      expect(mockChannel.unsubscribe).toHaveBeenCalled();
      expect(mockChannel.subscribe).toHaveBeenCalledTimes(2);
    });
  });
});
