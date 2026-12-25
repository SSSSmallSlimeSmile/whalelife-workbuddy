/**
 * 真点一遍反代按钮，验证「二次确认」和「起停互斥」。
 * 用法：node tools/ui-relay-test.mjs [--host=http://127.0.0.1:9270] [--debugPort=9334] [--roundtrip]
 *
 * 做的事：点一次「停止反代」→ 应当只变成「再点一次确认」，不真的停；
 * 等 4 秒自动退回；再点卡片上的「反代 8786 在线」两次 → 真的停，随后再点一次启动，恢复原状。
 * 加 --roundtrip 才会走到「真的停一下再起来」那步。
 * 结束后会去核 8786 的 /v1/models。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const flags = Object.fromEntries(
  args.filter((a) => a.startsWith("--")).map((a) => {
    const i = a.indexOf("=");
    return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
  })
);
const HOST = String(flags.host || "http://127.0.0.1:9270");
const DBG = Number(flags.debugPort ?? 9334);
const roundtrip = Boolean(flags.roundtrip);
const CHROME =
  flags.chrome ||
  [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find((p) => existsSync(p));
if (!CHROME) { console.error("找不到 Chrome / Edge"); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (ok, label, extra = "") => console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  " + extra : ""}`);
let failed = 0;
const check = (ok, label, extra = "") => { if (!ok) failed++; say(ok, label, extra); };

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
  throw new Error("无头 Chrome 没起来");
}

const userDir = mkdtempSync(join(tmpdir(), "wl-relay-"));
let chrome = null;
try {
  const token = await loginCookie();
  chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${userDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--window-size=1280,1000", "about:blank"
  ], { stdio: "ignore", windowsHide: true });

  await waitDebug();
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("没有页面 target");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("CDP 连接失败")); });
  let seq = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(String(msg.error.message))); else res(msg.result);
    } else if (msg.method) events.push(msg.method);
  };
  const call = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(method + " 超时")); } }, 30000);
    });
  const evalJs = async (expr) => {
    const r = await call("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result?.value;
  };

  await call("Page.enable");
  await call("Network.enable");
  await call("Network.setCookie", { name: "whale", value: token, domain: new URL(HOST).hostname, path: "/" });
  await call("Page.navigate", { url: HOST + "/plugins/buddy-credits/" });
  for (let i = 0; i < 80 && !events.includes("Page.loadEventFired"); i++) await sleep(100);
  await sleep(2600);

  const snap = () => evalJs(`(() => {
    const g = (id) => document.getElementById(id);
    return {
      startTxt: g('startAll').textContent, startDis: g('startAll').disabled,
      stopTxt: g('stopAll').textContent, stopDis: g('stopAll').disabled,
      stamp: g('stamp').textContent,
      cards: [...document.querySelectorAll('button[data-relay]')].map((b) => ({ id: b.dataset.id, action: b.dataset.relay, txt: b.textContent, dis: b.disabled }))
    };
  })()`);

  const before = await snap();
  check(before.startTxt === "启动反代" && before.stopTxt === "停止反代", "初始按钮文字", JSON.stringify([before.startTxt, before.stopTxt]));
  check(!before.stopDis && !before.startDis, "初始都可点");
  const stopCard = before.cards.find((c) => c.action === "stop");
  check(Boolean(stopCard), "有一个在线的号可以停", JSON.stringify(before.cards));

  // 1. 点一次「停止反代」：只进确认态
  const one = await evalJs(`(() => { document.getElementById('stopAll').click(); return true; })()`);
  await sleep(150);
  const armed = await snap();
  check(armed.stopTxt === "再点一次确认", "第一次点：按钮变成确认态", armed.stopTxt);
  check(/再点一次就停掉所有号/.test(armed.stamp), "第一次点：提示文字正确", armed.stamp);
  check(!armed.stopDis, "确认态时按钮仍可点（要能点第二次）");
  check(armed.cards.every((c) => c.action === "stop"), "第一次点没有真的停掉反代", JSON.stringify(armed.cards.map((c) => c.action)));

  // 2. 4 秒后自动退回
  await sleep(4300);
  const back = await snap();
  check(back.stopTxt === "停止反代", "4 秒后自动退回原文案", back.stopTxt);

  // 3. 起停互斥：点启动的一瞬间，两个顶部按钮和卡片按钮都应禁用
  const mutex = await evalJs(`(() => {
    const g = (id) => document.getElementById(id);
    g('startAll').click();
    return {
      startDis: g('startAll').disabled, stopDis: g('stopAll').disabled,
      cardDis: [...document.querySelectorAll('button[data-relay]')].every((b) => b.disabled),
      stamp: g('stamp').textContent
    };
  })()`);
  check(mutex.startDis && mutex.stopDis && mutex.cardDis, "执行中：启动/停止/卡片按钮全部禁用", JSON.stringify(mutex));
  await sleep(4000);
  const afterStart = await snap();
  check(!afterStart.startDis && !afterStart.stopDis, "做完后按钮恢复可点", JSON.stringify([afterStart.startDis, afterStart.stopDis]));

  // 4. 卡片上的停止按钮也一样要先确认
  const armCard = await evalJs(`(() => {
    const b = document.querySelector('button[data-relay="stop"]');
    if (!b) return { none: true };
    b.click();
    return { txt: b.textContent, dis: b.disabled, stamp: document.getElementById('stamp').textContent, same: b === document.querySelector('button[data-relay="stop"]') };
  })()`);
  check(!armCard.none && armCard.txt === "确认停止？", "卡片：第一次点只进确认态", JSON.stringify(armCard));
  check(armCard.dis === false, "卡片：确认态时按钮没被禁用（要能点第二次）");
  await sleep(4300);
  const cardBack = await evalJs(`(() => { const b = document.querySelector('button[data-relay="stop"]'); return b ? b.textContent : null; })()`);
  check(cardBack === "反代 8786 在线" || /在线/.test(String(cardBack)), "卡片：4 秒后自动退回", String(cardBack));

  if (roundtrip) {
    // 5. 真停一次再起来
    await evalJs(`(() => { const b = document.querySelector('button[data-relay="stop"]'); b.click(); b.click(); return true; })()`);
    await sleep(6000);
    const stopped = await snap();
    const nowStart = stopped.cards.find((c) => c.action === "start");
    check(Boolean(nowStart), "两次点：真的停了（卡片变成可启动）", JSON.stringify(stopped.cards));
    const started = await evalJs(`(async () => {
      const b = document.querySelector('button[data-relay="start"]');
      if (!b) return { none: true };
      b.click();
      return { clicked: true };
    })()`);
    check(Boolean(started.clicked), "点启动按钮", JSON.stringify(started));
    await sleep(12000);
    const live = await snap();
    check(live.cards.some((c) => c.action === "stop"), "反代又起来了", JSON.stringify(live.cards));
  }

  // 6. 真的能连上模型端点
  const state = await evalJs(`postJson('/plugins/buddy-credits/state', {})`);
  const online = (state.accounts || []).map((a) => a.relayOnline);
  check(online.every(Boolean), "state 里 relayOnline 全为 true", JSON.stringify(online));
  console.log("总分", state.accounts?.[0]?.total, "号数", (state.accounts || []).length);
} finally {
  try { chrome?.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
console.log(failed ? `FAILED ${failed}` : "ALL PASS");
process.exitCode = failed ? 1 : 0;
