import { useEffect, useRef, useState } from "react";
import { useAuth } from "./use-auth";
import realtime from "@/lib/realtime";

export function usePresence(familyId: string | undefined, listId: string | null) {
  const { user, session } = useAuth();
  const token = session?.access_token;
  const [others, setOthers] = useState(0);
  const selected = useRef(listId);
  const refresh = useRef<() => void>();
  useEffect(() => {
    selected.current = listId;
    refresh.current?.();
  }, [listId]);
  useEffect(() => {
    setOthers(0);
    if (!familyId || !user?.id || !token) return;
    let active = true;
    let release: (() => void) | undefined;
    async function join() {
      await realtime.setAuth(token!);
      if (!active) return;
      const channel = realtime.channel("shopping:" + familyId, {
        config: { private: true, presence: { key: user!.id } },
      });
      const announce = () => {
        if (document.hidden) void channel.untrack();
        else void channel.track({ listId: selected.current });
      };
      const count = () => {
        if (!active) return;
        const peers = Object.entries(channel.presenceState<{ listId: string | null }>());
        setOthers(peers.filter(([key, sessions]) =>
          key !== user!.id && sessions.some(s => s.listId === selected.current)).length);
      };
      channel.on("presence", { event: "sync" }, count).subscribe(status => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          refresh.current = () => { count(); announce(); };
          announce();
        } else {
          refresh.current = undefined;
          setOthers(0);
        }
      });
      document.addEventListener("visibilitychange", announce);
      release = () => {
        document.removeEventListener("visibilitychange", announce);
        void realtime.removeChannel(channel);
      };
    }
    void join().catch(() => { if (active) setOthers(0); });
    return () => { active = false; refresh.current = undefined; release?.(); };
  }, [familyId, token, user?.id]);
  return others;
}
