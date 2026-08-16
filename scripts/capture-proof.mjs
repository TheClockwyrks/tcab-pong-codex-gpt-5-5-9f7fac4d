import { chromium } from "playwright";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";

const baseURL = "http://127.0.0.1:4173";
const proofDir = path.resolve("proof");
const videoDir = path.resolve("proof/.video");

await mkdir(proofDir, { recursive: true });
await rm(videoDir, { recursive: true, force: true });
await mkdir(videoDir, { recursive: true });

const browser = await chromium.launch({ args: ["--no-sandbox"] });

async function pageFor(contextOptions = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    ...contextOptions,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  await page.goto(baseURL, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__carom));
  return { context, page, errors };
}

{
  const { context, page, errors } = await pageFor();
  await page.screenshot({ path: "proof/title.png" });
  const apiShape = await page.evaluate(() => ({
    version: window.__carom.version,
    snapshot: window.__carom.snapshot(),
  }));
  if (apiShape.version !== 1 || apiShape.snapshot.screen !== "title") {
    throw new Error(`Unexpected title/API state: ${JSON.stringify(apiShape)}`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
}

{
  const { context, page, errors } = await pageFor();
  await page.evaluate(() => {
    window.__carom.reset({ seed: 42 });
    window.__carom.startMatch("versus");
    window.__carom.serve();
    window.__carom.setPaddle("left", { cy: 360, vy: 720 });
    window.__carom.setPaddle("right", { cy: 360, vy: -720 });
    window.__carom.setBall(0, { x: 585, y: 345, vx: 860, vy: 80, spin: 520 });
    window.__carom.step(38);
  });
  await page.screenshot({ path: "proof/gameplay.png" });
  const shot = await page.evaluate(() => window.__carom.snapshot());
  if (shot.screen !== "playing" || shot.ball.held || shot.ball.speed <= 0) {
    throw new Error(`Unexpected gameplay state: ${JSON.stringify(shot)}`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
}

{
  const { context, page, errors } = await pageFor();
  await page.evaluate(() => {
    window.__carom.reset({ seed: 9 });
    window.__carom.startMatch("versus");
    window.__carom.serve();
    window.__carom.setScore(10, 4);
    window.__carom.setBall(0, { x: 1295, y: 360, vx: 300, vy: 0, spin: 0 });
    window.__carom.step(1);
  });
  await page.screenshot({ path: "proof/game-over.png" });
  const over = await page.evaluate(() => window.__carom.snapshot());
  if (over.screen !== "matchover" || over.winner !== "left") {
    throw new Error(`Unexpected game-over state: ${JSON.stringify(over)}`);
  }
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
}

{
  const { context, page, errors } = await pageFor({ recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } } });
  await page.evaluate(() => {
    window.__carom.reset({ seed: 7 });
    window.__carom.startMatch("versus");
    window.__carom.serve();
    window.__carom.setPaddle("left", { cy: 360, vy: 0 });
    window.__carom.setPaddle("right", { cy: 360, vy: 0 });
    window.__carom.setBall(0, { x: 92, y: 360, vx: 900, vy: 0, spin: 0 });
    window.__carom.setAutoStep(true);
  });
  await page.waitForTimeout(5200);
  if (errors.length) throw new Error(errors.join("\n"));
  await context.close();
  const files = await readdir(videoDir);
  const webm = files.find((file) => file.endsWith(".webm"));
  if (!webm) throw new Error("Playwright did not produce a WebM recording");
  await rename(path.join(videoDir, webm), "proof/rally.webm");
}

await rm(videoDir, { recursive: true, force: true });
await browser.close();
