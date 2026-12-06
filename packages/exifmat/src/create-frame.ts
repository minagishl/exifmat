import type {
  CreateFrameInput,
  CreateFrameOptions,
  ExifField,
  FrameResult,
  NormalizedExif,
} from "./types";
import { mergeExifOverrides } from "./exif";
import { logos, resolveLogo } from "./logos";
import { getCanvasEnvironment } from "./canvas";
import { getTemplate, listTemplates } from "./templates";
import { defaultFont } from "./templates/utils";
import { blobBytes } from "./bytes";
import { acquirePreparedImage, isPreparedImage, prepareImage } from "./prepare-image";

/** Canonical field order / library default (time + date on). */
const DEFAULT_FIELDS: ExifField[] = [
  "camera",
  "lens",
  "focalLength",
  "aperture",
  "shutter",
  "iso",
  "time",
  "date",
];

/** Clamp JPEG quality to the valid 0–1 range (default 0.92). */
function resolveQuality(value?: number): number {
  if (value == null || Number.isNaN(value)) return 0.92;
  return Math.min(1, Math.max(0, value));
}

/** Keep enabled fields in canonical display order. */
function normalizeFields(fields?: ExifField[]): ExifField[] {
  const selected = new Set(fields ?? DEFAULT_FIELDS);
  return DEFAULT_FIELDS.filter((field) => selected.has(field));
}

function mergeOptions(
  options?: CreateFrameOptions,
): Required<
  Pick<
    CreateFrameOptions,
    | "showLogo"
    | "colorLogo"
    | "stripBrandFromModel"
    | "captionDirection"
    | "fields"
    | "fontFamily"
    | "quality"
  >
> &
  CreateFrameOptions {
  return {
    showLogo: options?.showLogo ?? true,
    colorLogo: options?.colorLogo ?? false,
    stripBrandFromModel: options?.stripBrandFromModel ?? true,
    fontFamily: defaultFont(options?.fontFamily),
    ...options,
    captionDirection: options?.captionDirection === "rtl" ? "rtl" : "ltr",
    fields: normalizeFields(options?.fields),
    quality: resolveQuality(options?.quality),
  };
}

function scaleDimensions(
  width: number,
  height: number,
  maxWidth?: number,
): { width: number; height: number; scale: number } {
  if (!maxWidth || width <= maxWidth) {
    return { width, height, scale: 1 };
  }
  const scale = maxWidth / width;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
    scale,
  };
}

/** List built-in and registered template ids */
export function availableTemplates(): string[] {
  return listTemplates().map((t) => t.id);
}

/**
 * Generate an EXIF frame image from a photo.
 *
 * Camera RAW files (CR3, NEF, ARW, DNG, …) are supported via their embedded
 * JPEG preview — metadata is still read from the original RAW container.
 */
export async function createFrame(input: CreateFrameInput): Promise<FrameResult> {
  const templateId = input.template ?? "gallery-dark";
  const template = getTemplate(templateId);
  if (!template) {
    throw new Error(
      `Unknown template "${templateId}". Available: ${availableTemplates().join(", ")}`,
    );
  }

  const options = mergeOptions(input.options);
  const { image } = input;
  const reused = isPreparedImage(image);
  const prepared = reused
    ? image
    : await prepareImage(image, {
        filename: input.filename,
        maxWidth: options.maxWidth,
        parsedExif: options.parsedExif,
      });
  const { loaded, release } = acquirePreparedImage(prepared);
  try {
    const exif = mergeExifOverrides(options.parsedExif ?? prepared.exif, options.exif);
    return await renderFrame(template, options, exif, loaded);
  } finally {
    release();
    if (!reused) prepared.dispose();
  }
}

async function renderFrame(
  template: NonNullable<ReturnType<typeof getTemplate>>,
  options: ReturnType<typeof mergeOptions>,
  exif: NormalizedExif,
  loaded: ReturnType<typeof acquirePreparedImage>["loaded"],
): Promise<FrameResult> {
  const env = await getCanvasEnvironment();
  // loadImage already respects maxWidth / canvas caps; keep a safety downscale
  const scaled = scaleDimensions(loaded.width, loaded.height, options.maxWidth);
  let image: CanvasImageSource = loaded.image;
  let imageWidth = loaded.width;
  let imageHeight = loaded.height;

  if (scaled.scale !== 1) {
    const tmp = env.createCanvas(scaled.width, scaled.height);
    const tctx = tmp.getContext("2d");
    if (!tctx) throw new Error("Failed to create scaling context");
    tctx.drawImage(loaded.image, 0, 0, scaled.width, scaled.height);
    image = tmp.asImageSource();
    imageWidth = scaled.width;
    imageHeight = scaled.height;
  }

  const logo = options.showLogo
    ? ((options.logoId ? logos.get(options.logoId) : null) ?? resolveLogo(exif))
    : null;

  const canvas = env.createCanvas(imageWidth, imageHeight);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Failed to acquire 2D canvas context");

  await template.render({
    ctx,
    canvas,
    image,
    imageWidth,
    imageHeight,
    exif,
    options: {
      ...options,
      showLogo: options.showLogo,
      colorLogo: options.colorLogo,
      stripBrandFromModel: options.stripBrandFromModel,
      fields: options.fields,
      fontFamily: options.fontFamily,
      logo,
    },
  });

  const quality = options.quality;

  const result: FrameResult = {
    canvas,
    exif,
    template: template.id,
    width: canvas.width,
    height: canvas.height,
    toDataURL(type = "image/jpeg", q = quality) {
      return canvas.toDataURL(type, q);
    },
    async toBlob(type = "image/jpeg", q = quality) {
      if (canvas.convertToBlob) {
        return canvas.convertToBlob({ type, quality: q });
      }
      const buffer = await result.toBuffer(type, q);
      return new Blob([blobBytes(buffer)], { type });
    },
    async toBuffer(type = "image/png", q = quality) {
      if (canvas.toBuffer) {
        const out = canvas.toBuffer(type, q);
        return out instanceof Promise ? out : out;
      }
      const dataUrl = canvas.toDataURL(type, q);
      const base64 = dataUrl.split(",")[1] ?? "";
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes;
    },
  };

  return result;
}

export type { NormalizedExif, CreateFrameInput, CreateFrameOptions, FrameResult };
