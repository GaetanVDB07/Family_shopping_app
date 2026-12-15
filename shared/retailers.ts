export const retailers = [
  "Albert Heijn", "ALDI", "Bio-Planet", "Carrefour", "Colruyt", "Delhaize",
  "Intermarché", "Jumbo", "Lidl", "Okay", "SPAR",
] as const;
export type Retailer = typeof retailers[number];

export function favoriteStores(value: unknown): Retailer[] {
  return Array.isArray(value) ? retailers.filter(store => value.includes(store)) : [];
}

// Never display free-form branch names or addresses from public datasets.
const aliases: [RegExp, Retailer][] = [
  [/^(?:albert heijn|ah)\b/, "Albert Heijn"],
  [/^aldi\b/, "ALDI"],
  [/^bio ?planet\b/, "Bio-Planet"],
  [/^(?:(?:express|market) )?carrefour\b/, "Carrefour"],
  [/^colruyt\b/, "Colruyt"],
  [/^(?:(?:ad|proxy|shop & go|shop n go) )?delhaize\b/, "Delhaize"],
  [/^intermarche\b/, "Intermarché"],
  [/^jumbo\b/, "Jumbo"],
  [/^lidl\b/, "Lidl"],
  [/^okay\b/, "Okay"],
  [/^(?:euro ?)?spar\b/, "SPAR"],
];

export function chainName(value?: string | null): Retailer | undefined {
  const name = value?.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[-_\s]+/g, " ").trim();
  return name ? aliases.find(([pattern]) => pattern.test(name))?.[1] : undefined;
}
