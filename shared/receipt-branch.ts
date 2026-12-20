import type { Retailer } from "./retailers.js";
import type { DirectoryStore } from "./store-directory.js";
import type { Ticket } from "./receipt.js";

type PrintedBranch = {
  format: string | null;
  postcode: string | null;
  city: string | null;
  street: string | null;
};

function normalize(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    // Whitespace before a suffix is cosmetic, but "12 3" must never become "123".
    .replace(/(\d)[.'’\s,]+(?=\d)/g, "$1:")
    .replace(/[.'’\s,]/g, "");
}

function storeFormat(chain: Retailer, printed: string) {
  const value = normalize(printed);
  if (chain === "Delhaize") {
    if (value === "proxy") return "proxydelhaize";
    if (value === "ad") return "addelhaize";
    if (/^shop(&|and|et)go(delhaize)?$/.test(value)) return "shop&go";
  }
  if (chain === "SPAR" && value === "sparcolruytgroup") return "spar";
  return value;
}

// Use the full directory. A chain label supplies no evidence of a particular
// format, so it must not break ties between shops at the same address.
export function matchReceiptBranch(chain: Retailer, printed: PrintedBranch, stores: readonly DirectoryStore[]):
  Pick<Ticket, "branchId" | "branchHint" | "branchUnclear" | "formatHint"> {
  const postcode = printed.postcode?.trim().replace(/^B(?:E)?[ -]*/i, "");
  const street = printed.street && normalize(printed.street.replace(/\s+n(?:r\.?|°|º)\s*(?=\d)/i, " "));
  const city = printed.city && normalize(printed.city);
  const format = printed.format && storeFormat(chain, printed.format);
  const specific = format && format !== normalize(chain);
  if (!postcode && !street && !city && !specific) return { branchUnclear: true };
  const matches = stores.filter(store => store.chain === chain &&
    (!postcode || store.postcode === postcode) && (!street || normalize(store.street) === street) &&
    (!city || city === normalize(store.city)) && (!specific || format === normalize(store.format)));
  const only = matches.length === 1 ? matches[0] : undefined;
  if (!postcode && !street && !city && specific && matches.length) {
    return { branchUnclear: true, formatHint: matches[0].format };
  }
  if (only && postcode && /^[1-9]\d{3}$/.test(postcode) && street && /\d/.test(street) && /\p{L}/u.test(street)) {
    return { branchId: only.id };
  }
  return { branchUnclear: true, branchHint: only?.id ?? null };
}

export function receiptBranchId(chain: Retailer, printed: PrintedBranch, stores: readonly DirectoryStore[]) {
  return matchReceiptBranch(chain, printed, stores).branchId;
}
