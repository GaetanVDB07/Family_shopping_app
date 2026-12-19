import { useState } from "react";
import { ChevronDown, Plus, Search, Star, X } from "lucide-react";
import { branchChain, maxBranches, storeName } from "@shared/store-prices";
import { directoryStore, normalizeStoreQuery as normalize, searchStores } from "@shared/store-directory";
import { retailers, type Retailer } from "@shared/retailers";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

const pageSize = 6;

function findStores(query: string, value: string[], resultLimit: number) {
  const term = normalize(query);
  if (!term) return [];
  const chains = retailers.filter(chain => term.length >= 2 && normalize(chain).startsWith(term)
    && !value.some(id => branchChain(id) === chain));
  const manual = value.filter(id => branchChain(id) && !directoryStore(id)
    && term.split(" ").every(part => normalize(storeName(id)).includes(part)));
  return [...chains, ...manual, ...searchStores(query, resultLimit + 1).map(store => store.id)];
}

export function BranchPicker({ value, onChange, disabled }: {
  value: string[]; onChange: (stores: string[]) => void; disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const [resultLimit, setResultLimit] = useState(pageSize);
  const [manual, setManual] = useState(false);
  const [chain, setChain] = useState<Retailer | "">("");
  const [place, setPlace] = useState("");
  const query = search.trim();
  const matches = query ? findStores(query, value, resultLimit) : [];
  const visible = query ? matches.slice(0, resultLimit) : value;
  const first = directoryStore(visible[0]);
  const placeSearch = first && (first.postcode === query || normalize(first.city) === normalize(query));
  const full = value.filter(id => branchChain(id)).length >= maxBranches;
  const slug = normalize(place).replaceAll(" ", "-");
  const key = slug ? chain + ":" + slug : chain;
  const reserved = /^be-\d+$/.test(slug);
  const hasBranches = chain && !slug && value.some(id => branchChain(id) === chain);
  const duplicate = value.includes(key);
  const canAdd = chain && !reserved && !duplicate && !hasBranches &&
    (!place.trim() || (!full && branchChain(key) === chain));

  function add(id: string) {
    // A chain without a location is represented by its name until a branch is chosen.
    const parent = branchChain(id);
    onChange([...value.filter(key => key !== parent), id]);
  }

  return <section className="grid min-w-0 gap-2 text-sm" aria-label="Winkels kiezen">
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={16} aria-hidden />
      <Input aria-label="Winkel zoeken" autoComplete="off" disabled={disabled} value={search}
        placeholder="Winkel, plaats of postcode" className={search ? "pl-9 pr-11" : "pl-9"}
        onChange={event => { setResultLimit(pageSize); setSearch(event.target.value); }} />
      {search && <Button type="button" className="absolute right-0 top-0" variant="ghost" size="icon"
        disabled={disabled} aria-label="Zoekopdracht wissen" onClick={() => setSearch("")}>
        <X aria-hidden />
      </Button>}
    </div>
    <p role="status" className="text-xs text-muted-foreground">
      {query ? (!visible.length ? "Geen vestiging gevonden. Probeer een andere naam of voeg zelf een winkel toe."
        : placeSearch ? "Winkels in en rond " + first.city + ". Zoek op naam of straat voor een specifieke winkel."
        : matches.length > resultLimit ? "Eerste " + resultLimit + " winkels. Typ verder om te verfijnen."
        : "Tik op de ster om een winkel toe te voegen of te verwijderen.")
        : !value.length ? "Zoek een winkel en tik op de ster. Je kunt meerdere winkels kiezen."
        : "Jullie favorieten (" + value.length + ")"}
    </p>
    {visible.length > 0 && <ul className="divide-y rounded-xl border">
      {visible.map(id => {
        const name = storeName(id);
        const store = directoryStore(id);
        const active = value.includes(id);
        return <li key={id}>
          <button type="button" aria-pressed={active} disabled={disabled || (full && !active && !!branchChain(id))}
            aria-label={name + (active ? " verwijderen" : " toevoegen")}
            className="flex min-h-12 w-full scroll-mb-28 items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-muted focus-visible:ring-2 disabled:opacity-50"
            onClick={() => active ? onChange(value.filter(key => key !== id)) : add(id)}>
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <span className="block font-medium">{store ? store.format + " " + store.city : name}</span>
              {store && <span className="block text-xs text-muted-foreground">
                {[store.street, store.postcode].filter(Boolean).join(" · ")}
              </span>}
              {!branchChain(id) && <span className="block text-xs text-muted-foreground">Hele keten</span>}
            </span>
            <Star size={20} aria-hidden className={active ? "family-ink shrink-0 fill-current" : "shrink-0 text-muted-foreground"} />
          </button>
        </li>;
      })}
    </ul>}
    {matches.length > resultLimit && <Button type="button" variant="ghost" disabled={disabled}
      onClick={() => setResultLimit(limit => limit + pageSize)}>Meer winkels tonen</Button>}
    {query && value.length > 0 && <Button type="button" variant="outline" disabled={disabled}
      onClick={() => setSearch("")}>Alle favorieten ({value.length})</Button>}
    {full && <p role="status">Je hebt het maximum van {maxBranches} vestigingen bereikt.</p>}
    <Button type="button" variant="ghost" className="h-auto min-h-11 justify-start whitespace-normal px-1 text-left" aria-expanded={manual} disabled={disabled}
      onClick={() => setManual(!manual)}>
      <Plus aria-hidden />Zelf een winkel toevoegen
      <ChevronDown className={manual ? "ml-auto rotate-180" : "ml-auto"} aria-hidden />
    </Button>
    {manual && <form className="grid min-w-0 gap-2 rounded-xl border bg-muted/40 p-3" onSubmit={event => {
      event.preventDefault();
      if (disabled || !canAdd) return;
      add(key);
      setSearch("");
      setPlace("");
      setChain("");
      setManual(false);
    }}>
      <select aria-label="Winkelketen" disabled={disabled} value={chain}
        className="h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base"
        onChange={event => {
          setChain(event.target.value as Retailer);
          if (event.target.value === "SPAR") setPlace("");
        }}>
        <option value="">Kies een keten</option>
        {retailers.map(name => <option key={name}>{name}</option>)}
      </select>
      {chain !== "SPAR" && <Input aria-label="Gemeente of straat" placeholder="Gemeente of straat" value={place}
        className="min-w-0" disabled={disabled} maxLength={60} onChange={event => setPlace(event.target.value)} />}
      <p className="text-xs text-muted-foreground" role="status">
        {duplicate ? "Deze winkel staat al bij je favorieten."
          : chain === "SPAR" ? "Gebruik de zoekbalk hierboven voor een specifieke vestiging."
          : reserved || (place.trim() && !slug) ? "Vul de naam van een gemeente of straat in."
          : hasBranches ? "Je hebt al vestigingen van deze keten. Vul een andere vestiging in."
          : "Laat de plaats leeg om de hele keten te kiezen."}
      </p>
      <Button type="submit" variant="outline" disabled={disabled || !canAdd}>
        {place.trim() ? "Vestiging toevoegen" : "Keten toevoegen"}
      </Button>
    </form>}
    <p className="text-xs text-muted-foreground">Prijzen en kastickets blijven bewaard als je een favoriet verwijdert.{" "}
      <a className="underline" href="/winkelgids.txt" target="_blank" rel="noopener noreferrer">Bronnen winkelgids</a>
    </p>
  </section>;
}
