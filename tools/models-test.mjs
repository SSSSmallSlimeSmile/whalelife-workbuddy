// 模型页自测：假 ctx 起路由，看两个号的模型清单（不探测）
const mod = await import("../index.ts");
const routes = {};
const pages = {};
const tools = {};
const ctx = {
  web: { api: (p, h) => { routes[p] = h; }, page: (p, h, o) => { pages[p] = { h, o }; } },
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
const m = await call("/plugins/buddy-credits/models", {});
for (const a of m.accounts || []) {
  const rows = a.rows || [];
  const okN = rows.filter((r) => r.available === true).length;
  const noN = rows.filter((r) => r.available === false).length;
  const unk = rows.filter((r) => r.available === null).length;
  console.log(` ${a.id} ${a.kind} nick=${a.nickname || "-"} plan=${a.plan || "-"} rows=${rows.length} ok=${okN} no=${noN} unk=${unk} err=${a.error || "-"}`);
  for (const r of rows.slice(0, 6)) console.log("   ", r.id, "|", r.name, "|", r.credits || "-", "|", r.available, r.badge || "", r.modality || "");
}
const page = pages["/plugins/buddy-credits/"];
let html = "";
await page.h({}, { writeHead() {}, end(s) { html += s; } });
console.log("page", Buffer.byteLength(html), "tabs=models", html.includes('data-tab="models"'), "viewModels", html.includes("viewModels"));
