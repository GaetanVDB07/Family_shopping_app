import { useMemo } from "react";
import { formatEuro } from "@/lib/euro";
import { unitPrice } from "@shared/pack-size";
import { productKey } from "@shared/receipt-matching";
import { compareStorePrices, storeName, usablePrice, type StorePrice } from "@shared/store-prices";
import { brusselsDate } from "@shared/product";

// Compare the latest regular observation for each labelled package. The
// comparison never changes the estimate for a specific barcode or package.
export function useUnitComparisons(prices: StorePrice[] | undefined) {
  const today = brusselsDate();
  return useMemo(() => {
    const groups = new Map<string, { price: StorePrice; perUnit: number }[]>();
    for (const price of (prices ?? []).filter(p => !p.discounted && usablePrice(p, today)).sort(compareStorePrices)) {
      const pack = unitPrice(price.name, price.cents);
      if (!pack) continue;
      const key = productKey(pack.label) + "/" + pack.unit;
      const options = groups.get(key) ?? [];
      if (options.some(o => o.price.store === price.store && productKey(o.price.name) === productKey(price.name)
          && (o.price.barcode ?? "").padStart(14, "0") === (price.barcode ?? "").padStart(14, "0"))) continue;
      options.push({ price, perUnit: pack.perUnit });
      groups.set(key, options);
    }
    for (const rows of groups.values()) rows.sort((a, b) => a.perUnit - b.perUnit);
    return groups;
  }, [prices, today]);
}

export function UnitComparison({ price, groups }: {
  price: StorePrice; groups: ReturnType<typeof useUnitComparisons>;
}) {
  const pack = unitPrice(price.name, price.cents);
  if (!pack) return null;
  const rows = groups.get(productKey(pack.label) + "/" + pack.unit);
  const label = formatEuro(pack.perUnit) + "/" + pack.unit;
  if (!rows || rows.length < 2 || !rows.some(row => row.price.id === price.id)) {
    return <p className="text-xs text-muted-foreground">{label}</p>;
  }
  return <details className="min-w-0 text-xs [overflow-wrap:anywhere]">
    <summary className="min-h-11 cursor-pointer py-3 font-medium family-ink">{label} · Vergelijk {rows.length} prijzen</summary>
    <p className="mb-1 text-muted-foreground">Laatste gewone prijzen met dezelfde productnaam.</p>
    <ul className="grid gap-2 rounded-xl bg-muted p-3">
      {rows.map(({ price: p, perUnit }) => <li key={p.id} className="grid min-w-0 gap-0.5">
        <strong>{storeName(p.store)} · {formatEuro(perUnit)}/{pack.unit}</strong>
        <span>{p.name} · {formatEuro(p.cents)}</span>
        <span className="text-muted-foreground">{p.day.split("-").reverse().join("/")} · {p.source === "receipt" ? "Kasticket" : "Rekprijs"}</span>
      </li>)}
    </ul>
  </details>;
}
