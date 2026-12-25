// 验证：起反代不再弹控制台窗口，输出落到 data/logs，进程独立存活
import { execFileSync } from "node:child_process";
const mod = await import("../index.ts");
const routes = {};
await mod.apply({ web: { api: (p, h) => { routes[p] = h; }, page: () => {} }, tools: { register: () => {} } });
function req(body) { const b = JSON.stringify(body || {}); return { [Symbol.asyncIterator]: async function* () { yield Buffer.from(b); } }; }
async function call(path, body) { let out = ""; await routes[path](req(body), { writeHead() {}, end(s) { out += String(s ?? ""); } }); try { return JSON.parse(out); } catch { return out; } }
function windows() {
  const ps = "Get-Process node,cmd -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { $_.Id.ToString() + ' ' + $_.ProcessName }";
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { encoding: "utf8" });
  return out.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
}
console.log("[停] 现有 8786:", JSON.stringify(await call("/plugins/buddy-credits/relay", { id: "wb1", action: "stop" })));
await new Promise((r) => setTimeout(r, 800));
console.log("停止后有窗口的 node/cmd:", JSON.stringify(windows()));
const before = windows();
const started = await call("/plugins/buddy-credits/relay", { id: "wb1", action: "start" });
console.log("[启] 结果:", JSON.stringify({ ok: started.ok, port: started.port, online: started.online, already: started.already, error: started.error }));
await new Promise((r) => setTimeout(r, 1500));
const after = windows();
const added = after.filter((x) => !before.includes(x));
console.log("启动后有窗口的 node/cmd:", JSON.stringify(after));
console.log("新增的可见窗口:", added.length === 0 ? "无 ✅" : JSON.stringify(added));
const lg = await call("/plugins/buddy-credits/log", { id: "wb1", kind: "relay" });
console.log("[日志] exists=" + lg.exists + " path=" + lg.path);
console.log((lg.text || "(空)").split("\n").slice(-8).join("\n"));
const acc = await call("/plugins/buddy-credits/accounts", {});
console.log("[账号] " + (acc.accounts || []).map((a) => a.id + " port=" + a.port + " online=" + a.relayOnline).join("; "));
// 起反代留了活的子进程和管道，显式退出免得等 120 秒
process.exit(0);