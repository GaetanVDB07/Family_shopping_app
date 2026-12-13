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
    const amounts = row.filter(w => /\d[.,]\d/.test(w.text));
    return {
      text: row.map(w => w.text).join(" "),
      confidence: Math.min(row.reduce((n, w) => n + w.confidence, 0) / row.length,
        ...amounts.map(w => w.confidence)),
    };
  });
}

function score(ticket: Ticket) {
  const sum = ticket.lines.reduce((n, l) => n + l.cents, 0);
  return ticket.lines.reduce((n, l) => n + (l.warning ? 1 : 3), 0) +
    Number(!!ticket.day) + Number(!!ticket.chain) + (sum === ticket.total ? 8 : 0);
}

export async function readTicket(file: File, turn: number, signal: AbortSignal, status: (text: string) => void) {
  let worker: Worker | undefined;
  const stop = () => { void worker?.terminate(); worker = undefined; };
  signal.addEventListener("abort", stop, { once: true });
  try {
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
    const recognise = async (original: boolean, flip: boolean) => {
      signal.throwIfAborted();
      const image = prepare(original, flip);
      try {
        const { data } = await worker!.recognize(image, {}, { blocks: true, text: true });
        return parseTicket(rows(data));
      } finally {
        image.width = image.height = 1;
      }
    };
    status("Producten en prijzen lezen…");
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    let best = await recognise(false, false);
    const sum = best.lines.reduce((n, line) => n + line.cents, 0);
    if (!best.lines.length || best.lines.some(l => l.warning) || (best.total && sum !== best.total) || !best.day) {
      status("Nogmaals lezen met een andere belichting…");
      const alternate = await recognise(true, false);
      if (score(alternate) > score(best)) best = alternate;
    }
    if (!best.lines.length && !best.day) {
      status("De andere leesrichting proberen…");
      best = await recognise(false, true);
    }
    return best;
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}
