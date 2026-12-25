/**
 * 真点账号页卡片右上角那颗「反代 8786 在线」pill，验证 0.1.10 修的 action 取值 bug。
 * 用法：node tools/ui-pill-test.mjs [--host=http://127.0.0.1:9270] [--debugPort=9335] [--roundtrip]
 *
 * 踩过的坑：pill 用的是 data-acc-relay，前端却把 dataset.accRelay2 当 action 发出去，
 * 拿到空 action，接口回「action 只能是 start 或 stop」。这个脚本依次点两下 pill：
 * 第一下应当只进确认态（提示里带「再点一次」），第二下真停，再点启动恢复。
 * 加 --roundtrip 才会真的停一下（默认只检查确认态，不打断 WL 调模型）。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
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
const DBG = Number(flags.debugPort ?? 9335);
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
let failed = 0;
const check = (ok, label, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${extra ? "  " + extra : ""}`);
};

async function loginCookie() {
  const r = await fetch(`${HOST}/api/login`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(8000)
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

const userDir = mkdtempSync(join(tmpdir(), "wl-pill-"));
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

  // 切到账号页，等列表渲出来
  await evalJs(`(() => { const t = document.querySelector('[data-tab="accounts"]'); if (t) t.click(); return true; })()`);
  await sleep(300);
  await evalJs(`loadAccounts()`);
  await sleep(1200);

  const pill = () => evalJs(`(() => {
    const b = document.querySelector('button[data-acc-relay]');
    return b ? { txt: b.textContent, act: b.dataset.accRelay || '', dis: b.disabled, msg: (document.getElementById('accMsg') || {}).textContent || '' } : { none: true };
  })()`);

  const p0 = await pill();
  check(!p0.none, "页面上找到了右上角 pill（data-acc-relay）", JSON.stringify(p0));
  check(p0.txt.includes("在线"), "pill 初始显示在线", p0.txt);

  // 第一下：只进确认态
  await evalJs(`(() => { document.querySelector('button[data-acc-relay]').click(); return true; })()`);
  await sleep(250);
  const p1 = await pill();
  check(p1.txt === "确认停止？", "第一下：pill 变成「确认停止？」", p1.txt);
  check(/再点一次就停掉这号的反代/.test(p1.msg), "第一下：提示要再点一次", p1.msg);
  check(!/action 只能是/.test(p1.msg), "第一下：没有「action 只能是 start 或 stop」", p1.msg);
  check(p1.dis === false, "第一下：按钮没被禁用（要能点第二次）");

  await sleep(4500);
  const p2 = await pill();
  check(/在线/.test(p2.txt), "4 秒不点：自动退回，仍在线", p2.txt);

  if (roundtrip) {
    await evalJs(`(() => { document.querySelector('button[data-acc-relay]').click(); return true; })()`);
    await sleep(250);
    await evalJs(`(() => { const b = document.querySelector('button[data-acc-relay]'); if (b) b.click(); return true; })()`);
    await sleep(7000);
    const p3 = await pill();
    check(/离线/.test(p3.txt), "两下：真停了（pill 变离线）", p3.txt + " | " + p3.msg);
    check(!/action 只能是/.test(p3.msg), "两下：没有 action 报错", p3.msg);
    await evalJs(`(() => { const b = document.querySelector('button[data-acc-relay]'); if (b) b.click(); return true; })()`);
    await sleep(14000);
    const p4 = await pill();
    check(/在线/.test(p4.txt), "点启动后恢复在线", p4.txt);
  }

  const state = await evalJs(`postJson('/plugins/buddy-credits/state', {})`);
  console.log("总分", state.accounts?.[0]?.total, "号数", (state.accounts || []).length, "relayOnline", JSON.stringify((state.accounts || []).map((a) => a.relayOnline)));
  if (roundtrip) check((state.accounts || []).every((a) => a.relayOnline), "state 里 relayOnline 全 true");
} finally {
  try { chrome?.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
console.log(failed ? `FAILED ${failed}` : "ALL PASS");
process.exitCode = failed ? 1 : 0;
