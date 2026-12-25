import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, CheckCircle2, ImagePlus, Pencil, Plus } from "lucide-react";
import { barcodePattern, brusselsDate, sameBarcode } from "@shared/product";
import { receiptLookup, packageCount, productMatcher, receiptItemSnapshot, sameReceiptItem } from "@shared/receipt-matching";
import { familyStores } from "@shared/store-prices";
import { directoryStore, searchStores, type DirectoryStore } from "@shared/store-directory";
import { trackUsage } from "@/lib/usage";
import type { ShoppingAction, ShoppingData } from "@shared/shopping";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import { adjustmentTotal, type Ticket } from "@shared/receipt";
import { clearReceiptDraft, writeReceiptDraft, type DraftLine as Draft, type ReceiptDraft } from "@/lib/receipt-draft";
import type { ShoppingToolsProps } from "./shopping-tools";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { CameraReader } from "./barcode-scanner";
import { AiReceipt } from "./ai-receipt";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

const adjustmentLabels = { discount: "Korting op de hele aankoop", deposit: "Waarborg", return: "Teruggebracht leeggoed" };
const validQuantity = (value: string) => /^[1-9]\d{0,2}$/.test(value);
type Props = Pick<ShoppingToolsProps, "shopping" | "onAction" | "online" | "familyId"> & {
  items?: ShoppingToolsProps["items"]; listId?: string | null;
  file?: File; preferred: string; onRetry: () => void; onClose: () => void;
  draftKey?: string; resume?: ReceiptDraft;
  onAddBranch?: (id: string) => Promise<void>;
};

type Link = ReturnType<typeof receiptItemSnapshot> & { id: number };

function branchLabel(branch: DirectoryStore) {
  const address = [branch.street, branch.postcode].filter(Boolean).join(", ");
  return [`${branch.format} ${branch.city}`, address].filter(Boolean).join(" · ");
}

function Review({ ticket, shopping, preferred, onAction, onAddBranch, online, done, onClose, items = [], listId = null, manual, busy, setBusy, draftKey, resume }: Props & {
  busy: boolean; setBusy: (busy: boolean) => void;
  ticket: Ticket; done: (message: string, duplicate?: boolean) => void; manual: boolean;
}) {
  const stores = familyStores(shopping);
  const matchingStores = stores.filter(store => store.chain === ticket.chain);
  // A single saved location is no evidence that the shopper visited that branch.
  const branch = ticket.branchId && !ticket.branchUnclear ? directoryStore(ticket.branchId) : undefined;
  const candidate = branch && branch.chain === ticket.chain ? branch : undefined;
  const detected = matchingStores.find(s => !ticket.branchUnclear &&
    s.id === (ticket.branchId ? candidate?.id : ticket.chain) && (!preferred || preferred === s.id));
  // Never feed a suggestion into detection or auto-save. Only the shopper can accept it.
  const possible = matchingStores.filter(s => s.id !== ticket.chain &&
    (ticket.branchHint === undefined || ticket.branchHint === s.id) &&
    (!ticket.formatHint || ticket.formatHint === directoryStore(s.id)?.format));
  const suggestion = !manual && !ticket.branchId && possible.length === 1 &&
    (!preferred || preferred === possible[0].id) ? possible[0] : undefined;
  const [storeId, setStore] = useState(resume?.storeId ?? (manual ? preferred || (stores.length === 1 ? stores[0].id : "") : detected?.id ?? ""));
  const store = stores.find(s => s.id === storeId);
  const unsaved = candidate && !stores.some(s => s.id === candidate.id) ? candidate : undefined;
  const [query, setQuery] = useState("");
  const results = !store && onAddBranch && query.trim().length >= 2 ? searchStores(query, 5) : [];
  const [branchError, setBranchError] = useState("");
  const [day, setDay] = useState(resume?.day ?? ticket.day);
  const [totalText, setTotalText] = useState(resume?.totalText);
  const [pricesOnly, setPricesOnly] = useState(resume?.pricesOnly ?? false);
  const [links, setLinks] = useState<Record<number, Link | null>>(resume?.links ?? {});
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set());
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState<ShoppingData["receiptConflict"]>();
  const [confirmed, setConfirmed] = useState<{ store: string; day: string; total: number; count: number }>();
  const [camera, setCamera] = useState<number>();
  const [checked, setChecked] = useState(false);
  const stopCamera = useCallback(() => setCamera(undefined), []);
  const readBarcode = useCallback((barcode: string) => {
    setChecked(false);
    setLinks(old => { const next = { ...old }; if (camera != null) delete next[camera]; return next; });
    setLines(old => old.map((line, i) => i === camera ? { ...line, barcode } : line));
    stopCamera();
  }, [camera, stopCamera]);
  const [lines, setLines] = useState<Draft[]>(() => resume?.lines ?? ticket.lines.map(line => ({
    name: line.name, amount: priceInputValue(line.cents || null), barcode: "", quantity: String(line.quantity ?? 1),
    discounted: line.discounted ?? line.warning === "Mogelijke korting",
    variableWeight: line.variableWeight,
    selected: !line.warning, warning: line.warning,
  })));
  const [backupFailed, setBackupFailed] = useState(false);
  useEffect(() => {
    if (!draftKey || manual) return;
    setBackupFailed(!writeReceiptDraft(draftKey, { ticket, day, storeId, totalText, pricesOnly, links, lines }));
  }, [draftKey, manual, ticket, day, storeId, totalText, pricesOnly, links, lines]);
  const today = brusselsDate();
  const included = (line: Draft) => line.selected && !(pricesOnly && line.variableWeight);
  const selected = lines.filter(included);
  const weighedCount = lines.filter(line => line.variableWeight && line.selected).length;
  // Only a printed or explicitly entered total can cover unreviewed lines.
  const estimated = ticket.total == null && totalText === undefined;
  const sum = (estimated ? lines.filter(line => line.selected) : lines).reduce((n, l) => n + (parsePriceCents(l.amount) ?? 0) *
    (validQuantity(l.quantity) ? Number(l.quantity) : 0), adjustmentTotal(ticket.adjustments));
  const total = totalText === undefined ? ticket.total ?? sum : parsePriceCents(totalText, 99_999_999);
  const separate = !pricesOnly && confirmed?.store === storeId && confirmed.day === day && confirmed.total === total;
  const candidates = useMemo(() => items.filter(item => item.id > 0 && !shopping.linkedItems?.includes(item.id) &&
    (item.completed ? item.completedAt && brusselsDate(new Date(item.completedAt)) === day : today === day)),
    [items, shopping.linkedItems, day, today]);
  const matcher = useMemo(() => productMatcher(candidates), [candidates]);
  const knownProduct = useMemo(() => receiptLookup(shopping.aliases), [shopping.aliases]);
  const matches = lines.map((line, index) => {
    if (!line.selected || pricesOnly) return;
    const link = links[index];
    if (link !== undefined) return link ? candidates.find(c => c.id === link.id && sameReceiptItem(c, link)) : undefined;
    const product = knownProduct(line, storeId);
    const match = matcher.unique(product);
    if (match && (match.completed || (!line.variableWeight && packageCount(match) === Number(line.quantity)))) return match;
  });
  const rechecked = ticket.lines.findIndex(line => line.rechecked);
  const suggestions = lines.map((line, i) => line.selected && store && !pricesOnly &&
    links[i] === undefined && !matches[i] && !line.warning && !line.variableWeight
    ? matcher.suggest(line) : undefined);
  const reason = total && sum !== total
    ? "Verschil van " + formatEuro(Math.abs(sum - total))
    : ticket.truncated ? "Onvolledig ticket"
    : rechecked >= 0 ? "Controleer de nieuwe prijs op regel " + (rechecked + 1)
    : !manual && ticket.total == null ? "Geen ticketbedrag herkend"
    : ticket.adjustments?.length ? "Controleer de aparte bedragen" : "";
  const staleLink = (index: number) => !pricesOnly && !!links[index] && !matches[index];
  const invalidIndex = lines.findIndex((line, index) => included(line) && (
    staleLink(index) || !line.name.trim() || !validQuantity(line.quantity) || !parsePriceCents(line.amount) ||
    (line.barcode && !barcodePattern.test(line.barcode))));
  const valid = (pricesOnly || (!!total && total > 0 && total <= 99_999_999)) && (!reason || checked) && selected.length > 0 && invalidIndex < 0;
  const compact = ticket.lines.length > 3;
  // Keep the original line numbers and don't hide the active field after an edit.
  const [showAll, setShowAll] = useState(!!ticket.total && ticket.total !== sum);
  const [initialReview] = useState(() => lines.map((line, i) =>
    !!(line.warning || line.discounted || ticket.lines[i]?.rechecked || suggestions[i] || !line.selected)));
  const review = lines.map((line, i) => initialReview[i] || !line.selected || i >= ticket.lines.length ||
    i === invalidIndex || staleLink(i) || expanded.has(i) || !!suggestions[i]);
  const reviewCount = review.filter(Boolean).length;
  const canFocus = compact && reviewCount > 0 && reviewCount < lines.length;
  const focused = canFocus && !showAll;
  const [editDetails, setEditDetails] = useState(!compact || !storeId || !day || !total || estimated || sum !== total || pricesOnly);
  const summary = !editDetails && store && day && day <= today && total && !pricesOnly;
  const missing = !store ? "Kies een winkel" : !day || day > today ? "Controleer de aankoopdatum" :
    invalidIndex >= 0 ? "Controleer regel " + (invalidIndex + 1) :
    !selected.length && !(pricesOnly && weighedCount) ? "Vink een product aan" : "";
  const firstProblem = useRef<HTMLDivElement>(null);
  const storeInput = useRef<HTMLSelectElement>(null);
  const dayInput = useRef<HTMLInputElement>(null);
  const change = (i: number, patch: Partial<Draft>) => {
    setChecked(false);
    if (!focused) setShowAll(true);
    if (compact) setExpanded(old => new Set(old).add(i));
    if ("name" in patch || "barcode" in patch || "quantity" in patch || "variableWeight" in patch) {
      setLinks(old => { const next = { ...old }; delete next[i]; return next; });
    }
    setLines(old => old.map((line, index) => i === index ? { ...line, ...patch } : line));
  };

  function chooseStore(id: string) {
    setStore(id);
    setLinks({});
    setChecked(false);
    setBranchError("");
    setQuery("");
  }

  async function addStore(id: string) {
    if (!onAddBranch || saving.current || !online) return;
    saving.current = true;
    setBusy(true);
    setBranchError("");
    try {
      await onAddBranch(id);
      chooseStore(id);
    } catch {
      setBranchError("Winkel toevoegen mislukt. Controleer je gezinsfavorieten of probeer opnieuw.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function save(automatic = false) {
    if (!store || !valid || !day || day > today || saving.current || !online) return;
    const input: ShoppingAction = { action: "recordReceipt", store: store.id, day,
      ...(!pricesOnly && total ? { totalCents: total, listId } : {}),
      ...(separate && { confirmedReceiptCount: confirmed.count }),
      lines: lines.flatMap((line, i) => included(line) ? [{
        name: line.name.trim(), cents: parsePriceCents(line.amount)!, quantity: Number(line.quantity),
        barcode: line.barcode || null, discounted: line.discounted,
        ...(line.variableWeight && { variableWeight: true }),
        matchId: matches[i]?.id ?? null,
        ...(links[i] === null && { skipMatch: true }),
        ...(matches[i] && { expectedItem: receiptItemSnapshot(matches[i]) }),
      }] : []) };
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await onAction(input);
      trackUsage(manual ? "receipt_manual" : automatic ? "receipt_auto" : "receipt_reviewed");
      const count = new Set(matches.filter(Boolean)).size;
      done(pricesOnly || !total ? "Alleen prijzen bewaard bij " + store.name + "." :
        store.name + " · " + formatEuro(total) + " bij de gezinsuitgaven." +
        (count ? " Gekoppeld aan " + count + (count === 1 ? " product." : " producten.") : ""));
    } catch (e) {
      const failure = e as Pick<ShoppingData, "duplicateReceipt" | "receiptConflict"> & { status?: number };
      if (failure?.duplicateReceipt) trackUsage("receipt_duplicate");
      else if (!failure?.receiptConflict) trackUsage("receipt_save_error");
      if (failure?.receiptConflict) {
        setConfirmed(undefined);
        setConflict(failure.receiptConflict);
      } else if (failure?.duplicateReceipt) {
        done("Dit kasticket zit al in de gezinsuitgaven. Er is niets dubbel geteld.", true);
      } else if (failure?.status === 409) {
        setError("De lijst of winkel is gewijzigd. Controleer de winkel en de gekoppelde producten opnieuw.");
      } else setError("Opslaan mislukt. Controleer je verbinding en de gekozen winkel en probeer opnieuw.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  // Only the initial read may trigger automatic submission. Edits and retries
  // always stay under the shopper's control.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (focused && !resume) trackUsage("receipt_focus");
    if (!manual && !resume && !ticket.adjustments?.length && !ticket.hasDiscount && !ticket.truncated && ticket.total === sum &&
        detected && day === today &&
        valid && (candidates.length === 0 || (matches.every((m, i) => m && packageCount(m) === Number(lines[i].quantity)) &&
          new Set(matches).size === lines.length)) &&
        lines.every(l => l.selected && !l.warning && !l.discounted && !l.variableWeight)) void save(true);
  }, []);

  if (conflict && total) return <div className="grid gap-3 text-sm">
    <h3 className="font-semibold" tabIndex={-1} ref={node => node?.focus()}>
      {conflict.exact ? "Al verwerkt" : "Mogelijk dubbel kasticket"}
    </h3>
    <p>Je gezin heeft op {day.split("-").reverse().join("/")} bij {store?.name} al {conflict.count === 1
      ? "een kasticket" : conflict.count + " kastickets"} van {formatEuro(total)} bewaard. Er is niets bijgeteld.</p>
    <Button onClick={() => { clearReceiptDraft(draftKey); onClose(); }}>Klaar</Button>
    <Button variant="outline" onClick={() => {
      setConfirmed({ store: storeId, day, total, count: conflict.count });
      setConflict(undefined);
    }}>Dit is een andere aankoop</Button>
  </div>;

  return <form className="grid min-w-0 gap-3 text-sm" onSubmit={event => {
    event.preventDefault();
    void save();
  }}>
    <fieldset className="grid min-w-0 gap-3" disabled={busy}>
      <legend className="sr-only">Controleer het kasticket</legend>
      {backupFailed && <p role="alert">Dit toestel kan je wijzigingen niet tijdelijk bewaren. Laat het ticket open tot je klaar bent.</p>}
      {summary ? <button type="button" className="flex min-h-11 items-center gap-3 rounded-xl bg-muted p-3 text-left"
        onClick={() => setEditDetails(true)}>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <strong className="block">{store.name}</strong>
          <span className="text-xs text-muted-foreground">{day.split("-").reverse().join("/")} · {lines.length} producten</span>
        </span>
        <strong className="tabular-nums">{formatEuro(total)}</strong>
        <Pencil className="size-4 shrink-0" aria-label="Winkel, datum of bedrag aanpassen" />
      </button> : <>
      {!store && suggestion && <div className="grid min-w-0 gap-2 rounded-lg bg-muted p-3">
        <p className="font-medium">Was je bij deze winkel?</p>
        <Button type="button" className="h-auto min-h-11 whitespace-normal break-words"
          onClick={() => chooseStore(suggestion.id)}>
          <CheckCircle2 className="shrink-0" />Ja, {suggestion.name}
        </Button>
      </div>}
      <label className="grid min-w-0 gap-1 font-medium">Winkel
        <select ref={storeInput} className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base" required
          value={store?.id ?? ""} onChange={event => chooseStore(event.target.value)}>
          <option value="">Kies een winkel</option>
          {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      {!store && <>
        {unsaved ? <div className="grid min-w-0 gap-2 rounded-lg bg-muted p-3">
          <p role="status">We herkenden <strong>{branchLabel(unsaved)}</strong>. Deze winkel staat nog niet bij jullie favorieten.</p>
          {onAddBranch && <Button type="button" className="h-auto min-h-11 whitespace-normal" disabled={!online} onClick={() => addStore(unsaved.id)}>
            <Plus />Toevoegen aan gezinsfavorieten
          </Button>}
        </div> : !suggestion && ticket.chain && (matchingStores.length > 0
          ? <p role="status">Bij welke {ticket.chain} heb je gewinkeld? Kies de vestiging.</p>
          : <p role="status">We lazen {ticket.chain}. Die winkel staat niet bij jullie favorieten.</p>)}
        {onAddBranch ? <details className="min-w-0" open={!stores.length && !unsaved}>
          <summary className="min-h-11 cursor-pointer py-3 font-medium">Andere winkel toevoegen</summary>
          <Input type="search" className="text-base" aria-label="Winkel zoeken" placeholder="Winkel, gemeente of postcode" maxLength={80}
            value={query} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} />
          {query.trim().length >= 2 && !results.length && <p role="status" className="mt-2">Geen winkel gevonden. Probeer een andere gemeente of postcode.</p>}
          {results.map(shop => {
            const known = stores.some(s => s.id === shop.id);
            return <Button key={shop.id} type="button" variant="outline" disabled={!online}
              className="mt-2 h-auto min-h-11 w-full justify-start whitespace-normal text-left"
              onClick={() => known ? chooseStore(shop.id) : addStore(shop.id)}>
              {known ? "Kiezen" : "Toevoegen"} · {branchLabel(shop)}
            </Button>;
          })}
        </details> : (unsaved || !matchingStores.length) &&
          <p>Ontbreekt je winkel? Vraag een gezinsbeheerder om die toe te voegen.</p>}
        {branchError && <p role="alert">{branchError}</p>}
      </>}
      <div className="flex items-end gap-2">
        <label className="grid min-w-0 flex-1 gap-1 font-medium">Aankoopdatum
          <Input ref={dayInput} type="date" min="1900-01-01" max={today} required value={day} onChange={e => { setDay(e.target.value); setLinks({}); setChecked(false); }} />
        </label>
        {!day && <Button type="button" variant="outline" onClick={() => { setDay(today); setLinks({}); setChecked(false); }}>Vandaag</Button>}
      </div>
      {!pricesOnly && <label className="grid gap-1 font-medium">Betaald totaal (€)
        <Input inputMode="decimal" value={totalText ?? priceInputValue(ticket.total ?? sum)}
          onChange={event => { setTotalText(event.target.value); setChecked(false); }} />
        <span className="text-xs text-muted-foreground">{estimated
          ? "Geschat uit de aangevinkte regels. Controleer het betaalde bedrag." : "Dit bedrag telt één keer mee voor je gezin."}</span>
        {(!total || total < 0 || total > 99_999_999) && <span role="alert">Vul het betaalde bedrag in.</span>}
      </label>}
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-primary"
        checked={pricesOnly} onChange={e => { setPricesOnly(e.target.checked); setChecked(false); }} />
        Alleen prijzen bewaren</label>
      </>}
      {ticket.total != null && !!total && sum !== total && <p role="status" className="rounded-lg bg-muted p-3">
        Ticketbedrag {formatEuro(total)}, regels samen {formatEuro(sum)}. Controleer ontbrekende regels, aantallen en korting.
      </p>}
      {!!ticket.adjustments?.length && <div className="grid gap-1 rounded-lg bg-muted p-3">
        {ticket.adjustments.map((row, i) => <div key={i} className="flex justify-between gap-2">
          <span>{adjustmentLabels[row.kind]}</span>
          <strong className="shrink-0 tabular-nums">{row.cents == null ? "Onleesbaar" : formatEuro(adjustmentTotal([row]))}</strong>
        </div>)}
        <p className="text-xs text-muted-foreground">Alleen in het betaalde totaal. De productprijzen blijven gelijk.</p>
      </div>}
      {ticket.hasDiscount && (!ticket.adjustments?.some(row => row.kind === "discount") || lines.some(line => line.discounted)) &&
        <p className="font-medium">Controleer de actieprijs en de korting per product.</p>}
      {ticket.truncated && <p role="status">Alleen de eerste 100 regels zijn ingelezen.</p>}
      {weighedCount > 0 && <p className="rounded-lg bg-muted p-3 text-sm">
        <strong>{weighedCount === 1 ? "1 gewogen product" : weighedCount + " gewogen producten"}</strong>
        {pricesOnly ? " · Overgeslagen bij alleen prijzen bewaren." : " · Alleen het betaalde bedrag telt mee. Shopy schat hiermee geen stukprijzen."}
      </p>}
      <div>
        <h3 className="font-semibold">{focused ? reviewCount + (reviewCount === 1 ? " product" : " producten") + " te controleren"
          : lines.length === 1 ? "1 product" : lines.length + " producten"}</h3>
        <p className="text-xs text-muted-foreground">{focused && !pricesOnly ? (lines.length - reviewCount === 1 ? "1 andere regel is al aangevinkt." :
          (lines.length - reviewCount) + " andere regels zijn al aangevinkt.") :
          compact ? "Tik op een regel om die aan te passen." : weighedCount ? "Controleer de betaalde bedragen." : "Controleer de prijs per verpakking."}
          {!pricesOnly && candidates.length > 0 && " Gekoppelde producten worden afgevinkt en niet dubbel geteld."}</p>
        {canFocus && <Button type="button" className="mt-2 min-h-11 w-full" variant="outline"
          onClick={() => { stopCamera(); setShowAll(!showAll); }}>
          {focused ? "Alle " + lines.length + " producten tonen" : "Alleen te controleren regels tonen"}
        </Button>}
      </div>
      {lines.map((line, index) => focused && !review[index] ? null :
        compact && !review[index]
        ? <div key={index} className="flex min-w-0 items-center border-b py-1" tabIndex={-1}
            ref={index === Math.max(0, invalidIndex) ? firstProblem : undefined}>
            <label className="flex size-11 shrink-0 items-center">
              <input type="checkbox" className="size-5 accent-primary" aria-label={"Regel " + (index + 1) + " bewaren"}
                checked={included(line)} disabled={pricesOnly && line.variableWeight} onChange={e => change(index, { selected: e.target.checked })} />
            </label>
            <button type="button" className="grid min-h-11 min-w-0 flex-1 grid-cols-[1fr_auto] items-center gap-x-2 text-left"
              onClick={() => { setShowAll(true); setExpanded(old => new Set(old).add(index)); }}>
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{line.name}</span>
              <span className="tabular-nums">{!line.variableWeight && line.quantity + " × "}{line.amount}</span>
              <span className="col-span-2 text-xs text-muted-foreground">
                {line.variableWeight && "Gewogen · "}{line.discounted && "Actieprijs · "}{matches[index]?.name ?? (candidates.length && !pricesOnly ? "Niet gekoppeld" : "Aanpassen")}
              </span>
            </button>
          </div>
        : <div key={index} tabIndex={-1}
        ref={index === Math.max(0, invalidIndex) ? firstProblem : undefined}
        className="grid min-w-0 gap-1 border-b pb-2">
        {index === rechecked && <p className="font-medium text-amber-800 dark:text-amber-300">
          Regel {index + 1} · Terra las bij de tweede scan een ander bedrag. Controleer de prijs op je kasticket.
        </p>}
        <div className="flex min-w-0 items-center">
          <label className="flex size-11 shrink-0 cursor-pointer items-center justify-start">
            <input type="checkbox" className="size-5 accent-primary" aria-label={"Regel " + (index + 1) + " bewaren"}
              checked={included(line)} disabled={pricesOnly && line.variableWeight} onChange={e => change(index, { selected: e.target.checked })} />
          </label>
          <Textarea aria-label={"Product " + (index + 1)} rows={line.name.length > 22 ? 2 : 1}
            className="min-h-11 min-w-0 flex-1 resize-none px-2 [field-sizing:content]" value={line.name}
            maxLength={100} onChange={e => change(index, { name: e.target.value.replace(/[\r\n]+/g, " ") })} placeholder="Product" />
        </div>
        <div className="flex flex-wrap items-end justify-between gap-2 text-xs">
          {!line.variableWeight && <label className="grid gap-1">Aantal
            <Input aria-label={"Aantal " + (index + 1)} inputMode="numeric" maxLength={3}
              className="w-14 px-2 text-center" value={line.quantity}
              aria-invalid={!validQuantity(line.quantity)}
              onChange={e => change(index, { quantity: e.target.value })} />
          </label>}
          <label className="grid gap-1">{line.variableWeight ? "Regelbedrag (€)" : "Per stuk (€)"}
            <Input aria-label={"Prijs " + (index + 1) + " in euro"} className="w-24 px-2 text-right tabular-nums"
              inputMode="decimal" value={line.amount} onChange={e => change(index, { amount: e.target.value })} placeholder="0,00" />
          </label>
          {ticket.lines[index]?.variableWeight && <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" className="size-5 accent-primary" checked={!!line.variableWeight}
              disabled={line.quantity !== "1"} onChange={e => change(index, { variableWeight: e.target.checked })} />Gewogen
          </label>}
          {!line.variableWeight && validQuantity(line.quantity) && parsePriceCents(line.amount)
            ? <span className="grid gap-1 text-right">Samen<strong className="leading-[44px]">{formatEuro(Number(line.quantity) * parsePriceCents(line.amount)!)}</strong></span> : null}
        </div>
        {line.selected && staleLink(index) && <p role="alert">Je lijst is gewijzigd. Kies opnieuw of laat de regel los van je lijst.</p>}
        {suggestions[index] && <Button type="button" variant="outline"
          className="h-auto min-h-11 whitespace-normal break-words text-left" onClick={() => {
            const item = suggestions[index]!;
            trackUsage("receipt_link_accepted");
            setExpanded(old => new Set(old).add(index));
            setLinks(old => ({ ...old, [index]: { id: item.id, ...receiptItemSnapshot(item) } }));
            setChecked(false);
          }}>Koppel aan {suggestions[index].name}</Button>}
        {line.selected && !pricesOnly && (candidates.length > 0 || staleLink(index)) && <label className="grid gap-1 text-xs">
          Op je lijst
          <select className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base"
            aria-label={"Koppel regel " + (index + 1)} value={staleLink(index) ? "stale" : matches[index]?.id ?? ""}
            onChange={event => {
              const item = candidates.find(c => c.id === Number(event.target.value));
              const choice = item ? { id: item.id, ...receiptItemSnapshot(item) } : null;
              setExpanded(old => new Set(old).add(index));
              setLinks(old => ({ ...old, [index]: choice }));
              setChecked(false);
            }}>
            {staleLink(index) && <option value="stale" disabled>Kies opnieuw</option>}
            <option value="">Niet koppelen</option>
            {candidates.filter(c => !c.barcode || !line.barcode || sameBarcode(c.barcode, line.barcode)).map(c =>
              <option key={c.id} value={c.id}>{c.name}{c.completed ? " · afgevinkt" : ""}</option>)}
          </select>
        </label>}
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
      {error && <p role="alert">{error}</p>}
      {pricesOnly && weighedCount > 0 && !selected.length && <p role="status">Zet ‘Alleen prijzen bewaren’ uit om gewogen producten bij je uitgaven te bewaren.</p>}
      {selected.length > 0 && selected.length < lines.length && <p className="text-xs text-muted-foreground">
        Je bewaart {selected.length} van de {lines.length} regels.
      </p>}
      {!online && <p role="status">Verbind opnieuw om de prijzen te bewaren.</p>}
      <Button type="submit" disabled={!store || !day || day > today || busy || !valid || !online}>
        {busy ? "Bewaren…" : separate ? "Als aparte aankoop bewaren" : !pricesOnly ? "Kasticket bewaren" : selected.length === 1 ? "1 prijs bewaren" : selected.length + " prijzen bewaren"}
      </Button>
    </div>
  </form>;
}

export function ReceiptImport(props: Props) {
  const { file, onRetry, onClose, resume, draftKey } = props;
  const enabled = !!props.familyId && props.shopping.aiReceipts;
  const validPhoto = !!file && file.size <= 20 * 1024 * 1024 && file.type.startsWith("image/") && file.type !== "image/svg+xml";
  const [preview, setPreview] = useState("");
  const [ticket, setTicket] = useState<Ticket | undefined>(resume?.ticket);
  const [discard, setDiscard] = useState(false);
  const [saved, setSaved] = useState<{ message: string; duplicate?: boolean }>();
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTicket(resume?.ticket);
    setManual(false);
    setSaved(undefined);
    content.current?.scrollTo?.(0, 0);
    const url = validPhoto ? URL.createObjectURL(file) : "";
    setPreview(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file, validPhoto, resume]);

  const choose = !ticket && !manual;
  const unavailable = !validPhoto ? "Kies een foto van maximaal 20 MB." :
    !enabled ? "Scannen met Terra is niet beschikbaar voor je gezin. Je kunt je kasticket zelf invullen." : "";

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent ref={content} className="grid-cols-[minmax(0,1fr)] rounded-2xl" onInteractOutside={event => event.preventDefault()}>
      <DialogHeader className="pr-10 text-left">
        <DialogTitle>{saved?.duplicate ? "Al verwerkt" : saved ? "Opgeslagen" : resume ? "Kasticket hervatten" :
          ticket ? "Kasticket herkend" : "Kasticket toevoegen"}</DialogTitle>
        <DialogDescription>{saved ? saved.message : resume ? "Je aanpassingen zijn hersteld. De foto is niet bewaard." :
          ticket?.lines.length ? draftKey ? "Je kunt op dit toestel 24 uur verderwerken zonder opnieuw te scannen." : "Controleer de herkende gegevens." :
          manual ? "Vul de gegevens van je kasticket in." : unavailable ? "Kasticket handmatig toevoegen" :
          "Bij een volledige match bewaren we het bedrag en vinken we je producten af. Bij twijfel controleer je eerst."}</DialogDescription>
      </DialogHeader>
      {saved ? <>
        <CheckCircle2 className="mx-auto size-10 text-primary" aria-hidden />
        <Button onClick={onClose}>Klaar</Button>
        <Button variant="outline" onClick={onRetry}>Volgend kasticket</Button>
      </> : <>
        {choose && !unavailable && preview && <AiReceipt key={preview} familyId={props.familyId!} preview={preview} online={props.online}
          onManual={() => setManual(true)} onRetry={onRetry}
          onRead={result => { setTicket(result); content.current?.scrollTo?.(0, 0); }} />}
        {preview && !choose && <details>
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Foto bekijken</summary>
          <img src={preview} alt="Gekozen kasticket" className="mt-2 w-full rounded-lg" />
          {ticket && <div className="mt-2 flex flex-wrap gap-2">
            {enabled && <Button disabled={busy} size="sm" variant="outline" onClick={() => setTicket(undefined)}>Uitsnede wijzigen</Button>}
            <Button disabled={busy} size="sm" variant="outline" onClick={onRetry}><ImagePlus />Andere foto</Button>
          </div>}
        </details>}
        {choose && unavailable && <p role="alert" className="text-sm">{unavailable}</p>}
        {resume && <div className="flex flex-wrap gap-2">
          {discard && <Button variant="outline" onClick={() => setDiscard(false)}>Annuleren</Button>}
          <Button variant={discard ? "destructive" : "ghost"} disabled={busy} onClick={() => {
            if (!discard) return setDiscard(true);
            clearReceiptDraft(draftKey);
            onClose();
          }}>{discard ? "Ja, concept wissen" : "Concept wissen"}</Button>
        </div>}
        {choose && unavailable && <div className="flex flex-wrap gap-2">
          <Button onClick={() => setManual(true)}>Zelf invullen</Button>
          <Button disabled={busy} size="sm" variant="outline" onClick={onRetry}><ImagePlus />Andere foto</Button>
        </div>}
        {(ticket?.lines.length || manual) ? <Review {...props} manual={manual} busy={busy} setBusy={setBusy}
          ticket={manual ? { day: ticket?.day ?? "", chain: ticket?.chain, hasDiscount: false, truncated: false,
            total: undefined, lines: [{ name: "", cents: 0 }] } : ticket!}
          done={(message, duplicate) => {
            clearReceiptDraft(draftKey);
            setSaved({ message, duplicate });
            content.current?.scrollTo?.(0, 0);
          }} /> : null}
      </>}
    </DialogContent>
  </Dialog>;
}
