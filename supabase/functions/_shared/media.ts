// Texted photos/files → something the vision model accepts. In memory only;
// nothing is stored. Type comes from the file's own bytes (Sendblue's CDN
// label can be generic), HEIC/HEIF is converted to JPEG, oversized images are
// scaled down, and PDFs go through as documents.

import heicDecode from "npm:heic-decode@2.0.0";
import jpeg from "npm:jpeg-js@0.4.4";
import UPNG from "npm:upng-js@2.1.0";

export type MediaDiag = {
  http_status?: number;
  content_type?: string; // as labelled by the server
  sniffed?: string; // from the bytes
  bytes?: number;
  width?: number;
  height?: number;
  converted?: string; // e.g. "heic→jpeg 1600x1200"
  sent_as?: string; // what went to the vision step
  vision?: { document: string; flights: number; stop_reason: string | null };
  error?: string;
};

export type Prepared =
  | { kind: "image"; media_type: "image/jpeg" | "image/png" | "image/gif" | "image/webp"; data: string }
  | { kind: "pdf"; data: string };

const MAX_PASS_BYTES = 3_700_000; // base64 stays under the API's 5 MB image cap
const MAX_SIDE = 1600; // long side after scaling (the model downsizes beyond ~1568 anyway)
const MAX_PDF_BYTES = 20_000_000;

/** File type from magic bytes. */
export function sniff(b: Uint8Array): string | null {
  const s = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (s(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (s(0, 4) === "GIF8") return "image/gif";
  if (s(0, 4) === "RIFF" && s(8, 4) === "WEBP") return "image/webp";
  if (s(0, 5) === "%PDF-") return "application/pdf";
  if (s(4, 4) === "ftyp") {
    const brand = s(8, 4);
    if (["heic", "heix", "hevc", "hevx", "heim", "heis"].includes(brand)) return "image/heic";
    if (["mif1", "msf1", "heif"].includes(brand)) return "image/heif";
  }
  return null;
}

function b64(buf: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** RGBA → scaled-down JPEG (box-sampled). */
function toJpeg(rgba: Uint8Array, w: number, h: number): { data: Uint8Array; w: number; h: number } {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const out = new Uint8Array(W * H * 4);
  const step = 1 / k;
  for (let y = 0; y < H; y++) {
    const y0 = Math.floor(y * step), y1 = Math.min(h, Math.max(y0 + 1, Math.floor((y + 1) * step)));
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * step), x1 = Math.min(w, Math.max(x0 + 1, Math.floor((x + 1) * step)));
      let r = 0, g = 0, bl = 0, n = 0;
      for (let yy = y0; yy < y1; yy += Math.max(1, Math.floor((y1 - y0) / 3))) {
        for (let xx = x0; xx < x1; xx += Math.max(1, Math.floor((x1 - x0) / 3))) {
          const i = (yy * w + xx) * 4;
          r += rgba[i]; g += rgba[i + 1]; bl += rgba[i + 2]; n++;
        }
      }
      const o = (y * W + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = bl / n; out[o + 3] = 255;
    }
  }
  return { data: jpeg.encode({ data: out, width: W, height: H }, 85).data, w: W, h: H };
}

/** Bytes → vision-ready input, or null if the type isn't supported. Fills diag. */
export async function prepareMedia(buf: Uint8Array, labelled: string, diag: MediaDiag): Promise<Prepared | null> {
  const type = sniff(buf) ?? labelled;
  diag.sniffed = sniff(buf) ?? "unknown";
  diag.bytes = buf.length;

  if (type === "application/pdf") {
    if (buf.length > MAX_PDF_BYTES) return (diag.error = "pdf too large", null);
    diag.sent_as = "application/pdf";
    return { kind: "pdf", data: b64(buf) };
  }

  let rgba: { data: Uint8Array; w: number; h: number } | null = null;
  if (type === "image/heic" || type === "image/heif") {
    const img = await heicDecode({ buffer: buf });
    rgba = { data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), w: img.width, h: img.height };
  } else if (type === "image/jpeg" || type === "image/png" || type === "image/gif" || type === "image/webp") {
    if (buf.length <= MAX_PASS_BYTES) {
      diag.sent_as = type;
      return { kind: "image", media_type: type, data: b64(buf) };
    }
    if (type === "image/jpeg") {
      const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 512 });
      rgba = { data: img.data, w: img.width, h: img.height };
    } else if (type === "image/png") {
      const img = UPNG.decode(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
      rgba = { data: new Uint8Array(UPNG.toRGBA8(img)[0]), w: img.width, h: img.height };
    } else {
      return (diag.error = `${type} too large`, null);
    }
  } else {
    return (diag.error = `unsupported type ${type || "unknown"}`, null);
  }

  diag.width = rgba.w;
  diag.height = rgba.h;
  const j = toJpeg(rgba.data, rgba.w, rgba.h);
  diag.converted = `${type.split("/")[1]}→jpeg ${j.w}x${j.h}`;
  diag.sent_as = "image/jpeg";
  return { kind: "image", media_type: "image/jpeg", data: b64(j.data) };
}
