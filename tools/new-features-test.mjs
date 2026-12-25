// 0.1.14 自测：定时签到配置 + 消耗明细 + WL 补丁状态（真打网络，慢）
process.env.BUDDY_TEST = "1";
const mod = await import("../index.ts");
const routes = {};
const pages = {};
const ctx = {
  web: { api: (p, h) => { routes[p] = h; }, page: (p, h) => { pages[p] = h; } },
  tools: { register: () => {} }
};
await mod.apply(ctx);
function req(body) {
  const b = body === undefined ? "" : JSON.stringify(body);
  return { [Symbol.asyncIterator]: async function* () { if (b) yield Buffer.from(b); } };
}
async function call(path, body) {
  let out = "";
  let code = 200;
  const res = { writeHead(c) { code = c; }, end(s) { out += String(s ?? ""); } };
  await routes[path](req(body), res);
  let j = null;
  try { j = JSON.parse(out); } catch {}
  return { code, j, raw: out };
}
const pass = [];
const fail = [];
const ok = (name, cond, extra = "") => (cond ? pass : fail).push(name + (extra ? " — " + extra : ""));

// 1. 页面里有新东西
let html = "";
await pages["/plugins/buddy-credits/"]({}, { writeHead() {}, end(s) { html += s; } });
ok("页面有消耗页签", html.includes('data-tab="usage"'));
ok("页面有 autoOn/autoTime", html.includes('id="autoOn"') && html.includes('id="autoTime"'));
ok("页面有 wlfix 行", html.includes('id="wlfix"'));

// 2. state 带 autoCheckin / wlFix
const st = await call("/plugins/buddy-credits/state", {});
ok("state 200", st.code === 200);
ok("state.autoCheckin 有 enabled/time", st.j?.autoCheckin && typeof st.j.autoCheckin.enabled === "boolean" && /^\d\d:\d\d$/.test(st.j.autoCheckin.time), JSON.stringify(st.j?.autoCheckin));

// 3. 自动签到的设置往返
let r = await call("/plugins/buddy-credits/auto-checkin", { enabled: false, time: "07:30" });
ok("auto-checkin 保存", r.code === 200 && r.j?.autoCheckin?.enabled === false && r.j.autoCheckin.time === "07:30", r.raw.slice(0, 120));
r = await call("/plugins/buddy-credits/auto-checkin", { enabled: true, time: "25:99" });
ok("auto-checkin 拒绝坏时间", r.code === 400, r.raw.slice(0, 80));
r = await call("/plugins/buddy-credits/auto-checkin", { enabled: true, time: "08:00" });
ok("auto-checkin 恢复默认", r.code === 200 && r.j?.autoCheckin?.enabled === true && r.j.autoCheckin.time === "08:00");

// 4. 消耗明细（真去上游翻 7 天）
const t0 = Date.now();
const u = await call("/plugins/buddy-credits/usage", {});
const ms = Date.now() - t0;
ok("usage 200", u.code === 200);
for (const a of u.j?.accounts || []) {
  console.log(`  ${a.id} kind=${a.kind} ok=${a.ok} today=${a.today?.credit}/${a.today?.requests}次 week=${a.week?.credit}/${a.week?.requests}次 models=${(a.byModel || []).length} err=${a.error || "-"}`);
  const top = (a.byModel || []).slice(0, 3).map((m) => `${m.model} ${m.credit}分/${m.requests}次`).join("  ");
  if (top) console.log("     top:", top);
  ok(`${a.id} 有 7 天数据`, (a.days || []).length === 7);
  if (a.ok) ok(`${a.id} 今日/近7天有数`, typeof a.today.credit === "number" && typeof a.week.credit === "number");
}
console.log(`usage 耗时 ${ms}ms`);
// 第二次应该走缓存（很快）
const t1 = Date.now();
const u2 = await call("/plugins/buddy-credits/usage", {});
ok("usage 第二次走缓存", Date.now() - t1 < 1500, `${Date.now() - t1}ms`);

// 5. 补丁状态（插件加载 8 秒后才核对，等它跑完再看）
await new Promise((r) => setTimeout(r, 9000));
const st2 = await call("/plugins/buddy-credits/state", {});
ok("补丁状态已写入", !!st2.j?.wlFix, JSON.stringify(st2.j?.wlFix));
ok("补丁 core 已是补丁后", ["already", "patched"].includes(st2.j?.wlFix?.core), st2.j?.wlFix?.core);
ok("补丁 pond 已是补丁后", ["already", "patched"].includes(st2.j?.wlFix?.pond), st2.j?.wlFix?.pond);

console.log(`\nPASS ${pass.length} / FAIL ${fail.length}`);
for (const f of fail) console.log("  FAIL:", f);
process.exit(fail.length ? 1 : 0);
