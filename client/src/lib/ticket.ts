import { brusselsDate } from "@shared/product";
import { chainName } from "@shared/retailers";
import { parsePriceCents } from "./euro";

export type TicketLine = { name: string; cents: number; warning?: string };
export type TicketRow = { text: string; confidence?: number };

function saleDate(text: string) {
  const local = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|\d{2})\b/.exec(text);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  const day = iso?.[0] ?? (local && [local[3].padStart(4, "20"), local[2].padStart(2, "0"), local[1].padStart(2, "0")].join("-"));
  return day && day <= brusselsDate() && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day) ? day : "";
}

const payment = /(?:totaal|total|betaa|bancontact|kaart|visa|maestro|mastercard|payconiq|cash|btw|tva|terug|wisselgeld|korting|reductie|remise|saldo|statiegeld|leeggoed|spaargeld|bespaar|voordeel|afronding|waarborg|kassaticket|klantnr|cadeaubon|maaltijdcheque|tegoed|contactloos|transactie|terminal|contant|betaling|montant|espèces|rendu|paiement|coupon|deposit|xtra|\b(?:eur|pin|tax|kaartnr|gsm|tel|iban|kassa)\b)/i;
const multiple = /(?:\d+\s*[x×*]\s*|\d+[,.]\d{2,3}\s*(?:kg|g)\b|\/\s*kg|\b\d+\s*stuks?\b)/i;
const amount = /^(.{2,105}?)\s+(?:€|EUR)?\s*(\d{1,4})\s*([.,])\s*(\d{2})\s*(?:€|EUR)?\s*(?:[A-F])?$/iu;

// Only suggestions leave the recognizer. Never treat a total, weight or saving as a unit price.
export function parseTicket(rows: TicketRow[]) {
  const lines: TicketLine[] = [];
  const header = rows.slice(0, 10).map(row => row.text.trim().replace(/^[^\p{L}]+/u, ""));
  const chain = header.filter(text => !amount.test(text)).map(chainName).find(Boolean);
  let total: number | undefined;
  let hasDiscount = false;
  let quantityLine = false;
  let truncated = false;
  for (const row of rows) {
    const text = row.text.trim().replace(/\s+/g, " ");
    if (/(?:korting|remise|reductie|promo|voordeel|[-−]\s*\d+[.,]\d\d)/i.test(text)) hasDiscount = true;
    const match = amount.exec(text);
    if (!match) {
      quantityLine = multiple.test(text);
      continue;
    }
    const cents = parsePriceCents(match[2] + "." + match[4]);
    const name = match[1].trim();
    if (!cents) continue;
    if (/^(?:totaal|total|te betalen|à payer)\b/i.test(name)) total = cents;
    if (total || payment.test(name) || !/\p{L}{2}/u.test(name) || /[-−]\s*$|@|https?:/i.test(name)) {
      quantityLine = false;
      continue;
    }
    const warning = quantityLine || multiple.test(name) || /\d+[.,]\d{2}\b|^[2-9]\s+\p{L}/u.test(name) ? "Controleer de prijs per stuk" :
      /\b(?:promo|actie|gratis)\b|%/i.test(name) ? "Mogelijke korting" :
      (row.confidence ?? 100) < 70 || /[^\p{L}\d\s.,'’%&()+:/-]/u.test(name) ? "Moeilijk leesbaar" : "";
    quantityLine = false;
    if (lines.length === 100) { truncated = true; break; }
    lines.push({ name: name.slice(0, 100), cents, ...(warning && { warning }) });
  }
  const day = saleDate(rows.map(row => row.text).join("\n").slice(0, 20000));
  return { day, chain, lines, total, hasDiscount, truncated };
}

export function ticketLines(text: string) {
  const { day, lines } = parseTicket(text.slice(0, 20000).split(/\r?\n/).map(text => ({ text })));
  return { day, lines };
}

export type Ticket = ReturnType<typeof parseTicket>;
