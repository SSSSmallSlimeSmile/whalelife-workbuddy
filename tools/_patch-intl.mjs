// 一次性补丁：给 index.ts 接上国际版（workbuddy.ai / wb-proxy）。跑完可删。
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = dirname(dirname(fileURLToPath(import.meta.url)));
const IDX = join(HERE, "index.ts");
const PROXY = join(HERE, "intl", "wb-proxy.mjs");

let src = readFileSync(IDX, "utf8");
const log = [];
function ed(label, find, replace, expect = 1) {
  let n = 0, i = 0;
  while ((i = src.indexOf(find, i)) >= 0) { n++; i += find.length; }
  if (n !== expect) throw new Error(`[${label}] 命中 ${n} 次，期望 ${expect}`);
  src = src.split(find).join(replace);
  log.push(`${label} ×${n}`);
}

// ── 1. 常量
ed("const", `const BASE_PORT = 8786;`,
`const BASE_PORT = 8786;
const INTL_PORT = 8377;
const INTL_DIR = join(homedir(), ".wb-proxy");
const INTL_AUTH = join(INTL_DIR, "auth.json");
const API_INTL = "https://www.workbuddy.ai/v2/billing/meter/get-user-resource";
const API_INTL_CHECKIN = "https://www.workbuddy.ai/v2/billing/meter/checkin-activity-status";`);

// ── 2. discoverAccounts：cn 补 port/kind，末尾加 intl
ed("discover", `      add(full, idx(name));
    } catch {}
  }
  return found;
}`,
`      add(full, idx(name));
    } catch {}
  }
  for (let i = 0; i < found.length; i++) if (!Number(found[i].port)) found[i].port = BASE_PORT + i;
  if (existsSync(INTL_AUTH)) {
    found.push({
      id: "intl",
      label: "国际版",
      kind: "intl",
      port: INTL_PORT,
      home: INTL_DIR,
      credentialPath: INTL_AUTH,
      hasCred: true,
      removable: false
    });
  }
  return found;
}`);

// ── 3. 端口帮助函数
ed("portOf", `/** 反代端口：号 1 是 8786，号 2 是 8787，跟 反代开关.ps1 的顺排一致 */
function accountPort(index: number) {
  return BASE_PORT + Math.max(0, index);
}`,
`/** 反代端口：号 1 是 8786，号 2 是 8787，跟 反代开关.ps1 的顺排一致；国际版固定 8377 */
function accountPort(index: number) {
  return BASE_PORT + Math.max(0, index);
}
function portOf(account: any, index: number) {
  const p = Number(account?.port);
  return Number.isFinite(p) && p > 0 ? p : accountPort(index);
}
function isIntl(account: any) {
  return account?.kind === "intl";
}
function jwtUid(token: string) {
  try {
    const p = String(token || "").split(".")[1];
    if (!p) return "";
    const padded = p.padEnd(p.length + ((4 - (p.length % 4)) % 4), "=");
    const j = JSON.parse(Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    return String(j?.sub || "");
  } catch {
    return "";
  }
}`);

// ── 4. headers 支持 intl
ed("headers", `function headers(token: string, uid: string) {
  return {
    "content-type": "application/json",
    accept: "application/json, text/plain, */*",
    "x-requested-with": "XMLHttpRequest",
    origin: "https://www.codebuddy.cn",
    referer: "https://www.codebuddy.cn/",
    "user-agent": "CLI/2.63.2 CodeBuddy/2.63.2",
    "x-codebuddy-request": "1",
    "accept-language": "zh-CN",
    "x-machine-id": deriveStableId(uid, "machine"),
    "x-session-id": deriveStableId(uid, "session"),
    authorization: \`Bearer \${token}\`,
    "x-user-id": uid
  };
}`,
`function headers(token: string, uid: string, kind = "cn"): Record<string, string> {
  if (kind === "intl") {
    return {
      "content-type": "application/json",
      accept: "application/json, text/plain, */*",
      authorization: \`Bearer \${token}\`,
      ...(uid ? { "x-user-id": uid } : {}),
      "x-requested-with": "XMLHttpRequest",
      origin: "https://www.workbuddy.ai",
      referer: "https://www.workbuddy.ai/"
    };
  }
  return {
    "content-type": "application/json",
    accept: "application/json, text/plain, */*",
    "x-requested-with": "XMLHttpRequest",
    origin: "https://www.codebuddy.cn",
    referer: "https://www.codebuddy.cn/",
    "user-agent": "CLI/2.63.2 CodeBuddy/2.63.2",
    "x-codebuddy-request": "1",
    "accept-language": "zh-CN",
    "x-machine-id": deriveStableId(uid, "machine"),
    "x-session-id": deriveStableId(uid, "session"),
    authorization: \`Bearer \${token}\`,
    "x-user-id": uid
  };
}`);

// ── 5. fetchAccount：端口 + intl 分支
ed("fa-port", `  out.port = accountPort(index);`, `  out.port = portOf(account, index);`);

ed("fa-cred", `  if (!cred.accessToken || !cred.uid) {
    out.error = "凭证缺字段";
    return out;
  }
  out.loggedIn = true;
  out.nickname = cred.nickname || "";
  out.uid = cred.uid;
  out.domain = cred.domain || "";`,
`  const intl = isIntl(account);
  const uid = intl ? jwtUid(String(cred.accessToken || "")) : String(cred.uid || "");
  if (!cred.accessToken || !uid) {
    out.error = intl ? "国际版登录态里解不出 accessToken / uid，重新登录一次" : "凭证缺字段";
    return out;
  }
  out.loggedIn = true;
  out.kind = intl ? "intl" : "cn";
  out.nickname = cred.nickname || "";
  out.uid = uid;
  out.domain = cred.domain || (intl ? "workbuddy.ai" : "");`);

ed("fa-fetch", `    const res = await fetch(API, { method: "POST", headers: headers(cred.accessToken, cred.uid), body: "{}", signal: AbortSignal.timeout(20000) });`,
`    const res = await fetch(intl ? API_INTL : API, { method: "POST", headers: headers(String(cred.accessToken), uid, intl ? "intl" : "cn"), body: "{}", signal: AbortSignal.timeout(20000) });`);

// ── 6. 端口归属：wb-proxy 也算
ed("portOwner", `isWb: /waygate/i.test(cmd)`, `isWb: /waygate|wb-proxy/i.test(cmd)`);

// ── 7. 进程与命令助手
ed("spawnNode", `const LOGIN_URL = /https?:\\/\\/[^\\s"'<>]+/;`,
`/** 国际版的脚本就在仓库 intl/ 下，直接用 node 跑，不依赖任何外部命令 */
function intlScript(name: string) {
  return join(HERE, "intl", name);
}
function intlEnv(account: any) {
  return { WB_AUTH_FILE: String(account?.credentialPath || "") || INTL_AUTH };
}
/** 跑一个后台 node 进程（用 spawnNode 起反代/登录时不用 wb） */
function spawnNode(args: string[], env: Record<string, string>, logName: string, fresh = false) {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = join(LOG_DIR, safeName(logName) + ".log");
  if (fresh) {
    try {
      writeFileSync(log, "", "utf8");
    } catch {}
  } else {
    shrinkLog(log);
  }
  const fd = openSync(log, "a");
  const opts: any = { windowsHide: true, stdio: ["ignore", fd, fd], env: { ...process.env, ...env } };
  const child = spawn(process.execPath, args, opts);
  child.on("error", () => {});
  try {
    closeSync(fd);
  } catch {}
  return { child, log };
}
/** 同步等一个 node 脚本跑完（签到用） */
function runNode(args: string[], env: Record<string, string>) {
  const opts: any = { windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...env } };
  return new Promise<{ code: number; out: string; err: string; error: string }>((resolve) => {
    execFile(process.execPath, args, opts, (error: any, stdout, stderr) => {
      const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
      resolve({ code, out: String(stdout || ""), err: String(stderr || ""), error: error ? String(error.message || error) : "" });
    });
  });
}
const LOGIN_URL = /https?:\\/\\/[^\\s"'<>]+/;`);

// ── 8. 起停反代
ed("start-port", `async function startRelay(account: any, index: number) {
  const port = accountPort(index);`, `async function startRelay(account: any, index: number) {
  const port = portOf(account, index);`);

ed("start-spawn", `  const home = accountHome(account);
  if (!home || !existsSync(home)) return { ok: false, port, error: "找不到这个号的 waygate 目录（" + (home || "空") + "）" };
  const { log } = spawnWb(["--port", String(port), "--verbose"], home, "relay-" + port);`,
`  const home = accountHome(account);
  const intl = isIntl(account);
  if (!intl && (!home || !existsSync(home))) return { ok: false, port, error: "找不到这个号的 waygate 目录（" + (home || "空") + "）" };
  const { log } = intl
    ? spawnNode([intlScript("wb-proxy.mjs"), "serve", "--port", String(port)], intlEnv(account), "relay-" + port)
    : spawnWb(["--port", String(port), "--verbose"], home, "relay-" + port);`);

ed("start-msg", `    error: "wb 起来了但 " + port + " 十秒内没在听"`, `    error: "反代起来了但 " + port + " 十秒内没在听"`);

ed("stop-port", `async function stopRelay(account: any, index: number) {
  const port = accountPort(index);`, `async function stopRelay(account: any, index: number) {
  const port = portOf(account, index);`);

// ── 9. 自愈
ed("heal-port", `      const port = accountPort(i);
      if (await probePort(port)) {`, `      const port = portOf(a, i);
      if (await probePort(port)) {`);

ed("heal-spawn", `      try {
        spawnWb(["--port", String(port), "--verbose"], String(a.home || accountHome(a)), "relay-" + port);
        healed.push(a.id + ":" + port);
      } catch {}`,
`      try {
        if (isIntl(a)) {
          spawnNode([intlScript("wb-proxy.mjs"), "serve", "--port", String(port)], intlEnv(a), "relay-" + port);
        } else {
          spawnWb(["--port", String(port), "--verbose"], String(a.home || accountHome(a)), "relay-" + port);
        }
        healed.push(a.id + ":" + port);
      } catch {}`);

// ── 10. 登录
ed("login-intl", `  const started = spawnWb(["login"], home, "login-" + account.id, true);`,
`  const intlAcc = isIntl(account);
  const started = intlAcc
    ? spawnNode([intlScript("wb-proxy.mjs"), "login"], intlEnv(account), "login-" + account.id, true)
    : spawnWb(["login"], home, "login-" + account.id, true);`);

ed("login-cred", `    const cred = join(home, "wb", "credential.json");`,
`    const cred = intlAcc ? String(account.credentialPath || INTL_AUTH) : join(home, "wb", "credential.json");`);

// ── 11. 签到：intl 走自己的接口
ed("ci-sig", `async function readCheckinOne(id: string, home: string | undefined, force = false) {
  const store = readCheckinStore();
  const cached = store.byId[String(id)];
  if (!force && cached && cached.at && Date.now() - Number(cached.at) < 300000) return cached;
  const r = home ? await runWb(["status", "--json"], home) : await runWb(["status", "--json"]);`,
`async function intlCheckinStatus(account: any) {
  const cred = readJson(String(account?.credentialPath || INTL_AUTH), null) || {};
  const token = String(cred.accessToken || "");
  if (!token) throw new Error("国际版登录态里没有 accessToken");
  const uid = jwtUid(token);
  const res = await fetch(API_INTL_CHECKIN, { method: "POST", headers: headers(token, uid, "intl"), body: "{}", signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(\`HTTP \${res.status}\`);
  }
  if (!res.ok || (typeof j?.code === "number" && j.code !== 0)) throw new Error(j?.msg || \`HTTP \${res.status}\`);
  const d = j?.data || {};
  return {
    todayCheckedIn: !!d.today_checked_in,
    streak: Number(d.streak_days ?? 0) || 0,
    todayCredit: Number(d.daily_credit ?? 0) || 0,
    totalCredits: Number(d.total_credits ?? 0) || 0
  };
}
async function readCheckinOne(id: string, target?: any, force = false) {
  const store = readCheckinStore();
  const cached = store.byId[String(id)];
  if (!force && cached && cached.at && Date.now() - Number(cached.at) < 300000) return cached;
  const acc = target && typeof target === "object" ? target : null;
  if (acc && isIntl(acc)) {
    let snap: any;
    try {
      const s = await intlCheckinStatus(acc);
      snap = { at: Date.now(), id: String(id), ok: true, ...s, activityName: "", error: "" };
    } catch (e: any) {
      snap = { at: Date.now(), id: String(id), ok: false, todayCheckedIn: false, streak: 0, todayCredit: 0, totalCredits: 0, activityName: "", error: String(e?.message || e).slice(0, 300) };
    }
    store.byId[String(id)] = snap;
    store.at = snap.at;
    writeJson(CHECKIN_FILE, store);
    return snap;
  }
  const home = typeof target === "string" ? target : "";
  const r = home ? await runWb(["status", "--json"], home) : await runWb(["status", "--json"]);`);

ed("ci-call", `async function readCheckin(force = false) {
  return readCheckinOne("wb1", undefined, force);
}`,
`async function readCheckin(force = false) {
  const list = loadAccounts();
  const first = list.find((a) => String(a.id) === "wb1") || list[0];
  return first ? readCheckinOne(String(first.id), first, force) : readCheckinOne("wb1", undefined, force);
}`);

ed("checkin-one", `  const r = await runWb(["checkin"], hit.home);
  const status = await readCheckinOne(hit.id, hit.home, true);`,
`  const r = isIntl(hit)
    ? await runNode([intlScript("wb-intl-checkin.mjs")], intlEnv(hit))
    : await runWb(["checkin"], hit.home);
  const status = await readCheckinOne(hit.id, hit, true);`);

// ── 12. 账号概览
ed("overview-port", `    const port = accountPort(i);
    const info: any = {`, `    const port = portOf(a, i);
    const info: any = {`);

ed("overview-kind", `      relayOnline: await probePort(port)
    };`, `      relayOnline: await probePort(port),
      kind: isIntl(a) ? "intl" : "cn"
    };`);

// ── 13. 日志路由
ed("log-port", `? join(LOG_DIR, safeName("login-" + list[index].id) + ".log")
        : join(LOG_DIR, "relay-" + accountPort(index) + ".log");`,
`? join(LOG_DIR, safeName("login-" + list[index].id) + ".log")
        : join(LOG_DIR, "relay-" + portOf(list[index], index) + ".log");`);

// ── 14. 页面上的「海外版」标记
ed("card-kind", `  const sub = (a.nickname && a.nickname !== a.label) ? '<span class="sub">' + esc(a.label) + '</span>' : '';`,
`  const sub = (a.nickname && a.nickname !== a.label ? '<span class="sub">' + esc(a.label) + '</span>' : '')
    + (a.kind === 'intl' ? '<span class="sub">海外版</span>' : '');`);

ed("acc-kind", `  const who = a.nickname ? esc(a.nickname) : (a.hasCred ? '凭证里没昵称' : '未登录');`,
`  const who = (a.nickname ? esc(a.nickname) : (a.hasCred ? '凭证里没昵称' : '未登录')) + (a.kind === 'intl' ? ' · 海外版' : '');`);

writeFileSync(IDX, src, "utf8");
console.log(log.join("\n"));
console.log("---");
console.log("accountPort 剩余出现:", (src.match(/accountPort\(/g) || []).length);
console.log("index.ts 字节:", Buffer.byteLength(src, "utf8"));
execFileSync(process.execPath, ["--check", IDX], { stdio: "inherit" });

// ── wb-proxy.mjs：Windows 上 `open` 不存在，exec 的 error 没人接会让进程崩
if (existsSync(PROXY)) {
  let p = readFileSync(PROXY, "utf8");
  const find = "  exec(`open ${JSON.stringify(d.authUrl)}`);";
  if (p.includes(find)) {
    p = p.replace(find, `  try {
    if (process.platform === "win32") {
      exec(\`cmd /c start \\"\\" \${JSON.stringify(d.authUrl)}\`, () => {});
    } else {
      exec(\`open \${JSON.stringify(d.authUrl)}\`, () => {});
    }
  } catch {}`);
    writeFileSync(PROXY, p, "utf8");
    console.log("wb-proxy.mjs: 打开浏览器的调用改成跨平台 + 吞掉错误");
  } else {
    console.log("wb-proxy.mjs: 没找到 exec 那行（可能已改过）");
  }
  execFileSync(process.execPath, ["--check", PROXY], { stdio: "inherit" });
}
