import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { createFrame } from "../create-frame";

test("decodes subarray inputs and encodes JPEG at the requested quality", async () => {
  const photo = createCanvas(128, 128);
  const ctx = photo.getContext("2d");
  const pixels = ctx.createImageData(128, 128);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] = (i * 61 + (i >>> 8) * 79) & 255;
    pixels.data[i + 1] = (i * 17 + (i >>> 7) * 97) & 255;
    pixels.data[i + 2] = (i * 23 + (i >>> 6) * 37) & 255;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const png = photo.toBuffer("image/png");
  const backing = new Uint8Array(png.length + 31);
  backing.set(png, 15);
  const frame = await createFrame({
    image: backing.subarray(15, 15 + png.length),
    options: { parsedExif: {}, quality: 0.9 },
  });

  const low = await frame.toBuffer("image/jpeg", 0.2);
  const high = await frame.toBlob("image/jpeg");
  expect([...low.subarray(0, 2)]).toEqual([255, 216]);
  expect(high.size).toBeGreaterThan(low.length);
  expect(frame.width).toBe(128);
});
