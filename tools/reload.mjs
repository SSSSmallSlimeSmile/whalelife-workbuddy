// 重载 buddy-credits 插件（本机回环、没设密码：POST /api/login {} 拿 whale cookie）
const HOST = process.env.WL_HOST || "http://127.0.0.1:9270";
const ID = "buddy-credits";
const r = await fetch(`${HOST}/api/login`, {
  method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(8000)
});
const raw = r.headers.getSetCookie ? r.headers.getSetCookie().join("\n") : r.headers.get("set-cookie") || "";
const m = /whale=([^;]+)/.exec(raw);
if (!m) { console.error("拿不到 cookie，HTTP " + r.status); process.exit(1); }
const h = { "content-type": "application/json", cookie: "whale=" + m[1] };
const rel = await fetch(`${HOST}/api/plugin`, { method: "POST", headers: h, body: JSON.stringify({ id: ID, action: "reload" }) });
console.log("reload", rel.status, await rel.text());
await new Promise((res) => setTimeout(res, 1500));
const page = await fetch(`${HOST}/plugins/${ID}/`, { headers: { cookie: "whale=" + m[1] } });
const html = await page.text();
console.log("页面", page.status, Buffer.byteLength(html), "字节; 页签:", html.includes('data-tab="accounts"') ? "有" : "没有", "; 账号视图:", html.includes("viewAccounts") ? "有" : "没有");
const st = await fetch(`${HOST}/plugins/${ID}/state`, { method: "POST", headers: { ...h, cookie: "whale=" + m[1] }, body: "{}" });
const j = await st.json();
console.log("state", st.status, "总分", j.summary && j.summary.total, "号数", j.accounts && j.accounts.length);
const acc = await fetch(`${HOST}/plugins/${ID}/accounts`, { method: "POST", headers: { ...h, cookie: "whale=" + m[1] }, body: "{}" });
const a = await acc.json();
console.log("accounts", acc.status, JSON.stringify((a.accounts || []).map((x) => ({ id: x.id, label: x.label, port: x.port, online: x.relayOnline, hasCred: x.hasCred }))));