// Renders tools/og-image.html to public/og-image.png (1200x630) with headless Chrome.
//
//   node tools/render-og.mjs
import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromePath, serveDirectory } from "./lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const output = path.join(repoRoot, "public", "og-image.png");

// The page is served over http, not opened as a file, so the relative font and image paths resolve.
const server = await serveDirectory(repoRoot);
try {
  await promisify(execFile)(chromePath(), [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1200,630",
    "--virtual-time-budget=3000",
    `--screenshot=${output}`,
    `http://127.0.0.1:${server.port}/tools/og-image.html`,
  ]);
  console.log(`wrote ${path.relative(process.cwd(), output)}`);
} finally {
  server.close();
}
