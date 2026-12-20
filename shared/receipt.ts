import type { Retailer } from "./retailers.js";

export type TicketLine = {
  name: string;
  cents: number;
  warning?: string;
  quantity?: number;
  variableWeight?: boolean;
  discounted?: boolean;
  rechecked?: boolean;
};

// Amounts are positive magnitudes. Only a deposit charge increases the bill.
export type ReceiptAdjustment = { kind: "discount" | "deposit" | "return"; cents: number | null };

export function adjustmentTotal(rows: ReceiptAdjustment[] = []) {
  return rows.reduce((sum, row) => sum + (row.kind === "deposit" ? 1 : -1) * (row.cents ?? 0), 0);
}

export interface Ticket {
  day: string;
  chain?: Retailer;
  // Only directory identifiers and canonical formats, never the printed address.
  branchId?: string;
  branchUnclear?: boolean;
  // A partial address can suggest a directory entry, never select it.
  // null means the printed details rule out a safe favourite suggestion.
  branchHint?: string | null;
  formatHint?: string;
  lines: TicketLine[];
  adjustments?: ReceiptAdjustment[];
  total?: number;
  hasDiscount: boolean;
  truncated: boolean;
}

export const maxReceiptBase64 = 3_900_000;
