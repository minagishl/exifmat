import { expect, test } from "bun:test";
import { createCanvas } from "@napi-rs/canvas";
import { createFrame } from "../create-frame";

for (const template of ["overlay-glass", "overlay-glass-date"]) {
  test(`${template} extends the matching photo edges without altering the center`, async () => {
    const photo = createCanvas(900, 600);
    const ctx = photo.getContext("2d");
    ctx.fillStyle = "#b02010";
    ctx.fillRect(0, 0, 900, 300);
    ctx.fillStyle = "#1030c0";
    ctx.fillRect(0, 300, 900, 300);

    const frame = await createFrame({
      image: photo.toBuffer("image/png"),
      template,
      options: { fields: [], parsedExif: {} },
    });
    const out = frame.canvas.getContext("2d")!;
    const pixel = (y: number) => Array.from(out.getImageData(450, y, 1, 1).data);
    expect(frame.width).toBe(900);
    expect(frame.height).toBeGreaterThan(600);
    expect(pixel(250)).toEqual([176, 32, 16, 255]);
    const [r, , b, a] = pixel(frame.height - 1);
    expect(b!).toBeGreaterThan(r! + 100);
    expect(a!).toBeGreaterThan(180);
    if (template === "overlay-glass-date") {
      const [topR, , topB, topA] = pixel(0);
      expect(topR!).toBeGreaterThan(topB! + 100);
      expect(topA!).toBeGreaterThan(180);
    }
  });
}
