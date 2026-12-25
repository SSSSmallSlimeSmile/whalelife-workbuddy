#!/usr/bin/env node
/**
 * 把 waygate-workbuddy 本地反代接进 WhaleLife 的模型配置。
 *
 * 用法：
 *   node add-wl-provider.mjs --key sk-wb-xxxx --apply
 *   node add-wl-provider.mjs --key sk-wb-xxxx --port 8787 --label "WorkBuddy 2" --apply
 *   node add-wl-provider.mjs --key sk-wb-xxxx           # 不带 --apply 只打印将要改什么
 *
 * 可选参数：
 *   --wl http://127.0.0.1:9270    WL 控制台地址
 *   --pw 123456                   WL 控制台密码（默认空，本机免密）
 *   --model deepseek-v4.1-flash   要加的模型 id（默认 deepseek-v4.1-flash）
 *   --qwen                        额外加 qwen4-max（看图用）
 *   --bind                        把 WL 的对话用途绑定到这个新模型（默认不改绑定）
 *   --test                        保存后调用 WL 的模型测试
 */
const args = process.argv.slice(2);
const arg = (name, fallback = "") => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const WL = (arg("--wl", "http://127.0.0.1:9270")).replace(/\/+$/, "");
const PORT = arg("--port", "8786");
const LABEL = arg("--label", "WorkBuddy 本地反代");
const KEY = arg("--key", "");
const MODEL = arg("--model", "deepseek-v4.1-flash");
/** 额外要加的模型，逗号分隔：--models "gpt-6-luna,hy3" */
const EXTRA_MODELS = arg("--models", "").split(",").map((s) => s.trim()).filter((s) => s && s !== MODEL);
const ADD_QWEN = has("--qwen");
const APPLY = has("--apply");
const BIND = has("--bind");
const TEST = has("--test");
const PASSWORD = arg("--pw", "");

if (!KEY) {
  console.error("缺少 --key（wb 启动时打印的 sk-wb-… 密钥）");
  process.exit(1);
}
const baseUrl = `http://127.0.0.1:${PORT}/v1`;
const slug = `waygate_${PORT}`;
const providerId = `provider_${slug}`;
const clean = (s) => String(s).replace(/[^a-z0-9_]/gi, "_");

let cookie = "";
async function req(path, init = {}) {
  const res = await fetch(WL + path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(cookie ? { cookie } : {}),
      ...(init.headers || {})
    }
  });
  const setCookie = res.headers.getSetCookie?.() || [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const text = await res.text();
  let body;
  try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${body.error || body.message || text.slice(0, 200)}`);
  return body;
}

const login = await req("/api/login", { method: "POST", body: JSON.stringify({ password: PASSWORD }) });
if (login?.error) throw new Error("WL 登录失败：" + login.error);

const cfg = await req("/api/model-config");
const models = [...(cfg.models || [])];
const providers = [...(cfg.providers || [])];
const ensureProvider = (name, url) => {
  const existing = providers.find((p) => p.base_url === url);
  if (existing) {
    const changed = existing.api_key !== KEY;
    existing.api_key = KEY;
    existing.name = name;
    existing.protocol = "openai-compatible";
    if (changed) console.log(`已有 provider ${existing.id} 指向 ${url}，已更新 api_key`);
    return existing;
  }
  let id = providerId;
  for (let n = 2; providers.some((x) => x.id === id); n++) id = `${providerId}_${n}`;
  const p = { id, name, protocol: "openai-compatible", base_url: url, enabled: true, timeout_seconds: 120, proxy_url: "", api_key: KEY };
  providers.push(p);
  return p;
};
const ensureModel = (provider, modelKey, displayName) => {
  const id = clean(`model_${slug}_${modelKey}`);
  if (!models.some((m) => m.id === id)) {
    models.push({
      id, name: displayName, provider: provider.id, model: modelKey, type: "chat", enabled: true,
      parameters: {}, dimensions: null, context_window: null,
      reasoning_compatibility: { response_field: "reasoning_content", request_field: "reasoning_content" }
    });
  }
  return id;
};

const provider = ensureProvider(LABEL, baseUrl);
const chatModelId = ensureModel(provider, MODEL, `${MODEL} (${LABEL})`);
const extraModelIds = EXTRA_MODELS.map((m) => ensureModel(provider, m, `${m} (${LABEL})`));
let qwenModelId = null;
if (ADD_QWEN) qwenModelId = ensureModel(provider, "qwen4-max", `Qwen4-Max (${LABEL})`);

const bindings = { ...(cfg.bindings || {}) };
if (BIND) bindings.chat = chatModelId;

const personaModels = {};
for (const p of cfg.personas || []) personaModels[p.id] = p.model ?? null;

console.log(JSON.stringify({
  mode: APPLY ? "apply" : "dry-run (加 --apply 才真的改)",
  wl: WL,
  provider: { id: provider.id, name: provider.name, base_url: provider.base_url },
  chatModelId,
  extraModelIds,
  qwenModelId,
  bindChat: BIND ? chatModelId : "(不改绑定，仍为 " + (cfg.bindings?.chat || "null") + ")"
}, null, 2));

if (!APPLY) process.exit(0);

const body = await req("/api/model-config", {
  method: "POST",
  body: JSON.stringify({
    revision: cfg.revision,
    providers,
    models,
    bindings,
    personaModels,
    activePersona: cfg.activePersona
  })
});
console.log("保存成功，revision:", body.revision || "(未知)");

if (TEST) {
  for (const id of [chatModelId, ...extraModelIds, qwenModelId].filter(Boolean)) {
    const r = await req("/api/model-config/test", { method: "POST", body: JSON.stringify({ modelId: id }) });
    console.log(`${id}: ${JSON.stringify(r)}`);
  }
}
