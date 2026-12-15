import { expect, it, vi } from "vitest";
import { readTicket } from "@/lib/ticket-reader";
import { createWorker, type Worker } from "tesseract.js";
import { ticketImage } from "@/lib/ticket-image";

vi.mock("tesseract.js", () => ({ createWorker: vi.fn(), OEM: {}, PSM: {} }));
vi.mock("@/lib/ticket-image", () => ({ ticketImage: vi.fn() }));

it("releases a busy OCR worker and canvas when the photo is closed or times out", async () => {
  const controller = new AbortController();
  const canvas = document.createElement("canvas");
  const terminate = vi.fn();
  vi.mocked(ticketImage).mockResolvedValue(() => canvas);
  vi.mocked(createWorker).mockResolvedValue({
    terminate, setParameters: vi.fn(),
    recognize: () => { controller.abort(); return new Promise(() => {}); },
  } as unknown as Worker);
  const pending = readTicket(new File([], "receipt.jpg"), 0, controller.signal, vi.fn());
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(terminate).toHaveBeenCalledOnce();
  expect(canvas.width).toBe(1);
  expect(canvas.height).toBe(1);
});
