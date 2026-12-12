import React, { useState, useRef, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { maxLengthInputProps, toastApiError } from "@/lib/api-error";
import { GroceryItem } from "@shared/schema";
import { parsePriceCents } from "@/lib/euro";

interface AddItemOptions {
  priceCents?: number;
  notes?: string;
  quantity?: string;
  unit?: string;
}

export const ADD_ITEM_INPUT_ID = "new-item-name";

interface AddItemFormProps {
  onAddItem: (name: string, addedBy: string, options?: AddItemOptions) => Promise<void>;
  onReactivateItem: (itemId: number) => void | Promise<void>;
  isLoading: boolean;
  existingItems: GroceryItem[];
  historyItems?: GroceryItem[];
  onSuggestionsActiveChange?: (active: boolean) => void;
}

interface MatchingExistingItem {
  displayName: string;
  reactivateId: number;
  recency: number;
}

function normalizeItemName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("nl-NL");
}

function historyRecency(item: GroceryItem): number {
  const timestamp = item.completedAt ?? item.archivedAt ?? item.addedAt ?? item.createdAt;
  return timestamp instanceof Date ? timestamp.getTime() : new Date(timestamp).getTime();
}

export function AddItemForm({
  onAddItem,
  onReactivateItem,
  isLoading,
  existingItems,
  historyItems = [],
  onSuggestionsActiveChange,
}: AddItemFormProps) {
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unit, setUnit] = useState("");
  const [notes, setNotes] = useState("");
  const [price, setPrice] = useState("");
  const [formHeight, setFormHeight] = useState(96);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const [showKeyboardHint, setShowKeyboardHint] = useState(false);
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFormHeight(panel.offsetHeight));
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  const matchingExistingItems = useMemo<MatchingExistingItem[]>(() => {
    const query = name.trim().toLowerCase();
    if (!query) {
      return [];
    }

    const suggestionSource = historyItems.length > 0
      ? historyItems
      : existingItems.filter((item) => item.completed);

    const matches = new Map<string, MatchingExistingItem>();

    for (const item of suggestionSource) {
      const itemName = item.name.trim();
      if (!itemName) {
        continue;
      }

      const normalized = itemName.toLowerCase();
      if (!normalized.includes(query)) {
        continue;
      }

      const recency = historyRecency(item);
      const existingMatch = matches.get(normalized);
      if (!existingMatch || recency > existingMatch.recency) {
        matches.set(normalized, {
          displayName: itemName,
          reactivateId: item.id,
          recency,
        });
        continue;
      }

      if (recency === existingMatch.recency && itemName.length < existingMatch.displayName.length) {
        existingMatch.displayName = itemName;
      }
    }

    return Array.from(matches.values())
      .sort((a, b) => b.recency - a.recency)
      .slice(0, 6);
  }, [existingItems, historyItems, name]);

  const activeDuplicateItem = useMemo(() => {
    const normalizedName = normalizeItemName(name);
    if (!normalizedName) {
      return null;
    }

    return existingItems.find((item) => !item.completed && normalizeItemName(item.name) === normalizedName) ?? null;
  }, [existingItems, name]);

  useEffect(() => {
    onSuggestionsActiveChange?.(isFocused || name.trim().length > 0);
  }, [isFocused, name, onSuggestionsActiveChange]);

  useEffect(() => {
    const canAutoFocus = typeof window.matchMedia === "function"
      && window.matchMedia("(min-width: 769px) and (hover: hover) and (pointer: fine)").matches;
    if (!isLoading && canAutoFocus && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isLoading]);

  useEffect(() => {
    // The "press Enter" hint only makes sense with a physical keyboard.
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
    const updateHintVisibility = () => setShowKeyboardHint(mediaQuery.matches);
    updateHintVisibility();

    mediaQuery.addEventListener("change", updateHintVisibility);
    return () => mediaQuery.removeEventListener("change", updateHintVisibility);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    const updateKeyboardOffset = () => {
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardOffset(offset);
    };

    viewport.addEventListener("resize", updateKeyboardOffset);
    viewport.addEventListener("scroll", updateKeyboardOffset);
    updateKeyboardOffset();

    return () => {
      viewport.removeEventListener("resize", updateKeyboardOffset);
      viewport.removeEventListener("scroll", updateKeyboardOffset);
    };
  }, []);

  const hasDetailValues =
    quantity.trim().length > 0 ||
    unit.trim().length > 0 ||
    notes.trim().length > 0 || price.trim().length > 0;

  const showDetailsToggle = showDetails || name.trim().length > 0 || hasDetailValues;
  const canSubmit = name.trim().length > 0;

  const resetDraft = () => {
    setName("");
    setQuantity("");
    setUnit("");
    setNotes("");
    setPrice("");
    setShowDetails(false);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const trimmedName = name.trim();

    if (!trimmedName) {
      toast({
        title: "Fout",
        description: "Voer een boodschappenitem in",
        variant: "destructive",
      });
      return;
    }

    if (activeDuplicateItem) {
      toast({
        title: "Staat al op de lijst",
        description: `${activeDuplicateItem.name.trim()} staat al op de lijst`,
      });
      return;
    }

    if (isSubmitting) {
      return;
    }

    setIsSubmitting(true);

    try {
      const options: AddItemOptions = {};
      const trimmedQuantity = quantity.trim();
      const trimmedUnit = unit.trim();
      const trimmedNotes = notes.trim();
      const cents = parsePriceCents(price);
      if (cents === undefined) throw new Error("Vul een geldige totaalprijs in, bijvoorbeeld 3,50.");
      if (cents !== null) options.priceCents = cents;

      if (trimmedQuantity) {
        options.quantity = trimmedQuantity;
      }
      if (trimmedUnit) {
        options.unit = trimmedUnit;
      }
      if (trimmedNotes) {
        options.notes = trimmedNotes;
      }

      await onAddItem(trimmedName, "Familie", Object.keys(options).length > 0 ? options : undefined);
      resetDraft();
    } catch (error) {
      toastApiError(toast, error, "Er is iets misgegaan. Probeer het opnieuw.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const optionalFieldClassName = `
    px-4 py-3 text-sm border rounded-xl transition-all duration-200
    focus:ring-2 focus:ring-primary focus:border-primary
    ${isFocused ? "border-primary/30" : "border-border"}
  `;

  const handleSelectExisting = async (match: MatchingExistingItem) => {
    if (isSubmitting || isLoading) return;
    setIsSubmitting(true);
    try {
      const request = onReactivateItem(match.reactivateId);
      if (request) await request;
      resetDraft();
    } catch {
      // The list mutation reports the error. Keep this draft intact for a retry.
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
    <div aria-hidden="true" style={{ height: formHeight + keyboardOffset + 12 }} />
    <div
      ref={panelRef}
      className={`
        fixed left-0 right-0 z-40 overflow-y-auto overscroll-contain bg-background border-t border-border
        max-w-md mx-auto transition-all duration-200 ease-out
        ${isFocused || showDetails || matchingExistingItems.length > 0 ? "shadow-2xl border-primary/20" : "shadow-lg"}
      `}
      style={{
        bottom: keyboardOffset,
        maxHeight: `calc(100dvh - ${keyboardOffset}px - 0.5rem)`,
        paddingBottom: keyboardOffset > 0 ? "0.5rem" : "env(safe-area-inset-bottom)",
        boxShadow: "0 -4px 6px -1px rgba(0, 0, 0, 0.1)",
      }}
    >
      <div className="p-4">
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex gap-2 sm:gap-3">
            <div className="min-w-0 flex-1">
              <Input
                ref={inputRef}
                id={ADD_ITEM_INPUT_ID}
                type="text"
                placeholder="Voeg een item toe..."
                aria-label="Voeg een item toe"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                className={`
                  px-4 py-4 text-base border-2 rounded-xl transition-all duration-200
                  focus:ring-2 focus:ring-primary focus:border-primary
                  ${isFocused ? "border-primary/40" : "border-border"}
                `}
                disabled={isLoading || isSubmitting}
                autoComplete="off"
                autoCapitalize="words"
                enterKeyHint="done"
                {...maxLengthInputProps(200, toast)}
              />
            </div>
            <Button
              type="submit"
              disabled={isLoading || isSubmitting || !canSubmit}
              aria-label={name.trim() ? `Voeg toe (${name.trim()})` : "Voeg item toe"}
              className={`
                bg-primary hover:bg-green-700 text-white font-medium
                rounded-xl transition-all duration-200 text-base
                active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed
                min-h-11 shrink-0
                ${canSubmit ? "px-3 sm:px-4" : "px-4 min-w-12 sm:min-w-16"}
                py-4
                ${(isLoading || isSubmitting) ? "animate-pulse" : ""}
              `}
            >
              {isSubmitting ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : canSubmit ? (
                <span className="text-sm font-semibold">Voeg toe</span>
              ) : (
                <Plus className="w-5 h-5" />
              )}
            </Button>
          </div>

          {matchingExistingItems.length > 0 && !activeDuplicateItem ? (
            <div className="animate-in fade-in slide-in-from-bottom-1 duration-150">
              <div className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">
                Eerder gekocht
              </div>
              <div className="flex flex-wrap gap-2">
                {matchingExistingItems.map((match) => (
                  <button
                    key={match.displayName}
                    type="button"
                    onMouseDown={(event) => {
                      // Keep focus in the input; the click handler selects.
                      event.preventDefault();
                    }}
                    onClick={() => handleSelectExisting(match)}
                    className="min-h-11 max-w-full [overflow-wrap:anywhere] px-3 py-2 text-sm bg-muted hover:bg-primary/10 rounded-2xl border border-border transition-colors"
                  >
                    {match.displayName}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {activeDuplicateItem ? (
            <div role="status" className="break-words rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-200">
              {activeDuplicateItem.name.trim()} staat al op de lijst
            </div>
          ) : null}

          {showDetailsToggle ? (
            <button
              type="button"
              onClick={() => setShowDetails((current) => !current)}
              className="min-h-11 flex items-center gap-1 text-sm font-medium text-primary hover:text-green-700 dark:text-green-400 dark:hover:text-green-300 transition-colors"
              aria-expanded={showDetails}
            >
              {showDetails ? (
                <>
                  <ChevronUp className="w-4 h-4" />
                  Minder details
                </>
              ) : (
                <>
                  <ChevronDown className="w-4 h-4" />
                  Meer details
                </>
              )}
            </button>
          ) : null}

          {showDetails ? (
            <div className="space-y-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
              <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-3">
                <Input
                  type="text"
                  placeholder="Aantal (optioneel), bijv. 2"
                  aria-label="Aantal (optioneel)"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  onFocus={() => setIsFocused(true)}
                  onBlur={() => setIsFocused(false)}
                  className={`flex-1 ${optionalFieldClassName}`}
                  disabled={isLoading || isSubmitting}
                  autoComplete="off"
                  inputMode="decimal"
                  {...maxLengthInputProps(20, toast)}
                />
                <Input
                  type="text"
                  placeholder="Eenheid (optioneel), bijv. L, stuks"
                  aria-label="Eenheid (optioneel)"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  onFocus={() => setIsFocused(true)}
                  onBlur={() => setIsFocused(false)}
                  className={`flex-1 ${optionalFieldClassName}`}
                  disabled={isLoading || isSubmitting}
                  autoComplete="off"
                  {...maxLengthInputProps(20, toast)}
                />
              </div>
              <Input inputMode="decimal" value={price} maxLength={8}
                aria-label="Totaalprijs in euro" placeholder="Totaalprijs in euro (optioneel)"
                className={optionalFieldClassName} onChange={(e) => setPrice(e.target.value)}
                disabled={isLoading || isSubmitting} />
              <Input
                type="text"
                placeholder="Notitie (optioneel), bijv. halfvolle melk"
                aria-label="Notitie (optioneel)"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                onFocus={() => setIsFocused(true)}
                onBlur={() => setIsFocused(false)}
                className={optionalFieldClassName}
                disabled={isLoading || isSubmitting}
                autoComplete="off"
                autoCapitalize="sentences"
                {...maxLengthInputProps(200, toast)}
              />
            </div>
          ) : null}
        </form>

        {showKeyboardHint && matchingExistingItems.length === 0 && !activeDuplicateItem && name.trim() ? (
          <div className="mt-3 text-xs text-muted-foreground text-center">
            Druk op Enter om "{name.trim()}" toe te voegen
          </div>
        ) : null}
      </div>
    </div>
    </>
  );
}
