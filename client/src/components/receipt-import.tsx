import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ImagePlus, Loader2, Plus, RotateCw } from "lucide-react";
import { barcodePattern, brusselsDate } from "@shared/product";
import { familyStores } from "@shared/store-prices";
import type { ShoppingAction } from "@shared/shopping";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import type { Ticket } from "@/lib/ticket";
import type { ShoppingToolsProps } from "./shopping-tools";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { CameraReader } from "./barcode-scanner";
import { AiReceipt } from "./ai-receipt";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

type Draft = { name: string; amount: string; barcode: string; discounted: boolean; selected: boolean; warning?: string; quantity: string };
const validQuantity = (value: string) => /^[1-9]\d{0,2}$/.test(value);
type Props = Pick<ShoppingToolsProps, "shopping" | "onAction" | "online" | "familyId"> & {
  file: File; preferred: string; onRetry: () => void; onClose: () => void;
};

function Review({ ticket, shopping, preferred, onAction, online, done, aiScan }: Pick<Props, "shopping" | "preferred" | "onAction" | "online"> & {
  ticket: Ticket; done: (name: string) => void; aiScan: boolean;
}) {
  const stores = familyStores(shopping);
  const detected = stores.find(store => store.chain === ticket.chain);
  const [storeId, setStore] = useState(detected?.id ?? (ticket.chain ? "" : preferred || (stores.length === 1 ? stores[0].id : "")));
  const store = stores.find(s => s.id === storeId);
  const [day, setDay] = useState(ticket.day);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [camera, setCamera] = useState<number>();
  const [checked, setChecked] = useState(false);
  const stopCamera = useCallback(() => setCamera(undefined), []);
  const readBarcode = useCallback((barcode: string) => {
    setChecked(false);
    setLines(old => old.map((line, i) => i === camera ? { ...line, barcode } : line));
    stopCamera();
  }, [camera, stopCamera]);
  const [lines, setLines] = useState<Draft[]>(() => ticket.lines.map(line => ({
    name: line.name, amount: priceInputValue(line.cents || null), barcode: "", quantity: String(line.quantity ?? 1),
    discounted: line.discounted ?? line.warning === "Mogelijke korting",
    selected: !line.warning, warning: line.warning,
  })));
  const today = brusselsDate();
  const selected = lines.filter(l => l.selected);
  // The printed total covers the whole receipt, even rows excluded from the price history.
  const sum = lines.reduce((n, l) => n + (parsePriceCents(l.amount) ?? 0) *
    (validQuantity(l.quantity) ? Number(l.quantity) : 0), 0);
  const reason = ticket.total != null && sum !== ticket.total
    ? "Verschil van " + formatEuro(Math.abs(sum - ticket.total))
    : ticket.truncated ? "Onvolledig ticket" : aiScan && ticket.total == null ? "Geen ticketbedrag herkend" : "";
  const invalidIndex = lines.findIndex(line => line.selected && (
    !line.name.trim() || !validQuantity(line.quantity) || !parsePriceCents(line.amount) ||
    (line.barcode && !barcodePattern.test(line.barcode))));
  const valid = (!reason || checked) && selected.length > 0 && invalidIndex < 0;
  const missing = !store ? "Kies een winkel" : !day || day > today ? "Controleer de aankoopdatum" :
    invalidIndex >= 0 ? "Controleer regel " + (invalidIndex + 1) : !selected.length ? "Vink een product aan" : "";
  const firstProblem = useRef<HTMLDivElement>(null);
  const storeInput = useRef<HTMLSelectElement>(null);
  const dayInput = useRef<HTMLInputElement>(null);
  const change = (i: number, patch: Partial<Draft>) => {
    setChecked(false);
    setLines(old => old.map((line, index) => i === index ? { ...line, ...patch } : line));
  };

  async function save() {
    if (!store || !valid || !day || day > today || busy || !online) return;
    const input: ShoppingAction = { action: "recordReceipt", store: store.id, day,
      lines: selected.map(line => ({ name: line.name.trim(), cents: parsePriceCents(line.amount)!,
        barcode: line.barcode || null, discounted: line.discounted })) };
    setBusy(true);
    setError(false);
    try {
      await onAction(input);
      done(store.name);
    } catch { setError(true); setBusy(false); }
  }

  return <form className="grid min-w-0 gap-3 text-sm" onSubmit={event => {
    event.preventDefault();
    void save();
  }}>
    <fieldset className="grid min-w-0 gap-3" disabled={busy}>
      <legend className="sr-only">Controleer het kasticket</legend>
      <label className="grid min-w-0 gap-1 font-medium">Winkel
        <select ref={storeInput} className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base" required
          value={store?.id ?? ""} onChange={event => { setStore(event.target.value); setChecked(false); }}>
          <option value="">Kies een winkel</option>
          {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {ticket.chain && !detected && <p role="status">We lazen {ticket.chain}. Die winkel staat niet bij jullie favorieten. Controleer de winkel voor je opslaat.</p>}
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 font-medium">Aankoopdatum
          <Input ref={dayInput} type="date" min="1900-01-01" max={today} required value={day} onChange={e => { setDay(e.target.value); setChecked(false); }} />
        </label>
        {!day && <Button type="button" variant="outline" onClick={() => { setDay(today); setChecked(false); }}>Vandaag</Button>}
      </div>
      {ticket.total != null && sum !== ticket.total && <p role="status" className="rounded-lg bg-muted p-3">
        Ticketbedrag {formatEuro(ticket.total)}, regels samen {formatEuro(sum)}. Controleer ontbrekende regels, aantallen en korting.
      </p>}
      {ticket.hasDiscount && <p className="font-medium">Controleer de actieprijs en de korting per product.</p>}
      {ticket.truncated && <p role="status">Alleen de eerste 100 regels zijn ingelezen.</p>}
      <div>
        <h3 className="font-semibold">{lines.length === 1 ? "1 product" : lines.length + " producten"}</h3>
        <p className="text-xs text-muted-foreground">Controleer de prijs per verpakking. Vink alleen juiste regels aan. Je budget blijft gelijk.</p>
      </div>
      {lines.map((line, index) => <div key={index} tabIndex={-1}
        ref={index === Math.max(0, invalidIndex) ? firstProblem : undefined}
        className="grid min-w-0 gap-1 border-b pb-2">
        <div className="flex min-w-0 items-center">
          <label className="flex size-11 shrink-0 cursor-pointer items-center justify-start">
            <input type="checkbox" className="size-5 accent-primary" aria-label={"Regel " + (index + 1) + " bewaren"}
              checked={line.selected} onChange={e => change(index, { selected: e.target.checked })} />
          </label>
          <Textarea aria-label={"Product " + (index + 1)} rows={line.name.length > 22 ? 2 : 1}
            className="min-h-11 min-w-0 flex-1 resize-none px-2 [field-sizing:content]" value={line.name}
            maxLength={100} onChange={e => change(index, { name: e.target.value.replace(/[\r\n]+/g, " ") })} placeholder="Product" />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-2 text-xs">
          <label className="grid gap-1">Aantal
            <Input aria-label={"Aantal " + (index + 1)} inputMode="numeric" maxLength={3}
              className="w-14 px-2 text-center" value={line.quantity}
              aria-invalid={!validQuantity(line.quantity)}
              onChange={e => change(index, { quantity: e.target.value })} />
          </label>
          <label className="grid gap-1">Per stuk (€)
            <Input aria-label={"Prijs " + (index + 1) + " in euro"} className="w-24 px-2 text-right tabular-nums"
              inputMode="decimal" value={line.amount} onChange={e => change(index, { amount: e.target.value })} placeholder="0,00" />
          </label>
          {validQuantity(line.quantity) && parsePriceCents(line.amount)
            ? <span className="grid gap-1 text-right">Samen<strong className="leading-[44px]">{formatEuro(Number(line.quantity) * parsePriceCents(line.amount)!)}</strong></span> : null}
        </div>
        {line.selected && !validQuantity(line.quantity) && <p role="alert">Vul een aantal van 1 tot 999 in.</p>}
        {line.warning && <p className="ml-7 text-xs font-medium text-amber-800 dark:text-amber-300">{line.warning}
          {!line.selected && " · Niet geselecteerd"}</p>}
        <div className="flex flex-wrap items-start gap-x-4 text-sm">
          <label className="flex min-h-11 items-center gap-1.5"><input className="size-5 accent-primary" type="checkbox" checked={line.discounted}
            onChange={e => change(index, { discounted: e.target.checked })} />Actieprijs</label>
          <details className="min-w-0 flex-1" onToggle={event => {
            if (!event.currentTarget.open && camera === index) stopCamera();
          }}>
            <summary className="min-h-11 cursor-pointer py-3 [overflow-wrap:anywhere]">{line.barcode || "Barcode"}</summary>
            <Input aria-label={"Barcode " + (index + 1)} inputMode="numeric" maxLength={14} placeholder="Optioneel"
              value={line.barcode} onChange={e => change(index, { barcode: e.target.value.trim() })} />
            {camera !== index && <Button className="mt-1 w-full" type="button" variant="outline" size="sm"
              onClick={() => setCamera(index)}><Camera />Scan</Button>}
          </details>
        </div>
        {camera === index && <CameraReader onRead={readBarcode} onStop={stopCamera} />}
        {line.selected && (!line.name.trim() || !parsePriceCents(line.amount)) && <p role="alert">Vul een naam en positieve prijs in.</p>}
        {line.selected && line.barcode && !barcodePattern.test(line.barcode) && <p role="alert">Gebruik 8 of 12 tot 14 cijfers.</p>}
      </div>)}
      {lines.length < 100 && <Button type="button" variant="outline" onClick={() => {
        setChecked(false);
        setLines(old => [...old, { name: "", barcode: "", amount: "", quantity: "1", discounted: false, selected: true }]);
      }}>
        <Plus />Regel toevoegen</Button>}
    </fieldset>
    <div className="grid gap-2 border-t bg-background py-3">
      {missing && <Button type="button" variant="outline" onClick={() => {
        const target = !store ? storeInput.current : !day || day > today ? dayInput.current : firstProblem.current;
        target?.focus({ preventScroll: true });
        target?.scrollIntoView({ block: "center" });
      }}>{missing}</Button>}
      {reason && <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={checked} disabled={busy}
          onChange={e => setChecked(e.target.checked)} />
        {reason}. Ik heb de geselecteerde prijzen gecontroleerd.
      </label>}
      {error && <p role="alert">Opslaan mislukt. Controleer je verbinding en de gekozen winkel en probeer opnieuw.</p>}
      {!online && <p role="status">Verbind opnieuw om de prijzen te bewaren.</p>}
      <Button type="submit" disabled={!store || !day || day > today || busy || !valid || !online}>
        {busy ? "Bewaren…" : selected.length === 1 ? "1 prijs bewaren" : selected.length + " prijzen bewaren"}
      </Button>
    </div>
  </form>;
}

export function ReceiptImport(props: Props) {
  const { file, onRetry, onClose } = props;
  const [localFile, setLocalFile] = useState<File>();
  const local = !props.familyId || !props.shopping.aiReceipts || localFile === file;
  const [turn, setTurn] = useState(0);
  const [preview, setPreview] = useState("");
  const [ticket, setTicket] = useState<Ticket>();
  const [status, setStatus] = useState("Foto openen…");
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState("");
  const [manual, setManual] = useState(false);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setTicket(undefined);
    setManual(false);
    setLoading(true);
    setPreview("");
    setSaved("");
    setStatus("Foto openen…");
    content.current?.scrollTo?.(0, 0);
    if (file.size > 20 * 1024 * 1024 || !file.type.startsWith("image/") || file.type === "image/svg+xml") {
      setStatus("Kies een foto van maximaal 20 MB.");
      setLoading(false);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    if (!local) {
      setLoading(false);
      setStatus("");
      return () => URL.revokeObjectURL(url);
    }
    const timer = setTimeout(() => {
      controller.abort();
      setLoading(false);
      setStatus("Het lezen duurt te lang. Probeer een scherpere foto of vul zelf in.");
    }, 75000);
    void import("@/lib/ticket-reader").then(module => {
      signal.throwIfAborted();
      return module.readTicket(file, turn, signal, message => { if (!signal.aborted) setStatus(message); });
    }).then(result => {
      if (!signal.aborted) {
        setTicket(result);
        setStatus(result.lines.length ? "" : "Geen prijzen herkend. Fotografeer de hele bon van bovenaf bij daglicht.");
      }
    }).catch(() => {
      if (!signal.aborted) setStatus("Foto niet leesbaar. Probeer een nieuwe foto of vul zelf in.");
    }).finally(() => {
      clearTimeout(timer);
      if (!signal.aborted) setLoading(false);
    });
    return () => { controller.abort(); clearTimeout(timer); URL.revokeObjectURL(url); };
  }, [file, turn, local]);

  const choose = !local && !!preview && !ticket && !manual;

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent ref={content} className="grid-cols-[minmax(0,1fr)] rounded-2xl" onInteractOutside={event => event.preventDefault()}>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle>{saved ? "Prijzen bewaard" : "Kasticket toevoegen"}</DialogTitle>
        <DialogDescription>{saved ? "Je vindt de prijzen bij " + saved + " onder Prijzen." :
          local ? "Je foto blijft op dit toestel. Alleen de aangevinkte regels worden gedeeld met je familie." :
          "Je kiest zelf hoe je het ticket leest. Alleen bevestigde prijzen worden bewaard voor je familie."}</DialogDescription>
      </DialogHeader>
      {saved ? <>
        <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden />
        <Button onClick={onClose}>Klaar</Button>
        <Button variant="outline" onClick={onRetry}>Volgend kasticket</Button>
      </> : <>
        {choose && <AiReceipt key={preview} familyId={props.familyId!} preview={preview} online={props.online}
          onLocal={() => setLocalFile(file)} onManual={() => setManual(true)} onRetry={onRetry}
          onRead={result => { setTicket(result); content.current?.scrollTo?.(0, 0); }} />}
        {preview && !choose && <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Foto bekijken</summary>
          <img src={preview} alt="Gekozen kasticket" className="mt-2 w-full rounded-lg" />
        </details>}
        {status && !manual && <p role="status" className="flex items-center gap-2 rounded-xl bg-muted p-3 text-sm">
          {loading && <Loader2 className="size-5 shrink-0 animate-spin" aria-hidden />}{status}
        </p>}
        {!loading && !manual && !choose && <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onRetry}><ImagePlus />Andere foto</Button>
          {local && preview && <Button size="sm" variant="outline" onClick={() => setTurn(n => n + 1)}><RotateCw />180° draaien</Button>}
          {!local && preview && <Button size="sm" variant="outline" onClick={() => setTicket(undefined)}>Uitsnede wijzigen</Button>}
          {!ticket?.lines.length && <Button variant="ghost" size="sm" onClick={() => setManual(true)}>Zelf invullen</Button>}
        </div>}
        {(ticket?.lines.length || manual) ? <Review {...props} aiScan={!manual && !local}
          ticket={manual ? { day: ticket?.day ?? "", chain: ticket?.chain, hasDiscount: false, truncated: false,
            total: undefined, lines: [{ name: "", cents: 0 }] } : ticket!}
          done={name => { setSaved(name); content.current?.scrollTo?.(0, 0); }} /> : null}
      </>}
    </DialogContent>
  </Dialog>;
}
