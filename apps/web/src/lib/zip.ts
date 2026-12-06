/** Minimal store-only (no compression) ZIP writer — JPEG/PNG are already compressed. */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

const CHECKSUM_CHUNK = 1024 * 1024;
const CHECKSUM_BUDGET_MS = 8;
const UINT16_MAX = 0xffff;
const UINT32_MAX = 0xffffffff;

export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function crc32(blob: Blob): Promise<number> {
  let crc = 0xffffffff;
  let start = performance.now();
  for (let offset = 0; offset < blob.size; offset += CHECKSUM_CHUNK) {
    const data = new Uint8Array(await blob.slice(offset, offset + CHECKSUM_CHUNK).arrayBuffer());
    for (const byte of data) {
      crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
    }
    if (offset + CHECKSUM_CHUNK < blob.size && performance.now() - start >= CHECKSUM_BUDGET_MS) {
      await yieldToBrowser();
      start = performance.now();
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Append each image's headers and checksum while it is being exported. */
export function createZipWriter(now = new Date()) {
  const encoder = new TextEncoder();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  const parts: BlobPart[] = [];
  const central: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  let centralSize = 0;

  async function add(filename: string, blob: Blob): Promise<void> {
    const name = encoder.encode(filename);
    const size = blob.size;
    const nextOffset = offset + 30 + name.length + size;
    const nextCentralSize = centralSize + 46 + name.length;
    if (
      name.length > UINT16_MAX ||
      central.length >= UINT16_MAX ||
      nextOffset + nextCentralSize + 22 > UINT32_MAX
    ) {
      throw new Error("This batch exceeds the ZIP size limit. Export fewer photos at a time.");
    }
    const crc = await crc32(blob);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // store
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, size, true);
    local.setUint32(22, size, true);
    local.setUint16(26, name.length, true);
    parts.push(local.buffer, name, blob);

    const head = new DataView(new ArrayBuffer(46));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 20, true);
    head.setUint16(8, 0x0800, true);
    head.setUint16(10, 0, true);
    head.setUint16(12, dosTime, true);
    head.setUint16(14, dosDate, true);
    head.setUint32(16, crc, true);
    head.setUint32(20, size, true);
    head.setUint32(24, size, true);
    head.setUint16(28, name.length, true);
    head.setUint32(42, offset, true);
    const record = new Uint8Array(46 + name.length);
    record.set(new Uint8Array(head.buffer), 0);
    record.set(name, 46);
    central.push(record);

    offset = nextOffset;
    centralSize = nextCentralSize;
  }

  function finish(): Blob {
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, central.length, true);
    end.setUint16(10, central.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
  }

  return { add, finish };
}
