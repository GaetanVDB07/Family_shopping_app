import { useState } from "react";
import { formatEuro } from "@/lib/euro";
import type { GroceryItem } from "@shared/schema";
import { Button } from "@/components/ui/button";
import { describeConflict, type GroceryConflict, type GroceryValues } from "@/lib/offline-grocery-queue";

type Choice = "discard" | "retry" | "copy";

function summary(values: Partial<GroceryValues>) {
  const amount = [values.quantity, values.unit].filter(Boolean).join(" ");
  const status = values.completed === undefined ? "" : values.completed ? "afgevinkt" : "nog nodig";
  const price = values.priceCents == null ? "" : formatEuro(values.priceCents);
  return [values.name, amount, price, values.notes, status].filter(Boolean).join(" · ");
}

export function GroceryConflictReview({ conflict, server, disabled, resolve }: {
  conflict: GroceryConflict;
  server?: GroceryItem;
  disabled: boolean;
  resolve: (conflict: GroceryConflict, action: Choice, server?: GroceryItem) => Promise<boolean>;
}) {
  const { local, changes, deleting, reason } = describeConflict(conflict);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choose = async (choice: Choice) => {
    setBusy(true);
    setError("");
    try {
      if (!await resolve(conflict, choice, server)) {
        setError("De lijst is intussen gewijzigd. Controleer je keuze opnieuw.");
      }
    } catch {
      setError("Je keuze kon niet worden opgeslagen. Probeer het opnieuw.");
    } finally {
      setBusy(false);
    }
  };
  const canKeep = reason !== "invalid" && (server || (local.name && !deleting));
  return (
    <section aria-label="Offline wijziging controleren" className="space-y-2 break-words border-b bg-muted px-4 py-3 text-sm sm:px-6">
      <h2 role="status" className="font-semibold">
        {reason === "invalid" ? "Je wijziging is niet geldig. Voer ze opnieuw in."
          : reason === "legacy" ? "Controleer je oudere wijziging."
          : "Je offline wijziging verschilt van de gedeelde lijst."}
      </h2>
      <p><strong>Op de lijst</strong> · {server ? summary(server) : "Niet meer op de lijst"}</p>
      <p><strong>Jouw keuze</strong> · {deleting
        ? `${local.name ?? server?.name ?? "Item"} verwijderen`
        : summary(server ? { ...server, ...changes } : local)}</p>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" variant="outline" disabled={disabled || busy} onClick={() => void choose("discard")}>
          Mijn wijziging negeren
        </Button>
        {canKeep && (
          <Button className="min-h-11" variant={deleting ? "destructive" : "default"} disabled={disabled || busy}
            onClick={() => void choose(server ? "retry" : "copy")}>
            {deleting ? "Toch verwijderen" : server ? "Mijn wijziging gebruiken" : "Als nieuw item toevoegen"}
          </Button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
