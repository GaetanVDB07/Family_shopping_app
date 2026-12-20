import type { Retailer } from "./retailers.js";

export type TicketLine = {
  name: string;
  cents: number;
  warning?: string;
  quantity?: number;
  discounted?: boolean;
  rechecked?: boolean;
};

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
  total?: number;
  hasDiscount: boolean;
  truncated: boolean;
}

export const maxReceiptBase64 = 3_900_000;
