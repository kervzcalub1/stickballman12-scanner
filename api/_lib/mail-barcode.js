// The barcode a store attaches to its receipt email, read on our server
// (docs/context/order-email-finder.md → "The barcode in the email").
//
// Nike's store receipt arrives with the paper receipt's barcode as an attachment (BarCode.jpg).
// Reading it tells us what a scan of the paper receipt will say, without anybody scanning one.
// JPEG only for now (jpeg-js, pure JS): that is what Nike sends.
import jpeg from 'jpeg-js';
import ZX from '@zxing/library';

const { MultiFormatReader, RGBLuminanceSource, HybridBinarizer, GlobalHistogramBinarizer, BinaryBitmap, DecodeHintType, BarcodeFormat } = ZX;

const MAX_IMAGE_BYTES = 1024 * 1024;   // a barcode image is a few KB; anything large is a photo
const MAX_PIXELS = 4_000_000;
const MAX_IMAGES = 6;                  // per email
const FORMATS = ['CODE_128', 'CODE_39', 'CODE_93', 'ITF', 'CODABAR', 'UPC_A', 'UPC_E', 'EAN_13', 'EAN_8', 'QR_CODE', 'PDF_417', 'DATA_MATRIX'];
const isJpeg = (a) => /^image\/(jpeg|jpg|pjpeg)$/i.test(a?.type || '') || /\.jpe?g$/i.test(a?.name || '');

function hints() {
  const h = new Map();
  h.set(DecodeHintType.POSSIBLE_FORMATS, FORMATS.map((f) => BarcodeFormat[f]));
  h.set(DecodeHintType.TRY_HARDER, true);
  return h;
}

// Grey pixels, optionally enlarged (a thin-barred image reads better at 2×).
function grey({ data, width, height }, scale = 1) {
  const w = width * scale;
  const h = height * scale;
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.floor(y / scale) * width;
    for (let x = 0; x < w; x++) {
      const i = (sy + Math.floor(x / scale)) * 4;
      out[y * w + x] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    }
  }
  return { lum: out, w, h };
}

/** One JPEG (a Buffer) → { text, format } or null when no barcode is read in it. Never throws. */
export function readBarcodeJpeg(buf) {
  let img;
  try { img = jpeg.decode(buf, { useTArray: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 64 }); }
  catch { return null; }
  if (!img?.width || !img?.height || img.width * img.height > MAX_PIXELS) return null;
  for (const scale of [1, 2]) {
    if (img.width * img.height * scale * scale > MAX_PIXELS) break;
    const { lum, w, h } = grey(img, scale);
    for (const Binarizer of [HybridBinarizer, GlobalHistogramBinarizer]) {
      try {
        const r = new MultiFormatReader().decode(new BinaryBitmap(new Binarizer(new RGBLuminanceSource(lum, w, h))), hints());
        const text = String(r.getText() || '').trim();
        if (text) return { text: text.slice(0, 200), format: BarcodeFormat[r.getBarcodeFormat()] || '' };
      } catch { /* not found this way: try the next */ }
    }
  }
  return null;
}

/**
 * An email's attachments ([{ name, type, size, content }]) → what the page shows:
 * { attachments: [{ name, type, size }], barcodes: [{ name, text, format }] }.
 */
export function describeAttachments(list) {
  const all = (Array.isArray(list) ? list : []).slice(0, 30);
  const barcodes = [];
  let tried = 0;
  for (const a of all) {
    if (!isJpeg(a) || !a.content || a.size > MAX_IMAGE_BYTES || tried >= MAX_IMAGES) continue;
    tried += 1;
    const hit = readBarcodeJpeg(a.content);
    if (hit) barcodes.push({ name: a.name, ...hit });
  }
  return { attachments: all.map((a) => ({ name: a.name, type: a.type, size: a.size })), barcodes };
}
