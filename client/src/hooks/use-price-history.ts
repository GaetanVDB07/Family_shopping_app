import { useEffect, useRef, useState } from "react";
import { pricePageSize, type PricePage, type StorePrice } from "@shared/store-prices";
import { apiRequest } from "@/lib/queryClient";

type Filter = { barcode: string } | { store: string; search: string };
type Result = Partial<PricePage> & { key: string; source?: StorePrice[]; loading: boolean; error?: boolean };

// Small histories are already in the shopping response. Only search the server
// when at least one relevant store could have older prices.
export function usePriceHistory(familyId: string | undefined, source: StorePrice[] | undefined, filter: Filter | null) {
  const counts = new Map<string, number>();
  for (const p of source ?? []) counts.set(p.store, (counts.get(p.store) ?? 0) + 1);
  const full = filter && ("store" in filter ? (counts.get(filter.store) ?? 0) >= pricePageSize
    : [...counts.values()].some(n => n >= pricePageSize));
  const key = familyId && full ? JSON.stringify([familyId, filter]) : "";
  const [result, setResult] = useState<Result>();
  const current = result?.key === key && result.source === source ? result : undefined;
  const more = useRef<() => void>();

  useEffect(() => {
    if (!key) return;
    const [family, input] = JSON.parse(key) as [string, Filter];
    const controller = new AbortController();
    const { signal } = controller;
    let page: PricePage | undefined;
    let running = false;
    async function load() {
      if (running || signal.aborted) return;
      running = true;
      setResult({ key, source, ...page, loading: true });
      try {
        const response = await apiRequest("POST", "/api/shopping/" + family + "/prices",
          { ...input, ...(page?.next && { before: page.next }) }, signal);
        const data: PricePage = await response.json();
        if (signal.aborted) return;
        page = { prices: [...(page?.prices ?? []), ...data.prices], next: data.next };
        setResult({ key, source, ...page, loading: false });
      } catch {
        if (!signal.aborted) setResult({ key, source, ...page, loading: false, error: true });
      } finally { running = false; }
    }
    more.current = load;
    const timer = setTimeout(load, 220);
    return () => { clearTimeout(timer); controller.abort(); more.current = undefined; };
  }, [key, source]);
  return {
    prices: current?.prices, loading: !!key && (!current || current.loading),
    error: current?.error, hasMore: !!current?.next, load: () => more.current?.(),
  };
}
