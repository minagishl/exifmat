import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  createFrame,
  listLogos,
  listTemplates,
  prepareImage,
  type CaptionDirection,
  type ExifField,
  type NormalizedExif,
  type FrameResult,
  type PreparedImage,
  type TemplateId,
} from "exifmat";
import { ImagePanel } from "./components/ImagePanel";
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  ResizeDivider,
} from "./components/ResizeDivider";
import { Sidebar } from "./components/Sidebar";
import { ensureFontsLoaded, FRAME_FONT_FAMILY } from "./lib/fonts";
import { clearSettings, loadSettings, saveSettings } from "./lib/settings";
import { createZipWriter, yieldToBrowser } from "./lib/zip";

const ALL_FIELDS: ExifField[] = [
  "camera",
  "lens",
  "focalLength",
  "aperture",
  "shutter",
  "iso",
  "time",
  "date",
];

const DATETIME_FIELDS: ExifField[] = ["time", "date"];

/** Demo-only: hide time+date by default for these templates (still toggleable). */
const DATE_OFF_BY_DEFAULT = new Set<TemplateId>([
  "stack-white",
  "stack-dark",
  "stack-row-white",
  "stack-row-dark",
  "sidebar",
  "overlay",
  "overlay-center",
]);

/** Templates with left/right caption groups that honor captionDirection. */
const CAPTION_DIRECTION_SUPPORTED = new Set<TemplateId>([
  "gallery-white",
  "gallery-dark",
  "gallery-white-lens",
  "gallery-dark-lens",
  "split-dark",
  "split-white",
  "minimal",
  "sidebar",
  "spec-white",
  "spec-dark",
  "rail-white",
  "rail-dark",
  "overlay",
  "overlay-gallery",
  "overlay-gallery-lens",
  "overlay-rule",
  "overlay-glass",
  "overlay-glass-date",
]);

function defaultFieldsFor(template: TemplateId): ExifField[] {
  if (DATE_OFF_BY_DEFAULT.has(template)) {
    return ALL_FIELDS.filter((field) => !DATETIME_FIELDS.includes(field));
  }
  return [...ALL_FIELDS];
}

const METADATA_DEBOUNCE_MS = 180;
const SETTINGS_DEBOUNCE_MS = 300;
const EMPTY_EXIF: NormalizedExif = {};

type PhotoLoad = { file: File; image: PreparedImage } | { file: File; error: string };

function useDebouncedValue<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

const templates = listTemplates();

/** Options remembered from the previous visit (validated against what exists now). */
const logos = listLogos();

const saved = loadSettings(
  templates.map((t) => t.id),
  ALL_FIELDS,
  logos.map((l) => l.id),
);

function baseName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function saveDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el?.closest("input, textarea, select, [contenteditable='true']"));
}

export default function App() {
  const [files, setFiles] = useState<File[]>([]);
  const [index, setIndex] = useState(0);
  const file = files[index] ?? null;
  const [photoLoad, setPhotoLoad] = useState<PhotoLoad | null>(null);
  const [edits, setEdits] = useState<{ image: PreparedImage; exif: NormalizedExif } | null>(null);
  const photo = photoLoad?.file === file ? photoLoad : null;
  const image = photo && "image" in photo ? photo.image : null;
  const exif = (edits && edits.image === image ? edits.exif : image?.exif) ?? EMPTY_EXIF;
  const [template, setTemplate] = useState<TemplateId>(
    (saved.template as TemplateId | undefined) ?? "gallery-dark",
  );
  const [showLogo, setShowLogo] = useState(saved.showLogo ?? true);
  const [colorLogo, setColorLogo] = useState(saved.colorLogo ?? false);
  const [logoId, setLogoId] = useState(saved.logoId ?? "auto");
  const [stripBrandFromModel, setStripBrandFromModel] = useState(saved.stripBrandFromModel ?? true);
  const [fields, setFields] = useState<ExifField[]>(
    () => saved.fields ?? defaultFieldsFor((saved.template as TemplateId) ?? "gallery-dark"),
  );
  const [quality, setQuality] = useState(saved.quality ?? 0.92);
  const [captionDirection, setCaptionDirection] = useState<CaptionDirection>(
    saved.captionDirection ?? "ltr",
  );
  const [zipProgress, setZipProgress] = useState<{ done: number; total: number } | null>(null);
  const [preview, setPreview] = useState<{ image: PreparedImage; frame: FrameResult } | null>(null);
  const [previewPending, setPreviewPending] = useState(false);
  const [previewError, setPreviewError] = useState<{ image: PreparedImage; error: string } | null>(
    null,
  );
  const [rendering, setRendering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomSlot, setZoomSlot] = useState<HTMLElement | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(() =>
    clampSidebarWidth(saved.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH),
  );
  const sidebarRef = useRef<HTMLDivElement>(null);
  const previewSidebarWidth = useCallback((width: number | null) => {
    const style = sidebarRef.current?.style;
    if (width === null) style?.removeProperty("--sidebar-drag-width");
    else style?.setProperty("--sidebar-drag-width", `${width}px`);
  }, []);

  const previewEdits = useDebouncedValue(edits, METADATA_DEBOUNCE_MS);
  const previewExif =
    previewEdits && previewEdits.image === image ? previewEdits.exif : image?.exif;

  const fieldSet = useMemo(() => new Set(fields), [fields]);

  useEffect(() => {
    const onResize = () => {
      setSidebarWidth((w) => clampSidebarWidth(w));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const settings = {
      template,
      showLogo,
      colorLogo,
      logoId,
      stripBrandFromModel,
      fields,
      quality,
      captionDirection,
      sidebarWidth,
    };
    let dirty = true;
    const persist = () => {
      if (!dirty) return;
      dirty = false;
      saveSettings(settings);
    };
    const timer = setTimeout(persist, SETTINGS_DEBOUNCE_MS);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", persist);
    };
  }, [
    template,
    showLogo,
    colorLogo,
    logoId,
    stripBrandFromModel,
    fields,
    quality,
    captionDirection,
    sidebarWidth,
  ]);

  const resetSettings = () => {
    clearSettings();
    setTemplate("gallery-dark");
    setShowLogo(true);
    setColorLogo(false);
    setLogoId("auto");
    setStripBrandFromModel(true);
    setFields(defaultFieldsFor("gallery-dark"));
    setQuality(0.92);
    setCaptionDirection("ltr");
    setSidebarWidth(clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH));
  };

  const resetPhoto = useCallback(() => {
    setPhotoLoad(null);
    setPreview(null);
    setPreviewPending(false);
    setPreviewError(null);
    setEdits(null);
    setError(null);
  }, []);

  const onFiles = useCallback(
    (next: File[]) => {
      if (next.length === 0) return;
      if (next[0] !== file) resetPhoto();
      setFiles(next);
      setIndex(0);
    },
    [file, resetPhoto],
  );

  const step = useCallback(
    (delta: number) => {
      const next = Math.max(0, Math.min(files.length - 1, index + delta));
      if (next === index) return;
      if (files[next] !== file) resetPhoto();
      setIndex(next);
    },
    [file, files, index, resetPhoto],
  );

  // Prepare only the current photo to keep decoded memory bounded for large batches.
  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    let prepared: PreparedImage | undefined;
    prepareImage(file, { maxWidth: 1600 })
      .then((result) => {
        if (cancelled) {
          result.dispose();
          return;
        }
        prepared = result;
        setPhotoLoad({ file, image: result });
      })
      .catch((err) => {
        if (!cancelled) {
          setPhotoLoad({
            file,
            error: err instanceof Error ? err.message : "Failed to load photo",
          });
        }
      });
    return () => {
      cancelled = true;
      prepared?.dispose();
    };
  }, [file]);

  // ← / → switch photos in a batch
  useEffect(() => {
    if (files.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isInteractiveTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey)
        return;
      if (e.key === "ArrowLeft") step(-1);
      else if (e.key === "ArrowRight") step(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [files.length, step]);

  useEffect(() => {
    if (!image) return;

    let cancelled = false;

    const run = async () => {
      setPreviewPending(true);
      setPreviewError(null);
      try {
        await ensureFontsLoaded();
        if (cancelled) return;
        const result = await createFrame({
          image,
          template,
          options: {
            showLogo,
            colorLogo,
            logoId: logoId === "auto" ? undefined : logoId,
            stripBrandFromModel,
            fields,
            parsedExif: previewExif,
            fontFamily: FRAME_FONT_FAMILY,
            captionDirection,
          },
        });
        if (!cancelled) setPreview({ image, frame: result });
      } catch (err) {
        if (!cancelled) {
          setPreviewError({
            image,
            error: err instanceof Error ? err.message : "Failed to render frame",
          });
        }
      } finally {
        if (!cancelled) setPreviewPending(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [
    image,
    template,
    showLogo,
    colorLogo,
    logoId,
    stripBrandFromModel,
    fields,
    previewExif,
    captionDirection,
  ]);

  const toggleField = (field: ExifField) => {
    setFields((prev) => {
      const next = new Set(prev);
      if (next.has(field)) next.delete(field);
      else next.add(field);
      return ALL_FIELDS.filter((f) => next.has(f));
    });
  };

  const onTemplateChange = useCallback(
    (id: TemplateId) => {
      const wasDateOff = DATE_OFF_BY_DEFAULT.has(template);
      const nowDateOff = DATE_OFF_BY_DEFAULT.has(id);
      setTemplate(id);
      if (!wasDateOff && nowDateOff) {
        setFields((prev) => prev.filter((f) => !DATETIME_FIELDS.includes(f)));
      } else if (wasDateOff && !nowDateOff) {
        setFields((prev) => {
          const next = new Set(prev);
          for (const f of DATETIME_FIELDS) next.add(f);
          return ALL_FIELDS.filter((f) => next.has(f));
        });
      }
    },
    [template],
  );

  const renderBlob = async (
    source: File,
    type: "image/jpeg" | "image/png",
    parsedExif?: NormalizedExif,
  ): Promise<Blob> => {
    await ensureFontsLoaded();
    const result = await createFrame({
      image: source,
      filename: source.name,
      template,
      options: {
        showLogo,
        colorLogo,
        logoId: logoId === "auto" ? undefined : logoId,
        stripBrandFromModel,
        fields,
        parsedExif,
        fontFamily: FRAME_FONT_FAMILY,
        quality,
        captionDirection,
      },
    });
    try {
      return await result.toBlob(type);
    } finally {
      result.canvas.width = result.canvas.height = 0;
    }
  };

  const outputName = (source: File, type: "image/jpeg" | "image/png") =>
    `${baseName(source.name)}-framed.${type === "image/png" ? "png" : "jpg"}`;

  const withRendering = async (task: () => Promise<void>, fallback: string) => {
    setError(null);
    setRendering(true);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : fallback);
    } finally {
      setRendering(false);
    }
  };

  const download = (type: "image/jpeg" | "image/png") => {
    if (!file || !image) return;
    void withRendering(async () => {
      const blob = await renderBlob(file, type, exif);
      saveDownload(blob, outputName(file, type));
    }, "Download failed");
  };

  /** Frame every photo in the batch with the current options and save one ZIP. */
  const downloadZip = async () => {
    if (files.length < 2) return;
    setError(null);
    setRendering(true);
    setZipProgress({ done: 0, total: files.length });
    try {
      const archive = createZipWriter();
      const used = new Set<string>();
      for (let i = 0; i < files.length; i++) {
        // Let the browser paint progress before starting the next decode.
        await yieldToBrowser();
        const source = files[i]!;
        // The photo being edited keeps its edited metadata
        const meta = i === index && image ? exif : undefined;
        const blob = await renderBlob(source, "image/jpeg", meta);
        let name = outputName(source, "image/jpeg");
        for (let n = 2; used.has(name); n++) {
          name = `${baseName(source.name)}-framed-${n}.jpg`;
        }
        used.add(name);
        await archive.add(name, blob);
        setZipProgress({ done: i + 1, total: files.length });
      }
      saveDownload(archive.finish(), "exifmat.zip");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setZipProgress(null);
      setRendering(false);
    }
  };

  /** Copy the framed image to the clipboard (PNG is the only widely supported type). */
  const copyImage = async () => {
    if (!file || !image) return;
    const blob = await renderBlob(file, "image/png", exif);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
  };

  const shareImage = async () => {
    if (!file || !image) return;
    const blob = await renderBlob(file, "image/jpeg", exif);
    const shared = new File([blob], outputName(file, "image/jpeg"), { type: "image/jpeg" });
    if (!navigator.canShare?.({ files: [shared] })) throw new Error("Sharing is not supported");
    await navigator.share({ files: [shared] });
  };

  const canCopy = typeof ClipboardItem !== "undefined" && Boolean(navigator.clipboard?.write);
  const canShare =
    typeof navigator.share === "function" && typeof navigator.canShare === "function";

  const sidebar = (
    <Sidebar
      zoomSlotRef={setZoomSlot}
      templates={templates}
      template={template}
      onTemplateChange={onTemplateChange}
      showLogo={showLogo}
      onShowLogoChange={setShowLogo}
      colorLogo={colorLogo}
      onColorLogoChange={setColorLogo}
      logoId={logoId}
      onLogoIdChange={setLogoId}
      logos={logos}
      stripBrandFromModel={stripBrandFromModel}
      onStripBrandFromModelChange={setStripBrandFromModel}
      captionDirection={captionDirection}
      onCaptionDirectionChange={setCaptionDirection}
      captionDirectionSupported={CAPTION_DIRECTION_SUPPORTED.has(template)}
      fields={ALL_FIELDS}
      fieldSet={fieldSet}
      onToggleField={toggleField}
      onFieldsChange={setFields}
      exif={exif}
      onExifChange={(next) => {
        if (image) setEdits({ image, exif: next });
      }}
      metadataDisabled={!image}
      quality={quality}
      onQualityChange={setQuality}
      disabled={!file}
      rendering={rendering || Boolean(file && !photo)}
      canExport={Boolean(image)}
      onDownloadJpeg={() => download("image/jpeg")}
      onDownloadPng={() => download("image/png")}
      photoCount={files.length}
      zipProgress={zipProgress}
      onDownloadZip={() => void downloadZip()}
      canCopy={canCopy}
      canShare={canShare}
      onCopy={copyImage}
      onShare={shareImage}
      onResetSettings={resetSettings}
    />
  );

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--color-zinc-900)] lg:h-dvh lg:flex-row lg:overflow-hidden">
      <h1 className="sr-only">exifmat — photo frames with camera metadata</h1>
      <div className="flex min-h-[min(70dvh,720px)] min-w-0 flex-1 flex-col lg:min-h-0">
        <ImagePanel
          zoomSlot={zoomSlot}
          hasFile={file !== null}
          frame={preview && preview.image === image ? preview.frame : null}
          rendering={rendering || Boolean(file && !photo) || Boolean(image && previewPending)}
          error={
            (photo && "error" in photo ? photo.error : null) ??
            (previewError && previewError.image === image ? previewError.error : null) ??
            error
          }
          count={files.length}
          index={index}
          originalFile={file}
          onStep={step}
          onFiles={onFiles}
          onClear={() => {
            resetPhoto();
            setFiles([]);
            setIndex(0);
          }}
        />
      </div>

      <ResizeDivider
        sidebarWidth={sidebarWidth}
        onWidthPreview={previewSidebarWidth}
        onWidthChange={setSidebarWidth}
      />

      <div
        ref={sidebarRef}
        className="w-full lg:w-[var(--sidebar-drag-width,var(--sidebar-width,380px))] shrink-0 lg:flex lg:h-full lg:max-h-dvh lg:flex-col lg:overflow-hidden"
        style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
      >
        {sidebar}
      </div>
    </div>
  );
}
