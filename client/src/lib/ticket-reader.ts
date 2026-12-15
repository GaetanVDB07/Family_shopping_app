import type { Page, Word, Worker } from "tesseract.js";
import { ticketImage } from "./ticket-image";
import { parseTicket, type Ticket, type TicketRow } from "./ticket";

// OCR may treat the names and the prices as two columns. Reassemble words
// at the same height before parsing, keeping low-confidence amounts flagged.
function rows(page: Page): TicketRow[] {
  const words = page.blocks?.flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(line => line.words)));
  if (!words?.length) return page.text.split("\n").map(text => ({ text, confidence: page.confidence }));
  const center = (word: Word) => (word.bbox.y0 + word.bbox.y1) / 2;
  const height = (word: Word) => word.bbox.y1 - word.bbox.y0;
  const grouped: Word[][] = [];
  for (const word of words.sort((a, b) => center(a) - center(b))) {
    const row = grouped.at(-1);
    if (row && center(word) - center(row[0]) < Math.max(height(row[0]), height(word)) * 0.6) row.push(word);
    else grouped.push([word]);
  }
  return grouped.map(row => {
    row.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    // The decimal separator and cents are sometimes separate words.
    const amounts = row.filter((w, index) => /\d[.,]\d/.test(w.text) ||
      (index >= row.length - 4 && /\d/.test(w.text)));
    return {
      text: row.map(w => w.text).join(" "),
      confidence: Math.min(row.reduce((n, w) => n + w.confidence, 0) / row.length,
        ...amounts.map(w => w.confidence)),
    };
  });
}

export function parseOcrRows(input: TicketRow[]): Ticket {
  // The card reader can print its own "Totaal" below the grocery receipt.
  // A split payment is only part of the purchase. Never use the slip as a
  // fallback when a faint or missing checkout total couldn't be read.
  const slip = input.findIndex(row =>
    /^\s*(?:klantticket\b|ticket client\b|(?:poi|terminal|merchant|kaartserienummer|autorisatiecode)\s*[:#])/i.test(row.text));
  const receipt = slip > 0 && input.slice(0, slip).some(row => /\d[.,]\d{2}\b/.test(row.text))
    ? input.slice(0, slip) : input;
  return parseTicket(receipt);
}

function balanced(ticket: Ticket) {
  return !ticket.truncated && ticket.lines.length > 0 &&
    ticket.lines.reduce((sum, line) => sum + line.cents * (line.quantity ?? 1), 0) === ticket.total;
}

export function needsSecondRead(ticket: Ticket) {
  return !balanced(ticket) || !ticket.day || !ticket.chain || ticket.lines.some(line => line.warning);
}

export function betterRead(first: Ticket, next: Ticket): Ticket {
  // A longer list with phantom products must never beat a reconciled total.
  const score = (ticket: Ticket) => ticket.lines.reduce((n, line) => n + (line.warning ? 1 : 3), 0) +
    Number(!!ticket.day) + Number(!!ticket.chain) + Number(!!ticket.total);
  const rank = (ticket: Ticket) => !ticket.lines.length ? 0 : !balanced(ticket) ? 1 :
    needsSecondRead(ticket) ? 2 : 3;
  const best = (rank(next) - rank(first) || score(next) - score(first)) > 0 ? next : first;
  const disagree = (first.total && next.total && first.total !== next.total) ||
    (first.chain && next.chain && first.chain !== next.chain) ||
    (first.day && next.day && first.day !== next.day);
  return {
    ...best, hasDiscount: first.hasDiscount || next.hasDiscount,
    ...((disagree || first.conflictingReads || next.conflictingReads) && { conflictingReads: true }),
  };
}

export async function readTicket(file: File, turn: number, signal: AbortSignal, status: (text: string) => void) {
  let worker: Worker | undefined;
  let cancel: () => void = () => {};
  try {
    signal.throwIfAborted();
    status("Foto rechtzetten en belichting verbeteren…");
    const prepare = await ticketImage(file, turn);
    signal.throwIfAborted();
    status("Tekstherkenning starten…");
    const { createWorker, OEM, PSM } = await import("tesseract.js");
    const base = location.origin + "/ocr";
    signal.throwIfAborted();
    worker = await createWorker("nld", OEM.LSTM_ONLY, {
      workerPath: base + "/worker.min.js", workerBlobURL: false,
      corePath: base + "/tesseract-core-lstm.wasm.js", langPath: base,
      errorHandler: () => { /* Display a local retry option on failure. */ },
    });
    signal.throwIfAborted();
    // Terminating a busy OCR worker alone leaves its pending promises unresolved.
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    });
    const recognise = async (original: boolean, flip: boolean) => {
      signal.throwIfAborted();
      const image = prepare(original, flip);
      try {
        const { data } = await Promise.race([worker!.recognize(image, {}, { blocks: true, text: true }), aborted]);
        return parseOcrRows(rows(data));
      } finally {
        image.width = image.height = 1;
      }
    };
    status("Producten en prijzen lezen…");
    await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK }), aborted]);
    let best: Ticket = await recognise(false, false);
    if (needsSecondRead(best)) {
      status("Nogmaals lezen met een andere belichting…");
      // When the block layout lost prices, let OCR locate the columns
      // independently. rows() joins them again using their vertical position.
      if (best.lines.length && !balanced(best)) {
        await Promise.race([worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT }), aborted]);
      }
      best = betterRead(best, await recognise(true, false));
    }
    if (!best.lines.length && !best.day) {
      status("De andere leesrichting proberen…");
      best = betterRead(best, await recognise(false, true));
    }
    return best;
  } finally {
    signal.removeEventListener("abort", cancel);
    void worker?.terminate();
  }
}
