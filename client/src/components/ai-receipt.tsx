import { useEffect, useRef, useState } from "react";
import { Loader2, RotateCw, ScanLine } from "lucide-react";
import { maxReceiptBase64, type Ticket } from "@shared/receipt";
import { apiRequest } from "@/lib/queryClient";
import { trackUsage } from "@/lib/usage";
import { Button } from "./ui/button";

// Draw only the selected pixels on a new canvas. This also discards EXIF and GPS metadata.
export function receiptCrop(photo: HTMLImageElement, percent: number, upsideDown: boolean) {
  const width = photo.naturalWidth;
  const height = Math.floor(photo.naturalHeight * percent / 100);
  if (!width || !height) throw new Error();
  const scale = Math.min(1, 2600 / Math.max(width, height), Math.sqrt(3200000 / (width * height)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error();
  if (upsideDown) {
    ctx.translate(canvas.width, canvas.height);
    ctx.rotate(Math.PI);
  }
  ctx.drawImage(photo, 0, upsideDown ? photo.naturalHeight - height : 0, width, height,
    0, 0, canvas.width, canvas.height);
  for (const quality of [0.92, 0.8, 0.65]) {
    const data = canvas.toDataURL("image/jpeg", quality);
    const jpeg = data.split(",")[1];
    if (jpeg && jpeg.length <= maxReceiptBase64) return jpeg;
  }
  throw new Error();
}

type Props = {
  familyId: string;
  preview: string;
  online: boolean;
  onRead: (ticket: Ticket) => void;
  onRetry: () => void;
  onManual: () => void;
};

export function AiReceipt({ familyId, preview, online, onRead, onRetry, onManual }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const pending = useRef<AbortController>();
  const [cut, setCut] = useState(50);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [manualFirst, setManualFirst] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  async function send() {
    if (!online || pending.current || !image.current) return;
    setManualFirst(false);
    let jpeg: string;
    try {
      jpeg = receiptCrop(image.current, cut, flipped);
    } catch {
      setError("De foto kon niet worden geopend. Kies een andere foto of vul je kasticket zelf in.");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await apiRequest("POST", "/api/shopping/" + familyId + "/receipt-scan",
        { jpeg }, AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]));
      const ticket: Ticket = await response.json();
      if (controller.signal.aborted) return;
      trackUsage(ticket.lines.length ? "scan_read" : "scan_empty");
      if (ticket.lines.length) onRead(ticket);
      else setError("Geen producten herkend. Controleer de uitsnede of kies een andere foto.");
    } catch (e) {
      if (controller.signal.aborted) return;
      trackUsage("scan_error");
      const status = (e as { status?: number })?.status;
      setManualFirst(status === 402 || status === 424);
      if (status === 402) setError("Het maandbudget voor scans is bereikt. Je kunt je kasticket zelf invullen.");
      else if (status === 424) setError("Het OpenAI-tegoed voor kastickets is op. Je kunt je ticket zelf invullen.");
      else if (status === 504 || (e as Error)?.name === "TimeoutError") setError("Het scannen duurde te lang. Probeer opnieuw of vul je kasticket zelf in.");
      else if (status === 429) setError("Te veel scans. Probeer het over een minuut opnieuw.");
      else if (status === 403) setError("Scannen is niet beschikbaar voor je gezin. Je kunt je kasticket zelf invullen.");
      else if (status === 400 || status === 413) setError("Deze foto is niet bruikbaar. Kies een andere foto.");
      else setError("Scannen met Terra is niet gelukt. Probeer het later opnieuw of vul je kasticket zelf in.");
    } finally {
      if (!controller.signal.aborted) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }

  return <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
    <div className="flex items-center justify-between gap-2">
      <span className="font-semibold">Wat mag OpenAI zien?</span>
      <Button size="sm" variant="ghost" onClick={() => setFlipped(old => !old)}><RotateCw />180° draaien</Button>
    </div>
    <div className="flex justify-center rounded-xl bg-muted p-2">
      <div className="relative w-fit max-w-full overflow-hidden rounded">
        <img ref={image} alt="Gekozen kasticket" src={preview} className="max-h-[36dvh] w-auto max-w-full"
          style={{ transform: flipped ? "rotate(180deg)" : undefined }} />
        <div className="absolute inset-x-0 bottom-0 border-t-2 border-primary bg-black/80" style={{ top: cut + "%" }} />
      </div>
    </div>
    <label className="grid gap-1">
      <span className="flex justify-between font-medium">Onderrand van het ticket <span>{cut}%</span></span>
      <input className="h-11 w-full accent-primary" type="range" min={10} max={100} value={cut}
        onChange={event => setCut(Number(event.target.value))} />
    </label>
    <p className="text-muted-foreground">Schuif de lijn tot onder het totaal. Hou betaalgegevens buiten beeld.
      Alleen het deel boven de lijn gaat naar OpenAI. Bij een afwijkend totaal controleert Terra die uitsnede
      één keer extra. Beide scans kunnen API-tegoed kosten.</p>
    {(!online || error) && <p role="alert" className="text-destructive">
      {online ? error : "Je bent offline. Maak opnieuw verbinding om te scannen."}
    </p>}
    {manualFirst && <Button onClick={onManual}>Zelf invullen</Button>}
    <Button onClick={send} disabled={!online} variant={manualFirst ? "outline" : "default"}>
      {busy ? <><Loader2 className="animate-spin" />Terra leest je ticket…</> :
        <><ScanLine />{error ? "Opnieuw scannen met Terra" : "Met OpenAI Terra scannen"}</>}
    </Button>
    <div className="flex justify-between">
      <Button size="sm" variant="ghost" onClick={onRetry}>Andere foto</Button>
      {!manualFirst && <Button size="sm" variant="ghost" onClick={onManual}>Zelf invullen</Button>}
    </div>
  </fieldset>;
}
