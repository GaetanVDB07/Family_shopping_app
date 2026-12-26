import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Plus, Search } from "lucide-react";
import { barcodePattern, brusselsDate, sameBarcode, type ProductLookup } from "@shared/product";
import type { ShoppingData } from "@shared/shopping";
import type { GroceryItem, InsertGroceryItem } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDay, formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import { compareStorePrices, recentPrice, familyStores, storeReference } from "@shared/store-prices";
import { productKey } from "@shared/receipt-matching";
import { familyPrices } from "@/lib/shopping-insights";
import { apiRequest } from "@/lib/queryClient";
import { trackUsage } from "@/lib/usage";
import { usePriceHistory } from "@/hooks/use-price-history";
import { FamilyPrices, productName, PublicPrices } from "./product-prices";

const formats = ["ean_8", "ean_13", "upc_a", "upc_e", "itf"];

interface Detector {
  detect(video: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}

type BarcodeDetector = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

async function nativeDetector() {
  const Detector = (window as Window & { BarcodeDetector?: BarcodeDetector }).BarcodeDetector;
  if (!Detector) return;
  try {
    const supported = await Detector.getSupportedFormats();
    if (supported.includes("ean_13")) {
      return new Detector({ formats: formats.filter(format => supported.includes(format)) });
    }
  } catch {
    // Embedded browsers sometimes expose the constructor without a decoder.
  }
}

export function CameraReader({ onRead, onStop }: { onRead: (code: string) => void; onStop: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const target = video.current!;
    let active = true;
    let stream: MediaStream | undefined;
    let controls: { stop(): void } | undefined;
    let timer: number | undefined;
    const stop = () => {
      active = false;
      window.clearTimeout(timer);
      controls?.stop();
      stream?.getTracks().forEach(track => track.stop());
      target.srcObject = null;
    };
    const read = (code: string) => {
      if (!active || !barcodePattern.test(code)) return;
      stop();
      onRead(code);
    };
    const fail = () => {
      if (!active) return;
      stop();
      setUnavailable(true);
    };
    async function start() {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } }, audio: false,
      });
      if (!active) return stop();
      const detector = await nativeDetector();
      if (!active) return;
      if (!detector) {
        const { decodeBarcodes } = await import("@/lib/barcode-decoder");
        if (!active) return;
        controls = await decodeBarcodes(stream, target, read);
        if (!active) controls.stop();
        return;
      }
      target.srcObject = stream;
      await target.play();
      const scan = async () => {
        if (!active) return;
        const matches = await detector.detect(target);
        for (const match of matches) read(match.rawValue);
        if (active) timer = window.setTimeout(() => void scan().catch(fail), 160);
      };
      await scan();
    }
    void start().catch(fail);
    const hide = () => { if (document.hidden) onStop(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      stop();
    };
  }, [onRead, onStop]);

  if (unavailable) {
    return <p role="status" className="text-sm">De camera is niet beschikbaar. Controleer de cameratoegang of typ de code hieronder.</p>;
  }
  return <div className="grid gap-2">
    <video ref={video} aria-label="Camerabeeld van de barcode" className="aspect-video w-full rounded-xl bg-black object-cover" muted playsInline />
    <Button variant="outline" type="button" onClick={onStop}><CameraOff />Camera stoppen</Button>
  </div>;
}

interface BarcodeScannerProps {
  familyId?: string;
  online: boolean;
  shopping: ShoppingData;
  items: GroceryItem[];
  history: GroceryItem[];
  listId: string | null;
  onAdd: (item: InsertGroceryItem) => Promise<void>;
  onSuccess: () => void;
}

export function BarcodeScanner({ items, history, listId, shopping, familyId, online, onAdd, onSuccess }: BarcodeScannerProps) {
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState<string>();
  const [price, setPrice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lookup, setLookup] = useState<ProductLookup | "loading" | "error">();
  const request = useRef(0);
  const valid = barcodePattern.test(code);
  const sameCode = (item: GroceryItem) => sameBarcode(item.barcode, code);
  const prices = valid ? familyPrices(shopping.purchases, code) : [];
  const recent = prices.find(p => p.latest.listId === listId)?.latest;
  const match = valid ? items.find(sameCode) ??
    history.find(item => (item.listId ?? null) === listId && sameCode(item)) : undefined;
  const stores = familyStores(shopping);
  const matches = usePriceHistory(familyId, shopping.storePrices, online && valid ? { barcode: code } : null);
  const storePrices = valid ? (matches.prices ?? shopping.storePrices ?? []).filter(p =>
    sameBarcode(p.barcode, code) && stores.some(store => store.id === p.store)) : [];
  const references = stores.flatMap(store => {
    // History also includes ambiguous amounts and can be only a partial page.
    const price = valid && storeReference(shopping.priceHints ?? storePrices, store.id, code);
    return price ? [{ store, price }] : [];
  }).sort((a, b) => compareStorePrices(a.price, b.price));
  const previous = storePrices.filter(p => !references.some(r => r.price.id === p.id));
  const localName = match?.name ?? recent?.name ?? references[0]?.price.name ?? previous[0]?.name ??
    history.find(sameCode)?.name ?? prices[0]?.latest.name;
  const details = typeof lookup === "object" ? lookup : undefined;
  const product = name ?? localName ?? productName(details?.product ?? null);
  const line = recent ?? match;
  const singlePack = !line?.unit && (!line?.quantity || line.quantity === "1");
  const recentTotal = recent && recentPrice(brusselsDate(new Date(recent.purchasedAt)));
  const amount = price ?? "";
  const priceCents = parsePriceCents(amount);
  const duplicate = valid && items.some(item => !item.completed &&
    (item.barcode ? sameCode(item) : productKey(product) === productKey(item.name)));
  const ready = valid && !!product.trim() && !duplicate && !busy && priceCents !== undefined;
  const familyHistory = <FamilyPrices prices={prices} shopping={shopping} listId={listId}
    onUse={busy || duplicate || !recentTotal || (references.length > 0 && singlePack) ? undefined : cents => setPrice(priceInputValue(cents))} />;

  const stopScanning = useCallback(() => setScanning(false), []);
  const changeCode = useCallback((value: string) => {
    request.current++;
    setLookup(undefined);
    setCode(value);
    setScanning(false);
    setFailed(false);
    setName(undefined);
    setPrice(undefined);
  }, []);

  async function search() {
    const id = ++request.current;
    setLookup("loading");
    try {
      const response = await apiRequest("GET", "/api/product?barcode=" + code);
      const result: ProductLookup = await response.json();
      if (request.current === id) {
        trackUsage(result.product ? "barcode_found" : "barcode_unknown");
        setLookup(result);
      }
    } catch {
      if (request.current === id) {
        trackUsage("barcode_error");
        setLookup("error");
      }
    }
  }

  return <form className="grid min-w-0 gap-4" onSubmit={async event => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setFailed(false);
    try {
      await onAdd({ name: product.trim(), barcode: code, listId, priceCents,
        quantity: line?.quantity ?? null, unit: line?.unit ?? null });
      trackUsage("barcode_added");
      onSuccess();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }}>
    {scanning
      ? <CameraReader onRead={changeCode} onStop={stopScanning} />
      : <Button type="button" disabled={busy} variant="outline" onClick={() => setScanning(true)}><Camera />Camera starten</Button>}
    <label className="grid gap-1 text-sm font-medium">
      Barcode
      <Input value={code} disabled={busy} placeholder="8 of 12 tot 14 cijfers" inputMode="numeric"
        autoComplete="off" maxLength={14} onChange={event => changeCode(event.target.value.replace(/\s+/g, ""))} />
    </label>
    {code && !valid && <p className="text-sm text-muted-foreground">Gebruik 8 of 12 tot 14 cijfers.</p>}
    {valid && <>
      {matches.loading && <p role="status" className="text-sm">Winkelprijzen controleren…</p>}
      {matches.error && <Button variant="outline" type="button" onClick={matches.load}>Overige winkelprijzen opnieuw laden</Button>}
      {(localName || duplicate) && <p role="status" className="text-sm">{duplicate ? "Dit product staat al op je lijst."
        : "Herkend uit je boodschappen."}</p>}
      {references.length > 0 && <section className="grid gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
        <h3 className="font-semibold">Richtprijs per verpakking</h3>
        {references.map(({ store, price: p }) => <div key={store.id} className="grid gap-1">
          <div className="flex justify-between gap-2 font-medium"><span>{store.name}</span><strong>{formatEuro(p.cents)}</strong></div>
          <p className="text-xs">{p.source === "receipt" ? "Kasticket" : "Rekprijs"} van {formatDay(p.day)}</p>
          {singlePack && !duplicate && <Button type="button" variant="outline" disabled={busy || matches.loading}
            aria-label={"Prijs overnemen van " + store.name}
            onClick={() => setPrice(priceInputValue(p.cents))}>Prijs overnemen</Button>}
        </div>)}
      </section>}
      {recentTotal && familyHistory}
      {online ? <>
        {(!details || details.unavailable.length > 0) && <div className="grid gap-1">
          <Button type="button" variant="outline" disabled={busy || lookup === "loading"} onClick={() => void search()}>
            <Search />{lookup === "loading" ? "Even zoeken…" : "Product en prijzen zoeken"}
          </Button>
          <p className="text-xs text-muted-foreground">We zoeken in openbare bronnen met alleen de barcode. Je locatie en winkelvoorkeuren blijven privé.</p>
        </div>}
        {lookup === "error" && <p role="status" className="text-sm">Zoeken lukt nu niet. Probeer later opnieuw of vul zelf in.</p>}
        {details && <PublicPrices code={code} result={details} favorites={shopping.favoriteStores} />}
      </> : <p className="text-sm">Offline. Je kunt zelf een product en prijs invullen.</p>}
      {!recentTotal && familyHistory}
      {previous.length > 0 && <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer">Prijsgeschiedenis</summary>
        {previous.slice(0, 5).map(p => <p key={p.id} className="mt-1">
          {stores.find(s => s.id === p.store)?.name} · {formatDay(p.day)} · {formatEuro(p.cents)} · {p.source === "receipt" ? "Kasticket" : "Rekprijs"}
          {p.discounted && " · Korting"}
        </p>)}
      </details>}
      <label className="grid gap-1 text-sm font-medium">
        Productnaam
        <Input disabled={busy} required maxLength={200} value={product} onChange={event => setName(event.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Totaalprijs in euro (optioneel){(line?.quantity || line?.unit) && " · " + [line.quantity, line.unit].filter(Boolean).join(" ")}
        <Input disabled={busy} inputMode="decimal" placeholder="0,00" value={amount} aria-invalid={priceCents === undefined}
          onChange={event => setPrice(event.target.value)} />
      </label>
      {priceCents === undefined && <p role="alert" className="text-sm">Vul een bedrag van 0 tot 9999,99 in.</p>}
      <Button type="submit" disabled={!ready}><Plus />Toevoegen</Button>
    </>}
    {failed && <p role="alert" className="text-sm">Toevoegen is niet gelukt. Probeer het opnieuw.</p>}
  </form>;
}
