import { getProfiles } from "./storage.js";

const REASONING_EFFORT_VALUES = new Set(["auto", "off", "low", "medium", "high"]);

function normalizeChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  if (/\/chat\/completions$/i.test(clean)) {
    return clean;
  }
  return `${clean}/chat/completions`;
}

function normalizeModelsUrl(baseUrl) {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  if (/\/models$/i.test(clean)) {
    return clean;
  }
  if (/\/chat\/completions$/i.test(clean)) {
    return `${clean.replace(/\/chat\/completions$/i, "")}/models`;
  }
  return `${clean}/models`;
}

function normalizeReasoningEffort(value) {
  const key = String(value || "").trim().toLowerCase();
  return REASONING_EFFORT_VALUES.has(key) ? key : "auto";
}

function extractModelList(data) {
  let rawItems = [];
  if (Array.isArray(data)) {
    rawItems = data;
  } else if (data && typeof data === "object") {
    if (Array.isArray(data.data)) {
      rawItems = data.data;
    } else if (Array.isArray(data.models)) {
      rawItems = data.models;
    } else if (data.result && Array.isArray(data.result.models)) {
      rawItems = data.result.models;
    } else if (data.result && Array.isArray(data.result.data)) {
      rawItems = data.result.data;
    }
  }

  const seen = new Set();
  const out = [];
  for (const item of rawItems) {
    let id = "";
    if (typeof item === "string") {
      id = item.trim();
    } else if (item && typeof item === "object") {
      id = String(item.id ?? item.name ?? item.model ?? "").trim();
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  out.sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
  return out;
}

function extractMessageText(data) {
  if (!data || typeof data !== "object") return "";
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  if (!choice) return "";

  const msg = choice.message || choice.delta || {};
  if (typeof msg.content === "string" && msg.content.trim().length > 0) {
    return msg.content.trim();
  }
  if (Array.isArray(msg.content)) {
    const joined = msg.content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
    if (joined) return joined;
  }
  if (typeof choice.text === "string" && choice.text.trim().length > 0) {
    return choice.text.trim();
  }
  if (typeof msg.reasoning_content === "string" && msg.reasoning_content.trim().length > 0) {
    return msg.reasoning_content.trim();
  }
  return "";
}

function extractErrorMessage(rawText, status) {
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const msg =
        parsed?.error?.message ||
        parsed?.message ||
        (typeof parsed?.error === "string" ? parsed.error : "");
      if (msg) return `HTTP ${status}: ${msg}`;
    } catch {
      const snippet = rawText.slice(0, 200).trim();
      if (snippet) return `HTTP ${status}: ${snippet}`;
    }
  }
  return `HTTP ${status}: 请求失败`;
}

function isReasoningRelatedError(rawText) {
  const s = String(rawText || "").toLowerCase();
  return /(reasoning|reasoning_effort|thinking|effort|unknown|unsupported|unrecognized|extra_forbidden)/.test(s);
}

async function sendViaProxyOrDirect(profile, payload) {
  const canUseProxy =
    typeof globalThis !== "undefined" &&
    typeof globalThis.location !== "undefined" &&
    (globalThis.location.protocol === "http:" || globalThis.location.protocol === "https:");

  let shouldFallbackDirect = !canUseProxy;

  if (canUseProxy) {
    try {
      const proxyRes = await fetch("/api/llm-proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseUrl: profile.baseUrl,
          apiKey: profile.apiKey,
          payload
        })
      });

      const isOurProxy = proxyRes.headers.get("X-TRPG-Proxy") === "1";
      if (isOurProxy || (proxyRes.status !== 404 && proxyRes.status !== 405)) {
        const rawText = await proxyRes.text();
        return { ok: proxyRes.ok, status: proxyRes.status, rawText };
      }
      shouldFallbackDirect = true;
    } catch {
      shouldFallbackDirect = true;
    }
  }

  if (shouldFallbackDirect) {
    const endpoint = normalizeChatCompletionsUrl(profile.baseUrl);
    if (!endpoint) {
      throw new Error("API Base URL 为空或格式无效");
    }
    const directRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${profile.apiKey}`
      },
      body: JSON.stringify(payload)
    });
    const rawText = await directRes.text();
    return { ok: directRes.ok, status: directRes.status, rawText };
  }

  throw new Error("无法连接到 LLM 接口");
}

async function sendWithCompatibilityRetry(profile, payload) {
  let res = await sendViaProxyOrDirect(profile, payload);
  if (res.ok || (res.status !== 400 && res.status !== 422)) {
    return res;
  }

  const hasReasoning = Object.prototype.hasOwnProperty.call(payload, "reasoning_effort");
  const hasResponseFormat = Object.prototype.hasOwnProperty.call(payload, "response_format");

  if (!hasReasoning && !hasResponseFormat) {
    return res;
  }

  const retryCandidates = [];
  if (hasReasoning && hasResponseFormat) {
    if (isReasoningRelatedError(res.rawText)) {
      const noReasoning = { ...payload };
      delete noReasoning.reasoning_effort;
      retryCandidates.push(noReasoning);
    } else {
      const noFormat = { ...payload };
      delete noFormat.response_format;
      retryCandidates.push(noFormat);
    }
    const strippedBoth = { ...payload };
    delete strippedBoth.reasoning_effort;
    delete strippedBoth.response_format;
    retryCandidates.push(strippedBoth);
  } else if (hasReasoning) {
    const noReasoning = { ...payload };
    delete noReasoning.reasoning_effort;
    retryCandidates.push(noReasoning);
  } else if (hasResponseFormat) {
    const noFormat = { ...payload };
    delete noFormat.response_format;
    retryCandidates.push(noFormat);
  }

  for (const candidate of retryCandidates) {
    const retryRes = await sendViaProxyOrDirect(profile, candidate);
    if (retryRes.ok) {
      return retryRes;
    }
    res = retryRes;
    if (retryRes.status !== 400 && retryRes.status !== 422) {
      break;
    }
  }

  return res;
}

function buildPayload(profile, { systemPrompt, messages, jsonMode, temperature, maxTokensOverride }) {
  const formattedMessages = [];
  if (systemPrompt && String(systemPrompt).trim()) {
    formattedMessages.push({ role: "system", content: String(systemPrompt) });
  }
  if (Array.isArray(messages)) {
    for (const m of messages) {
      if (m && m.role && m.content !== undefined && m.content !== null) {
        formattedMessages.push({ role: String(m.role), content: String(m.content) });
      }
    }
  }

  const temp =
    typeof temperature === "number" && Number.isFinite(temperature)
      ? temperature
      : typeof profile.temperature === "number" && Number.isFinite(profile.temperature)
        ? profile.temperature
        : 0.7;

  const maxTokens =
    typeof maxTokensOverride === "number" && maxTokensOverride > 0
      ? maxTokensOverride
      : Number(profile.maxTokens) > 0
        ? Math.round(Number(profile.maxTokens))
        : 1500;

  const payload = {
    model: String(profile.model || "gpt-4o-mini").trim(),
    messages: formattedMessages,
    temperature: temp,
    max_tokens: maxTokens
  };

  if (jsonMode) {
    payload.response_format = { type: "json_object" };
  }

  const reasoningEffort = normalizeReasoningEffort(profile?.reasoningEffort);
  if (reasoningEffort === "low" || reasoningEffort === "medium" || reasoningEffort === "high") {
    payload.reasoning_effort = reasoningEffort;
  } else if (reasoningEffort === "off") {
    payload.reasoning_effort = "none";
  }

  return payload;
}

export async function fetchProviderModels({ baseUrl = "", apiKey = "" } = {}) {
  const start = Date.now();
  const cleanBaseUrl = String(baseUrl || "").trim();
  const cleanApiKey = String(apiKey || "").trim();

  if (!cleanBaseUrl) {
    return {
      ok: false,
      models: [],
      message: "请先填写厂商 Base URL",
      latencyMs: 0
    };
  }

  const endpoint = normalizeModelsUrl(cleanBaseUrl);
  if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
    return {
      ok: false,
      models: [],
      message: "Base URL 格式无效（需以 http:// 或 https:// 开头）",
      latencyMs: 0
    };
  }

  const canUseProxy =
    typeof globalThis !== "undefined" &&
    typeof globalThis.location !== "undefined" &&
    (globalThis.location.protocol === "http:" || globalThis.location.protocol === "https:");

  let shouldFallbackDirect = !canUseProxy;
  let status = 0;
  let rawText = "";
  let ok = false;

  try {
    if (canUseProxy) {
      try {
        const proxyRes = await fetch("/api/llm-models", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            baseUrl: cleanBaseUrl,
            apiKey: cleanApiKey
          })
        });

        const isOurProxy = proxyRes.headers.get("X-TRPG-Proxy") === "1";
        if (isOurProxy || (proxyRes.status !== 404 && proxyRes.status !== 405)) {
          ok = proxyRes.ok;
          status = proxyRes.status;
          rawText = await proxyRes.text();
        } else {
          shouldFallbackDirect = true;
        }
      } catch {
        shouldFallbackDirect = true;
      }
    }

    if (shouldFallbackDirect) {
      const headers = { Accept: "application/json" };
      if (cleanApiKey) {
        headers.Authorization = `Bearer ${cleanApiKey}`;
      }
      const directRes = await fetch(endpoint, {
        method: "GET",
        headers
      });
      ok = directRes.ok;
      status = directRes.status;
      rawText = await directRes.text();
    }

    const latencyMs = Date.now() - start;
    if (!ok) {
      return {
        ok: false,
        models: [],
        message: extractErrorMessage(rawText, status),
        latencyMs
      };
    }

    let data = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        models: [],
        message: "模型列表接口返回 200 但内容不是有效的 JSON",
        latencyMs
      };
    }

    const models = extractModelList(data);
    if (models.length === 0) {
      return {
        ok: false,
        models: [],
        message: "接口连接成功，但未返回任何可用模型名称",
        latencyMs
      };
    }

    return {
      ok: true,
      models,
      message: `已获取 ${models.length} 个可用模型`,
      latencyMs
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      models: [],
      message: `获取模型列表失败：${err?.message || String(err)}`,
      latencyMs
    };
  }
}

export async function callLLM({
  profileId,
  systemPrompt = "",
  messages = [],
  jsonMode = false,
  temperature
} = {}) {
  if (!profileId) {
    return { text: "", usedMock: true, model: "demo-mock" };
  }

  const profiles = getProfiles();
  const profile = profiles.find((p) => p.id === profileId);

  if (!profile || !profile.apiKey || !String(profile.apiKey).trim() || !profile.baseUrl || !String(profile.baseUrl).trim()) {
    return { text: "", usedMock: true, model: "demo-mock" };
  }

  const payload = buildPayload(profile, { systemPrompt, messages, jsonMode, temperature });
  const res = await sendWithCompatibilityRetry(profile, payload);

  if (!res.ok) {
    throw new Error(extractErrorMessage(res.rawText, res.status));
  }

  let data;
  try {
    data = JSON.parse(res.rawText);
  } catch {
    throw new Error("模型返回了非法的 JSON 响应体");
  }

  const text = extractMessageText(data);
  const actualModel = data?.model || payload.model;

  return {
    text,
    usedMock: false,
    model: actualModel
  };
}

export async function testConnection(profile) {
  const start = Date.now();
  if (!profile || typeof profile !== "object") {
    return { ok: false, latencyMs: 0, message: "配置对象无效" };
  }
  if (!profile.baseUrl || !String(profile.baseUrl).trim()) {
    return { ok: false, latencyMs: 0, message: "请填写 API Base URL" };
  }
  if (!profile.apiKey || !String(profile.apiKey).trim()) {
    return { ok: false, latencyMs: 0, message: "请填写 API Key" };
  }
  if (!profile.model || !String(profile.model).trim()) {
    return { ok: false, latencyMs: 0, message: "请填写模型名称 (Model)" };
  }

  try {
    const payload = buildPayload(profile, {
      systemPrompt: "You are a connection health check responder.",
      messages: [{ role: "user", content: "Reply with OK" }],
      jsonMode: false,
      temperature: 0,
      maxTokensOverride: 16
    });

    const res = await sendWithCompatibilityRetry(profile, payload);
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      return {
        ok: false,
        latencyMs,
        message: extractErrorMessage(res.rawText, res.status)
      };
    }

    let data = null;
    try {
      data = JSON.parse(res.rawText);
    } catch {
      return {
        ok: false,
        latencyMs,
        message: "接口返回 200 但内容不是有效的 JSON"
      };
    }

    const reply = extractMessageText(data);
    const modelName = data?.model || profile.model;
    return {
      ok: true,
      latencyMs,
      message: `连接成功 (${modelName})：${reply ? reply.slice(0, 40) : "OK"}`
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    return {
      ok: false,
      latencyMs,
      message: `连接失败：${err?.message || String(err)}`
    };
  }
}

export async function webSearch(query, maxResults = 4) {
  const cleanQuery = String(query || "").trim();
  const limit = Math.max(1, Math.min(10, Math.round(Number(maxResults) || 4)));

  if (!cleanQuery) {
    return {
      ok: false,
      query: "",
      source: "none",
      results: [],
      error: "搜索关键词不能为空"
    };
  }

  const canReachLocalApi =
    typeof globalThis !== "undefined" &&
    typeof globalThis.fetch === "function" &&
    (typeof globalThis.location === "undefined" ||
      globalThis.location.protocol === "http:" ||
      globalThis.location.protocol === "https:");

  if (!canReachLocalApi) {
    return {
      ok: false,
      query: cleanQuery,
      source: "none",
      results: [],
      error: "当前未通过本地服务器（start.ps1）访问，无法调用 /api/web-search"
    };
  }

  try {
    const res = await fetch("/api/web-search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: cleanQuery, maxResults: limit })
    });

    const rawText = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        query: cleanQuery,
        source: "none",
        results: [],
        error: extractErrorMessage(rawText, res.status)
      };
    }

    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        query: cleanQuery,
        source: "none",
        results: [],
        error: "联网搜索接口返回了非法的 JSON 数据"
      };
    }

    const results = Array.isArray(data?.results)
      ? data.results
          .filter((item) => item && typeof item === "object" && (item.title || item.snippet))
          .map((item) => ({
            title: String(item.title || "").trim(),
            url: String(item.url || "").trim(),
            snippet: String(item.snippet || "").trim()
          }))
      : [];

    return {
      ok: Boolean(data?.ok) && results.length > 0,
      query: String(data?.query || cleanQuery),
      source: String(data?.source || "none"),
      results,
      error: data?.error ? String(data.error) : results.length === 0 ? "未检索到相关公开资料" : undefined
    };
  } catch (err) {
    return {
      ok: false,
      query: cleanQuery,
      source: "none",
      results: [],
      error: `联网检索请求失败：${err?.message || String(err)}`
    };
  }
}
