import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartColumn, RefreshCw } from "lucide-react";
import type { UsageEvent, UsageReport, UsageRow } from "@shared/usage";
import { apiRequest } from "@/lib/queryClient";
import { setSharesUsage, sharesUsage } from "@/lib/usage";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Switch } from "./ui/switch";

const groups: Record<string, Partial<Record<UsageEvent, string>>> = {
  "Boodschappen": {
    app_open: "App geladen", item_added: "Product toegevoegd", item_checked: "Product afgevinkt",
    shopping_mode: "Winkelmodus gestart", prices_open: "Prijzen geopend", tips_open: "Tips geopend",
    budget_open: "Budget geopend",
  },
  "Kastickets": {
    receipt_photo: "Foto gekozen", scan_read: "Scan met producten", scan_empty: "Geen producten herkend",
    scan_error: "Scan mislukt", receipt_auto: "Automatisch bewaard", receipt_reviewed: "Na controle bewaard",
    receipt_manual: "Handmatig ingevuld en bewaard", receipt_duplicate: "Dubbel ticket herkend",
    receipt_save_error: "Bewaren mislukt",
  },
  "Barcodes": {
    barcode_open: "Scanner geopend", barcode_found: "Product gevonden", barcode_unknown: "Product onbekend",
    barcode_error: "Opzoeken mislukt", barcode_added: "Via scanner toegevoegd",
  },
  "Installatie": {
    install_accepted: "Installatie aanvaard", install_dismissed: "Installatie afgewezen",
    install_help: "Uitleg getoond",
  },
};

export function UsageReportView({ rows }: { rows: UsageRow[] }) {
  const [days, setDays] = useState(7);
  const totals = new Map<string, [number, number]>();
  for (const { event, daysAgo, count } of rows) {
    if (daysAgo < 0 || daysAgo >= 2 * days) continue;
    const pair = totals.get(event) ?? [0, 0];
    pair[daysAgo < days ? 0 : 1] += count;
    totals.set(event, pair);
  }
  const now = (event: UsageEvent) => totals.get(event)?.[0] ?? 0;
  const scans = now("scan_read") + now("scan_empty") + now("scan_error");
  return <>
    <div className="flex gap-2" role="group" aria-label="Periode">
      {[7, 30].map(period => <Button key={period} aria-pressed={days === period}
        variant={days === period ? "default" : "outline"} onClick={() => setDays(period)}>
        {period} dagen
      </Button>)}
    </div>
    <p className="text-sm text-muted-foreground">De laatste {days} dagen inclusief vandaag, vergeleken met de {days} dagen ervoor. Belgische tijd.</p>
    {totals.size === 0 && <p role="status">Nog geen gedeelde acties in deze periodes.</p>}
    {scans > 0 && <div className="rounded-xl bg-muted p-3 text-sm">
      <strong>{now("scan_read")} van {scans} scans leverden producten op.</strong>
      <p>{now("scan_empty")} zonder producten · {now("scan_error")} mislukt</p>
    </div>}
    {Object.entries(groups).map(([title, labels]) => {
      const entries = Object.entries(labels).filter(([event]) => totals.has(event));
      if (!entries.length) return null;
      const max = Math.max(...entries.flatMap(([event]) => totals.get(event)!));
      return <section key={title} className="space-y-3 border-t pt-3">
        <h3 className="font-semibold">{title}</h3>
        {entries.map(([event, label]) => {
          const [current, previous] = totals.get(event)!;
          return <div key={event} className="space-y-1 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span>{label}</span>
              <span className="shrink-0 tabular-nums"><strong>{current}</strong>
                <span className="text-muted-foreground"> · eerder {previous}</span>
              </span>
            </div>
            <div aria-hidden className="space-y-0.5">
              <div className="h-1.5 rounded-full bg-primary" style={{ width: current / max * 100 + "%" }} />
              <div className="h-1 rounded-full bg-muted-foreground/60" style={{ width: previous / max * 100 + "%" }} />
            </div>
          </div>;
        })}
      </section>;
    })}
  </>;
}

export function UsageSettings({ userId, online }: { userId: string; online: boolean }) {
  const [enabled, setEnabled] = useState(() => sharesUsage(userId));
  const [error, setError] = useState(false);
  const report = useQuery<{ report: UsageReport }>({
    queryKey: ["usage", userId], enabled: online, gcTime: 0, retry: false,
    queryFn: async ({ signal }) => (await apiRequest("GET", "/api/usage", undefined, signal,
      { referrerPolicy: "no-referrer" })).json(),
  });
  return <Card className="space-y-2 p-4">
    <div className="flex items-center justify-between gap-3">
      <label htmlFor="share-usage" className="font-semibold">Help Shopy verbeteren</label>
      <Switch id="share-usage" checked={enabled} aria-describedby="usage-description"
        onCheckedChange={value => {
          try {
            setSharesUsage(userId, value);
            setEnabled(value);
            setError(false);
          } catch { setError(true); }
        }} />
    </div>
    <p id="usage-description" className="text-sm text-muted-foreground">
      Deel welke functies je gebruikt en of acties lukken. De appbeheerder ziet alleen dagtotalen van alle gezinnen samen, zonder namen, producten, foto's of bedragen. Tot 60 dagen bewaard. Je kiest per account op dit toestel en kunt altijd stoppen.
    </p>
    {error && <p role="alert" className="text-sm">Je keuze kon niet worden opgeslagen. Controleer je browseropslag.</p>}
    {online && report.data?.report && <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="w-full"><ChartColumn aria-hidden />Gebruiksinzichten</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md grid-cols-[minmax(0,1fr)]">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle>Gebruiksinzichten</DialogTitle>
          <DialogDescription>Acties van deelnemers uit alle gezinnen. Eén persoon kan meerdere acties uitvoeren. Offline gebruik ontbreekt.</DialogDescription>
        </DialogHeader>
        <Button variant="outline" disabled={report.isFetching} onClick={() => void report.refetch()}>
          <RefreshCw aria-hidden />{report.isFetching ? "Laden…" : "Vernieuwen"}
        </Button>
        {report.isError && <p role="alert">Vernieuwen mislukt. Je ziet de vorige cijfers.</p>}
        <UsageReportView rows={report.data.report.rows} />
      </DialogContent>
    </Dialog>}
  </Card>;
}
