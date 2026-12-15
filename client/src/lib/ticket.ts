import { brusselsDate } from "@shared/product";
import { chainName } from "@shared/retailers";
import { parsePriceCents } from "./euro";

import type { TicketLine } from "@shared/receipt";
export type { TicketLine, Ticket } from "@shared/receipt";
export type TicketRow = { text: string; confidence?: number };
type Pack = { name: string; quantity: number; cents: number };

function saleDate(text: string) {
  const local = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|\d{2})\b/.exec(text);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  const day = iso?.[0] ?? (local && [local[3].padStart(4, "20"), local[2].padStart(2, "0"), local[1].padStart(2, "0")].join("-"));
  return day && day <= brusselsDate() && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day) ? day : "";
}

const tender = /\b(?:visa|cash|pin(?:nen)?|debit|wero|v ?pay|(?:apple|google) ?pay)\b|(?:^|\s)(?:bank|krediet|debet)?kaart\b|bancontact|maestro|master ?card|payconiq|contant|contactloos|ch[eè]que|cadeaubon|sodexo|pluxee|edenred|monizze|esp[eè]ces/i;
const deposit = /statiegeld|leeggoed|waarborg|deposit|vidange|consigne/i;
const change = /terug|wisselgeld|\brendu\b|afronding|arrondi/i;
const vat = /\b(?:[b8]tw|tva)/i;
const saving = /korting|remise|r[eé]duc|ristourne|bespaar|voordeel(?! ?(?:pak|verpakking|zak|bundel|doos|fles))/i;
const promo = /\bpromo|\b(?:actie|gratis)\b|\b\d ?\+ ?\d\b|[-−–] ?\d{1,2} ?%/i;
// Match whole words where a product could contain them, such as CASHEW, EXTRA or COLGATE TOTAL.
const payment = /totaa[l1i]|(?:^|sub\W?|sous\W?|tussen|eind|grand )total\b|betaa|betaling|te betalen|\bpayer\b|saldo|spaargeld|kassaticket|klantnr|kaartnr|(?:klanten?|bonus|spaar) ?kaart|tegoed|transactie|terminal|montant|paiement|coupon|\b(?:bedrag|xtra|eur|tax|tel|gsm|iban|kassa)\b/i;
const contact = /@|https?:|www\.|\b\d{1,2}[./-]\d{1,2}[./-](?:20)?\d{2}\b|\b20\d{2}-\d{2}-\d{2}\b/i;
const multiple = /(?:\d+\s*[x×*]\s*|\d+[,.]\d{2,3}\s*(?:kg|g)\b|\/\s*kg|\b\d+\s*stuks?\b)/i;
const amount = /^(.{2,105}?)\s+(?:€|EUR)?\s*(\d{1,4})\s*([.,])\s*(\d{2})\s*(?:€|EUR)?\s*(?:[A-F])?$/iu;
const loneAmount = /^(?:€|EUR)?\s*\d{1,4}\s*[.,]\s*\d{2}\s*(?:€|EUR)?$/i;
const negative = /(?:^|\D)[-−–]\s*(?:€|EUR)?\s*\d{1,4}\s*[.,]\s*\d{2}(?![\d.,]|\s?(?:[cm]?l|k?g)\b)|\d\s?[.,]\s?\d{2}\s*(?:€|EUR)?\s*[-−–]\s*[A-F]?$/i;
// An amount or count that stayed in the name, possibly misread as "2,4S x 6".
const leftover = /(?:\d|(?:^|\s)[lI|]) ?[.,] ?(?:\d\S|\S\d)\b|(?:^|\s)[x×*](?:\s|$)/i;
const check = "Controleer de prijs per stuk";

const toCents = (text: string) => parsePriceCents(text.replace(/\s/g, "")) ?? undefined;
// OCR often reads the O in T0TAAL or K0RTING as a zero.
const keywords = (text: string) => text.replace(/(\p{L})0(?=\p{L})/gu, "$1O");

function isTotal(text: string) {
  const label = text.replace(/^[^\p{L}]+/u, "");
  return /^(?:(?:algemeen|eind|net(?:to)?|bedrag|montant)[\s-]*)?(?:totaa[l1i](?:bedrag)?|total|te betalen|[aà] payer)(?!\p{L})/iu.test(label) &&
    !/%|\b(?:excl|hors|htva|punten|points)/i.test(label) && !tender.test(label) && !deposit.test(label) &&
    (!vat.test(label) || /incl|ttc|tvac|comprise/i.test(label)) &&
    (!saving.test(label) || /\bna korting|apr[eè]s (?:remise|r[eé]duc)/i.test(label));
}

// Ignore a currency beside a number. Elsewhere it marks a payment row.
function excluded(label: string) {
  const key = keywords(label).replace(/\d ?EUR\b|\bEUR ?[\d/]/gi, " ");
  return [tender, deposit, change, vat, saving, payment, contact].some(pattern => pattern.test(key));
}

// A size in the product name says nothing about how many packages were bought.
const withoutSizes = (name: string) => name.replace(
  /\d+[x×*](?:\d+(?:[.,]\d+)? ?[cm]?l|\d+ ?(?:gr?|kg))\b|\d+(?:[.,]\d+)? ?[cm]?l\b(?! ?[.,] ?\d)/gi,
  (size, at: number) => at ? "" : size);

// Without its unit, 6 x 0,33 may just as well be the contents of one pack.
const contents = (quantity: number, cents: number) => quantity > 3 &&
  [20, 25, 30, 33, 35, 40, 50, 70, 75, 100, 125, 150, 200].includes(cents);

// "2 x 1,09" or "1,09 x 2", printed beside the name or on a row of its own.
function multiplied(text: string): Pack | undefined {
  const direct = /(?:^|\s)([1-9]\d?)(?: ?st(?:uks?|k)?\.?)? ?[x×*] ?(?:€|EUR)? ?(\d{1,4} ?[.,] ?\d{2})(?!\d|\s*(?:€|EUR)?\s*\/?\s*(?:kg|gr?|[cm]?l)\b)(?: ?(?:€|EUR\b))?(?: ?\/ ?st\w*\.?)?/i.exec(text);
  const match = direct ?? /(?:^|\s)(?:€ ?)?(\d{1,4} ?[.,] ?\d{2}) ?(?:€|EUR)? ?[x×*] ?([1-9]\d?)(?=\s|$)(?! (?:kg|gr?|[cm]?l)\b)/i.exec(text);
  if (!match) return;
  const quantity = Number(direct ? match[1] : match[2]);
  const cents = toCents(direct ? match[2] : match[1]);
  if (!cents || contents(quantity, cents)) return;
  const name = (text.slice(0, match.index) + " " + text.slice(match.index + match[0].length))
    .replace(/\s+/g, " ").replace(/^[\s€:;,*–-]+|[\s€:;,*–-]+$/g, "");
  return { name, quantity, cents };
}

// Count, unit price and row total may be separate columns. Only accept them when they multiply.
function columns(label: string, total: number): Pack | undefined {
  const row = /^(.+?) (?:€ ?)?(\d{1,4} ?[.,] ?\d{2})$/.exec(label);
  const cents = row && toCents(row[2]);
  if (!row || !cents) return;
  const before = /^([1-9]\d?) (\p{L}.*)$/u.exec(row[1]);
  const after = /^(.*\p{L}.*) ([1-9]\d?)$/u.exec(row[1]);
  return [before && { name: before[2], quantity: Number(before[1]), cents },
    after && { name: after[1], quantity: Number(after[2]), cents }]
    .find(pack => pack && pack.quantity * cents === total && !contents(pack.quantity, cents)) ?? undefined;
}

function weightCents(text: string) {
  const weight = /(\d{1,3})[.,](\d{3})(?!\d)/.exec(text);
  const price = /\d{1,4}[.,]\d{2}(?!\d)/.exec(text);
  const cents = price && toCents(price[0]);
  return weight && cents ? Math.round(Number(weight[1] + weight[2]) * cents / 1000) : undefined;
}

const named = (text: string) =>
  /\p{L}{2}/u.test(text.replace(/\b(?:kg|gr?|st(?:uks?|k)?|eur|per|prijs|gewicht|netto|aantal|x)\b/gi, " "));

// Only suggestions leave the recognizer. Never treat a total, weight or saving as a unit price.
// A row total is only split when the printed count and unit price multiply to exactly that amount.
export function parseTicket(rows: TicketRow[]) {
  const texts = rows.map(row => row.text.trim().replace(/\s+/g, " "));
  const lines: TicketLine[] = [];
  const header = texts.slice(0, 10).map(text => text.replace(/^[^\p{L}]+/u, ""));
  const chain = header.filter(text => !amount.test(text)).map(chainName).find(Boolean);
  let total: number | undefined;
  let hasDiscount = false;
  let truncated = false;
  let closed = false; // The products end at the first total.
  let taxed = false;
  let paid: number | undefined;
  let recent: TicketLine | undefined; // A count or discount on the next row may belong to this product.
  let above = ""; // A product name without a price, directly above.
  let aside: number | undefined; // A count may also belong to the deposit directly above.
  let due: Pack | typeof check | undefined; // A count that belongs to the next product.

  for (let i = 0; i < rows.length; i++) {
    const previous = recent, heading = above, pending = due, skipped = aside;
    recent = undefined;
    above = "";
    due = undefined;
    aside = undefined;
    // A large printed total can end up with its label and amount on separate rows.
    const split = lines.length > 0 && loneAmount.test(texts[i]) && !/\d/.test(keywords(texts[i - 1])) && isTotal(keywords(texts[i - 1]));
    const text = split ? texts[i - 1] + " " + texts[i] : texts[i];
    const match = amount.exec(text);
    const cents = match ? toCents(match[2] + "." + match[4]) : undefined;
    const label = match?.[1].trim() ?? text;
    const key = keywords(label);
    const printed = /\d{1,4}\s*[.,]\s*\d{2}(?!\d)/.exec(text)?.[0];
    const started = lines.length > 0 && !closed;

    const reduced = ((saving.test(key) || promo.test(key)) &&
        ((!!printed && /[1-9]/.test(printed)) || (started && (!printed || /\bgratis\b/i.test(key))))) ||
      (lines.length > 0 && !(closed && paid !== undefined) && negative.test(text) &&
        ![tender, deposit, change].some(pattern => pattern.test(key)));
    if (reduced) hasDiscount = true;

    if (cents && isTotal(key)) {
      // A VAT summary has several amounts on its total row.
      if ((label.match(/\d{1,4}[.,]\d{2}(?!\d)/g) ?? []).some(other => toCents(other) !== cents)) continue;
      // Vouchers and cards pay for the purchase. What remains afterwards is not its total.
      if (!closed) total = paid === undefined || paid === cents ? cents : undefined;
      else if (total && paid === undefined && (!taxed || /betalen|payer/i.test(key))) total = cents;
      closed = true;
      continue;
    }
    if (reduced && (!cents || saving.test(key) || /[-−–]\s*(?:€|EUR)?$/i.test(label))) {
      // Keep the printed price. Whether this saving covers the product above is for the shopper to decide.
      if (previous && !/tota/i.test(key)) {
        previous.discounted = true;
        previous.warning ??= "Mogelijke korting";
        recent = previous;
      }
      continue;
    }
    if (tender.test(key)) {
      if (closed || printed) paid = (paid ?? 0) + (cents ?? toCents(printed ?? "") ?? 0);
      continue;
    }
    if (closed) {
      taxed ||= vat.test(key);
      continue;
    }
    if (cents === 0) continue;
    if (excluded(label)) {
      aside = cents;
      continue;
    }

    const following = amount.exec(texts[i + 1] ?? "");
    const nextCents = following && named(following[1]) && !excluded(following[1]) && !multiplied(following[1])
      ? toCents(following[2] + "." + following[4]) : undefined;

    const bareRow = withoutSizes(" " + text);
    const inner = cents ? multiplied(label) ?? columns(label, cents) : undefined;
    const pack = inner ?? multiplied(text);
    const expected = pack ? pack.quantity * pack.cents : weightCents(text);
    const fits = (value?: number) => value !== undefined && expected !== undefined &&
      Math.abs(expected - value) <= (pack ? 0 : 1);
    let name = label;
    let price = cents;
    let quantity: number | undefined;
    let unsure = false;
    let borrowed = false;

    if ((pack || multiple.test(bareRow)) && !named(pack ? pack.name : label)) {
      const own = inner || fits(cents) ||
        (/\d\s*(?:[x×*]\s*\d|stuks?\b)|\d[.,]\d{2,3}\s*(?:kg|g)\b/i.test(label) && !/[x×*à]\s*(?:€|EUR)?$/i.test(label)) ? cents : undefined;
      if (own && heading) {
        name = heading;
        borrowed = true;
        if (pack && fits(own)) ({ cents: price, quantity } = pack);
        else unsure = true;
      } else {
        const before = fits(skipped) || (!!previous && !previous.quantity && fits(previous.cents));
        const after = fits(nextCents);
        if (!own || before || after) {
          recent = previous;
          if (before !== after) {
            if (after) due = pack ?? check;
            else if (previous && pack) Object.assign(previous, { cents: pack.cents, quantity: pack.quantity });
            else if (previous) previous.warning ??= check;
          } else if (pack?.quantity !== 1) {
            // It fits neither neighbour, or both. Have the shopper check the two of them.
            if (previous) previous.warning ??= check;
            due = check;
          }
          continue;
        }
      }
    } else if (pack && (!inner || fits(cents))) {
      ({ name, cents: price, quantity } = pack);
      unsure = !inner && quantity > 1;
    }

    if (!/\p{L}{2}/u.test(name)) {
      // An unreadable count such as "Z x 1,O9" must not let a row total pass as the unit price.
      const count = /[\p{L}\d]\s*[x×*]\s*[\p{L}\d]/iu.test(bareRow);
      const unit = price ?? toCents(printed ?? "");
      const shared = (value?: number) => !!value && (count || (!!unit && value > unit && value % unit === 0));
      if (previous && !previous.quantity && shared(previous.cents)) previous.warning ??= check;
      if (shared(nextCents)) due = check;
      recent = previous;
      continue;
    }
    if (!price) {
      if (multiple.test(bareRow)) due = check;
      if (/\p{L}{3}/u.test(text) && !chainName(text)) above = text;
      continue;
    }
    if (/[-−–]\s*$/.test(name)) continue;
    if (pending === check) unsure = true;
    else if (pending) {
      if (!quantity && pending.quantity * pending.cents === price) ({ cents: price, quantity } = pending);
      else unsure = true;
    }
    if (lines.length === 100) { truncated = true; continue; }

    const bare = withoutSizes(name);
    const confidence = Math.min(rows[i].confidence ?? 100, borrowed ? rows[i - 1].confidence ?? 100 : 100);
    const warning = unsure || multiple.test(bare) || leftover.test(bare) || (!quantity && /^[2-9]\s+\p{L}/u.test(name)) ? check :
      // 0%, 3,6% and 100% describe the contents, not a saving.
      promo.test(name) || /%/.test(name.replace(/\b(?:100|[0-4](?:[.,]\d+)?)%/g, "")) ? "Mogelijke korting" :
      // The first name may be a header row instead.
      confidence < 70 || (borrowed && !lines.length) || /[^\p{L}\d\s.,'’%&()+:/-]/u.test(name) ? "Moeilijk leesbaar" : "";
    recent = { name: name.slice(0, 100), cents: price, ...(quantity && { quantity }),
      ...(reduced && { discounted: true }), ...(warning && { warning }) };
    lines.push(recent);
  }
  const day = saleDate(rows.map(row => row.text).join("\n").slice(0, 20000));
  return { day, chain, lines, total, hasDiscount, truncated };
}

export function ticketLines(text: string) {
  const { day, lines } = parseTicket(text.slice(0, 20000).split(/\r?\n/).map(text => ({ text })));
  return { day, lines };
}
