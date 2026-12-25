// 移除账号的离线自测：建个假 .waygate4，走完 拒绝/校验/真删 几步，最后确认磁盘和 config 都干净
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const HOME4 = join(homedir(), ".waygate4");
const CONFIG = new URL("../data/config.json", import.meta.url);
mkdirSync(join(HOME4, "wb"), { recursive: true });

const mod = await import("../index.ts");
const routes = {};
const ctx = { web: { api: (p, h) => (routes[p] = h), page: () => {} }, tools: { register: () => {} } };
await mod.apply(ctx);

const req = (body) => ({ [Symbol.asyncIterator]: async function* () { const b = JSON.stringify(body ?? {}); yield Buffer.from(b); } });
async function call(path, body) {
  let out = "";
  const res = { writeHead() {}, end(s) { out += String(s ?? ""); } };
  await routes[path](req(body), res);
  try { return JSON.parse(out); } catch { return out; }
}

const pass = [];
const fail = [];
const check = (name, cond, extra = "") => (cond ? pass : fail).push(name + (extra ? " — " + extra : ""));

const a0 = await call("/plugins/buddy-credits/accounts", {});
const wb4 = (a0.accounts || []).find((a) => a.id === "wb4");
check("新号被扫到", !!wb4, JSON.stringify((a0.accounts || []).map((a) => a.id)));
check("removable=true", wb4 && wb4.removable === true);
const wb1 = (a0.accounts || []).find((a) => a.id === "wb1");
check("号1 removable=false", wb1 && wb1.removable === false);

const noConfirm = await call("/plugins/buddy-credits/account-remove", { id: "wb4" });
check("缺 confirm 被拒", noConfirm.ok === false && /confirm/.test(noConfirm.error || ""), JSON.stringify(noConfirm));
check("缺 confirm 时目录还在", existsSync(HOME4));

const try1 = await call("/plugins/buddy-credits/account-remove", { id: "wb1", confirm: true });
check("号1 拒绝删", try1.ok === false && /waygate2/.test(try1.error || ""), JSON.stringify(try1));
check("号1 凭证还在", existsSync(join(homedir(), ".waygate", "wb", "credential.json")));

const del = await call("/plugins/buddy-credits/account-remove", { id: "wb4", confirm: true });
check("wb4 删除成功", del.ok === true, JSON.stringify(del && del.removed));
check("目录已消失", !existsSync(HOME4));
const cfg = JSON.parse(readFileSync(CONFIG, "utf8"));
check("config 里没 wb4", !(cfg.accounts || []).some((a) => a.id === "wb4" || String(a.credentialPath || "").includes(".waygate4")));
const a1 = await call("/plugins/buddy-credits/accounts", {});
check("再扫只剩原号", !(a1.accounts || []).some((a) => a.id === "wb4"), JSON.stringify((a1.accounts || []).map((a) => a.id)));

rmSync(HOME4, { recursive: true, force: true }); // 万一中途失败，别留垃圾
console.log("PASS " + pass.length);
for (const p of pass) console.log("  ✓ " + p);
if (fail.length) { console.log("FAIL " + fail.length); for (const f of fail) console.log("  ✗ " + f); process.exitCode = 1; }
