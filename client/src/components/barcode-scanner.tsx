import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, Plus } from "lucide-react";
import type { GroceryItem, InsertGroceryItem } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parsePriceCents, priceInputValue } from "@/lib/euro";
import { itemKey } from "@/lib/shopping-insights";

const barcodePattern = /^(?:\d{8}|\d{12,14})$/;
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

function CameraReader({ onRead, onStop }: { onRead: (code: string) => void; onStop: () => void }) {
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
  items: GroceryItem[];
  history: GroceryItem[];
  listId: string | null;
  onAdd: (item: InsertGroceryItem) => Promise<void>;
  onSuccess: () => void;
}

export function BarcodeScanner({ items, history, listId, onAdd, onSuccess }: BarcodeScannerProps) {
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState<string>();
  const [price, setPrice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const valid = barcodePattern.test(code);
  const sameCode = (item: GroceryItem) => !!item.barcode && item.barcode.padStart(14, "0") === code.padStart(14, "0");
  const match = valid ? items.find(sameCode) ?? history.find(sameCode) : undefined;
  const product = name ?? match?.name ?? "";
  const amount = price ?? priceInputValue(match?.priceCents);
  const priceCents = parsePriceCents(amount);
  const duplicate = valid && items.some(item => !item.completed && (sameCode(item) || itemKey(product) === itemKey(item.name)));
  const ready = valid && !!product.trim() && !duplicate && !busy && priceCents !== undefined;

  const stopScanning = useCallback(() => setScanning(false), []);
  const changeCode = useCallback((value: string) => {
    setCode(value);
    setScanning(false);
    setFailed(false);
    setName(undefined);
    setPrice(undefined);
  }, []);

  return <form className="grid min-w-0 gap-4" onSubmit={async event => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setFailed(false);
    try {
      await onAdd({ name: product.trim(), barcode: code, listId, priceCents,
        quantity: match?.quantity ?? null, unit: match?.unit ?? null });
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
      <p role="status" className="text-sm">{duplicate ? "Dit product staat al op je lijst."
        : match ? "Herkend uit je boodschappen." : "Nieuwe barcode. Vul de productnaam in."}</p>
      <label className="grid gap-1 text-sm font-medium">
        Productnaam
        <Input disabled={busy} required maxLength={200} value={product} onChange={event => setName(event.target.value)} />
      </label>
      <label className="grid gap-1 text-sm font-medium">
        Totaalprijs in euro (optioneel)
        <Input disabled={busy} inputMode="decimal" placeholder="0,00" value={amount} aria-invalid={priceCents === undefined}
          onChange={event => setPrice(event.target.value)} />
      </label>
      {priceCents === undefined && <p role="alert" className="text-sm">Vul een bedrag van 0 tot 9999,99 in.</p>}
      <Button type="submit" disabled={!ready}><Plus />Toevoegen</Button>
    </>}
    {failed && <p role="alert" className="text-sm">Toevoegen is niet gelukt. Probeer het opnieuw.</p>}
  </form>;
}
