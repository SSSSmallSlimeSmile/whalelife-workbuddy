/**
 * 无头 Chrome 截 WL 插件页的图。
 * 用法：node tools/ui-shot.mjs [输出png] [--path=/plugins/buddy-credits/] [--wait=2500] [--width=1280]
 * 可加 --eval="<js>"：加载完先执行这段（比如点某个按钮/切页签）再截。
 *
 * 本机控制台（回环、没设访问密码）POST /api/login {} 就会发 whale=<token> cookie，
 * 这里拿它塞进无头 Chrome，再整页截图——等于人打开「插件页」看到的样子。
 * 只读：不点按钮、不改配置，截完就把 Chrome 收掉。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((a) => a.startsWith("--")).map((a) => {
    const i = a.indexOf("=");
    return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  })
);
const positional = args.filter((a) => !a.startsWith("--"));
const out = resolve(positional[0] || "ui.png");
const pagePath = String(flags.path || "/plugins/buddy-credits/");
const waitMs = Number(flags.wait ?? 2500);
const width = Number(flags.width ?? 1280);
const height = Number(flags.height ?? 1000);

const HOST = String(flags.host || "http://127.0.0.1:9270");
const DBG = Number(flags.debugPort ?? 9333);
const CHROME =
  flags.chrome ||
  [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find((p) => existsSync(p));

if (!CHROME) {
  console.error("找不到 Chrome / Edge");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loginCookie() {
  const r = await fetch(`${HOST}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(8000)
  });
  const raw = r.headers.getSetCookie ? r.headers.getSetCookie().join("\n") : r.headers.get("set-cookie") || "";
  const m = /whale=([^;]+)/.exec(raw);
  if (!m) throw new Error(`登录没拿到 cookie（HTTP ${r.status}）`);
  return m[1];
}

async function waitDebug() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${DBG}/json/version`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return await r.json();
    } catch {}
    await sleep(120);
  }
  throw new Error("无头 Chrome 没起来（调试端口不通）");
}

let ok = false;
let chrome = null;
const userDir = mkdtempSync(join(tmpdir(), "wl-shot-"));
try {
  const token = await loginCookie();
  chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${DBG}`,
      `--user-data-dir=${userDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      "about:blank"
    ],
    { stdio: "ignore", windowsHide: true }
  );

  await waitDebug();
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("没有可用的页面 target");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error("CDP 连接失败"));
  });

  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(String(msg.error.message)));
      else res(msg.result);
    } else if (msg.method) events.push(msg.method);
  };
  const call = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          rej(new Error(`${method} 超时`));
        }
      }, 20000);
    });

  await call("Page.enable");
  await call("Network.enable");
  await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await call("Network.setCookie", { name: "whale", value: token, domain: new URL(HOST).hostname, path: "/" });

  await call("Page.navigate", { url: HOST + pagePath });
  for (let i = 0; i < 60 && !events.includes("Page.loadEventFired"); i++) await sleep(100);
  await sleep(waitMs);
  if (flags.eval) {
    await call("Runtime.evaluate", { expression: String(flags.eval), awaitPromise: true });
    await sleep(1200);
  }

  let shot;
  try {
    const m = await call("Page.getLayoutMetrics");
    const cs = m.cssContentSize || m.contentSize;
    shot = await call("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.ceil(cs.height), scale: 1 }
    });
  } catch {
    shot = await call("Page.captureScreenshot", { format: "png" });
  }

  const buf = Buffer.from(shot.data, "base64");
  writeFileSync(out, buf);
  ok = true;
  console.log(`截图 ${out}  ${buf.length} 字节  ${pagePath}`);
} finally {
  try {
    chrome?.kill();
  } catch {}
  await sleep(400);
  try {
    rmSync(userDir, { recursive: true, force: true });
  } catch {}
  if (!ok) process.exitCode = 1;
}
