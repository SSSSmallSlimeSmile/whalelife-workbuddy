// 走宿主自己的接口起停反代（进程的父级是常驻的 WL，不是这个脚本）
// 用法：node tools/relay-api.mjs start|stop|state|accounts|log
const HOST = process.env.WL_HOST || "http://127.0.0.1:9270";
const action = process.argv[2] || "state";
const r = await fetch(`${HOST}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(8000) });
const raw = r.headers.getSetCookie ? r.headers.getSetCookie().join("\n") : r.headers.get("set-cookie") || "";
const m = /whale=([^;]+)/.exec(raw);
if (!m) { console.error("拿不到 cookie"); process.exit(1); }
const cookie = { cookie: "whale=" + m[1], "content-type": "application/json" };
const base = `${HOST}/plugins/buddy-credits/`;
if (action === "start" || action === "stop") {
  const res = await fetch(base + "relay", { method: "POST", headers: cookie, body: JSON.stringify({ id: "wb1", action }) });
  console.log(action, res.status, JSON.stringify(await res.json()));
} else if (action === "log") {
  const res = await fetch(base + "log", { method: "POST", headers: cookie, body: JSON.stringify({ id: "wb1", kind: "relay" }) });
  const j = await res.json();
  console.log("log exists=" + j.exists + " " + j.path);
  console.log((j.text || "").split("\n").slice(-6).join("\n"));
} else if (action === "accounts") {
  const res = await fetch(base + "accounts", { method: "POST", headers: cookie, body: "{}" });
  const j = await res.json();
  console.log(JSON.stringify(j.accounts, null, 1));
} else {
  const res = await fetch(base + "state", { method: "POST", headers: cookie, body: "{}" });
  const j = await res.json();
  console.log("state", res.status, "总分", j.summary && j.summary.total, "反代", JSON.stringify((j.accounts || []).map((a) => a.port + ":" + a.relayOnline)));
}