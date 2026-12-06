import { expect, test } from "bun:test";
import { loadLogoImage, logos } from "./index";

test("deduplicates concurrent logo decodes per loader and color treatment", async () => {
  const logo = logos.get("canon")!;
  let calls = 0;
  const load = async (src: string) => {
    calls++;
    return { src } as unknown as CanvasImageSource;
  };
  const first = loadLogoImage(logo, "#fff", load);
  expect(loadLogoImage(logo, "#fff", load)).toBe(first);
  await first;
  await loadLogoImage(logo, "#fff", load, { colorLogo: true });
  await loadLogoImage(logo, "#000", load);
  expect(calls).toBe(3);
  expect(await loadLogoImage(logo, "#fff", async () => ({}) as CanvasImageSource)).not.toBe(
    await first,
  );
});

test("retries failed decodes and does not reuse changed SVG markup", async () => {
  const logo = logos.get("sony")!;
  let calls = 0;
  const load = async (src: string) => {
    if (++calls === 1) throw new Error("Transient error");
    return { src } as unknown as CanvasImageSource;
  };
  await expect(loadLogoImage(logo, "#fff", load)).rejects.toThrow("Transient error");
  const result = await loadLogoImage(logo, "#fff", load);
  const replacement = { ...logo, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' };
  expect(await loadLogoImage(replacement, "#fff", load)).not.toBe(result);
  expect(calls).toBe(3);
});
