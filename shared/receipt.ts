import type { Retailer } from "./retailers.js";

export type TicketLine = {
  name: string;
  cents: number;
  warning?: string;
  quantity?: number;
  discounted?: boolean;
};

export interface Ticket {
  day: string;
  chain?: Retailer;
  lines: TicketLine[];
  total?: number;
  hasDiscount: boolean;
  truncated: boolean;
  conflictingReads?: boolean;
}

export const maxReceiptBase64 = 3_900_000;
