// 给国际版号起一次登录（走插件接口，链接会写进 data/logs/login-intl.log）
const HOST = process.env.WL_HOST || "http://127.0.0.1:9270";
const ID = "buddy-credits";
const id = process.argv[2] || "intl";
const r = await fetch(`${HOST}/api/login`, {
  method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(8000)
});
const raw = r.headers.getSetCookie ? r.headers.getSetCookie().join("\n") : r.headers.get("set-cookie") || "";
const m = /whale=([^;]+)/.exec(raw);
if (!m) { console.error("拿不到 cookie，HTTP " + r.status); process.exit(1); }
const h = { "content-type": "application/json", cookie: "whale=" + m[1] };
const res = await fetch(`${HOST}/plugins/${ID}/login`, { method: "POST", headers: h, body: JSON.stringify({ id }) });
const j = await res.json();
console.log("login", res.status, JSON.stringify({ ok: j.ok, running: j.running, url: j.url, error: j.error }));
