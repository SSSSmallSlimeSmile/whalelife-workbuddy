#!/usr/bin/env node
/**
 * WorkBuddy 国际版每日签到（用 wb-proxy 的登录态 ~/.wb-proxy/auth.json）。
 *
 * 用法：node wb-intl-checkin.mjs [--auth <auth.json 路径>]
 * 环境变量 WB_AUTH_FILE 也能指定；默认 %USERPROFILE%\.wb-proxy\auth.json。
 * 签到接口：POST https://www.workbuddy.ai/v2/billing/meter/checkin-activity-status
 *           POST https://www.workbuddy.ai/v2/billing/meter/daily-checkin
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const arg = (name, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const authPath = arg("--auth", process.env.WB_AUTH_FILE || join(homedir(), ".wb-proxy", "auth.json"));
const ENDPOINT = (process.env.WB_ENDPOINT || "https://www.workbuddy.ai").replace(/\/+$/, "");

if (!existsSync(authPath)) {
  console.error(`没找到国际版登录态：${authPath}。先跑 wb-proxy.mjs login。`);
  process.exit(1);
}
let auth;
try {
  auth = JSON.parse(readFileSync(authPath, "utf8"));
} catch {
  console.error("登录态文件读不了");
  process.exit(1);
}
if (!auth.accessToken) {
  console.error("登录态里没有 accessToken，重新 login");
  process.exit(1);
}
let uid = "";
try {
  const p = auth.accessToken.split(".")[1];
  const padded = p.padEnd(p.length + (4 - (p.length % 4)) % 4, "=");
  uid = JSON.parse(Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")).sub || "";
} catch {}

const headers = {
  "content-type": "application/json",
  authorization: `Bearer ${auth.accessToken}`,
  ...(uid ? { "x-user-id": uid } : {}),
  origin: "https://www.workbuddy.ai",
  referer: "https://www.workbuddy.ai/",
  "x-requested-with": "XMLHttpRequest"
};
async function post(path) {
  const res = await fetch(ENDPOINT + path, { method: "POST", headers, body: "{}", signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`); }
  return { status: res.status, j };
}

try {
  const st = await post("/v2/billing/meter/checkin-activity-status");
  const d = st.j?.data || {};
  if (st.j?.code && st.j.code !== 0) throw new Error(st.j.msg || `code ${st.j.code}`);
  console.log(`今日已签到=${!!d.today_checked_in} 今日可得=${d.daily_credit ?? "?"} 累计=${d.total_credits ?? "?"} 连续=${d.streak_days ?? "?"} 天`);
  if (d.today_checked_in) {
    console.log("今天已经签过了，跳过。");
    process.exit(0);
  }
  const r = await post("/v2/billing/meter/daily-checkin");
  if (r.j?.code && r.j.code !== 0) {
    console.log(r.j.msg || `业务码 ${r.j.code}`);
    process.exit(0);
  }
  const rd = r.j?.data || {};
  console.log(`签到成功 +${rd.credit ?? rd.daily_credit ?? rd.today_credit ?? "?"} 积分（累计 ${rd.total_credits ?? "?"}）`);
} catch (e) {
  console.error("签到失败：" + (e?.message || e));
  console.error("如果提示未登录/401，重新跑 wb-proxy.mjs login。");
  process.exit(1);
}
