import type { ProductLookup } from "@shared/product";
import type { ShoppingData } from "@shared/shopping";
import { formatEuro } from "@/lib/euro";
import { familyPrices } from "@/lib/shopping-insights";
import { Button } from "./ui/button";

const date = (value: string) => new Date(value).toLocaleDateString("nl-BE", {
  timeZone: "Europe/Brussels", day: "numeric", month: "short", year: "numeric",
});

export function FamilyPrices({ prices, shopping, listId, onUse }: {
  prices: ReturnType<typeof familyPrices>;
  shopping: ShoppingData;
  listId: string | null;
  onUse?: (cents: number) => void;
}) {
  if (!prices.length) return null;
  return <section className="grid gap-2 text-sm">
    <h3 className="font-semibold">Laatst betaald per lijst</h3>
    {prices.map(({ latest, difference }, index) => {
      const current = latest.listId === listId;
      const name = shopping.lists.find(l => l.id === latest.listId)?.name ?? "Boodschappen";
      const amount = [latest.quantity, latest.unit].filter(Boolean).join(" ");
      return <div key={index} className="flex items-center justify-between gap-2 rounded-xl bg-muted p-3">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="font-medium">{name}{amount && " · " + amount}</p>
          <p className="text-xs text-muted-foreground">{date(latest.purchasedAt)}
            {difference !== null && (difference === 0 ? " · gelijk gebleven"
              : " · " + formatEuro(Math.abs(difference)) + (difference > 0 ? " duurder" : " goedkoper"))}
          </p>
        </div>
        {current && index === prices.findIndex(p => p.latest.listId === listId) && onUse
          ? <Button type="button" variant="outline" className="shrink-0" onClick={() => onUse(latest.priceCents)}>
            Neem {formatEuro(latest.priceCents)} over</Button>
          : <strong className="shrink-0">{formatEuro(latest.priceCents)}</strong>}
      </div>;
    })}
  </section>;
}

export function productName(p: ProductLookup["product"]) {
  if (!p) return "";
  const lower = p.name.toLocaleLowerCase("nl-BE");
  return [p.brand && !lower.includes(p.brand.toLocaleLowerCase("nl-BE")) && p.brand, p.name,
    p.size && !lower.includes(p.size.toLocaleLowerCase("nl-BE")) && p.size].filter(Boolean).join(" ").slice(0, 200);
}

export function PublicPrices({ result, code, favorites = [] }: {
  result: ProductLookup; code: string; favorites?: string[];
}) {
  const { product, promotions, observations, unavailable } = result;
  const first = (a: { store: string }, b: { store: string }) =>
    Number(favorites.includes(b.store)) - Number(favorites.includes(a.store));
  const storeLabel = (store: string) => <span>{store}
    {favorites.includes(store) && <span className="ml-1 text-xs text-muted-foreground">· Favoriet</span>}
  </span>;
  return <div className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere]" aria-live="polite">
    {product && <div className="flex items-center gap-3 rounded-xl bg-muted p-3">
      {product.image && <img className="size-14 rounded-lg bg-white object-contain" src={product.image}
        alt="" referrerPolicy="no-referrer" onError={event => { event.currentTarget.hidden = true; }} />}
      <div>
        <p className="font-medium">{productName(product)}</p>
        <a className="text-xs underline" href={"https://world.openfoodfacts.org/product/" + code}
          target="_blank" rel="noreferrer">Open Food Facts</a>
      </div>
    </div>}
    {promotions.length > 0 && <section className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3">
      <h3 className="font-semibold">Lopende promoties</h3>
      {[...promotions].sort(first).map((promo, index) => <div key={index}>
        <p className="flex justify-between gap-2">{storeLabel(promo.store)}<strong>{formatEuro(promo.cents)}</strong></p>
        <p className="text-xs">{[...promo.conditions, "t/m " + date(promo.until)].join(" · ")}</p>
      </div>)}
      <p className="text-xs text-muted-foreground">Promoties via <a href="https://www.prijsprofeet.be" target="_blank"
        rel="noreferrer" className="underline">PrijsProfeet</a>. Controleer de voorwaarden in je winkel.</p>
    </section>}
    {observations.length > 0 && <section className="grid gap-2 rounded-xl border p-3">
      <h3 className="font-semibold">Eerder gemelde prijzen</h3>
      {[...observations].sort(first).map(observation => <div key={observation.store}>
        <p className="flex justify-between gap-2">{storeLabel(observation.store)}<strong>{formatEuro(observation.cents)}</strong></p>
        <p className="text-xs text-muted-foreground">{date(observation.date)}{observation.discounted && " · met korting"}</p>
      </div>)}
      <p className="text-xs text-muted-foreground">Laatste meldingen via <a className="underline" target="_blank" rel="noreferrer"
        href={"https://prices.openfoodfacts.org/products/" + code}>Open Prices</a>. Prijzen kunnen per winkel verschillen.</p>
    </section>}
    {!product && !unavailable.includes("Open Food Facts") && <p>Geen productnaam gevonden. Vul de naam zelf in.</p>}
    {!promotions.length && !observations.length && unavailable.length === 0 &&
      <p className="text-muted-foreground">Geen Belgische prijzen gevonden voor deze barcode.</p>}
    {unavailable.length > 0 && <p className="text-muted-foreground">{unavailable.join(", ")} tijdelijk onbereikbaar. Je kunt zelf gegevens invullen.</p>}
  </div>;
}
