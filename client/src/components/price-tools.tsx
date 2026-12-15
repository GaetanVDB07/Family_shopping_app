import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Camera, Plus, Trash2 } from "lucide-react";
import { barcodePattern, brusselsDate } from "@shared/product";
import { recentPrice, familyStores, type StoreOffer, type StorePrice } from "@shared/store-prices";
import { apiRequest } from "@/lib/queryClient";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import { readTicket } from "@/lib/ticket";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { CameraReader } from "./barcode-scanner";
import { productName } from "./product-prices";
import type { ShoppingToolsProps } from "./shopping-tools";

const date = (day: string) => day.split("-").reverse().join("/");
const matches = (value: string, search: string) => value.toLowerCase().includes(search.trim().toLowerCase());

function Offers({ onAdd, listId, folder }: ShoppingToolsProps & { folder: string }) {
  const [search, setSearch] = useState("");
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState(false);
  const today = brusselsDate();
  const query = useQuery<StoreOffer[]>({
    queryKey: [folder, today],
    queryFn: async () => (await apiRequest("GET", folder)).json(),
    staleTime: 15 * 60000, retry: false,
  });
  const results = query.data?.filter(p => p.until >= today && matches([p.brand, p.name, p.size].join(" "), search)) ?? [];
  return <section className="grid min-w-0 gap-3">
    <Input type="search" aria-label="Zoek in de folder" placeholder="Zoek een product of merk"
      value={search} onChange={event => { setSearch(event.target.value); setCount(10); }} />
    <p className="text-xs text-muted-foreground">Algemene folder via <a href="https://www.prijsprofeet.be"
      className="underline" target="_blank" rel="noreferrer">PrijsProfeet</a>. Controleer de voorwaarden in je winkel.
      Toevoegen zet alleen het product op je lijst.</p>
    {query.isPending ? <p role="status">Acties laden…</p> : query.isError ?
      <Button variant="outline" onClick={() => void query.refetch()}>Folder opnieuw laden</Button> :
      <p role="status" className="font-medium">{results.length ? results.length + (results.length === 1 ? " actie" : " acties") :
        search ? "Geen actie gevonden voor deze zoekterm." : "Geen lopende acties gevonden."}</p>}
    {error && <p role="alert">Toevoegen mislukt. Probeer opnieuw.</p>}
    {results.slice(0, count).map((p, index) => {
      const name = productName({ ...p, image: null });
      const done = added.includes(name);
      return <div key={index} className="grid min-w-0 gap-1 border-b pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
          <strong className="shrink-0 text-base tabular-nums">{formatEuro(p.cents)}</strong>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{[...p.conditions, "t/m " + date(p.until)].join(" · ")}</span>
          <Button size="sm" variant="outline" disabled={busy || done} aria-label={name + (done ? " toegevoegd" : " toevoegen")}
            onClick={async () => {
              setBusy(true);
              setError(false);
              try {
                await onAdd({ name, listId });
                setAdded(prev => [...prev, name]);
              } catch { setError(true); } finally { setBusy(false); }
            }}>{done ? "Toegevoegd" : <><Plus />Lijst</>}</Button>
        </div>
      </div>;
    })}
    {results.length > count && <Button variant="outline" onClick={() => setCount(count + 10)}>Meer acties</Button>}
  </section>;
}

function RecordPrice({ store, onAction, onSaved }: Pick<ShoppingToolsProps, "onAction"> & {
  store: string; onSaved: () => void;
}) {
  const [source, setSource] = useState<StorePrice["source"]>("receipt");
  const [ticket, setTicket] = useState<Awaited<ReturnType<typeof readTicket>>>();
  const [reading, setReading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");
  const [barcode, setBarcode] = useState("");
  const [discounted, setDiscounted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const stop = useCallback(() => setScanning(false), []);
  const scan = useCallback((code: string) => { setBarcode(code); setScanning(false); }, []);
  const cents = parsePriceCents(amount);
  const validCode = !barcode || barcodePattern.test(barcode);
  const today = brusselsDate();
  const ready = !!name.trim() && !!cents && !!day && day <= today && validCode && !reading && !busy;
  function resetProduct() {
    setName(""); setAmount(""); setBarcode(""); setDiscounted(false); setScanning(false);
  }
  return <form className="grid min-w-0 gap-3" onSubmit={async event => {
    event.preventDefault();
    if (!ready || !cents) return;
    setBusy(true); setError(""); setSaved("");
    try {
      await onAction({ action: "recordStorePrice", name: name.trim(), store, barcode: barcode || null,
        source, day, cents, discounted });
      if (ticket?.lines.length && source === "receipt") {
        setSaved(name + " bewaard. Kies eventueel nog een regel.");
        resetProduct();
      } else onSaved();
    } catch { setError("Opslaan mislukt. Controleer je verbinding en de gekozen winkel."); }
    finally { setBusy(false); }
  }}>
    <fieldset disabled={busy || reading} className="grid min-w-0 gap-3">
      <legend className="sr-only">Prijsbron</legend>
      <div className="flex gap-4">
        {(["receipt", "shelf"] as const).map(s => <label key={s} className="flex items-center gap-2">
          <input type="radio" name="source" checked={source === s} onChange={() => {
            resetProduct(); setSource(s); setDay(s === "shelf" ? today : ""); setTicket(undefined); setSaved(""); setError("");
          }} />{s === "receipt" ? "Kasticket" : "Rekprijs"}
        </label>)}
      </div>
      {source === "receipt" && <div className="grid min-w-0 gap-2 rounded-xl bg-muted p-3">
        <label className="grid min-w-0 gap-1 font-medium">Ticketfoto (optioneel)
          <input className="w-full min-w-0 text-xs file:mr-2 file:rounded-md file:border file:bg-background file:p-2 file:text-foreground"
            type="file" accept="image/jpeg,image/png,image/webp" onChange={async event => {
              const file = event.target.files?.[0];
              if (!file) return;
              event.target.value = "";
              resetProduct(); setReading(true); setError(""); setTicket(undefined); setDay(""); setSaved("");
              try {
                const result = await readTicket(file);
                setDay(result.day); setTicket(result);
              } catch { setError("Foto niet leesbaar. Kies een jpg, png of webp tot 12 MB of vul de prijs zelf in."); }
              finally { setReading(false); }
            }} />
        </label>
        <p className="text-xs text-muted-foreground">Je foto blijft op dit toestel. Controleer datum, aantal en korting op het ticket.</p>
        {reading && <p role="status">Ticket lezen op je toestel…</p>}
        {ticket && (ticket.lines.length ? <div className="grid max-h-40 min-w-0 gap-1 overflow-auto">
          {ticket.lines.map((line, i) => <button key={i} type="button"
            className="flex justify-between gap-2 rounded-lg bg-background p-2 text-left" onClick={() => {
              resetProduct(); setName(line.name); setAmount(priceInputValue(line.cents)); setSaved("");
            }}><span className="[overflow-wrap:anywhere]">{line.name}</span><strong>{formatEuro(line.cents)}</strong></button>)}
        </div> : <p role="status">Geen productregels herkend. Vul de prijs zelf in.</p>)}
      </div>}
      {saved && <p role="status">{saved}</p>}
      <label className="grid gap-1">{source === "receipt" ? "Aankoopdatum" : "Datum rekprijs"}
        <Input type="date" min="1900-01-01" max={today} required value={day} onChange={e => setDay(e.target.value)} />
      </label>
      <label className="grid gap-1">Product en verpakking
        <Input maxLength={100} required placeholder="Bv. volle melk 1 l" value={name} onChange={e => setName(e.target.value)} />
      </label>
      <label className="grid gap-1">Prijs voor één verpakking in euro
        <Input required inputMode="decimal" placeholder="0,00" value={amount} onChange={e => setAmount(e.target.value)} />
      </label>
      {amount && !cents && <p role="alert">Vul een bedrag van 0,01 tot 9999,99 in.</p>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={discounted}
        onChange={e => setDiscounted(e.target.checked)} />Korting of actieprijs</label>
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1">Barcode (optioneel)
          <Input inputMode="numeric" maxLength={14} value={barcode} onChange={e => setBarcode(e.target.value.trim())} />
        </label>
        {!scanning && <Button type="button" variant="outline" size="icon" aria-label="Barcode van verpakking scannen"
          onClick={() => setScanning(true)}><Camera /></Button>}
      </div>
      {scanning && <CameraReader onRead={scan} onStop={stop} />}
      {!validCode && <p role="alert">Gebruik 8 of 12 tot 14 cijfers.</p>}
      <p className="text-xs text-muted-foreground">Zonder barcode blijft deze prijs alleen in het overzicht. Opslaan verandert je budget niet.</p>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <Button type="submit" disabled={!ready}>{busy ? "Opslaan…" : "Prijs bevestigen"}</Button>
  </form>;
}

function History({ shopping, onAction, store }: ShoppingToolsProps & { store: string }) {
  const [search, setSearch] = useState("");
  const [remove, setRemove] = useState("");
  const [error, setError] = useState(false);
  const [count, setCount] = useState(10);
  const prices = (shopping.storePrices ?? []).filter(p => p.store === store && matches(p.name + " " + (p.barcode ?? ""), search));
  return <section className="grid min-w-0 gap-3">
    <Input type="search" placeholder="Naam of barcode" aria-label="Gezinsprijzen zoeken" value={search}
      onChange={e => { setSearch(e.target.value); setCount(10); }} />
    <p className="text-xs text-muted-foreground">Bij het scannen telt de nieuwste gewone prijs van dezelfde barcode tot 30 dagen terug.
      Bij gelijke datum gaat het ticket voor. We doorzoeken de laatste 300 prijzen van jullie favoriete winkels.</p>
    {error && <p role="alert">Verwijderen mislukt. Probeer opnieuw.</p>}
    {!prices.length && <p>{search ? "Geen prijs gevonden." : "Nog geen prijzen voor deze winkel. Kies Invoeren om er een te bewaren."}</p>}
    {prices.slice(0, count).map(p => <div key={p.id} className="flex items-center gap-2 border-b pb-2">
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="font-medium">{p.name}</p>
        <p className="text-xs text-muted-foreground">{date(p.day)} · {p.source === "receipt" ? "Kasticket" : "Rekprijs"}
          {p.discounted && " · Korting"}{!recentPrice(p.day) && " · Ouder dan 30 dagen"}</p>
        {p.barcode && <p className="text-xs text-muted-foreground">{p.barcode}</p>}
      </div>
      <strong>{formatEuro(p.cents)}</strong>
      {remove === p.id ? <div className="grid">
        <Button size="sm" variant="destructive" onClick={async () => {
          setError(false);
          try { await onAction({ action: "removeStorePrice", id: p.id }); setRemove(""); }
          catch { setError(true); }
        }}>Verwijder</Button>
        <Button size="sm" variant="ghost" onClick={() => setRemove("")}>Annuleer</Button>
      </div> : <Button size="icon" variant="ghost" aria-label={"Prijs verwijderen van " + p.name}
        onClick={() => setRemove(p.id)}><Trash2 /></Button>}
    </div>)}
    {prices.length > count && <Button variant="outline" onClick={() => setCount(count + 10)}>Meer prijzen</Button>}
  </section>;
}

export function PriceTools(props: ShoppingToolsProps) {
  const [tab, setTab] = useState("Overzicht");
  const [selected, setSelected] = useState("");
  const stores = familyStores(props.shopping);
  const store = stores.find(s => s.id === selected) ?? stores[0];
  const settings = props.familyId && <Link className="text-sm font-medium underline underline-offset-4"
    href={"/settings/" + props.familyId}>Favoriete winkels bekijken</Link>;
  if (!props.online) return <p>Ga online om jullie winkelprijzen te bekijken.</p>;
  if (!store) return <section className="grid gap-3 rounded-xl bg-muted p-4 text-sm">
    <h3 className="font-semibold">Waar doen jullie boodschappen?</h3>
    <p>De familiebeheerder kan in Instellingen jullie favoriete winkels kiezen. Daarna kan iedereen prijzen bijhouden.</p>
    {settings}
  </section>;
  const tabs = store.folder ? ["Overzicht", "Invoeren", "Folder"] : ["Overzicht", "Invoeren"];
  const active = tabs.includes(tab) ? tab : "Overzicht";

  return <div className="grid min-w-0 gap-3 text-sm">
    {stores.length === 1 ? <h3 className="font-semibold">{store.name}</h3> :
      <label className="grid min-w-0 gap-1 font-medium">Winkel
        <select className="h-11 w-full min-w-0 rounded-lg border bg-background px-3 text-base" value={store.id}
          onChange={event => {
            const next = stores.find(s => s.id === event.target.value);
            if (!next?.folder && tab === "Folder") setTab("Overzicht");
            setSelected(event.target.value);
          }}>
          {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>}
    <div className="flex gap-1 rounded-xl bg-muted p-1">
      {tabs.map(name => <Button key={name}
        className="min-w-0 flex-1 px-1 text-xs" variant={active === name ? "default" : "ghost"}
        aria-pressed={active === name} onClick={() => setTab(name)}>{name}</Button>)}
    </div>
    {active === "Folder" && store.folder ? <Offers key={store.id} {...props} folder={store.folder} /> :
      active === "Invoeren" ? <RecordPrice key={store.id} store={store.id} onAction={props.onAction}
        onSaved={() => setTab("Overzicht")} /> :
        <History key={store.id} {...props} store={store.id} />}
    {active === "Overzicht" && settings}
  </div>;
}
