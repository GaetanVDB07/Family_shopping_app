import { brusselsDate } from "@shared/product";
import { parsePriceCents } from "./euro";

// Candidates only. A receipt can contain totals, deposits, weights and discounts.
export function ticketLines(text: string) {
  const lines: { name: string; cents: number }[] = [];
  for (const line of text.slice(0, 20000).split(/\r?\n/)) {
    const match = /^(.{2,100}?)\s+€?\s*(\d{1,4}[,.]\d{2})\s*(?:€|[A-F])?$/iu.exec(line.trim());
    if (!match || !/\p{L}/u.test(match[1]) || /(?:totaal|total|betaa|bancontact|kaart|visa|cash|btw|tva|terug|wisselgeld|korting|reductie|saldo|statiegeld|leeggoed|^\d+\s*[x×]\s|-$)/i.test(match[1])) continue;
    const cents = parsePriceCents(match[2]);
    if (cents) lines.push({ name: match[1].trim(), cents });
  }
  const parts = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/.exec(text);
  const day = parts && [parts[3], parts[2].padStart(2, "0"), parts[1].padStart(2, "0")].join("-");
  const valid = day && day <= brusselsDate() && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().startsWith(day);
  return { day: valid ? day : "", lines: lines.slice(0, 100) };
}

export async function readTicket(file: File) {
  if (file.size > 12 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Invalid photo");
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const { createWorker, OEM } = await import("tesseract.js");
  const base = location.origin + "/ocr";
  const worker = await createWorker("nld", OEM.LSTM_ONLY, {
    workerPath: base + "/worker.min.js", workerBlobURL: false,
    corePath: base + "/tesseract-core-lstm.wasm.js", langPath: base,
    errorHandler: () => { /* The caller handles recognition failures. */ },
  });
  try {
    return ticketLines((await worker.recognize(canvas)).data.text);
  } finally {
    await worker.terminate();
  }
}
