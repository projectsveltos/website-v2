// Records the home page hero animation (FleetSync) as a looping GIF.
//
//   pnpm build
//   node tools/record-hero-gif.mjs [output.gif]
//
// The GIF is rendered no taller than GIF_MAX_HEIGHT pixels (default 600) so that it fits a laptop
// screen without scrolling. The page is re-rasterized at that scale, so the text stays sharp.
//
// Needs Chrome and ffmpeg. The page is loaded with a paused virtual clock that is advanced one
// frame at a time, so every frame is exact and the GIF does not depend on how fast this machine is.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { chromePath, serveDirectory } from "./lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(repoRoot, "dist");
const output = path.resolve(process.argv[2] ?? "sveltos-hero.gif");
const FPS = 20;
const FRAME_MS = 1000 / FPS;
const DEBUG_PORT = 9333;
const MARGIN_PX = 12;
const MAX_HEIGHT_PX = Number(process.env.GIF_MAX_HEIGHT ?? 600);

if (!fs.existsSync(path.join(distDir, "index.html"))) {
  throw new Error("dist/ not found. Run `pnpm build` first.");
}

// One full loop is the sum of the step durations, read from the component so they cannot drift.
function loopDurationMs() {
  const source = fs.readFileSync(path.join(repoRoot, "src/components/FleetSync.tsx"), "utf8");
  const match = source.match(/const STEP_DURATION_MS = \[([^\]]+)\]/);
  if (!match) {
    throw new Error("STEP_DURATION_MS not found in FleetSync.tsx");
  }
  return match[1].split(",").reduce((sum, value) => sum + Number(value), 0);
}

// A minimal Chrome DevTools Protocol client over the global WebSocket.
async function connect(port) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));

  let nextId = 1;
  const pending = new Map();
  const waiters = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.method) {
      waiters.filter((waiter) => waiter.method === message.method).forEach((waiter) => waiter.resolve(message));
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  const waitFor = (method) => new Promise((resolve) => waiters.push({ method, resolve }));
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true })).result.result.value;
  // Moves the paused virtual clock forward and waits until that time has passed.
  const advance = async (ms) => {
    const expired = waitFor("Emulation.virtualTimeBudgetExpired");
    await send("Emulation.setVirtualTimePolicy", { policy: "pauseIfNetworkFetchesPending", budget: ms });
    await expired;
  };
  return { send, evaluate, advance, close: () => socket.close() };
}

async function waitForChrome(port) {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      await fetch(`http://127.0.0.1:${port}/json/version`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error("Chrome did not start");
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hero-gif-"));
const server = await serveDirectory(distDir);
const chrome = spawn(chromePath(), [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  `--remote-debugging-port=${DEBUG_PORT}`,
  `--user-data-dir=${path.join(workDir, "profile")}`,
  "about:blank",
], { stdio: "ignore" });

try {
  await waitForChrome(DEBUG_PORT);
  const page = await connect(DEBUG_PORT);
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setVirtualTimePolicy", { policy: "pause" });
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.port}/` });

  // The loop starts when the component mounts: step in small increments until it has.
  let mounted = false;
  for (let attempt = 0; attempt < 100 && !mounted; attempt++) {
    await page.advance(50);
    mounted = await page.evaluate(`!!document.querySelector('.fleet-status-caption')`);
  }
  if (!mounted) {
    throw new Error("FleetSync did not mount");
  }

  const rect = await page.evaluate(
    `(() => { const r = document.querySelector('.fleet-root').getBoundingClientRect(); return { x: r.x, y: r.y + window.scrollY, width: r.width, height: r.height }; })()`
  );
  const clip = {
    x: rect.x - MARGIN_PX,
    y: rect.y - MARGIN_PX,
    width: rect.width + 2 * MARGIN_PX,
    height: rect.height + 2 * MARGIN_PX,
    scale: 1,
  };
  clip.scale = Math.min(1, MAX_HEIGHT_PX / clip.height);

  const frameCount = Math.round(loopDurationMs() / FRAME_MS);
  for (let index = 0; index < frameCount; index++) {
    const shot = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(path.join(workDir, `frame_${String(index).padStart(4, "0")}.png`), Buffer.from(shot.result.data, "base64"));
    await page.advance(FRAME_MS);
  }
  page.close();
  console.log(`captured ${frameCount} frames`);

  const filter =
    "split[a][b];[a]palettegen=max_colors=112:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle";
  await promisify(execFile)("ffmpeg", [
    "-y", "-loglevel", "error",
    "-framerate", String(FPS),
    "-i", path.join(workDir, "frame_%04d.png"),
    "-vf", filter,
    "-loop", "0",
    output,
  ]);
  console.log(`wrote ${output}`);
} finally {
  chrome.kill();
  server.close();
  fs.rmSync(workDir, { recursive: true, force: true });
}
