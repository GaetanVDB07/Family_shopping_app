import { useState } from "react";
import { Check, MapPin, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { sparName } from "@shared/store-prices";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^spar\b\s*/, "");
}

export function BranchPicker({ value, onChange, disabled }: {
  value: string; onChange: (store: string) => void; disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(false);
  const query = normalize(search);
  const ready = query.length >= 2 && (!value || editing);
  const directory = useQuery<string[]>({
    queryKey: ["/api/spar/stores"], enabled: ready,
    queryFn: async () => (await apiRequest("GET", "/api/spar/stores")).json(),
    staleTime: 3600000, retry: false,
  });
  const results = ready ? (directory.data ?? []).filter(store => {
    const name = normalize(store);
    return query.split(" ").every(part => name.includes(part));
  }).sort((a, b) => Number(normalize(b).startsWith(query)) - Number(normalize(a).startsWith(query))) : [];

  function choose(store: string) {
    onChange(store);
    setEditing(false);
    setSearch("");
  }

  return <section className="grid min-w-0 gap-2 rounded-xl border p-3 text-sm" aria-label="Vestiging">
    <h3 className="flex items-center gap-2 font-medium"><MapPin size={16} aria-hidden />SPAR Colruyt Group</h3>
    {value && !editing ? <div className="flex items-center justify-between gap-2">
      <span className="flex min-w-0 items-center gap-1 font-medium [overflow-wrap:anywhere]">
        <Check className="shrink-0 text-primary" size={16} aria-hidden />{sparName(value)}
      </span>
      <Button type="button" disabled={disabled} variant="outline" size="sm"
        onClick={() => setEditing(true)}>Wijzigen</Button>
    </div> : <>
      <label htmlFor="branch-search">{value ? "Andere vestiging zoeken" : "Vestiging zoeken (optioneel)"}</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} aria-hidden />
        <Input id="branch-search" type="search" autoComplete="off" disabled={disabled} value={search}
          placeholder="Gemeente of winkelnaam" className="pl-9" onChange={event => setSearch(event.target.value)} />
      </div>
      <div className="text-xs text-muted-foreground" role="status">
        {!ready ? "Typ minstens twee letters om te zoeken." : directory.isError ?
          "De winkelgids is tijdelijk onbereikbaar." : directory.isPending ? "Winkels zoeken…" :
          !results.length ? "Geen vestiging gevonden. Probeer een andere plaats of een deel van de naam." :
          results.length > 5 ? "Eerste 5 van " + results.length + " winkels. Typ verder om te verfijnen." :
          "Kies jullie vestiging."}
      </div>
      {ready && directory.isError && <Button type="button" variant="outline" onClick={() => void directory.refetch()}>
        Opnieuw proberen</Button>}
      {results.length > 0 && <ul className="divide-y rounded-lg bg-muted/60">
        {results.slice(0, 5).map(store => <li key={store}>
          <button type="button" className="min-h-11 w-full rounded-lg px-3 text-left hover:bg-muted focus-visible:ring-2"
            disabled={disabled} onClick={() => choose(store)}>{sparName(store)}</button>
        </li>)}
      </ul>}
      {value && <div className="flex flex-wrap justify-between">
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => choose(value)}>Annuleren</Button>
        <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => choose("")}>Vestiging wissen</Button>
      </div>}
      {ready && !results.length && !directory.isPending && <a href="https://www.mijnspar.be/winkels"
        target="_blank" rel="noreferrer" className="underline">Bekijk de officiële winkelgids</a>}
    </>}
  </section>;
}
