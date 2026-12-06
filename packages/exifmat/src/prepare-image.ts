import { filenameFromInput, toUint8Array } from "./bytes";
import { getCanvasEnvironment, type CanvasEnvironment } from "./canvas";
import type { LoadedImage } from "./canvas/types";
import { mergeExifOverrides, parseExif } from "./exif";
import { isDecodableRaster, isRawBytes, resolvePreviewBytes } from "./raw";
import type { ImageInput, PreparedImage, PrepareImageOptions } from "./types";

interface PreparedSource {
  loaded: LoadedImage | null;
  users: number;
  disposed: boolean;
}

const preparedSources = new WeakMap<PreparedImage, PreparedSource>();

function releaseIfUnused(source: PreparedSource): void {
  if (source.disposed && source.users === 0) {
    const loaded = source.loaded;
    source.loaded = null;
    loaded?.dispose?.();
  }
}

export function isPreparedImage(input: ImageInput | PreparedImage): input is PreparedImage {
  return typeof input === "object" && input !== null && preparedSources.has(input as PreparedImage);
}

export function acquirePreparedImage(input: PreparedImage) {
  const source = preparedSources.get(input);
  if (!source?.loaded || source.disposed) throw new Error("Prepared image has been disposed");
  source.users++;
  return {
    loaded: source.loaded,
    release() {
      source.users--;
      releaseIfUnused(source);
    },
  };
}

async function sourceForEnvironment(image: ImageInput, env: CanvasEnvironment) {
  if (
    typeof image === "string" ||
    (env.isNode && typeof Blob !== "undefined" && image instanceof Blob)
  ) {
    return toUint8Array(image);
  }
  return image;
}

/** Decode the photo and read its metadata once for reuse across frames. */
export async function prepareImage(
  image: ImageInput,
  options: PrepareImageOptions = {},
): Promise<PreparedImage> {
  const env = await getCanvasEnvironment();
  const filename = filenameFromInput(image, options.filename);
  let source = await sourceForEnvironment(image, env);
  const header =
    typeof Blob !== "undefined" && source instanceof Blob
      ? new Uint8Array(await source.slice(0, 16).arrayBuffer())
      : source instanceof ArrayBuffer
        ? new Uint8Array(source)
        : source instanceof Uint8Array
          ? source
          : null;
  const loadOptions = { maxWidth: options.maxWidth };
  const raw = header && !isDecodableRaster(header) && isRawBytes(header, filename);
  if (raw) source = await toUint8Array(source);

  const decode = async () => {
    if (raw) {
      const preview = await resolvePreviewBytes(await toUint8Array(source), filename);
      return {
        loaded: await env.loadImage(preview.bytes, loadOptions),
        rawPreview: preview.fromRawPreview ? preview.bytes : undefined,
      };
    }
    try {
      // Try HEIF natively before loading a registered decoder such as libheif.
      return { loaded: await env.loadImage(source, loadOptions) };
    } catch (error) {
      if (!header || isDecodableRaster(header)) throw error;
      const bytes = await toUint8Array(source);
      const preview = await resolvePreviewBytes(bytes, filename);
      if (preview.bytes === bytes) throw error;
      return {
        loaded: await env.loadImage(preview.bytes, loadOptions),
        rawPreview: preview.fromRawPreview ? preview.bytes : undefined,
      };
    }
  };

  const metadata = options.parsedExif;
  const [decoded, parsed] = await Promise.allSettled([
    decode(),
    metadata === undefined ? parseExif(source) : Promise.resolve({ ...metadata }),
  ]);
  if (decoded.status === "rejected") throw decoded.reason;
  const { loaded, rawPreview } = decoded.value;
  try {
    if (parsed.status === "rejected") throw parsed.reason;
    if (loaded.width < 1 || loaded.height < 1) throw new Error("Decoded image has zero dimensions");
    let exif = parsed.value;
    if (rawPreview && metadata === undefined && !exif.make && !exif.model && !exif.aperture) {
      // Undefined original tags must not mask usable metadata from the preview.
      exif = mergeExifOverrides(await parseExif(rawPreview), exif);
    }

    const state: PreparedSource = { loaded, users: 0, disposed: false };
    const prepared: PreparedImage = {
      exif: Object.freeze(exif),
      width: loaded.width,
      height: loaded.height,
      dispose() {
        state.disposed = true;
        releaseIfUnused(state);
      },
    };
    preparedSources.set(prepared, state);
    return prepared;
  } catch (error) {
    loaded.dispose?.();
    throw error;
  }
}
