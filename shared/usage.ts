// Only these action names may cross the wire. No event properties or identifiers.
export const usageEvents = [
  "app_open", "item_added", "item_checked", "shopping_mode", "prices_open", "budget_open", "tips_open",
  "receipt_photo", "scan_read", "scan_empty", "scan_error", "receipt_auto", "receipt_reviewed",
  "receipt_manual", "receipt_duplicate", "receipt_save_error",
  "barcode_open", "barcode_found", "barcode_unknown", "barcode_error", "barcode_added",
  "install_accepted", "install_dismissed", "install_help",
] as const;
export type UsageEvent = typeof usageEvents[number];
export const usageBatchLimit = 20;
export type UsageRow = { event: UsageEvent; daysAgo: number; count: number };
export type UsageReport = { rows: UsageRow[] } | null;
