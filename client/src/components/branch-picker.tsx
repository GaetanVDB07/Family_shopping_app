import { useState } from "react";
import { MapPin, Plus, Search, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { maxBranches, sparName, storeName } from "@shared/store-prices";
import type { Retailer } from "@shared/retailers";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

function normalize(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^spar\b\s*/, "");
}

export function BranchPicker({ chains, value, onChange, disabled }: {
  chains: Retailer[]; value: string[]; onChange: (stores: string[]) => void; disabled: boolean;
}) {
  const [chosen, setChosen] = useState<Retailer>();
  const chain = chosen && chains.includes(chosen) ? chosen : chains.includes("SPAR") ? "SPAR" : chains[0];
  return <section className="grid min-w-0 gap-2 rounded-xl border p-3 text-sm" aria-label="Vestigingen">
    <h3 className="flex items-center gap-2 font-medium"><MapPin size={16} aria-hidden />Vestigingen (optioneel)</h3>
    {value.length > 0 && <ul className="divide-y">
      {value.map(key => <li key={key} className="flex items-center justify-between gap-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">{storeName(key)}</span>
        <Button type="button" disabled={disabled} variant="ghost" size="icon" className="shrink-0"
          aria-label={storeName(key) + " verwijderen"} onClick={() => onChange(value.filter(id => id !== key))}>
          <X aria-hidden />
        </Button>
      </li>)}
    </ul>}
    {value.length >= maxBranches ? <p>Je hebt het maximum van {maxBranches} vestigingen bereikt.</p> : <>
      {chains.length > 1 && <select aria-label="Winkel voor nieuwe vestiging" disabled={disabled} value={chain}
        className="h-11 w-full rounded-lg border bg-background px-2 text-base"
        onChange={event => setChosen(event.target.value as Retailer)}>
        {chains.map(name => <option key={name}>{name}</option>)}
      </select>}
      <BranchSearch key={chain} chain={chain} value={value} disabled={disabled} add={key => onChange([...value, key])} />
    </>}
    <p className="text-xs text-muted-foreground">Prijzen blijven per vestiging bewaard, ook als je ze uit je favorieten haalt.</p>
  </section>;
}

function BranchSearch({ chain, value, add, disabled }: {
  chain: Retailer; value: string[]; add: (key: string) => void; disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const query = normalize(search);
  const ready = chain === "SPAR" && query.length >= 2;
  const directory = useQuery<string[]>({
    queryKey: ["/api/spar/stores"], enabled: ready,
    queryFn: async () => (await apiRequest("GET", "/api/spar/stores")).json(),
    staleTime: 3600000, retry: false,
  });
  const results = ready ? (directory.data ?? []).filter(store => {
    if (value.includes(store)) return false;
    const name = normalize(store);
    return query.split(" ").every(part => name.includes(part));
  }).sort((a, b) => Number(normalize(b).startsWith(query)) - Number(normalize(a).startsWith(query))) : [];

  function choose(store: string) {
    add(store);
    setSearch("");
  }

  if (chain !== "SPAR") {
    const slug = search.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]+/g, " ").trim().replaceAll(" ", "-");
    const id = chain + ":" + slug;
    const valid = !!slug && !value.includes(id);
    return <>
      <label htmlFor="branch-place">Vestiging van {chain} toevoegen</label>
      <div className="flex gap-2">
        <Input id="branch-place" value={search} disabled={disabled} maxLength={60}
          placeholder="Gemeente of straat" className="min-w-0 text-base" onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (valid) choose(id);
            }
          }} />
        <Button type="button" size="icon" className="shrink-0" aria-label="Vestiging toevoegen"
          disabled={disabled || !valid} onClick={() => choose(id)}><Plus aria-hidden /></Button>
      </div>
      {value.includes(id) && <p role="status">Deze vestiging staat al bij je favorieten.</p>}
    </>;
  }
  return <>
      <label htmlFor="branch-search">Vestiging zoeken bij SPAR Colruyt Group</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} aria-hidden />
        <Input id="branch-search" type="search" autoComplete="off" disabled={disabled} value={search}
          placeholder="Gemeente of winkelnaam" className="pl-9 text-base" onChange={event => setSearch(event.target.value)} />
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
      {ready && !results.length && !directory.isPending && <a href="https://www.mijnspar.be/winkels"
        target="_blank" rel="noreferrer" className="underline">Bekijk de officiële winkelgids</a>}
  </>;
}
