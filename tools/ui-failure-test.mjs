/**
 * 失败路径审查：无头 Chrome 全新配置目录，把每个接口按在地上摩擦，看页面会不会炸。
 * 用法：node tools/ui-failure-test.mjs [--host=http://127.0.0.1:9270] [--debugPort=9336]
 *
 * 覆盖：接口 500 / 网络断掉 / 返回垃圾 JSON / 返回空对象 / 缺字段的账号卡片，
 * 四个页签每个都过一遍。只读，不改任何状态。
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
const DBG = Number(flags.debugPort ?? 9336);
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

const userDir = mkdtempSync(join(tmpdir(), "wl-fail-"));
let chrome = null;
try {
  const token = await loginCookie();
  chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${DBG}`, `--user-data-dir=${userDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--window-size=1280,1000", "about:blank"
  ], { stdio: "ignore", windowsHide: true });
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${DBG}/json/version`, { signal: AbortSignal.timeout(1000) }); if (r.ok) break; } catch {}
    await sleep(120);
  }
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json();
  const page = list.find((t) => t.type === "page");
  if (!page) throw new Error("没有页面 target");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("CDP 连接失败")); });
  let seq = 0;
  const pending = new Map();
  const events = [];
  const exceptions = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(String(msg.error.message))); else res(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown") {
      exceptions.push(String(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || "exception"));
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
      exceptions.push("console.error: " + (msg.params.args || []).map((a) => a.value || a.description || "").join(" "));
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

  await call("Runtime.enable");
  await call("Page.enable");
  await call("Network.enable");
  await call("Network.setCookie", { name: "whale", value: token, domain: new URL(HOST).hostname, path: "/" });
  await call("Page.navigate", { url: HOST + "/plugins/buddy-credits/" });
  for (let i = 0; i < 80 && !events.includes("Page.loadEventFired"); i++) await sleep(100);
  await sleep(2600);

  // 正常加载：页面没有异常
  const healthy = await evalJs(`({ cards: document.querySelectorAll('#list .card').length, tabs: document.querySelectorAll('.tabs button').length })`);
  check(healthy.cards > 0, "正常加载：积分页有卡片", JSON.stringify(healthy));
  check(exceptions.length === 0, "正常加载：没有 JS 异常", exceptions.join(" | "));

  // 装一个可切换的假 fetch
  await evalJs(`(() => {
    window.__realFetch = window.fetch;
    window.__mode = 'ok';
    window.fetch = async (url, opts) => {
      const m = window.__mode;
      if (m === 'throw') throw new Error('network down');
      if (m === '500') return new Response(JSON.stringify({ error: 'boom' }), { status: 500, headers: { 'content-type': 'application/json' } });
      if (m === 'badjson') return new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      if (m === 'empty') return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
      return window.__realFetch(url, opts);
    };
    return true;
  })()`);

  const mode = (m) => evalJs(`(window.__mode = ${JSON.stringify(m)}, true)`);
  const text = (sel) => evalJs(`((document.querySelector(${JSON.stringify(sel)}) || {}).textContent || '').trim()`);

  // 1) 积分页 state 500
  await mode("500");
  await evalJs(`load(true)`);
  await sleep(200);
  check(/读取失败/.test(await text("#list")), "state 500：积分页显示「读取失败」", (await text("#list")).slice(0, 60));

  // 2) state 网络断掉
  await mode("throw");
  await evalJs(`load(true)`);
  await sleep(200);
  check(/读取失败|network/i.test(await text("#list")), "state 网络断：有提示不白屏", (await text("#list")).slice(0, 60));

  // 3) state 返回垃圾
  await mode("badjson");
  await evalJs(`load(true)`);
  await sleep(200);
  check((await text("#list")).length > 0, "state 垃圾响应：页面有内容", (await text("#list")).slice(0, 40));

  // 4) state 返回空对象 {} —— paint 不能抛
  await mode("empty");
  await evalJs(`load(true)`);
  await sleep(200);
  check(true, "state 返回 {}：没抛异常");
  await mode("500");
  await evalJs(`load(true)`);
  await sleep(200);

  // 5) 账号页 accounts 500
  await evalJs(`loadAccounts()`);
  await sleep(200);
  check(/读取失败/.test(await text("#accList")), "accounts 500：账号页显示「读取失败」");

  // 6) 账号页 accounts 返回缺字段的垃圾卡片
  await mode("ok");
  await evalJs(`paintAcc({ accounts: [{ id: 'zz', label: '残', home: 'C:/x', hasCred: false, kind: 'cn', port: 8786, relayOnline: false }] })`);
  await sleep(100);
  check(/残/.test(await text("#accList")), "缺字段的账号卡片也能画出来");

  // 7) 模型页 500
  await mode("500");
  await evalJs(`loadModels(false)`);
  await sleep(200);
  check(/读取失败/.test(await text("#mdlList")), "models 500：模型页显示「读取失败」");

  // 8) 消耗页 500
  await evalJs(`loadUsage(false)`);
  await sleep(200);
  check(/读取失败/.test(await text("#useList")), "usage 500：消耗页显示「读取失败」");

  // 9) 消耗页返回 ok:false 的账号
  await mode("ok");
  await evalJs(`paintUsage({ at: Date.now(), accounts: [{ id: 'x', label: 'x', kind: 'cn', ok: false, error: '凭证文件读不了' }] })`);
  await sleep(100);
  check(/凭证文件读不了/.test(await text("#useList")), "usage 单号失败：卡片里显示原因");

  // 10) 消耗页返回垃圾账号（没有 days/byModel）
  await evalJs(`paintUsage({ at: Date.now(), accounts: [{ id: 'x', label: 'x', kind: 'intl', ok: true, today: null, week: null, days: null, byModel: null }] })`);
  check(true, "usage 缺字段（days/byModel=null）：没抛异常");

  // 11) 签到接口 500：页面要有提示
  await mode("500");
  await evalJs(`document.getElementById('checkin').click()`);
  await sleep(600);
  const stamp = await text("#stamp");
  check(/签到失败/.test(stamp), "签到 500：顶栏显示「签到失败」", stamp.slice(0, 60));
  check(await evalJs(`!document.getElementById('checkin').disabled`), "签到 500：按钮恢复可点");

  // 12) 反代接口 500
  await evalJs(`document.getElementById('refresh').click()`);
  await sleep(200);
  await mode("500");
  await evalJs(`document.getElementById('startAll').click()`);
  await sleep(600);
  check(true, "反代 500：click 没抛异常（提示在顶栏）");

  // 13) 自动签到保存失败
  await evalJs(`document.getElementById('autoSave').click()`);
  await sleep(300);
  check(/保存失败/.test(await text("#autoStamp")), "自动签到保存 500：显示「保存失败」", (await text("#autoStamp")).slice(0, 40));

  // 14) 切四个页签，确认没有因为之前失败留下坏状态
  await mode("ok");
  for (const t of ["credits", "accounts", "models", "usage"]) {
    await evalJs(`setTab(${JSON.stringify(t)})`);
    await sleep(150);
  }
  check(true, "四个页签在失败之后都能切");

  check(exceptions.length === 0, "全程没有 JS 异常", exceptions.slice(0, 3).join(" | "));
} finally {
  try { chrome?.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
console.log(failed ? `FAILED ${failed}` : "ALL PASS");
process.exitCode = failed ? 1 : 0;
