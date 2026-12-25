// 验证反代自愈：reload 会把插件起的 wb 带走，加载后应自己补回来；点过「停止」的号不该被自动拉起
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
const HOST = "http://127.0.0.1:9270";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r = await fetch(HOST + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
const raw = r.headers.getSetCookie ? r.headers.getSetCookie().join("\n") : r.headers.get("set-cookie") || "";
const m = /whale=([^;]+)/.exec(raw);
const H = { "content-type": "application/json", cookie: "whale=" + m[1] };
const base = HOST + "/plugins/buddy-credits/";
const post = async (p, body) => (await fetch(base + p, { method: "POST", headers: H, body: JSON.stringify(body || {}) })).json();
const listening = async (port) => {
  try { const x = await fetch("http://127.0.0.1:" + port + "/v1/models", { signal: AbortSignal.timeout(1500) }); return x.status; } catch { return 0; }
};
async function reloadAndWait() {
  await fetch(HOST + "/api/plugin", { method: "POST", headers: H, body: JSON.stringify({ id: "buddy-credits", action: "reload" }) });
  await sleep(9000); // 4 秒延迟 + 起进程时间
}
const intent = () => { try { return JSON.parse(readFileSync(join("data", "relay.json"), "utf8")); } catch { return "(没有 relay.json)"; } };
console.log("1) 先 start，让意图=开");
console.log("   start:", JSON.stringify(await post("relay", { id: "wb1", action: "start" })).slice(0, 90));
console.log("   8786 HTTP:", await listening(8786), "| 意图:", JSON.stringify(intent()));
console.log("2) reload（会把它带走），看自愈");
await reloadAndWait();
console.log("   8786 HTTP:", await listening(8786), "| state:", JSON.stringify((await post("state", {})).accounts.map((a) => a.id + ":" + a.relayOnline)));
console.log("3) 点停止，再把插件重载一次：不该被自动拉起");
console.log("   stop:", JSON.stringify(await post("relay", { id: "wb1", action: "stop" })).slice(0, 90));
await reloadAndWait();
console.log("   8786 HTTP:", await listening(8786), "(0 表示没起) | 意图:", JSON.stringify(intent()));
console.log("4) 再 start 恢复现场");
console.log("   start:", JSON.stringify(await post("relay", { id: "wb1", action: "start" })).slice(0, 90));
console.log("   8786 HTTP:", await listening(8786), "| 意图:", JSON.stringify(intent()));
process.exit(0);