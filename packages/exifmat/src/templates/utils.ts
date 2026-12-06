import type { ExifField, NormalizedExif, TemplateRenderContext } from "../types";
import { formatCamera, formatSettingsLine } from "../exif";
import { loadLogoImage } from "../logos";
import { getCanvasEnvironment } from "../canvas";
import { baselineAtCenter, logoWidth, measureBand, statusDateTimeTokens } from "./layout";

export function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  w: number,
  h: number,
  srcW: number,
  srcH: number,
): void {
  const scale = Math.max(w / srcW, h / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(image, dx, dy, dw, dh);
}

export function drawContainImage(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  w: number,
  h: number,
  srcW: number,
  srcH: number,
): { x: number; y: number; w: number; h: number } {
  const scale = Math.min(w / srcW, h / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(image, dx, dy, dw, dh);
  return { x: dx, y: dy, w: dw, h: dh };
}

export function activeFields(ctx: TemplateRenderContext): ExifField[] {
  return ctx.options.fields;
}

export function cameraLine(
  exif: NormalizedExif,
  fields: ExifField[],
  options?: {
    stripBrand?: boolean;
    brandNames?: string[];
  },
): string {
  if (!fields.includes("camera")) return "";
  return formatCamera(exif, options);
}

/** Strip brand from model when logo is visible and the option is enabled */
export function cameraLineFromContext(renderCtx: TemplateRenderContext): string {
  const { exif, options } = renderCtx;
  const fields = activeFields(renderCtx);
  const stripBrand =
    Boolean(options.showLogo && options.logo) && options.stripBrandFromModel !== false;
  return cameraLine(exif, fields, {
    stripBrand,
    brandNames: options.logo ? [options.logo.name] : undefined,
  });
}

/** Focal / aperture / shutter / ISO strings enabled by `fields`, in caption order */
export function settingsParts(exif: NormalizedExif, fields: ExifField[]): string[] {
  const parts: string[] = [];
  if (fields.includes("focalLength") && exif.focalLength) parts.push(exif.focalLength);
  if (fields.includes("aperture") && exif.aperture) parts.push(exif.aperture);
  if (fields.includes("shutter") && exif.shutterSpeed) parts.push(exif.shutterSpeed);
  if (fields.includes("iso") && exif.iso) parts.push(exif.iso.replace(/\s+/g, ""));
  return parts;
}

export function lensLine(exif: NormalizedExif, fields: ExifField[]): string {
  if (!fields.includes("lens")) return "";
  return exif.lens ?? "";
}

export function settingsLine(exif: NormalizedExif, fields: ExifField[]): string {
  const settingFields = fields.filter(
    (f): f is "focalLength" | "aperture" | "shutter" | "iso" =>
      f === "focalLength" || f === "aperture" || f === "shutter" || f === "iso",
  );
  return formatSettingsLine(exif, settingFields);
}

export function dateLine(exif: NormalizedExif, fields: ExifField[]): string {
  return statusDateTimeTokens(exif.dateTime, fields).join(" ");
}

interface TokenRow {
  parts: string[];
  centerY: number;
  size: number;
  weight: string;
  font: string;
  color: string;
  tokenGap: number;
}

/** Draw spaced tokens on a shared glyph-centered baseline. */
function drawTokenRow(
  ctx: CanvasRenderingContext2D,
  opts: TokenRow,
  align: "left" | "right",
  edge: number,
): void {
  if (!opts.parts.length) return;
  ctx.font = `${opts.weight} ${opts.size}px ${opts.font}`;
  const band = measureBand(ctx, opts.parts[0]!, opts.size);
  const baseline = baselineAtCenter(opts.centerY, band.ascent, band.descent);
  ctx.fillStyle = opts.color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  const step = align === "right" ? -1 : 1;
  for (let i = step < 0 ? opts.parts.length - 1 : 0; i >= 0 && i < opts.parts.length; i += step) {
    const part = opts.parts[i]!;
    ctx.fillText(part, edge, baseline);
    if (i + step >= 0 && i + step < opts.parts.length) {
      edge += step * (ctx.measureText(part).width + opts.tokenGap);
    }
  }
}

export function drawTokenRowLeft(
  ctx: CanvasRenderingContext2D,
  opts: TokenRow & { leftX: number },
) {
  drawTokenRow(ctx, opts, "left", opts.leftX);
}

export function drawTokenRowRight(
  ctx: CanvasRenderingContext2D,
  opts: TokenRow & { rightX: number },
) {
  drawTokenRow(ctx, opts, "right", opts.rightX);
}

export async function drawLogo(
  renderCtx: TemplateRenderContext,
  x: number,
  y: number,
  height: number,
  color: string,
): Promise<number> {
  const logo = renderCtx.options.logo;
  if (!renderCtx.options.showLogo || !logo) return 0;

  const width = logoWidth(height, logo.aspect);
  try {
    const env = await getCanvasEnvironment();
    const img = await loadLogoImage(logo, color, env.loadImageFromUrl, {
      colorLogo: renderCtx.options.colorLogo,
    });
    renderCtx.ctx.drawImage(img, x, y, width, height);
    return width;
  } catch {
    // Keep layout stable: reserve logo width, skip text fallback (avoids
    // overlapping the camera line with a duplicate brand name).
    return width;
  }
}

export function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  family: string,
  weight = "500",
): number {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 1;
  }
  return minSize;
}

/** Shared stack for browser (Fontsource) and Node (GlobalFonts InterVariable.ttf) */
export const DEFAULT_FONT_FAMILY =
  '"Inter Variable", Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';

export function defaultFont(family?: string): string {
  return family ?? DEFAULT_FONT_FAMILY;
}
