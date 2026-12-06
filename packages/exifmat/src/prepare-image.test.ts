import { afterEach, expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { getCanvasEnvironment, setCanvasEnvironment } from "./canvas";
import { createFrame, prepareImage, registerImageDecoder } from "./index";

afterEach(() => setCanvasEnvironment(null));

test("reuses decoded pixels and metadata across frames until disposed", async () => {
  const env = await getCanvasEnvironment();
  const source = createCanvas(80, 40).toBuffer("image/png");
  let loads = 0;
  let disposals = 0;
  setCanvasEnvironment({
    ...env,
    async loadImage(...args) {
      loads++;
      return {
        ...(await env.loadImage(...args)),
        dispose: () => {
          disposals++;
        },
      };
    },
  });

  const image = await prepareImage(source, { maxWidth: 60, parsedExif: { model: "Original" } });
  const first = await createFrame({ image, options: { exif: { model: "Edited" } } });
  const second = await createFrame({ image, template: "minimal" });
  expect(first.exif.model).toBe("Edited");
  expect(second.exif.model).toBe("Original");
  expect(image.width).toBe(60);
  expect(loads).toBe(1);
  expect(disposals).toBe(0);

  const inFlight = createFrame({ image });
  image.dispose();
  image.dispose();
  expect(disposals).toBe(0);
  await inFlight;
  expect(disposals).toBe(1);
  await expect(createFrame({ image })).rejects.toThrow("disposed");
});

test("tries native HEIF first and uses the registered decoder only if needed", async () => {
  const env = await getCanvasEnvironment();
  const header = new TextEncoder().encode("....ftypheic....");
  const png = createCanvas(80, 40).toBuffer("image/png");
  let native = true;
  let conversions = 0;
  const unregister = registerImageDecoder(() => {
    conversions++;
    return png;
  });
  setCanvasEnvironment({
    ...env,
    isNode: false,
    async loadImage(input) {
      if (input instanceof Blob) {
        if (!native) throw new Error("Native decoding unavailable");
        return env.loadImage(png);
      }
      return env.loadImage(input);
    },
  });

  class HeaderOnlyBlob extends Blob {
    override arrayBuffer(): Promise<ArrayBuffer> {
      throw new Error("Should not read the full blob when native decode succeeds");
    }
  }

  try {
    (await prepareImage(new HeaderOnlyBlob([header]), { parsedExif: {} })).dispose();
    expect(conversions).toBe(0);
    native = false;
    (await prepareImage(new Blob([header]), { parsedExif: {} })).dispose();
    expect(conversions).toBe(1);
  } finally {
    unregister();
  }
});

test("uses embedded JPEG metadata when a RAW container has no usable tags", async () => {
  const photo = createCanvas(80, 40).toBuffer("image/jpeg");
  const tiff = Buffer.alloc(32);
  tiff.write("II");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4); // IFD0
  tiff.writeUInt16LE(1, 8); // One tag
  tiff.writeUInt16LE(0x010f, 10); // Make
  tiff.writeUInt16LE(2, 12); // ASCII
  tiff.writeUInt32LE(6, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.write("Canon", 26);
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 40]), Buffer.from("Exif\0\0"), tiff]);
  const comment = Buffer.alloc(4096 + 4);
  comment.set([0xff, 0xfe, 0x10, 0x02]); // Make the preview large enough for RAW extraction.
  const raw = Buffer.concat([
    Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    photo.subarray(0, 2),
    exif,
    comment,
    photo.subarray(2),
  ]);
  const image = await prepareImage(raw, { filename: "synthetic.dng" });
  try {
    expect(image.width).toBe(80);
    expect(image.exif.make).toBe("Canon");
  } finally {
    image.dispose();
  }
});
