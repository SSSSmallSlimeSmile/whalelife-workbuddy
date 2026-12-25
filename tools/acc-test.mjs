// 账号页/日志接口的离线自测：造一个假 ctx，把路由全调一遍
const mod = await import("../index.ts");
const routes = {}; const pages = {}; const tools = {};
const ctx = {
  web: {
    api: (p, h) => { routes[p] = h; },
    page: (p, h, o) => { pages[p] = { h, o }; }
  },
  tools: { register: (t) => { tools[t.name] = t; } }
};
await mod.apply(ctx);
function req(body) {
  const b = body === undefined ? "" : JSON.stringify(body);
  return { [Symbol.asyncIterator]: async function* () { if (b) yield Buffer.from(b); } };
}
async function call(path, body) {
  let out = "";
  const res = { writeHead() {}, end(s) { out += String(s ?? ""); } };
  await routes[path](req(body), res);
  try { return JSON.parse(out); } catch { return out; }
}
console.log("路由:", Object.keys(routes).sort().join(", "));
console.log("页面:", Object.keys(pages).join(", "), "| 工具:", Object.keys(tools).join(", "));
const acc = await call("/plugins/buddy-credits/accounts", {});
console.log("\n[accounts]");
for (const a of acc.accounts || []) {
  console.log(` ${a.id} ${a.label} port=${a.port} online=${a.relayOnline} cred=${a.hasCred} nick=${a.nickname || "-"} exp=${a.tokenExpiresAt || "-"} login=${JSON.stringify(a.login)}`);
}
const lg = await call("/plugins/buddy-credits/log", { id: "wb1", kind: "relay" });
console.log("\n[log relay] exists=" + lg.exists + " path=" + lg.path);
console.log((lg.text || "").split("\n").slice(-6).join("\n"));
const page = pages["/plugins/buddy-credits/"];
let html = "";
await page.h({}, { writeHead() {}, end(s) { html += s; } });
console.log("\n[page] " + Buffer.byteLength(html) + " 字节; tabs=" + (html.includes("data-tab=\"accounts\"") ? "有" : "没有") + "; 账号视图=" + (html.includes("viewAccounts") ? "有" : "没有"));