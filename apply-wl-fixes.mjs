#!/usr/bin/env node
/**
 * 给 WhaleLife 本体打两处补丁（幂等，先备份原文件）：
 *
 * 1. core/model-response-error.ts
 *    waygate / 别的反代流式返回的 finish_reason 可能是空串 ""，被当成 unknown，
 *    带工具的请求会整批被判「工具调用不完整或结束状态异常」。空串也按 missing 处理。
 * 2. plugins/pond-letter/main.js
 *    鱼塘唤醒失败后固定 1 秒重试，失败循环一秒一轮烧 token。改成指数退避，最长 30 分钟，
 *    成功一次清零。注意 main.js 是构建产物，插件下次更新会覆盖，到时重跑本脚本。
 *
 * 用法：
 *   node apply-wl-fixes.mjs                     # 自动找 WL 目录，两个都打
 *   node apply-wl-fixes.mjs --dry-run           # 只看会改什么，不写
 *   node apply-wl-fixes.mjs --only core         # 只打 core（或 --only pond）
 *   node apply-wl-fixes.mjs --json              # 静音，末尾一行 ###{wl,core,pond,changed} 给插件读
 *   node apply-wl-fixes.mjs --wl-dir D:\WhaleLife\whalelife
 *
 * core 的改动要重启 WhaleLife 才加载；鱼塘的改动重载插件或重启生效。
 */
import { existsSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const has = (n) => args.includes(n);
const arg = (name, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const dryRun = has("--dry-run");
const jsonMode = has("--json"); // 给插件读：只在最后打一行 ###{...}，其余输出静音
const say = jsonMode ? () => {} : (...a) => console.log(...a);
const only = arg("--only", "");
if (has("--help") || has("-h")) {
  say("node apply-wl-fixes.mjs [--dry-run] [--only core|pond] [--wl-dir <WL 目录>]");
  process.exit(0);
}
const stamp = (() => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
})();

/** 从本脚本位置往上找 WL 根（脚本在 <wl>/plugins/buddy-credits/ 下时最准）。 */
function fromScript() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, "core")) && existsSync(join(dir, "plugins"))) return dir;
    dir = dirname(dir);
  }
  return "";
}
function findWl() {
  const candidates = [arg("--wl-dir", ""), process.env.WHALELIFE_DIR || "", fromScript(),
    join(homedir(), "whalelife-main"), "D:\\WhaleLife\\whalelife", "E:\\whalelife-main", "D:\\whalelife-main"];
  for (const c of candidates.filter(Boolean)) {
    if (existsSync(join(c, "plugins"))) return resolve(c);
  }
  return "";
}

function backup(file) {
  const bak = `${file}.bak-${stamp}-before-buddy-fixes`;
  if (!existsSync(bak)) copyFileSync(file, bak);
  return bak;
}

/** 返回 patched（这次改了）/ already（早就是补丁后）/ missing（没这文件）/ broken（锚点对不上） */
function patch(file, label, edits) {
  if (!existsSync(file)) { say(`跳过 ${label}：文件不存在`); return "missing"; }
  const raw = readFileSync(file, "utf8");
  const crlf = raw.includes("\r\n");
  const norm = (s) => (crlf ? s.replace(/\n/g, "\r\n") : s);
  let text = raw;
  let pending = 0;
  let anchorMiss = 0;
  for (const e of edits) {
    if (e.done && text.includes(norm(e.done))) continue;
    const from = norm(e.from);
    if (!text.includes(from)) { anchorMiss++; continue; }
    text = text.replace(from, norm(e.to));
    pending++;
  }
  if (!pending) {
    if (anchorMiss) { say(`注意 ${label}：找不到锚点（版本可能不同）`); return "broken"; }
    say(`OK ${label}：已是补丁后状态，不用改`);
    return "already";
  }
  say(`${dryRun ? "[dry-run] 会改" : "OK"} ${label}：${pending} 处（${crlf ? "CRLF" : "LF"}）`);
  if (dryRun) return "patched";
  const bak = backup(file);
  writeFileSync(file, text, "utf8");
  say(`  备份 ${bak}`);
  return "patched";
}

const wl = findWl();
if (!wl) {
  console.log("###" + JSON.stringify({ wl: "", core: "nofind", pond: "nofind", changed: false, error: "没找到 WhaleLife 目录" }));
  console.error("没找到 WhaleLife 目录，请用 --wl-dir 指定");
  process.exit(1);
}
const summary = { wl, core: "skipped", pond: "skipped", changed: false };
say(`WL 目录：${wl}${dryRun ? "（dry-run，不写盘）" : ""}`);

// core：先认 <wl>/core（直接跑源码的工作区），再退回更新器里的发布目录
function coreTarget() {
  const direct = join(wl, "core", "model-response-error.ts");
  if (existsSync(direct)) {
    // 有些工作区的 core 只是旧骨架（没有 finishLabel 锚点），真正在用更新器激活版本
    let hasAnchor = false;
    try { hasAnchor = readFileSync(direct, "utf8").includes("finishLabel"); } catch {}
    if (hasAnchor) return { file: direct, note: "工作区 core" };
    say("工作区 core 是旧骨架（没有 finishLabel），改去找更新器激活版本");
  }
  let active = "";
  const stateFile = join(wl, ".whalelife-updates", "state.json");
  if (existsSync(stateFile)) {
    try { active = JSON.parse(readFileSync(stateFile, "utf8")).active || ""; } catch {}
  }
  if (active) {
    const f = join(wl, ".whalelife-updates", "releases", active, "core", "model-response-error.ts");
    if (existsSync(f)) return { file: f, note: `更新器激活版本 ${active}` };
  }
  const relDir = join(wl, ".whalelife-updates", "releases");
  if (existsSync(relDir)) {
    const versions = readdirSync(relDir)
      .filter((n) => existsSync(join(relDir, n, "core", "model-response-error.ts"))).sort();
    if (versions.length) {
      const v = versions[versions.length - 1];
      return { file: join(relDir, v, "core", "model-response-error.ts"), note: `⚠ 没读到激活版本，退回最新发布目录 ${v}（可能不是正在跑的那份）` };
    }
  }
  return null;
}

if (!only || only === "core") {
  const t = coreTarget();
  if (!t) { say("跳过 core：没找到 core/model-response-error.ts"); summary.core = "missing"; }
  else {
    say(`目标 core：${t.file}（${t.note}）`);
    summary.core = patch(t.file, "core/model-response-error.ts", [{
      done: 'case "": return "missing"',
      from: '    case undefined: case null: return "missing";',
      to: '    case undefined: case null: case "": return "missing";',
    }]);
  }
}

if (!only || only === "pond") {
  const pondFile = join(wl, "plugins", "pond-letter", "main.js");
  if (!existsSync(pondFile)) { say("跳过鱼塘：没装 pond-letter 插件"); summary.pond = "missing"; }
  else summary.pond = patch(pondFile, "plugins/pond-letter/main.js 唤醒失败退避", [
    {
      done: "this.wakeFailStreak = Math.min(20",
      from: `    this.scheduleWakeRetry(1e3);
  }
  async drainPendingWakes() {`,
      to: `    // buddy-credits: 失败时秒级重试会一直烧 token，改指数退避，最长 30 分钟。
    this.wakeFailStreak = Math.min(20, (this.wakeFailStreak || 0) + 1);
    this.scheduleWakeRetry(Math.min(30 * 60 * 1e3, 1e3 * 2 ** (this.wakeFailStreak - 1)));
  }
  async drainPendingWakes() {`,
    },
    {
      done: "wakeSucceeded = true;\n      this.wakeFailStreak = 0;",
      from: `      wakeSucceeded = true;
      for (const id of claimedIds) this.acceptedWakeLetterIds.add(id);`,
      to: `      wakeSucceeded = true;
      this.wakeFailStreak = 0;
      for (const id of claimedIds) this.acceptedWakeLetterIds.add(id);`,
    },
  ]);
}

summary.changed = summary.core === "patched" || summary.pond === "patched";
if (jsonMode) {
  console.log("###" + JSON.stringify(summary));
} else {
  console.log("\n完事。core 的改动要重启 WhaleLife 才加载；鱼塘改动重载插件或重启生效。");
  console.log("pond-letter/main.js 是构建产物，插件更新会覆盖这两行，到时重跑本脚本。");
}
