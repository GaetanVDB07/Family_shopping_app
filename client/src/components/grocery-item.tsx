import { useContext } from "react";
import { PriceHints } from "@/lib/price-hints";
import React, { useState, useRef, memo } from "react";
import { GroceryItem } from "@shared/schema";
import { formatAddedAt } from "@shared/format-added-at";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Trash2, Check, Pencil, X, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatEuro, parsePriceCents, priceInputValue } from "@/lib/euro";
import { getGroceryItemAddedByDisplayName } from "@/lib/family-member-names";

function formatQuantityLine(quantity: string | null, unit: string | null): string | null {
  if (quantity && unit) {
    return `${quantity} ${unit}`;
  }
  if (quantity) {
    return quantity;
  }
  if (unit) {
    return unit;
  }
  return null;
}

export type GroceryItemDeleteSource = "swipe" | "button";

interface GroceryItemProps {
  item: GroceryItem;
  shoppingMode?: boolean;
  onToggle: (id: number) => void;
  onDelete: (item: GroceryItem, source: GroceryItemDeleteSource) => void;
  onUpdate?: (id: number, updates: GroceryItemEditValues, original: GroceryItem) => Promise<void> | void;
  dragHandleProps?: React.ButtonHTMLAttributes<HTMLButtonElement>;
  dragHandleRef?: React.Ref<HTMLButtonElement>;
}

export interface GroceryItemEditValues {
  name: string;
  quantity: string | null;
  unit: string | null;
  notes: string | null;
  priceCents?: number | null;
}

export function groceryItemPropsAreEqual(
  prev: GroceryItemProps,
  next: GroceryItemProps,
): boolean {
  if (
    prev.onToggle !== next.onToggle
    || prev.shoppingMode !== next.shoppingMode
    || prev.onDelete !== next.onDelete
    || prev.onUpdate !== next.onUpdate
    || prev.dragHandleProps !== next.dragHandleProps
    || prev.dragHandleRef !== next.dragHandleRef
  ) {
    return false;
  }

  const prevItem = prev.item;
  const nextItem = next.item;

  return (
    prevItem.id === nextItem.id
    && prevItem.name === nextItem.name
    && prevItem.quantity === nextItem.quantity
    && prevItem.unit === nextItem.unit
    && prevItem.notes === nextItem.notes
    && prevItem.priceCents === nextItem.priceCents
    && prevItem.barcode === nextItem.barcode
    && prevItem.listId === nextItem.listId
    && prevItem.completed === nextItem.completed
    && prevItem.addedBy === nextItem.addedBy
    && prevItem.addedByName === nextItem.addedByName
    && prevItem.addedAt === nextItem.addedAt
    && prevItem.sortOrder === nextItem.sortOrder
  );
}

const DRAG_HANDLE_SELECTOR = "[data-grocery-drag-handle='true']";

function isDragHandleEventTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(DRAG_HANDLE_SELECTOR) !== null;
}

export const GroceryItemComponent = memo(function GroceryItemComponent({
  item,
  shoppingMode = false,
  onToggle,
  onDelete,
  onUpdate,
  dragHandleProps,
  dragHandleRef,
}: GroceryItemProps) {
  const hints = useContext(PriceHints);
  const quantityLine = formatQuantityLine(item.quantity, item.unit);
  const addedByDisplay = getGroceryItemAddedByDisplayName(item);
  const [isPressed, setIsPressed] = useState(false);
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const original = useRef(item);
  const [editName, setEditName] = useState(item.name);
  const [editQuantity, setEditQuantity] = useState(item.quantity ?? "");
  const [editUnit, setEditUnit] = useState(item.unit ?? "");
  const [editNotes, setEditNotes] = useState(item.notes ?? "");
  const [editPrice, setEditPrice] = useState(priceInputValue(item.priceCents));
  const priceCents = parsePriceCents(editPrice);
  const preview = isEditing
    ? { ...original.current, name: editName, quantity: editQuantity, unit: editUnit }
    : item;
  const needsPrice = isEditing ? priceCents === null : item.priceCents == null;
  const automatic = needsPrice ? hints?.line(preview) : undefined;
  const canSuggest = needsPrice && !automatic && !shoppingMode && !!onUpdate && !preview.barcode;
  const alternatives = React.useMemo(() =>
    canSuggest && hints ? hints.alternatives({ name: preview.name }, !isEditing) : [],
    [hints, canSuggest, preview.name, isEditing]);
  const [showMore, setShowMore] = useState(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const currentX = useRef(0);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (shoppingMode || isEditing || isDragHandleEventTarget(e.target)) return;
    startX.current = e.touches[0].clientX;
    startY.current = e.touches[0].clientY;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (shoppingMode || isEditing || isDragHandleEventTarget(e.target)) return;
    if (!isDragging) return;
    
    currentX.current = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    
    const diffX = currentX.current - startX.current;
    const diffY = Math.abs(currentY - startY.current);
    
    // Only allow swipe if horizontal movement is significantly more than vertical
    // This prevents accidental swipes during scroll or pull-to-refresh
    if (Math.abs(diffX) > diffY * 1.5 && diffX < 0) {
      // Prevent scrolling when swiping horizontally
      e.preventDefault();
      setSwipeOffset(Math.max(diffX, -100));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (shoppingMode || isEditing || isDragHandleEventTarget(e.target)) {
      setIsDragging(false);
      setSwipeOffset(0);
      return;
    }
    setIsDragging(false);
    
    // If swiped more than 60px (increased threshold), trigger delete
    if (swipeOffset < -60) {
      onDelete(item, "swipe");
    }
    
    // Reset swipe offset
    setSwipeOffset(0);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (isDragHandleEventTarget(e.target)) return;
    setIsPressed(true);
  };
  const handleMouseUp = () => setIsPressed(false);
  const handleMouseLeave = () => setIsPressed(false);

  const startEdit = () => {
    // Realtime can update item props while the shopper is typing.
    original.current = item;
    setEditName(item.name);
    setShowMore(false);
    setEditQuantity(item.quantity ?? "");
    setEditUnit(item.unit ?? "");
    setEditNotes(item.notes ?? "");
    setEditPrice(priceInputValue(item.priceCents));
    setSwipeOffset(0);
    setIsEditing(true);
  };

  const cancelEdit = () => {
    setIsEditing(false);
  };

  const saveEdit = async (event: React.FormEvent) => {
    event.preventDefault();

    const trimmedName = editName.trim();
    if (!trimmedName || !onUpdate || isSaving || priceCents === undefined) {
      return;
    }

    setIsSaving(true);
    try {
      await onUpdate(item.id, {
        name: trimmedName,
        quantity: editQuantity.trim() || null,
        unit: editUnit.trim() || null,
        notes: editNotes.trim() || null,
        ...(priceCents !== (original.current.priceCents ?? null) && { priceCents }),
      }, original.current);
      setIsEditing(false);
    } catch {
      // The parent mutation shows the toast and rolls back optimistic state.
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div 
      className={cn(
        "border border-border rounded-2xl transition-[transform,background-color,border-color] duration-150 overflow-hidden relative",
        "touch-manipulation select-none", // Better touch handling
        item.completed
          ? "bg-muted/60"
          : "bg-card hover:border-primary/40",
        isPressed && !isEditing && "bg-muted/50",
        isDragging && "transition-none"
      )}
      style={{
        transform: `translateX(${isEditing ? 0 : swipeOffset}px)`,
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => { setIsDragging(false); setSwipeOffset(0); }}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
    >
      {/* Swipe action background */}
      {swipeOffset < -10 && (
        <div className="absolute inset-y-0 right-0 bg-red-500 flex items-center justify-center px-6 rounded-r-xl">
          <Trash2 className="w-5 h-5 text-white" />
        </div>
      )}

      {isEditing ? (
        <form onSubmit={saveEdit} className="p-4 space-y-3">
          <Input
            value={editName}
            onChange={(event) => { setEditName(event.target.value); setShowMore(false); }}
            placeholder="Itemnaam"
            aria-label="Itemnaam"
            maxLength={200}
            autoFocus={alternatives.length === 0}
            disabled={isSaving}
          />
          {canSuggest && hints?.suggest.length && !alternatives.length ? (
            <p className="text-xs text-muted-foreground">Typ een deel van de productnaam om in de prijzen van je gezin te zoeken.</p>
          ) : null}
          {alternatives.length > 0 && (
            <div className="rounded-xl border bg-muted/40 p-2 text-sm">
              <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">Kies een product om de naam over te nemen</p>
              <div className="max-h-48 divide-y overflow-y-auto overscroll-contain">
                {alternatives.slice(0, showMore ? undefined : 3).map(({ name, price }) => (
                  <button key={name} type="button" disabled={isSaving}
                    className="block min-h-11 w-full rounded-md p-1.5 text-left hover:bg-background focus-visible:ring-inset focus-visible:ring-2"
                    onClick={() => setEditName(name)}>
                    <span className="flex items-baseline justify-between gap-2 font-semibold">
                      <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
                      <span className="shrink-0 tabular-nums family-ink">{formatEuro(price.cents)}</span>
                    </span>
                    <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {price.storeName} · {price.source === "receipt" ? "kasticket" : "rekprijs"} {price.day.split("-").reverse().join("/")} · per stuk
                    </span>
                  </button>
                ))}
              </div>
              {!showMore && alternatives.length > 3 && (
                <button type="button" className="min-h-11 w-full font-medium family-ink" onClick={() => setShowMore(true)}>
                  Alle {alternatives.length} tonen
                </button>
              )}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Input
              value={editQuantity}
              onChange={(event) => setEditQuantity(event.target.value)}
              placeholder="Hoeveelheid"
              aria-label="Hoeveelheid"
              maxLength={20}
              disabled={isSaving}
            />
            <Input
              value={editUnit}
              onChange={(event) => setEditUnit(event.target.value)}
              placeholder="Eenheid"
              aria-label="Eenheid"
              maxLength={20}
              disabled={isSaving}
            />
          </div>
          {automatic && (
            <div role="status" className="rounded-lg bg-muted/60 p-2 text-sm [overflow-wrap:anywhere]">
              {automatic.cents != null && <p className="font-semibold family-ink">Geschat totaal {formatEuro(automatic.cents)}</p>}
              <p className="text-xs">{automatic.label}</p>
              <p className="mt-1 text-xs text-muted-foreground">{automatic.cents == null
                ? "Vul een aantal stuks of pakken in voor een schatting."
                : "Laat de totaalprijs leeg om de schatting automatisch bij te werken."}</p>
            </div>
          )}
          <label className="block space-y-1.5 text-sm font-medium">
            <span>Totaalprijs (€)</span>
            <Input
              inputMode="decimal"
              value={editPrice}
              onChange={(event) => setEditPrice(event.target.value)}
              placeholder="Bijv. 2,49"
              aria-invalid={priceCents === undefined}
              aria-describedby={priceCents === undefined ? `price-error-${item.id}` : undefined}
              disabled={isSaving}
            />
          </label>
          {priceCents === undefined && (
            <p id={`price-error-${item.id}`} role="alert" className="text-sm text-destructive">
              Vul een bedrag van 0 tot 9999,99 in met maximaal twee decimalen.
            </p>
          )}
          <Textarea
            value={editNotes}
            onChange={(event) => setEditNotes(event.target.value)}
            placeholder="Notities"
            aria-label="Notities"
            maxLength={200}
            disabled={isSaving}
            className="min-h-[72px] resize-none"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={cancelEdit} disabled={isSaving}>
              <X className="w-4 h-4" />
              Annuleren
            </Button>
            <Button type="submit" size="sm" disabled={!editName.trim() || isSaving || priceCents === undefined}>
              {isSaving ? "Opslaan..." : "Opslaan"}
            </Button>
          </div>
        </form>
      ) : (
        <div className="p-2 sm:p-3">
        <div className="flex items-start justify-between gap-1">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            {/* Enhanced checkbox button */}
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                "p-0 border-2 rounded-xl hover:border-primary transition-colors duration-150 shrink-0",
                shoppingMode ? "h-14 w-14 [&_svg]:size-7" : "h-11 w-11 [&_svg]:size-5",
                item.completed
                  ? "bg-primary border-primary hover:bg-primary/95"
                  : "border-muted-foreground/80 hover:bg-primary/10"
              )}
              onClick={() => onToggle(item.id)}
              aria-label={`${item.name} ${item.completed ? "afvinken ongedaan maken" : "afvinken"}`}
            >
              {item.completed && (
                <Check className="check-mark text-white" aria-hidden />
              )}
            </Button>
            
            {/* Item text with better typography */}
            <div className="flex-1 min-w-0">
              <span className={cn(
                "font-semibold leading-snug block [overflow-wrap:anywhere]",
                shoppingMode ? "text-xl" : "text-base",
                item.completed
                  ? "text-muted-foreground line-through"
                  : "text-foreground"
              )}>
                {item.name}
              </span>
              {(quantityLine || item.priceCents != null || automatic?.cents != null) && (
                <div className={cn("mt-0.5 flex flex-wrap gap-x-2 font-medium [overflow-wrap:anywhere]", shoppingMode ? "text-base" : "text-sm")}>
                  {quantityLine && <span className="text-muted-foreground">{quantityLine}</span>}
                  {item.priceCents != null && <span className="family-ink tabular-nums">{formatEuro(item.priceCents)}</span>}
                  {automatic?.cents != null && <span className="family-ink tabular-nums">Geschat {formatEuro(automatic.cents)}</span>}
                </div>
              )}
              {automatic && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {automatic.label}
              </p>}
              {alternatives.length > 0 && (
                <button type="button" onClick={startEdit} aria-label={`Prijs kiezen voor ${item.name}`}
                  className="min-h-9 text-sm font-medium family-ink underline underline-offset-2">
                  Prijs kiezen
                </button>
              )}
              {item.notes ? (
                <span className="text-sm mt-1 block break-words whitespace-pre-wrap text-muted-foreground">
                  {item.notes}
                </span>
              ) : null}
              {/* Added by info */}
              {!shoppingMode && <span className="mt-1 block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                door {addedByDisplay} · {formatAddedAt(item.addedAt)}
              </span>}
            </div>
          </div>
          
          {!shoppingMode && <div className={cn(
            "flex flex-shrink-0 items-center gap-0.5 sm:gap-1",
            dragHandleProps && !item.completed && "max-[379px]:flex-col",
          )}>
            {onUpdate ? (
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 min-w-11 p-2 rounded-lg transition-all duration-200 active:scale-95 text-muted-foreground hover:text-foreground hover:bg-muted"
                onClick={startEdit}
                aria-label={`${item.name} bewerken`}
              >
                <Pencil className="w-5 h-5" />
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 min-w-11 p-2 rounded-lg transition-all duration-200 active:scale-95 text-red-600 dark:text-red-400 hover:text-red-600 hover:bg-red-500/10"
              onClick={() => onDelete(item, "button")}
              aria-label={`${item.name} verwijderen`}
            >
              <Trash2 className="w-5 h-5" />
            </Button>
            {dragHandleProps && !item.completed ? (
              <button
                type="button"
                {...dragHandleProps}
                ref={dragHandleRef}
                data-grocery-drag-handle="true"
                className="min-h-11 min-w-11 p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted cursor-grab active:cursor-grabbing"
                aria-label={`${item.name} verslepen`}
                title="Versleep om te verplaatsen"
                style={{ ...dragHandleProps.style, touchAction: "none" }}
              >
                <GripVertical className="w-5 h-5" />
              </button>
            ) : null}
          </div>}
        </div>
        </div>
      )}
    </div>
  );
}, groceryItemPropsAreEqual);
