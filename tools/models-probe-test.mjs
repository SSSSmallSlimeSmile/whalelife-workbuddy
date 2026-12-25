// 国际版可用性探测自测：假 ctx 起路由，真发 models-probe
const mod = await import("../index.ts");
const routes = {};
const ctx = { web: { api: (p, h) => { routes[p] = h; }, page: () => {} }, tools: { register: () => {} } };
await mod.apply(ctx);
function req(body) {
  const b = JSON.stringify(body || {});
  return { [Symbol.asyncIterator]: async function* () { yield Buffer.from(b); } };
}
async function call(path, body) {
  let out = "";
  const res = { writeHead() {}, end(s) { out += String(s ?? ""); } };
  await routes[path](req(body), res);
  return JSON.parse(out);
}
const t0 = Date.now();
const r = await call("/plugins/buddy-credits/models-probe", { id: "intl" });
console.log("probe", JSON.stringify({ ok: r.ok, total: r.total, available: r.available, plan: r.plan, error: r.error }), (Date.now() - t0) + "ms");
const m = await call("/plugins/buddy-credits/models", {});
const a = (m.accounts || []).find((x) => x.id === "intl");
const ok = a.rows.filter((x) => x.available === true).map((x) => x.id);
const no = a.rows.filter((x) => x.available === false).map((x) => x.id);
console.log("可选", ok.length, ok.join(", "));
console.log("不可选", no.length, no.join(", "));
console.log("plan", a.plan, "probedAt", new Date(a.probedAt).toLocaleString());
