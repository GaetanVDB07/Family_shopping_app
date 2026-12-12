import { useState } from "react";
import { Check, ChevronDown, Heart, House, Leaf, ListPlus, ShoppingBasket, Star } from "lucide-react";
import { colors, icons, type ShoppingAction, type ShoppingData } from "@shared/shopping";
import { parsePriceCents, priceInputValue } from "@/lib/euro";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "./ui/dialog";

export const familyIcons = { home: House, basket: ShoppingBasket, heart: Heart, leaf: Leaf, star: Star };
const iconNames = { home: "Huis", basket: "Mand", heart: "Hart", leaf: "Blad", star: "Ster" };
const colorNames = { teal: "Zeegroen", blue: "Blauw", violet: "Paars", rose: "Roze", amber: "Amber" };

interface PickerProps {
  shopping: ShoppingData;
  listId: string | null;
  online: boolean;
  admin: boolean;
  select: (id: string | null) => void;
  act: (action: ShoppingAction) => Promise<void>;
}

export function ListPicker({ shopping, listId, online, admin, select, act }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState(shopping);
  const [budget, setBudget] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lists = [{ id: null, name: "Boodschappen" }, ...shopping.lists];
  const submit = async (input: ShoppingAction) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await act(input);
      setOpen(false);
    } catch (reason) {
      setError((reason as { status?: number }).status === 409
        ? "Die lijst bestaat al. Kies een andere naam."
        : "Opslaan is niet gelukt. Controleer je verbinding en probeer opnieuw.");
    } finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={value => {
    if (busy) return;
    if (value) {
      setName(""); setError(""); setDraft(shopping); setBudget(priceInputValue(shopping.budgetCents));
    }
    setOpen(value);
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" className="min-w-0 max-w-full justify-start rounded-full px-2">
        <span className="truncate">{lists.find(l => l.id === listId)?.name}</span>
        <ChevronDown className="shrink-0" aria-hidden />
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-sm gap-4 overflow-y-auto rounded-2xl p-5">
      <DialogHeader>
        <DialogTitle>Jouw lijsten</DialogTitle>
        <DialogDescription>Wissel tussen winkels of maak een lijst voor een speciale gelegenheid.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1">
        {lists.map(list => <Button key={list.id ?? "main"} variant={list.id === listId ? "secondary" : "ghost"}
          className="min-w-0 justify-between" disabled={busy} aria-pressed={list.id === listId}
          onClick={() => { select(list.id); setOpen(false); }}>
          <span className="truncate">{list.name}</span>{list.id === listId && <Check aria-hidden />}
        </Button>)}
      </div>
      {online ? <>
        <form className="flex items-center gap-2" onSubmit={e => {
          e.preventDefault();
          if (name.trim().toLowerCase() === "boodschappen") return setError("De standaardlijst heet al Boodschappen. Kies een andere naam.");
          if (name.trim()) void submit({ action: "createList", name: name.trim() });
        }}>
          <Input required maxLength={60} value={name} onChange={e => setName(e.target.value)}
            aria-label="Nieuwe lijst" placeholder="Bijv. Markt of weekend" />
          <Button type="submit" size="icon" aria-label="Lijst aanmaken" disabled={busy || !name.trim()}><ListPlus /></Button>
        </form>
        {admin && <form className="grid gap-3 border-t pt-4" onSubmit={e => {
          e.preventDefault();
          const budgetCents = parsePriceCents(budget, 99999999);
          if (budgetCents === undefined) return setError("Vul een geldig maandbudget in.");
          void submit({ action: "preferences", color: draft.color, icon: draft.icon, budgetCents });
        }}>
          <h3 className="font-semibold">Voor de hele familie</h3>
          <div className="flex justify-between">
            {colors.map(color => <button key={color} type="button" aria-label={colorNames[color]}
              className="grid h-11 w-11 place-items-center rounded-full bg-primary text-white"
              data-family-color={color} aria-pressed={draft.color === color}
              onClick={() => setDraft({ ...draft, color })}>{color === draft.color && <Check />}</button>)}
          </div>
          <div className="flex justify-between">
            {icons.map(icon => {
              const Icon = familyIcons[icon];
              return <Button key={icon} type="button" size="icon" aria-label={iconNames[icon]}
                variant={icon === draft.icon ? "default" : "outline"} aria-pressed={icon === draft.icon}
                onClick={() => setDraft({ ...draft, icon })}><Icon /></Button>;
            })}
          </div>
          <label className="grid gap-2 text-sm font-medium">Maandbudget voor het gezin (€)
            <Input value={budget} inputMode="decimal" placeholder="Geen limiet" onChange={e => setBudget(e.target.value)} />
          </label>
          <Button type="submit" disabled={busy}>Voorkeuren opslaan</Button>
        </form>}
      </> : <p className="text-sm">Ga online om lijsten en voorkeuren te beheren.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </DialogContent>
  </Dialog>;
}
