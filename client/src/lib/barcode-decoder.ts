import { BrowserMultiFormatOneDReader } from "@zxing/browser";

// Keep the software decoder in its own lazy chunk. Browsers with a native
// detector can scan without fetching the ZXing package.
export async function decodeBarcodes(stream: MediaStream, video: HTMLVideoElement, onRead: (code: string) => void) {
  const reader = new BrowserMultiFormatOneDReader();
  return reader.decodeFromStream(stream, video, result => {
    if (result) onRead(result.getText());
  });
}
