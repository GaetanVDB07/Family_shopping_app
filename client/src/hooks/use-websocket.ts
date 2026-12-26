import { useEffect, useRef } from 'react';
import { type GroceryItem } from '@shared/schema';
import { mapRealtimeGroceryRow } from '@shared/realtime-grocery';
import { useAuth } from './use-auth';
import realtime from '@/lib/realtime';
import type { RealtimeChannel } from '@supabase/supabase-js';

interface UseWebSocketProps {
  familyId?: string | null;
  onItemAdded: (item: GroceryItem) => void;
  onItemUpdated: (item: GroceryItem) => void;
  onItemDeleted: (id: number) => void;
  onResync?: () => void;
}

export function useWebSocket(props: UseWebSocketProps) {
  const { familyId } = props;
  const { session, user } = useAuth();
  const accessToken = session?.access_token;
  const userId = user?.id;
  const handlers = useRef(props);
  useEffect(() => {
    handlers.current = props;
  });

  const lastSubscribed = useRef<string>();

  useEffect(() => {
    if (!userId || !accessToken || !familyId) return;

    // Unsubscribing itself can emit CLOSED, even after the next family has mounted.
    let disposed = false;
    let generation = 0;
    let channel: RealtimeChannel | undefined;
    let retryTimer: number | undefined;
    let attempts = 0;
    const subscription = `${userId}:${familyId}`;

    const scheduleReconnect = () => {
      if (disposed || retryTimer !== undefined) return;
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, Math.min(1_000 * 2 ** attempts++, 10_000));
    };

    const connect = async () => {
      const current = ++generation;
      const isActive = () => !disposed && generation === current;
      try {
        if (channel) {
          const previous = channel;
          channel = undefined;
          await previous.unsubscribe();
          if (!isActive()) return;
        }

        await realtime.setAuth(accessToken);
        if (!isActive()) return;
        const filter = {
          schema: 'public',
          table: 'grocery_items',
          filter: `family_id=eq.${familyId}`,
        };

        channel = realtime
          .channel(`grocery-items-${familyId}`)
          .on('postgres_changes', { ...filter, event: 'INSERT' }, ({ new: row }) => {
            if (isActive() && row.family_id === familyId) {
              handlers.current.onItemAdded(mapRealtimeGroceryRow(row));
            }
          })
          .on('postgres_changes', { ...filter, event: 'UPDATE' }, ({ new: row }) => {
            if (isActive() && row.family_id === familyId) {
              handlers.current.onItemUpdated(mapRealtimeGroceryRow(row));
            }
          })
          .on('postgres_changes', { ...filter, event: 'DELETE' }, ({ old: row }) => {
            // With RLS the old row may contain just the globally unique primary key.
            if (isActive() && (!row.family_id || row.family_id === familyId)) {
              handlers.current.onItemDeleted(Number(row.id));
            }
          })
          .subscribe((status) => {
            if (!isActive()) return;
            if (status === 'SUBSCRIBED') {
              window.clearTimeout(retryTimer);
              retryTimer = undefined;
              // A token refresh rejoins too, and Realtime does not replay what it missed.
              if (lastSubscribed.current === subscription || attempts > 0) handlers.current.onResync?.();
              lastSubscribed.current = subscription;
              attempts = 0;
            } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              scheduleReconnect();
            }
          });
      } catch {
        if (isActive()) scheduleReconnect();
      }
    };

    void connect();
    return () => {
      disposed = true;
      window.clearTimeout(retryTimer);
      void channel?.unsubscribe();
    };
  }, [familyId, accessToken, userId]);
}
