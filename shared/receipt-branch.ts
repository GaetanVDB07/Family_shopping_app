import type { Retailer } from "./retailers.js";
import type { DirectoryStore } from "./store-directory.js";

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

// A chain, logo or municipality alone cannot distinguish nearby branches.
// Check the complete directory, including shops outside the family's favourites.
export function receiptBranchId(chain: Retailer, printed: PrintedBranch, stores: readonly DirectoryStore[]) {
  const postcode = printed.postcode?.trim();
  const street = printed.street && normalize(printed.street);
  if (!postcode || !/^[1-9]\d{3}$/.test(postcode) || !street || !/\d/.test(street) || !/\p{L}/u.test(street)) return;
  const city = printed.city === null ? null : normalize(printed.city);
  const format = printed.format === null ? null : normalize(printed.format);
  const matches = stores.filter(store => store.chain === chain && store.postcode === postcode &&
    normalize(store.street) === street && (city === null || city === normalize(store.city)) &&
    (format === null || format === normalize(store.format)));
  return matches.length === 1 ? matches[0].id : undefined;
}
