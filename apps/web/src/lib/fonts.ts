import { DEFAULT_FONT_FAMILY } from "exifmat";

/** Canvas / CSS font stack — same as the library default (Inter Variable) */
export const FRAME_FONT_FAMILY = DEFAULT_FONT_FAMILY;

let fontLoad: Promise<void> | undefined;

/** Ensure variable Inter is ready before canvas text measurement/draw */
export function ensureFontsLoaded(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return Promise.resolve();
  return (fontLoad ??= Promise.all([
    document.fonts.load(`400 16px ${FRAME_FONT_FAMILY}`),
    document.fonts.load(`500 16px ${FRAME_FONT_FAMILY}`),
    document.fonts.load(`600 16px ${FRAME_FONT_FAMILY}`),
    document.fonts.load(`700 16px ${FRAME_FONT_FAMILY}`),
  ])
    .then(async () => {
      await document.fonts.ready;
    })
    .catch(() => {
      // Fall back for this render and allow a later attempt.
      fontLoad = undefined;
    }));
}
