function canvas(width: number, height: number) {
  const image = document.createElement("canvas");
  image.width = Math.max(1, Math.round(width));
  image.height = Math.max(1, Math.round(height));
  const context = image.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Geen beeldverwerking beschikbaar");
  context.fillStyle = "white";
  context.fillRect(0, 0, image.width, image.height);
  return context;
}

// Estimate local paper brightness with a summed-area table, so shadowed ink
// gets roughly the same contrast as ink on the bright side of the receipt.
function enhance(context: CanvasRenderingContext2D) {
  const { width: w, height: h } = context.canvas;
  const frame = context.getImageData(0, 0, w, h);
  const pixels = frame.data;
  const stride = w + 1;
  const sum = new Uint32Array(stride * (h + 1));
  for (let y = 0; y < h; y++) {
    let line = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const gray = (pixels[i] * 77 + pixels[i + 1] * 150 + pixels[i + 2] * 29) >> 8;
      pixels[i] = gray;
      line += gray;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + line;
    }
  }
  const radius = Math.max(14, Math.round(w / 40));
  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(w, x + radius + 1);
      const mean = (sum[bottom * stride + right] - sum[top * stride + right] -
        sum[bottom * stride + left] + sum[top * stride + left]) / ((bottom - top) * (right - left));
      const i = (y * w + x) * 4;
      const contrast = (mean - pixels[i] - 4) / Math.max(48, mean);
      pixels[i] = pixels[i + 1] = pixels[i + 2] = 255 - 660 * contrast;
    }
  }
  context.putImageData(frame, 0, 0);
}

// A level receipt concentrates dark pixels in a few horizontal rows.
// Search a small preview, never rotating the full image for every angle.
function correction(image: HTMLCanvasElement) {
  const scale = Math.min(1, 720 / Math.max(image.width, image.height));
  const preview = canvas(image.width * scale, image.height * scale);
  const { width, height } = preview.canvas;
  preview.drawImage(image, 0, 0, width, height);
  const pixels = preview.getImageData(0, 0, width, height).data;
  const points: number[] = [];
  for (let i = 0; i < width * height; i++) {
    if (pixels[i * 4] < 160) points.push(i % width, Math.floor(i / width));
  }
  if (points.length < 100) return 0;
  const step = 2 * Math.ceil(points.length / 36000);
  const offset = width + height;
  const counts = new Uint16Array(2 * offset + 2);
  let angle = 0;
  let best = 0;
  function score(degrees: number) {
    const radians = degrees * Math.PI / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    counts.fill(0);
    let density = 0;
    for (let i = 0; i < points.length; i += step) {
      const row = Math.round(points[i] * sin + points[i + 1] * cos) + offset;
      density += counts[row]++;
    }
    if (density > best) { best = density; angle = degrees; }
  }
  for (let d = -45; d < 135; d += 2) score(d);
  const coarse = angle;
  for (let d = coarse - 2; d <= coarse + 2; d += 0.25) score(d);
  return angle;
}

export async function ticketImage(file: File, turn: number) {
  if (file.size > 20 * 1024 * 1024 || !file.type.startsWith("image/") || file.type === "image/svg+xml") {
    throw new Error("Ongeldige foto");
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(2, 3000 / Math.max(bitmap.width, bitmap.height),
    Math.sqrt(3200000 / (bitmap.width * bitmap.height)), Math.max(1, 1250 / bitmap.width));
  const source = canvas(bitmap.width * scale, bitmap.height * scale);
  try {
    source.drawImage(bitmap, 0, 0, source.canvas.width, source.canvas.height);
  } finally { bitmap.close(); }
  const { width, height } = source.canvas;
  const enhanced = canvas(width, height);
  enhanced.drawImage(source.canvas, 0, 0);
  enhance(enhanced);
  const degrees = correction(enhanced.canvas) + turn * 180;
  const radians = degrees * Math.PI / 180;
  const c = Math.abs(Math.cos(radians)), s = Math.abs(Math.sin(radians));
  return (original = false, flip = false) => {
    const target = canvas(width * c + height * s + 32, height * c + width * s + 32);
    target.translate(target.canvas.width / 2, target.canvas.height / 2);
    target.rotate(radians + (flip ? Math.PI : 0));
    target.drawImage(original ? source.canvas : enhanced.canvas, -width / 2, -height / 2);
    return target.canvas;
  };
}
