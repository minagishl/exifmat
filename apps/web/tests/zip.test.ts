import { expect, test } from "bun:test";
import { createZipWriter } from "../src/lib/zip";

test("stores per-entry CRCs, UTF-8 names, and directory offsets", async () => {
  const zip = createZipWriter(new Date(2026, 0, 1));
  await zip.add("写真.jpg", new Blob(["123456789"]));
  await zip.add("second.jpg", new Blob([""]));
  const blob = zip.finish();
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  const end = bytes.byteLength - 22;
  expect(blob.type).toBe("application/zip");
  expect(view.getUint32(0, true)).toBe(0x04034b50);
  expect(view.getUint16(6, true)).toBe(0x0800);
  expect(view.getUint32(14, true)).toBe(0xcbf43926);
  const nameSize = view.getUint16(26, true);
  expect(new TextDecoder().decode(bytes.slice(30, 30 + nameSize))).toBe("写真.jpg");
  const dataEnd = 30 + nameSize + 9;
  expect(view.getUint32(dataEnd, true)).toBe(0x04034b50);
  expect(view.getUint32(dataEnd + 14, true)).toBe(0);
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  expect(view.getUint16(end + 10, true)).toBe(2);
  const directory = view.getUint32(end + 16, true);
  expect(view.getUint32(directory, true)).toBe(0x02014b50);
  expect(view.getUint32(directory + 46 + nameSize + 42, true)).toBe(dataEnd);
});
