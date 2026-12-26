import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronDown } from "lucide-react";
import type { ReceiptDetail } from "@shared/shopping";
import { storeName } from "@shared/store-prices";
import { unitPrice } from "@shared/pack-size";
import { apiRequest } from "@/lib/queryClient";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import type { ShoppingToolsProps } from "./shopping-tools";

type Props = Pick<ShoppingToolsProps, "onAction" | "online"> & {
  familyId: string; id: string; close: (saved?: boolean) => void;
};

export function ReceiptEditor(props: Props) {
  const { familyId, id, close, online } = props;
  const [detail, setDetail] = useState<ReceiptDetail>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const reload = () => { setDetail(undefined); setAttempt(n => n + 1); };
  useEffect(() => {
    let active = true;
    if (online && !detail) {
      setFailed(false);
      apiRequest("POST", "/api/shopping/" + familyId + "/receipt-detail", { id })
        .then(response => response.json())
        .then(data => { if (active) setDetail(data); })
        .catch(() => { if (active) setFailed(true); });
    }
    return () => { active = false; };
  }, [familyId, id, attempt, online, detail]);
  return <section className="grid min-w-0 gap-3 text-sm">
    <Button className="w-fit px-1" variant="ghost" disabled={busy} onClick={() => close()}>
      <ChevronLeft />Terug naar budget
    </Button>
    {!online && <p role="status">Geen verbinding. Ga online om het kasticket te wijzigen.</p>}
    {failed && online && <Button variant="outline" onClick={reload}>Kasticket opnieuw laden</Button>}
    {!failed && !detail && online && <p role="status">Kasticket laden…</p>}
    {detail && <Correction {...props} ticket={detail} reload={reload} busy={busy} setBusy={setBusy} />}
  </section>;
}

function Correction({ ticket, onAction, close, online, reload, busy, setBusy }: Props & {
  ticket: ReceiptDetail; reload: () => void; busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  const [amount, setAmount] = useState(priceInputValue(ticket.totalCents));
  const [draft, setDraft] = useState(() => ticket.lines.map(line => ({
    quantity: String(line.quantity), price: priceInputValue(line.cents), discounted: line.discounted,
  })));
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const total = parsePriceCents(amount, 99_999_999);
  const lines = draft.map(d => ({
    quantity: /^[1-9]\d{0,2}$/.test(d.quantity) ? Number(d.quantity) : 0,
    cents: parsePriceCents(d.price) || 0, discounted: d.discounted,
  }));
  const sum = lines.reduce((n, l) => n + l.quantity * l.cents, 0);
  const valid = lines.every(l => l.quantity && l.cents);
  const differs = !!lines.length && valid && total !== sum;
  const changed = total !== ticket.totalCents || lines.some((line, i) => {
    const old = ticket.lines[i];
    return old.quantity !== line.quantity || old.cents !== line.cents || old.discounted !== line.discounted;
  });
  const ready = online && !busy && changed && total && valid && (!differs || confirmed);
  const update = (index: number, patch: Partial<typeof draft[number]>) => {
    setConfirmed(false);
    setDraft(old => old.map((d, i) => i === index ? { ...d, ...patch } : d));
  };
  return <form className="grid min-w-0 gap-3" onSubmit={async event => {
    event.preventDefault();
    if (!ready || !total) return;
    setBusy(true); setError("");
    try {
      await onAction({ action: "correctReceipt", id: ticket.id, revision: ticket.revision, totalCents: total, lines });
      close(true);
    } catch (reason) {
      setError((reason as { status?: number }).status === 409
        ? "Dit ticket is gewijzigd of de bedragen komen overeen met een ander ticket. Controleer de laatste versie."
        : "Wijzigingen niet bewaard. Controleer de bedragen en je verbinding.");
    } finally { setBusy(false); }
  }}>
    <h3 ref={title} tabIndex={-1} className="font-semibold outline-none [overflow-wrap:anywhere]">
      {storeName(ticket.store)} · {ticket.day.split("-").reverse().join("/")}
    </h3>
    <fieldset disabled={busy} className="grid min-w-0 gap-2">
      <label className="grid gap-1 font-medium">Betaald totaal (€)
        <Input inputMode="decimal" value={amount} aria-invalid={!total} onChange={e => {
          setAmount(e.target.value); setConfirmed(false);
        }} />
      </label>
      {!total && <p role="alert">Vul het betaalde bedrag in.</p>}
      {!lines.length ? <p>Van dit oudere kasticket kennen we alleen het totaal. De losse winkelprijzen blijven bewaard.</p>
        : <p className="text-muted-foreground">Tik op een product om het bedrag of de korting te verbeteren.</p>}
      {ticket.lines.map((line, i) => {
        const row = lines[i];
        const unit = !line.variableWeight && unitPrice(line.name, row.cents);
        return <details key={i} className="group min-w-0 rounded-xl border px-3">
          <summary className="flex min-h-12 cursor-pointer items-center gap-2 py-2">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block font-medium">{line.name}</span>
              <span className="text-xs text-muted-foreground">{line.variableWeight ? "Gewogen" : row.quantity + " × " + formatEuro(row.cents)}
                {row.discounted && " · Actie"}{unit && " · " + formatEuro(unit.perUnit) + "/" + unit.unit}</span>
            </span>
            <strong>{formatEuro(row.quantity * row.cents)}</strong>
            <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden />
          </summary>
          <div className="grid grid-cols-[1fr_2fr] gap-2 pt-1">
            {!line.variableWeight && <label>Aantal<Input inputMode="numeric" value={draft[i].quantity} maxLength={3}
              aria-invalid={!row.quantity} onChange={e => update(i, { quantity: e.target.value })} /></label>}
            <label className={line.variableWeight ? "col-span-2" : undefined}>{line.variableWeight ? "Regelbedrag (€)" : "Per stuk (€)"}<Input inputMode="decimal" value={draft[i].price} aria-invalid={!row.cents}
              onChange={e => update(i, { price: e.target.value })} /></label>
          </div>
          <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-primary"
            checked={row.discounted} onChange={e => update(i, { discounted: e.target.checked })} />Actieprijs</label>
        </details>;
      })}
      {!valid && <p role="alert">Controleer de aantallen en stukprijzen.</p>}
      {differs && <div className="grid gap-2 rounded-xl bg-muted p-3">
        <p>De producten samen kosten {formatEuro(sum)}. Het betaalde bedrag kan afwijken door korting of leeggoed.</p>
        {sum <= 99_999_999 && <Button type="button" variant="outline"
          onClick={() => setAmount(priceInputValue(sum))}>Gebruik {formatEuro(sum)} als totaal</Button>}
        {!!total && <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 accent-primary"
          checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Ik betaalde {formatEuro(total)}</label>}
      </div>}
    </fieldset>
    {error && <><p role="alert">{error}</p><Button type="button" variant="outline" onClick={reload}>
      Laatste versie laden</Button></>}
    <Button disabled={!ready} type="submit">{busy ? "Bewaren…" : "Wijzigingen bewaren"}</Button>
  </form>;
}
