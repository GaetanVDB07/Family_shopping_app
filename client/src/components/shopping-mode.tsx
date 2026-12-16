import { useEffect, useState } from "react";
import { ShoppingBasket, Sun, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { trackUsage } from "@/lib/usage";

export function useShoppingMode() {
  const [shoppingMode, setMode] = useState(false);
  const [wakeEnabled, setWakeEnabled] = useState(false);
  const wakeSupported = typeof navigator !== "undefined" && !!navigator.wakeLock?.request;

  function setShoppingMode(active: boolean) {
    setMode(active);
    if (!active) setWakeEnabled(false);
  }

  useEffect(() => {
    if (!shoppingMode || !wakeEnabled || !wakeSupported) return;

    let active: WakeLockSentinel | undefined;
    let generation = 0;
    function release() {
      generation++;
      const held = active;
      active = undefined;
      if (held) void held.release().catch(() => {});
    }

    function unavailable() {
      setWakeEnabled(false);
      toast({
        title: "Scherm blijft niet aan",
        description: "Je toestel laat dit nu niet toe. Je kunt gewoon verder winkelen.",
      });
    }

    async function sync() {
      release();
      if (document.visibilityState !== "visible") return;
      const request = generation;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (request !== generation || document.visibilityState !== "visible") {
          void lock.release().catch(() => {});
          return;
        }
        active = lock;
        lock.addEventListener("release", () => {
          if (active !== lock) return;
          active = undefined;
          if (document.visibilityState === "visible") unavailable();
        }, { once: true });
      } catch {
        if (request === generation && document.visibilityState === "visible") unavailable();
      }
    }

    void sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      release();
    };
  }, [shoppingMode, wakeEnabled, wakeSupported]);

  return { shoppingMode, setShoppingMode, wakeEnabled, setWakeEnabled, wakeSupported };
}

export function ShoppingModeControls({
  shoppingMode, setShoppingMode, wakeEnabled, setWakeEnabled, wakeSupported,
}: ReturnType<typeof useShoppingMode>) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button" variant={shoppingMode ? "default" : "outline"}
        aria-pressed={shoppingMode}
        className="rounded-full px-3 max-[340px]:aria-pressed:gap-1 max-[340px]:aria-pressed:px-2"
        onClick={() => {
          if (!shoppingMode) trackUsage("shopping_mode");
          setShoppingMode(!shoppingMode);
        }}
      >
        {shoppingMode ? <X aria-hidden /> : <ShoppingBasket aria-hidden />}
        {shoppingMode ? "Stop winkelmodus" : "Winkelmodus"}
      </Button>
      {shoppingMode && wakeSupported && (
        <Button
          type="button" variant={wakeEnabled ? "default" : "outline"}
          aria-pressed={wakeEnabled} aria-label="Scherm aan houden"
          className="rounded-full px-3 max-[340px]:gap-1 max-[340px]:px-2" onClick={() => setWakeEnabled(!wakeEnabled)}
        >
          <Sun aria-hidden /> Scherm aan
        </Button>
      )}
    </div>
  );
}
