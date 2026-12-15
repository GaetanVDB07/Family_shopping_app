import { useRef, useState } from "react";
import { CalendarDays, Lightbulb, Plus, ReceiptText, ScanBarcode, Store, Wallet, X } from "lucide-react";
import { ReceiptImport } from "./receipt-import";
import { PriceTools } from "./price-tools";
import type { GroceryItem, InsertGroceryItem } from "@shared/schema";
import type { ShoppingData, ShoppingAction } from "@shared/shopping";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { formatEuro } from "@/lib/euro";
import { budgetSummary, categoryFor, isDue, itemKey, suggestions } from "@/lib/shopping-insights";
import { BarcodeScanner } from "./barcode-scanner";

export interface ShoppingToolsProps {
  familyId?: string;
  items: GroceryItem[];
  history: GroceryItem[];
  listId: string | null;
  shopping: ShoppingData;
  onAdd: (item: InsertGroceryItem) => Promise<void>;
  onAction: (input: ShoppingAction) => Promise<void>;
  online: boolean;
}

function Budget({ items, shopping, online }: Pick<ShoppingToolsProps, "items" | "shopping" | "online">) {
  const { total, remaining, months, estimated, unknown } = budgetSummary(items, shopping.purchases);
  const spent = months[2].cents;
  const balance = shopping.budgetCents == null ? null : shopping.budgetCents - spent;
  const max = Math.max(...months.map(m => m.cents), 1);
  return <div className="grid gap-5 text-sm tabular-nums">
    <div className="space-y-2 rounded-xl bg-muted p-4">
      <h3 className="font-medium">Deze lijst</h3>
      <p className="text-2xl font-bold">{unknown === items.length && unknown > 0 ? "Nog geen prijzen" : formatEuro(total)}</p>
      <p>Nog te kopen voor {formatEuro(remaining)}</p>
      {estimated > 0 && <p>{estimated} geschat op basis van de laatst betaalde prijs.</p>}
      {unknown > 0 && <p>{unknown} zonder prijs, niet meegeteld.</p>}
    </div>
    {!online && <p role="status">Verbind met internet voor de actuele gezinsuitgaven.</p>}
    {online && <div className="space-y-2">
      <h3 className="font-semibold">Deze maand met het gezin</h3>
      <p className="text-lg font-semibold">{formatEuro(spent)}
        {shopping.budgetCents != null && <span className="text-sm font-normal"> van {formatEuro(shopping.budgetCents)}</span>}
      </p>
      {balance != null && <p>{balance < 0
        ? formatEuro(-balance) + " boven budget" : formatEuro(balance) + " over deze maand"}</p>}
      <p className="text-muted-foreground">Afgevinkte producten met een prijs tellen mee voor alle lijsten samen.</p>
    </div>}
    {online && <figure className="space-y-2">
      <figcaption className="font-semibold">Uitgaven per maand</figcaption>
      {months.map(({ date, cents }) => <div key={date.getTime()} className="flex items-center gap-3">
        <span className="w-9">{date.toLocaleDateString("nl-BE", { month: "short" })}</span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: (100 * cents / max) + "%" }} />
        </div>
        <span>{formatEuro(cents)}</span>
      </div>)}
    </figure>}
  </div>;
}

function Tips({ items, history, listId, shopping, onAdd, onAction, online }: ShoppingToolsProps) {
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const weekly = shopping.recurring.filter(entry => entry.listId === listId);
  const scheduled = new Set(weekly.map(entry => itemKey(entry.name)));
  const pending = new Set(items.filter(item => !item.completed).map(item => itemKey(item.name)));
  const recent = suggestions(items, history, shopping.purchases, listId)
    .filter(({ item }) => !scheduled.has(itemKey(item.name))).slice(0, 5);
  const options = new Map<string, GroceryItem>();
  const departments = new Map<string, number>();
  for (const item of items) {
    if (item.completed) continue;
    const department = categoryFor(item.name);
    departments.set(department, (departments.get(department) ?? 0) + 1);
  }
  for (const item of [...items, ...history]) {
    const key = itemKey(item.name);
    if ((item.listId ?? null) === listId && item.id > 0 && !scheduled.has(key) && !options.has(key)) {
      options.set(key, item);
    }
  }

  async function run(operation: () => Promise<void>, success: string) {
    setBusy(true);
    setFeedback("");
    try {
      await operation();
      if (success) setFeedback(success);
    } catch {
      setFeedback("Opslaan is niet gelukt. Controleer je verbinding en probeer opnieuw.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="grid min-w-0 gap-5 text-sm">
    <section className="grid min-w-0 gap-2">
      <h3 className="flex items-center gap-2 font-semibold"><CalendarDays size={16} aria-hidden />Wekelijks</h3>
      {weekly.length === 0 && <p>Kies een product voor een nieuwe suggestie na zeven dagen.</p>}
      {weekly.map(entry => {
        const onList = pending.has(itemKey(entry.name));
        const due = isDue(entry.lastAddedAt);
        return <div key={entry.id} className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="font-medium [overflow-wrap:anywhere]">{entry.name}</p>
            <p className="text-xs text-muted-foreground">
              {onList ? "Staat op de lijst" : due ? "Tijd om te kopen" : "Deze week al toegevoegd"}
            </p>
          </div>
          {!onList && <Button size="icon" variant={due ? "default" : "outline"} disabled={busy || !online}
            aria-label={entry.name + " deze week toevoegen"} onClick={() => void run(async () => {
              const { name, quantity, unit, priceCents, barcode } = entry;
              await onAdd({ name, quantity, unit, priceCents, barcode, listId });
              // A schedule failure must never invite a duplicate grocery write.
              await onAction({ action: "added", id: entry.id }).then(() => {
                setFeedback("Toegevoegd aan je lijst.");
              }).catch(() => {
                setFeedback("Product toegevoegd. Het weekoverzicht kon niet worden bijgewerkt.");
              });
            }, "")}><Plus /></Button>}
          <Button size="icon" variant="ghost" disabled={busy || !online} aria-label={"Stop wekelijkse suggestie voor " + entry.name}
            onClick={() => void run(() => onAction({ action: "unsubscribe", id: entry.id }), "Wekelijkse suggestie gestopt.")}><X /></Button>
        </div>;
      })}
      {!online && <p>Verbind met internet om wekelijkse suggesties te wijzigen.</p>}
      {options.size > 0 ? <div className="flex min-w-0 gap-2">
        <select aria-label="Wekelijks product" className="h-11 min-w-0 flex-1 rounded-md border bg-background px-2 text-base"
          value={picked} disabled={busy || !online} onChange={event => setPicked(event.target.value)}>
          <option value="">Product kiezen</option>
          {Array.from(options.values()).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <Button size="icon" variant="outline" aria-label="Wekelijkse suggestie instellen"
          disabled={busy || !online || !Array.from(options.values()).some(item => String(item.id) === picked)} onClick={() => void run(async () => {
            await onAction({ action: "subscribe", itemId: Number(picked) });
            setPicked("");
          }, "Wekelijkse suggestie ingesteld.")}><Plus /></Button>
      </div> : weekly.length === 0 && <p className="text-muted-foreground">Voeg eerst een product toe aan je lijst.</p>}
    </section>
    {feedback && <p role="status" className="rounded-lg bg-muted p-3">{feedback}</p>}
    <section className="grid min-w-0 gap-1">
      <h3 className="font-semibold">Eerder gekocht</h3>
      {recent.length === 0 && <p className="text-muted-foreground">Hier zie je straks je favoriete producten van deze lijst.</p>}
      {recent.map(({ item, frequency }) => <div className="flex min-w-0 items-center gap-3" key={item.id}>
        <div className="min-w-0 flex-1">
          <p className="[overflow-wrap:anywhere]">{item.name}</p>
          <p className="text-xs text-muted-foreground">{frequency}× gekocht
            {item.priceCents != null && " · " + formatEuro(item.priceCents)}</p>
        </div>
        <Button variant="outline" size="icon" aria-label={item.name + " opnieuw toevoegen"} disabled={busy}
          onClick={() => void run(() => onAdd({
            name: item.name, quantity: item.quantity, unit: item.unit, listId,
            priceCents: item.priceCents, barcode: item.barcode,
          }), "Toegevoegd aan je lijst.")}><Plus /></Button>
      </div>)}
    </section>
    {departments.size > 0 && <section>
      <h3 className="mb-2 font-semibold">Nog te kopen per afdeling</h3>
      <ul className="flex flex-wrap gap-2">
        {Array.from(departments).map(([name, count]) => <li key={name} className="rounded-lg bg-muted px-2 py-1">{name} · {count}</li>)}
      </ul>
    </section>}
  </div>;
}

const tools = [
  { title: "Suggesties", label: "Tips", Icon: Lightbulb, description: "Gebaseerd op eerdere aankopen en je wekelijkse keuzes." },
  { title: "Barcode scannen", label: "Scan", Icon: ScanBarcode, description: "Scan of typ een barcode. Camerabeelden blijven op je toestel." },
  { title: "Budget", label: "Budget", Icon: Wallet, description: "Prijzen gelden voor de volledige hoeveelheid per product." },
  { title: "Winkelprijzen", label: "Prijzen", Icon: Store, description: "Bekijk prijzen van je familie of voeg een kasticket of rekprijs toe." },
];

export function ShoppingTools(props: ShoppingToolsProps) {
  const [active, setActive] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const preferred = useRef("");
  const [photo, setPhoto] = useState<File>();
  const canImport = props.online && !!props.shopping.favoriteStores?.length;
  function choose(store = "") {
    preferred.current = store;
    picker.current?.click();
  }
  const due = props.shopping.recurring.some(entry =>
    entry.listId === props.listId && isDue(entry.lastAddedAt) &&
    !props.items.some(item => !item.completed && itemKey(item.name) === itemKey(entry.name)));
  return <div role="group" aria-label="Boodschaphulp" className={"grid min-w-0 gap-1 rounded-xl bg-muted/60 p-1 " +
    (canImport ? "grid-cols-5" : "grid-cols-4")}>
    {tools.map(({ title, label, Icon, description }) =>
      <Dialog key={label} open={active === label} onOpenChange={open => setActive(open ? label : undefined)}>
        <DialogTrigger asChild>
          <Button variant="ghost" className="min-w-0 gap-1 px-0 text-xs max-sm:flex-col sm:gap-2 sm:text-sm">
            <Icon aria-hidden />{label}
            {label === "Tips" && due && <span className="size-2 rounded-full bg-primary"><span className="sr-only">Wekelijkse suggesties beschikbaar</span></span>}
          </Button>
        </DialogTrigger>
        <DialogContent className="grid-cols-[minmax(0,1fr)] rounded-2xl">
          <DialogHeader className="pr-10 text-left">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {label === "Tips" && <Tips {...props} />}
          {label === "Scan" && <BarcodeScanner {...props} onSuccess={() => setActive(undefined)} />}
          {label === "Budget" && <Budget {...props} />}
          {label === "Prijzen" && active === label && <PriceTools key={props.familyId} {...props} onTicket={choose} />}
        </DialogContent>
      </Dialog>)}
    {canImport && <Button variant="ghost" aria-label="Kasticket toevoegen"
      className="min-w-0 gap-1 px-0 text-xs max-sm:flex-col sm:gap-2 sm:text-sm" onClick={() => choose()}>
      <ReceiptText aria-hidden />Kasticket
    </Button>}
    <input ref={picker} type="file" accept="image/*" hidden aria-label="Ticketfoto" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (file) { setActive(undefined); setPhoto(file); }
    }} />
    {photo && <ReceiptImport key={props.familyId} familyId={props.familyId} file={photo} preferred={preferred.current}
      shopping={props.shopping} onAction={props.onAction} online={props.online} onClose={() => setPhoto(undefined)}
      onRetry={() => choose(preferred.current)} />}
  </div>;
}

export default ShoppingTools;
