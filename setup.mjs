#!/usr/bin/env node
/**
 * WorkBuddy 插件一键安装：把 buddy-credits 放进 WL 插件目录，给面板写账号表，
 * 再把本机已登录的 waygate-workbuddy 账号逐个接进 WL 模型配置。
 *
 * 先装好 waygate-workbuddy（npm i -g waygate-workbuddy）并用 wb login 登录。
 * 用法：
 *   node setup.mjs                      自动找 WL 目录
 *   node setup.mjs --wl-dir D:\WhaleLife\whalelife
 *   node setup.mjs --no-provider        只装积分面板插件，不接模型
 *   node setup.mjs --bind               顺便把 WL 对话绑定到第一个 WorkBuddy 模型
 *   node setup.mjs --qwen               额外加 qwen4-max（看图用）
 *   node setup.mjs --test               保存后让 WL 跑一次模型测试
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const isWlRoot = (dir) => existsSync(join(dir, "core")) && existsSync(join(dir, "plugins"));

/** 找 WhaleLife 根目录：--wl-dir > 环境变量 > 脚本所在位置反推 > 常见盘符 */
function findWl() {
  const candidates = [arg("--wl-dir", ""), process.env.WHALELIFE_DIR || "", resolve(HERE, "..", "..")];
  const names = [join("WhaleLife", "whalelife"), "whalelife-main", "whalelife", join("WhaleLife", "whalelife-main")];
  for (const d of ["C", "D", "E", "F", "G", "H", "I", "J", "K"]) {
    for (const n of names) candidates.push(`${d}:\\${n}`);
  }
  candidates.push(join(homedir(), "whalelife-main"));
  const seen = new Set();
  for (const c of candidates) {
    if (!c) continue;
    const r = resolve(c);
    if (seen.has(r)) continue;
    seen.add(r);
    if (isWlRoot(r)) return r;
  }
  return "";
}

const WAYGATE_NUM = /^\.waygate(\d+)$/;
/** 只认 .waygate 和 .waygate<数字>；.waygate.bak 这类备份目录不算一个号（跟面板口径一致） */
function findWaygateHomes() {
  const home = homedir();
  const out = [];
  const push = (dir, num) => {
    if (!existsSync(join(dir, "wb", "credential.json"))) return;
    out.push({ dir, num, label: num === 1 ? "号 1" : `号 ${num}` });
  };
  push(join(home, ".waygate"), 1);
  let names = [];
  try {
    names = readdirSync(home).filter((n) => WAYGATE_NUM.test(n));
  } catch {}
  names.sort((a, b) => Number(a.match(WAYGATE_NUM)[1]) - Number(b.match(WAYGATE_NUM)[1]));
  for (const n of names) {
    const dir = join(home, n);
    try {
      if (statSync(dir).isDirectory()) push(dir, Number(n.match(WAYGATE_NUM)[1]));
    } catch {}
  }
  return out.sort((a, b) => a.num - b.num);
}

/** wb 打印的 sk-wb-… 落在哪：常见文件名优先，再在 wb 目录里扫一遍 */
function findKey(homeDir) {
  const wbDir = join(homeDir, "wb");
  for (const f of ["key", "key.txt", "api-key", "apikey", "secret", "key.json"]) {
    const p = join(wbDir, f);
    if (!existsSync(p)) continue;
    try {
      const raw = readFileSync(p, "utf8");
      const m = raw.match(/sk-wb-[A-Za-z0-9._-]+/);
      if (m) return m[0];
      if (f === "key" && raw.trim()) return raw.trim();
    } catch {}
  }
  let files = [];
  try {
    files = readdirSync(wbDir);
  } catch {
    return "";
  }
  for (const f of files) {
    const p = join(wbDir, f);
    try {
      if (!statSync(p).isFile() || statSync(p).size > 65536) continue;
      const m = readFileSync(p, "utf8").match(/sk-wb-[A-Za-z0-9._-]+/);
      if (m) return m[0];
    } catch {}
  }
  return "";
}

/** 端口从 8786 起顺排，跳过已经被别的程序占着的 */
async function pickPorts(homes) {
  const occupied = new Set();
  try {
    const r = spawnSync("powershell", ["-NoProfile", "-Command", "(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue).LocalPort -join ','"], { encoding: "utf8" });
    for (const p of String(r.stdout || "").trim().split(",")) {
      const n = Number(p);
      if (Number.isFinite(n)) occupied.add(n);
    }
  } catch {}
  /** 端口被占 ≠ 是别人的：这个号自己的 wb serve 就在 8786 上。用它的 key 探一下，认得出就照用 */
  const own = new Map();
  const servesHome = async (port, key) => {
    if (!key) return false;
    if (!own.has(port)) own.set(port, new Set());
    const cache = own.get(port);
    if (cache.has(key)) return true;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/models`, {
        headers: { authorization: `Bearer ${key}` },
        signal: AbortSignal.timeout(2000)
      });
      if (res.ok) {
        cache.add(key);
        return true;
      }
    } catch {}
    return false;
  };
  const ports = [];
  let p = 8786;
  while (ports.length < homes.length && p < 8786 + 50) {
    const key = findKey(homes[ports.length].dir);
    if (!occupied.has(p) || (await servesHome(p, key))) ports.push(p);
    p++;
  }
  return ports;
}

const wl = findWl();
if (!wl) {
  console.error("没找到 WhaleLife 目录。用 --wl-dir 指定，例如：node setup.mjs --wl-dir D:\\WhaleLife\\whalelife");
  process.exit(1);
}
console.log("WL 目录:", wl);

// 1. 装积分面板插件（脚本在仓库根、或在包内的 buddy-credits 子目录，两种都认）
const srcDir = existsSync(join(HERE, "buddy-credits", "index.ts")) ? join(HERE, "buddy-credits") : HERE;
const target = join(wl, "plugins", "buddy-credits");
/** junction / 目录联接也算同一个目录：比 realpath，比不了再比字符串 */
const samePath = (a, b) => {
  try {
    return realpathSync.native(a) === realpathSync.native(b);
  } catch {
    return resolve(a) === resolve(b);
  }
};
if (samePath(srcDir, target)) {
  console.log("插件已经在 WL 插件目录里（junction 或就地运行），跳过复制：", target);
} else {
  mkdirSync(target, { recursive: true });
  // 整个插件目录一起搬（index.ts / plugin.yaml / README.md / intl/ / tools/ …），
  // 只跳过运行数据和版本库、依赖目录——0.1.11 起 index.ts 要按相对位置找 intl/wb-proxy.mjs，只拷三个文件会坏。
  const SKIP = new Set(["data", ".git", "node_modules"]);
  let copied = 0;
  for (const name of readdirSync(srcDir)) {
    if (SKIP.has(name)) continue;
    const from = join(srcDir, name);
    try { if (statSync(from).isDirectory() && SKIP.has(name)) continue; } catch { continue; }
    cpSync(from, join(target, name), { recursive: true });
    copied++;
  }
  console.log(`已安装插件：${target}（${copied} 个条目）`);
}

// 2. 账号表：不管接不接模型，面板都得知道去哪读凭证
const homes = findWaygateHomes();
const cfgDir = join(target, "data");
const cfgFile = join(cfgDir, "config.json");
mkdirSync(cfgDir, { recursive: true });
// 合并写：已有的账号条目（可能是手改的路径）保留，只补发现到的新号
let existingAccounts = [];
try {
  const old = JSON.parse(readFileSync(cfgFile, "utf8"));
  if (Array.isArray(old?.accounts)) existingAccounts = old.accounts.filter((a) => a && a.credentialPath);
} catch {}
const listed = new Set(existingAccounts.map((a) => String(a.credentialPath).toLowerCase()));
const added = [];
for (const h of homes) {
  const credentialPath = join(h.dir, "wb", "credential.json");
  if (listed.has(credentialPath.toLowerCase())) continue;
  existingAccounts.push({ id: `wb${h.num}`, label: h.label, credentialPath });
  added.push(h.num);
}
if (existingAccounts.length) {
  writeFileSync(cfgFile, JSON.stringify({ accounts: existingAccounts }, null, 2) + "\n", "utf8");
  console.log(`账号表：${cfgFile}（共 ${existingAccounts.length} 条，本次新增 ${added.length} 条）`);
} else {
  console.log("没有可写的账号，账号表未动；面板会自己扫 ~/.waygate*。");
}
if (!homes.length) console.log("还没找到已登录的 WorkBuddy 账号。先 wb login，再跑一次 setup.mjs。");

// 3. 接模型（可选）
if (!has("--no-provider") && homes.length) {
  const providerScript = join(srcDir, "add-wl-provider.mjs");
  if (!existsSync(providerScript)) {
    console.log("没找到 add-wl-provider.mjs，跳过接模型。");
  } else {
    const ports = await pickPorts(homes);
    let wired = 0;
    for (let i = 0; i < homes.length; i++) {
      const home = homes[i];
      const port = ports[i];
      if (!port) {
        console.log(`跳过 ${home.dir}：没有可用端口`);
        continue;
      }
      const key = findKey(home.dir);
      if (!key) {
        console.log(`跳过 ${home.dir}：wb 目录里没找到 sk-wb- 密钥（先让 wb 起来一次）`);
        continue;
      }
      const label = i === 0 ? "WorkBuddy 本地反代" : `WorkBuddy 本地反代 ${home.num}`;
      const cliArgs = [providerScript, "--key", key, "--port", String(port), "--label", label, "--apply"];
      if (has("--qwen")) cliArgs.push("--qwen");
      if (has("--test")) cliArgs.push("--test");
      if (has("--bind") && i === 0) cliArgs.push("--bind");
      console.log(`\n接入 ${home.dir} → 端口 ${port}`);
      const r = spawnSync(process.execPath, cliArgs, { stdio: "inherit" });
      if (r.status === 0) wired++;
    }
    console.log(`\n接模型：${wired}/${homes.length} 个号成功`);
  }
}

console.log("\n完成。重启 WhaleLife 后左侧导航会出现「WorkBuddy」；反代用 反代开关.bat 起停。");
