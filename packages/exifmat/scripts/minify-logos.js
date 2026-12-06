/**
 * Minify all SVGs in src/logos/files/ with SVGO (in place).
 *
 * Usage:
 *   bun run scripts/minify-logos.js
 *   bun run scripts/minify-logos.js alpa.svg sony.svg
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { optimize } from "svgo";

const __dirname = dirname(fileURLToPath(import.meta.url));
const logosDir = join(__dirname, "../src/logos/files");

const svgoConfig = {
  multipass: true,
  plugins: [
    "removeScripts",
    "convertStyleToAttrs",
    {
      name: "removeAttrs",
      params: { attrs: "path:(font-.*|letter-spacing|word-spacing|text-anchor)" },
    },
    {
      name: "preset-default",
      params: {
        overrides: {
          // Explicit black fills must remain black in brand-color mode.
          removeUnknownsAndDefaults: { defaultAttrs: false },
          // Preserve stroke attributes and path boundaries across SVG renderers.
          removeUselessStrokeAndFill: false,
          mergePaths: false,
        },
      },
    },
    "removeDimensions",
  ],
};

const available = (await readdir(logosDir)).filter((f) => f.endsWith(".svg")).sort();
const selected = process.argv.slice(2);
const files = selected.length ? available.filter((file) => selected.includes(file)) : available;

if (files.length === 0) {
  console.error("No matching SVG files found in", logosDir);
  process.exit(1);
}

let saved = 0;
let beforeTotal = 0;
let afterTotal = 0;

for (const file of files) {
  const path = join(logosDir, file);
  const input = await readFile(path, "utf8");
  const before = Buffer.byteLength(input, "utf8");
  const result = optimize(input, { path, ...svgoConfig });
  if (result.error) {
    console.error(`FAIL ${file}: ${result.error}`);
    process.exitCode = 1;
    continue;
  }
  const output = result.data;
  const after = Buffer.byteLength(output, "utf8");
  await writeFile(path, output);
  beforeTotal += before;
  afterTotal += after;
  saved += before - after;
  const pct = before === 0 ? 0 : Math.round((1 - after / before) * 100);
  console.log(`${file}: ${before} → ${after} B (−${pct}%)`);
}

console.log(`\nDone: ${files.length} files, ${beforeTotal} → ${afterTotal} B (−${saved} B)`);
