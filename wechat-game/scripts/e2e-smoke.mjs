import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const ROOT = new URL("..", import.meta.url);
let stopping = false;

function spawnNpm(args, name, env = {}) {
  const child = spawn("npm", args, {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
    env: { ...process.env, ...env },
  });
  child.on("exit", (code) => {
    if (code && code !== 0) {
      if (!stopping) {
        console.error(`[e2e] ${name} exited with code ${code}`);
      }
    }
  });
  return child;
}

async function waitHttp(url, timeoutMs = 30_000) {
  const started = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const res = await fetch(url, { method: "GET" });
      // For dev servers, any non-5xx means the process is up and reachable.
      if (res.status < 500) return;
    } catch {
      // ignore
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timeout waiting for ${url}`);
    }
    await delay(300);
  }
}

async function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") {
    // /T kills the process tree
    spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", shell: true });
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    // ignore
  }
}

async function waitForLiveRoom(page, timeoutMs = 30_000) {
  const started = Date.now();
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const roomRaw = await page.locator(".wg-room-id").first().innerText().catch(() => "");
    const runtimeClass = await page.locator(".wg-runtime-badge").first().getAttribute("class").catch(() => "");
    const roomId = roomRaw.replace(/\D/g, "");
    if (roomId.length === 6 && runtimeClass?.includes("is-live")) {
      return roomId;
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Room did not connect. roomId=${roomRaw} runtimeClass=${runtimeClass}`);
    }
    await page.waitForTimeout(300);
  }
}

async function progressBidAndPlay(page, timeoutMs = 60_000) {
  const started = Date.now();
  let bidActed = false;
  let played = false;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Timed out waiting to bid/play. bidActed=${bidActed} played=${played}`);
    }

    const enabledBidButtons = page.locator(".wg-bid-actions button:not(:disabled)");
    if ((await enabledBidButtons.count()) > 0) {
      const target = enabledBidButtons.last();
      await target.click({ force: true });
      bidActed = true;
      await page.waitForTimeout(1_200);
      continue;
    }

    const hintButton = page.locator(".wg-mini-btn.is-ghost").first();
    if ((await hintButton.count()) > 0) {
      await hintButton.click({ force: true }).catch(() => {});
      await page.waitForTimeout(250);
    }

    const playButton = page.locator(".wg-action-btn.wg-action-play").last();
    if ((await playButton.count()) > 0) {
      let canPlay = !(await playButton.isDisabled().catch(() => true));
      if (!canPlay) {
        const firstCard = page.locator('.wg-hand-cards [role="listbox"] button').first();
        if ((await firstCard.count()) > 0) {
          await firstCard.click({ force: true }).catch(() => {});
          await page.waitForTimeout(250);
        }
        canPlay = !(await playButton.isDisabled().catch(() => true));
      }
      if (canPlay) {
        await playButton.click({ force: true });
        await page.locator(".wg-play-self .wg-card-face").first().waitFor({ state: "visible", timeout: 12_000 });
        played = true;
        return { bidActed, played };
      }
    }

    await page.waitForTimeout(400);
  }
}

async function verifyOfflineRecovery(page, context, roomId, timeoutMs = 45_000) {
  await context.setOffline(true);
  await page.waitForTimeout(22_000);
  await context.setOffline(false);

  const started = Date.now();
  let sawConnecting = false;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const runtimeClass = await page.locator(".wg-runtime-badge").first().getAttribute("class").catch(() => "");
    const roomRaw = await page.locator(".wg-room-id").first().innerText().catch(() => "");
    const nextRoomId = roomRaw.replace(/\D/g, "");
    if (runtimeClass?.includes("is-connecting")) {
      sawConnecting = true;
    }
    if (runtimeClass?.includes("is-live") && nextRoomId === roomId) {
      return { sawConnecting };
    }
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Offline recovery failed. sawConnecting=${sawConnecting} roomId=${nextRoomId}`);
    }
    await page.waitForTimeout(500);
  }
}

const serverPort = 3000;
const webPort = 5173;
const host = "127.0.0.1";

const server = spawnNpm(["run", "dev:server"], "server", { PORT: String(serverPort) });
const web = spawnNpm(
  ["run", "dev", "--workspace", "@wechat-game/web", "--", "--port", String(webPort), "--strictPort"],
  "web",
  { VITE_SERVER_URL: `http://${host}:${serverPort}` }
);

let browser;
try {
  await waitHttp(`http://${host}:${serverPort}/healthz`, 40_000);
  await waitHttp(`http://${host}:${webPort}/`, 40_000);

  browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://${host}:${webPort}/`, { waitUntil: "domcontentloaded" });
  const roomId = await waitForLiveRoom(page, 30_000);
  const progress = await progressBidAndPlay(page, 60_000);
  if (!progress.bidActed || !progress.played) {
    throw new Error(`Bid/play flow incomplete: ${JSON.stringify(progress)}`);
  }

  const recovery = await verifyOfflineRecovery(page, context, roomId, 45_000);
  if (!recovery.sawConnecting) {
    throw new Error("Offline recovery did not surface a connecting state.");
  }

  console.log("[e2e] smoke passed");
  process.exitCode = 0;
} catch (err) {
  console.error("[e2e] smoke failed:", err);
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {
    // ignore
  }
  stopping = true;
  await killTree(web.pid);
  await killTree(server.pid);
}
