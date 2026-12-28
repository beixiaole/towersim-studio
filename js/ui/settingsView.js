import {
  PROVIDER_PRESETS,
  getProviders,
  upsertProvider,
  deleteProvider,
  getProfiles,
  upsertProfile,
  deleteProfile,
  getBindings,
  saveBindings,
  getMemoryConfig,
  saveMemoryConfig
} from "../core/storage.js";
import { fetchProviderModels, testConnection, webSearch } from "../core/llmClient.js";

let containerEl = null;
let appBus = null;

// Step 1: Provider editor & fetch state
let editingProviderId = null;
let showProviderApiKey = false;
let providerDraft = createEmptyProviderDraft();
let providerFetchStatus = null; // { providerId: string, state: "pending"|"ok"|"fail", message: string, latencyMs?: number }

// Step 2: Model instance editor & test state
let editingProfileId = null;
let modelSearchQuery = "";
let formDraft = createEmptyDraft();
let testStatus = null; // { state: "pending"|"ok"|"fail", message: string, latencyMs?: number, targetId?: string }

// Auxiliary: Web Search test state
let webSearchQuery = "克苏鲁神话";
let webSearchTestState = null; // { state: "pending"|"ok"|"fail", message: string, source?: string, latencyMs?: number, results?: Array }

const ENGINE_KEYS = ["director", "actor", "archivist", "longTermArchivist", "forge"];

const ENGINE_ROLES = [
  {
    key: "director",
    icon: "🎬",
    title: "剧情推演总监 (Director)",
    cardCls: "role-director",
    badgeCls: "badge-director",
    desc: "执掌宏观导演视角，负责场景描写、危机推演、代价成功后果、每轮 3 个角色定制行动选项与章节因果流转。",
    trait: "推荐模型特质：强叙事张力、长上下文一致性、逻辑推演能力出众（如 DeepSeek-V3/R1、GPT-4o、Gemini Pro）"
  },
  {
    key: "actor",
    icon: "🎭",
    title: "角色扮演演绎 (Actor)",
    cardCls: "role-actor",
    badgeCls: "badge-actor",
    desc: "专注沉浸式 NPC 演绎，严格执行信息隔离边界——仅依据该 NPC 已知事实、性格、口吻与好感度发声，绝不剧透。",
    trait: "推荐模型特质：文风细腻自然、角色口吻还原度高、低说教感与强共情表达"
  },
  {
    key: "archivist",
    icon: "⚙️",
    title: "每轮总结与工具中枢 (Archivist)",
    cardCls: "role-archivist",
    badgeCls: "badge-archivist",
    desc: "负责每轮行动意图解析、规则判定与代骰、六部位伤势/物品/强化工具调用、联网考据转译，以及每轮简洁总结（turnSummaries）。",
    trait: "推荐模型特质：低延迟、高性价比、JSON 结构化工具调用精准稳定（如 DeepSeek-Chat、GPT-4o-mini、Gemini Flash）"
  },
  {
    key: "longTermArchivist",
    icon: "🧠",
    title: "长期记忆总结引擎 (LongTerm Archivist)",
    cardCls: "role-longterm",
    badgeCls: "badge-longterm",
    desc: "独立负责按配置间隔（默认每 5 轮）或手动触发时，汇总历史每轮总结与旧编年史，沉淀长期记忆编年史、重大偏移评估与临时校准。",
    trait: "推荐模型特质：擅长跨章节信息压缩、去重归纳与长期因果提炼"
  },
  {
    key: "forge",
    icon: "📚",
    title: "原著铸模与对话建卡 (Forge)",
    cardCls: "role-forge",
    badgeCls: "badge-forge",
    desc: "负责将多格式小说/脑洞大纲铸造为自适应塔模拟规则的 .towersim 模组，并驱动「👤 人物卡」的对话式 AI 建卡与六维数值推演。",
    trait: "推荐模型特质：大上下文窗口、结构化拆解与角色概念平衡能力强（思考强度推荐 off / auto）"
  }
];

const REASONING_EFFORT_OPTIONS = [
  { value: "auto", label: "auto", shortTitle: "默认跟随", hint: "不额外传参，由模型默认策略决定" },
  { value: "off", label: "off", shortTitle: "关闭思考", hint: "铸模/JSON 推荐，响应最快最稳" },
  { value: "low", label: "low", shortTitle: "轻度", hint: "轻量推理，兼顾速度与条理" },
  { value: "medium", label: "medium", shortTitle: "均衡", hint: "复杂剧情推演与因果衔接推荐" },
  { value: "high", label: "high", shortTitle: "深度推理", hint: "高难度解谜与严谨推演（耗时较高）" }
];

const REASONING_EFFORT_MAP = Object.fromEntries(
  REASONING_EFFORT_OPTIONS.map((item) => [item.value, item])
);

const FALLBACK_PROVIDER_PRESETS = [
  { id: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", hint: "deepseek-chat / deepseek-reasoner" },
  { id: "dashscope", name: "阿里云百炼", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", hint: "qwen-plus / qwen-max" },
  { id: "tokenrhythm", name: "基元律动 TokenRhythm", baseUrl: "https://api.tokenrhythm.com/v1", hint: "兼容 OpenAI 接口" },
  { id: "kimi", name: "Kimi", baseUrl: "https://api.moonshot.cn/v1", hint: "moonshot-v1 系列" },
  { id: "zhipu", name: "智谱 GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", hint: "glm-4 系列" },
  { id: "openai", name: "OpenAI", baseUrl: "https://api.openai.com/v1", hint: "gpt-4o / gpt-4o-mini" },
  { id: "openrouter", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", hint: "聚合多厂商模型" },
  { id: "custom", name: "自定义兼容站", baseUrl: "https://", hint: "填写任意 OpenAI 兼容 Base URL" }
];

const WEB_TEST_PRESETS = ["克苏鲁神话", "修真 筑基", "赛博朋克", "塔模拟"];

function getPresetList() {
  return Array.isArray(PROVIDER_PRESETS) && PROVIDER_PRESETS.length > 0
    ? PROVIDER_PRESETS
    : FALLBACK_PROVIDER_PRESETS;
}

function createEmptyProviderDraft() {
  return {
    id: "",
    name: "",
    baseUrl: "",
    apiKey: "",
    presetKey: ""
  };
}

function createEmptyDraft(defaultProviderId = null) {
  return {
    id: "",
    providerId: defaultProviderId || "",
    name: "",
    baseUrl: "",
    apiKey: "",
    model: "",
    reasoningEffort: "auto",
    temperature: 0.7,
    maxTokens: 1500
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function generateId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeReasoningEffort(value) {
  const v = String(value || "auto").toLowerCase();
  return REASONING_EFFORT_MAP[v] ? v : "auto";
}

function getReasoningMeta(value) {
  return REASONING_EFFORT_MAP[normalizeReasoningEffort(value)] || REASONING_EFFORT_OPTIONS[0];
}

function formatReasoningTag(value) {
  const meta = getReasoningMeta(value);
  return `${meta.label}·${meta.shortTitle}`;
}

function formatFetchedTime(isoStr) {
  if (!isoStr) return "尚未获取";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function readProviderDraftFromDom() {
  if (!containerEl) return { ...providerDraft };
  const nameEl = containerEl.querySelector("#prov-name");
  const urlEl = containerEl.querySelector("#prov-baseurl");
  const keyEl = containerEl.querySelector("#prov-apikey");

  providerDraft = {
    ...providerDraft,
    id: editingProviderId || providerDraft.id || "",
    name: (nameEl ? nameEl.value : providerDraft.name).trim(),
    baseUrl: (urlEl ? urlEl.value : providerDraft.baseUrl).trim(),
    apiKey: (keyEl ? keyEl.value : providerDraft.apiKey).trim()
  };
  return { ...providerDraft };
}

function validateProviderDraft(draft) {
  if (!draft.name) return "请填写厂商名称（例如：DeepSeek 或 阿里云百炼）";
  if (!draft.baseUrl) return "请填写厂商 Base URL（例如 https://api.deepseek.com/v1）";
  if (!/^https?:\/\//i.test(draft.baseUrl)) return "Base URL 必须以 http:// 或 https:// 开头";
  return null;
}

function readDraftFromDom() {
  if (!containerEl) return { ...formDraft };
  const provEl = containerEl.querySelector("#prof-provider");
  const nameEl = containerEl.querySelector("#prof-name");
  const modelEl = containerEl.querySelector("#prof-model");
  const tempEl = containerEl.querySelector("#prof-temp");
  const maxEl = containerEl.querySelector("#prof-maxtokens");

  const temperature = tempEl && tempEl.value !== "" ? Number(tempEl.value) : formDraft.temperature ?? 0.7;
  const maxTokens = maxEl && maxEl.value !== "" ? Number(maxEl.value) : formDraft.maxTokens ?? 1500;

  formDraft = {
    ...formDraft,
    id: editingProfileId || formDraft.id || "",
    providerId: provEl ? provEl.value : formDraft.providerId,
    name: (nameEl ? nameEl.value : formDraft.name).trim(),
    model: (modelEl ? modelEl.value : formDraft.model).trim(),
    reasoningEffort: normalizeReasoningEffort(formDraft.reasoningEffort),
    temperature: Number.isFinite(temperature) ? Math.max(0, Math.min(2, temperature)) : 0.7,
    maxTokens: Number.isFinite(maxTokens) ? Math.max(128, Math.min(32768, Math.round(maxTokens))) : 1500
  };
  return { ...formDraft };
}

function resolveProfileEndpoint(draft, providers) {
  const provider = draft.providerId ? providers.find((p) => p.id === draft.providerId) : null;
  if (provider) {
    return {
      provider,
      baseUrl: String(provider.baseUrl || "").replace(/\/+$/, ""),
      apiKey: String(provider.apiKey || "")
    };
  }
  return {
    provider: null,
    baseUrl: String(draft.baseUrl || "").replace(/\/+$/, ""),
    apiKey: String(draft.apiKey || "")
  };
}

function validateProfileDraft(draft, providers) {
  const endpoint = resolveProfileEndpoint(draft, providers);
  if (!endpoint.baseUrl || !/^https?:\/\//i.test(endpoint.baseUrl)) {
    return providers.length === 0
      ? "请先在第一步添加 API 厂商，再配置模型实例"
      : "请先选择一个已配置的 API 厂商";
  }
  if (!draft.model) return "请从列表选择或手动输入 Model ID";
  return null;
}

function ensureSelectedProviderDefault(providers) {
  if (!formDraft.providerId && providers.length > 0 && !editingProfileId) {
    formDraft.providerId = providers[0].id;
  } else if (formDraft.providerId && !providers.some((p) => p.id === formDraft.providerId)) {
    // Keep legacy fallback URL/key if editing an orphaned profile; otherwise auto-pick first
    if (!editingProfileId) {
      formDraft.providerId = providers[0]?.id || "";
    }
  }
}

async function handleFetchProviderModels(providerId) {
  const providers = getProviders() || [];
  const provider = providers.find((p) => p.id === providerId);
  if (!provider) {
    appBus?.notify("未找到对应厂商配置", "warn");
    return;
  }

  providerFetchStatus = {
    providerId,
    state: "pending",
    message: `正在从 ${provider.name} 自动获取模型列表…`
  };
  renderSettingsView();

  try {
    const res = await fetchProviderModels({
      baseUrl: provider.baseUrl,
      apiKey: provider.apiKey
    });
    if (res && res.ok) {
      const models = Array.isArray(res.models) ? [...new Set(res.models.map((m) => String(m).trim()).filter(Boolean))] : [];
      const fetchedAt = new Date().toISOString();
      upsertProvider({
        ...provider,
        models,
        lastFetchedAt: fetchedAt
      });
      providerFetchStatus = {
        providerId,
        state: "ok",
        latencyMs: res.latencyMs,
        message:
          models.length > 0
            ? `已获取 ${models.length} 个模型并缓存，可直接在第二步搜索选择`
            : res.message || "接口已响应，但未返回可用模型列表（仍可手动输入 Model ID）"
      };
      appBus?.notify(
        models.length > 0
          ? `「${provider.name}」成功获取 ${models.length} 个模型`
          : `「${provider.name}」未返回模型列表，可手动填写 Model ID`,
        models.length > 0 ? "success" : "info"
      );
      if (!formDraft.providerId) {
        formDraft.providerId = providerId;
      }
    } else {
      providerFetchStatus = {
        providerId,
        state: "fail",
        latencyMs: res?.latencyMs,
        message: res?.message || "获取模型列表失败，请检查 Base URL、API Key 或确认该站开放 /models"
      };
      appBus?.notify(`获取模型失败：${providerFetchStatus.message}`, "error");
    }
  } catch (err) {
    providerFetchStatus = {
      providerId,
      state: "fail",
      message: err?.message || "请求 /api/llm-models 异常，请确认 start.ps1 正在运行"
    };
    appBus?.notify(`获取模型异常：${providerFetchStatus.message}`, "error");
  }

  renderSettingsView();
}

async function runConnectionTest(profilePayload, targetId = "editor") {
  const providers = getProviders() || [];
  const errMsg = validateProfileDraft(profilePayload, providers);
  if (errMsg) {
    appBus?.notify(errMsg, "warn");
    return;
  }

  const endpoint = resolveProfileEndpoint(profilePayload, providers);
  const effectiveProfile = {
    ...profilePayload,
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    reasoningEffort: normalizeReasoningEffort(profilePayload.reasoningEffort)
  };

  testStatus = {
    state: "pending",
    message: `正在向 ${effectiveProfile.model}（思考强度：${effectiveProfile.reasoningEffort}）发送连通性探测…`,
    targetId
  };
  renderSettingsView();

  try {
    const res = await testConnection(effectiveProfile);
    if (res && res.ok) {
      testStatus = {
        state: "ok",
        latencyMs: res.latencyMs,
        message: res.message || "模型连通成功！",
        targetId
      };
      appBus?.notify(`连通性测试成功（${res.latencyMs ?? "-"} ms）`, "success");
    } else {
      testStatus = {
        state: "fail",
        latencyMs: res?.latencyMs,
        message: res?.message || "连接失败，请核对厂商配置、Model ID 与思考强度兼容性",
        targetId
      };
      appBus?.notify(`连通性测试失败：${testStatus.message}`, "error");
    }
  } catch (err) {
    testStatus = {
      state: "fail",
      message: err?.message || "请求异常，请确认本地服务 start.ps1 正在运行",
      targetId
    };
    appBus?.notify(`测试异常：${testStatus.message}`, "error");
  }

  renderSettingsView();
}

async function runWebSearchTest(queryInput) {
  const q = String(queryInput || webSearchQuery || "克苏鲁神话").trim();
  if (!q) {
    appBus?.notify("请输入需要测试的联网检索词", "warn");
    return;
  }
  webSearchQuery = q;

  const startedAt = Date.now();
  webSearchTestState = {
    state: "pending",
    message: `正在通过 /api/web-search 检索「${q}」…`,
    results: []
  };
  renderSettingsView();

  try {
    const res = await webSearch(q, 3);
    const latencyMs = Date.now() - startedAt;
    if (res && res.ok) {
      const results = Array.isArray(res.results) ? res.results : [];
      webSearchTestState = {
        state: "ok",
        latencyMs,
        source: res.source || "web-search",
        message:
          results.length > 0
            ? `联网检索成功（来源：${res.source || "live"}，命中 ${results.length} 条参考摘要）`
            : `接口连通正常（来源：${res.source || "live"}），但该词条暂未返回摘要`,
        results
      };
      appBus?.notify(`联网搜索工具连通成功（${latencyMs} ms，命中 ${results.length} 条）`, "success");
    } else {
      webSearchTestState = {
        state: "fail",
        latencyMs,
        message: res?.error || "联网搜索接口返回失败，请确认是通过 start.ps1 启动且网络可达",
        results: []
      };
      appBus?.notify(`联网搜索测试失败：${webSearchTestState.message}`, "error");
    }
  } catch (err) {
    webSearchTestState = {
      state: "fail",
      latencyMs: Date.now() - startedAt,
      message: err?.message || "请求 /api/web-search 异常，请确认本地服务 start.ps1 正在运行",
      results: []
    };
    appBus?.notify(`联网搜索异常：${webSearchTestState.message}`, "error");
  }

  renderSettingsView();
}

function injectSettingsV16Styles() {
  if (document.getElementById("towersim-settings-v16-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-settings-v16-styles";
  style.textContent = `
    .settings-step-section {
      background: linear-gradient(180deg, rgba(22, 27, 42, 0.94), rgba(15, 19, 31, 0.96));
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      border-radius: 16px;
      padding: 18px 20px;
      box-shadow: var(--shadow-card, 0 6px 24px rgba(0, 0, 0, 0.26));
    }
    .settings-step-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      margin-bottom: 14px;
      padding-bottom: 11px;
      border-bottom: 1px solid rgba(214, 181, 118, 0.14);
    }
    .settings-step-title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .settings-step-num {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border-radius: 9px;
      font-family: var(--font-mono, monospace);
      font-size: 12.5px;
      font-weight: 800;
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.24), rgba(56, 217, 192, 0.14));
      border: 1px solid rgba(245, 185, 99, 0.5);
      color: var(--text-gold, #f0cfa0);
      flex-shrink: 0;
    }
    .settings-step-title {
      margin: 0;
      font-size: 16px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      letter-spacing: 0.01em;
    }
    .settings-step-sub {
      font-size: 12px;
      color: var(--text-muted, #8b95b3);
    }

    /* Provider Preset Chips */
    .provider-preset-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      margin-bottom: 12px;
    }
    .provider-preset-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 5px 11px;
      border-radius: 999px;
      border: 1px solid rgba(214, 181, 118, 0.28);
      background: rgba(24, 29, 46, 0.85);
      color: var(--text-secondary, #cbd5e1);
      font-family: inherit;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .provider-preset-chip:hover {
      border-color: var(--director, #f5b963);
      color: var(--text-gold, #f0cfa0);
      background: rgba(245, 185, 99, 0.12);
    }
    .provider-preset-chip.active {
      border-color: var(--archivist, #38d9c0);
      color: #99f6e4;
      background: rgba(56, 217, 192, 0.16);
    }

    /* Provider Cards */
    .provider-card {
      padding: 13px 15px;
      border-radius: 12px;
      background: rgba(18, 22, 36, 0.92);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      display: flex;
      flex-direction: column;
      gap: 8px;
      transition: border-color 0.16s ease;
    }
    .provider-card:hover {
      border-color: rgba(214, 181, 118, 0.34);
    }
    .provider-card.editing {
      border-color: var(--director, #f5b963);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.25);
    }
    .provider-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .provider-card-name {
      font-size: 14.5px;
      font-weight: 700;
      color: var(--text-primary, #f1f5f9);
    }
    .provider-card-url {
      font-family: var(--font-mono, monospace);
      font-size: 11.6px;
      color: var(--text-muted, #8c96b2);
      word-break: break-all;
    }
    .provider-meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .provider-card-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
      padding-top: 4px;
    }

    /* Model Picker Box */
    .model-picker-box {
      padding: 11px 12px;
      border-radius: 11px;
      background: rgba(11, 15, 26, 0.85);
      border: 1px solid rgba(56, 217, 192, 0.24);
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-bottom: 12px;
    }
    .model-picker-toolbar {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .model-picker-search {
      flex: 1;
      min-width: 170px;
      padding: 6px 10px !important;
      font-size: 12.4px !important;
    }
    .model-picker-scroll {
      max-height: 152px;
      overflow-y: auto;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 4px 2px 2px;
    }
    .model-option-chip {
      padding: 4px 9px;
      border-radius: 7px;
      border: 1px solid rgba(148, 163, 184, 0.26);
      background: rgba(24, 29, 46, 0.9);
      color: var(--text-secondary, #cbd5e1);
      font-family: var(--font-mono, monospace);
      font-size: 11.4px;
      cursor: pointer;
      transition: all 0.14s ease;
    }
    .model-option-chip:hover {
      border-color: var(--archivist, #38d9c0);
      color: var(--text-primary, #f8fafc);
    }
    .model-option-chip.selected {
      background: rgba(56, 217, 192, 0.2);
      border-color: var(--archivist, #38d9c0);
      color: #a7f3d0;
      font-weight: 700;
    }

    /* Reasoning Effort 5-Level Segmented Buttons */
    .effort-segmented {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 6px;
    }
    .effort-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      padding: 7px 4px;
      border-radius: 9px;
      border: 1px solid rgba(148, 163, 184, 0.24);
      background: rgba(18, 23, 38, 0.9);
      color: var(--text-secondary, #a8b1ca);
      font-family: inherit;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .effort-btn:hover {
      border-color: var(--border-gold, rgba(214, 181, 118, 0.5));
      color: var(--text-primary, #f8fafc);
    }
    .effort-btn .effort-code {
      font-family: var(--font-mono, monospace);
      font-size: 11.8px;
      font-weight: 700;
    }
    .effort-btn .effort-label {
      font-size: 10.6px;
      opacity: 0.9;
    }
    .effort-btn.active[data-effort="auto"] {
      background: rgba(148, 163, 184, 0.2);
      border-color: #cbd5e1;
      color: #f8fafc;
    }
    .effort-btn.active[data-effort="off"] {
      background: rgba(56, 217, 192, 0.2);
      border-color: #38d9c0;
      color: #99f6e4;
    }
    .effort-btn.active[data-effort="low"] {
      background: rgba(56, 189, 248, 0.2);
      border-color: #38bdf8;
      color: #bae6fd;
    }
    .effort-btn.active[data-effort="medium"] {
      background: rgba(245, 185, 99, 0.22);
      border-color: #f5b963;
      color: #fef08a;
    }
    .effort-btn.active[data-effort="high"] {
      background: rgba(167, 139, 250, 0.22);
      border-color: #a78bfa;
      color: #e9d5ff;
    }
    .effort-hint {
      margin-top: 6px;
      font-size: 11.5px;
      color: var(--text-muted, #8c96b2);
      line-height: 1.48;
    }

    /* Effort Badges on Profile Cards */
    .badge-effort-auto { background: rgba(148, 163, 184, 0.16); border: 1px solid rgba(148, 163, 184, 0.36); color: #e2e8f0; }
    .badge-effort-off { background: rgba(56, 217, 192, 0.15); border: 1px solid rgba(56, 217, 192, 0.42); color: #99f6e4; }
    .badge-effort-low { background: rgba(56, 189, 248, 0.15); border: 1px solid rgba(56, 189, 248, 0.42); color: #bae6fd; }
    .badge-effort-medium { background: rgba(245, 185, 99, 0.16); border: 1px solid rgba(245, 185, 99, 0.44); color: #fef08a; }
    .badge-effort-high { background: rgba(167, 139, 250, 0.18); border: 1px solid rgba(167, 139, 250, 0.48); color: #e9d5ff; }
    .badge-provider { background: rgba(108, 140, 255, 0.15); border: 1px solid rgba(108, 140, 255, 0.38); color: #dbeafe; }

    /* Step 3 Five Engine Roles + Memory Interval */
    .engine-role-card.role-longterm {
      border-top: 3px solid #a78bfa;
      background: linear-gradient(180deg, rgba(167, 139, 250, 0.06), rgba(24, 28, 43, 0.96));
    }
    .badge.badge-longterm {
      background: rgba(167, 139, 250, 0.16);
      border: 1px solid rgba(167, 139, 250, 0.45);
      color: #ddd6fe;
    }
    .engine-bindings-grid {
      grid-template-columns: repeat(auto-fit, minmax(252px, 1fr));
    }
    .memory-interval-card {
      margin-top: 14px;
      padding: 14px 16px;
      border-radius: 13px;
      background: linear-gradient(135deg, rgba(167, 139, 250, 0.09), rgba(56, 217, 192, 0.05));
      border: 1px solid rgba(167, 139, 250, 0.34);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
    }
    .memory-interval-info {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 240px;
      flex: 1;
    }
    .memory-interval-title {
      font-size: 13.8px;
      font-weight: 700;
      color: #e9d5ff;
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .memory-interval-desc {
      font-size: 12.2px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.5;
    }
    .memory-interval-controls {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .memory-interval-input {
      width: 74px !important;
      text-align: center;
      font-family: var(--font-mono, monospace);
      font-weight: 700;
      padding: 6px 8px !important;
    }
    .empty-guide-banner {
      padding: 12px 14px;
      border-radius: 10px;
      background: rgba(245, 185, 99, 0.08);
      border: 1px dashed rgba(245, 185, 99, 0.4);
      color: #fde68a;
      font-size: 12.5px;
      line-height: 1.55;
      margin-bottom: 12px;
    }

    @media (max-width: 680px) {
      .effort-segmented {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
    }
  `;
  document.head.appendChild(style);
}

function clampInterval(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(30, n));
}

// ============================================================
// Step 1: API Providers Management
// ============================================================

function renderProvidersSection(providers) {
  const presets = getPresetList();
  const presetsHtml = presets
    .map((p, idx) => {
      const isActive = providerDraft.presetKey && providerDraft.presetKey === p.id;
      return `<button type="button" class="provider-preset-chip ${isActive ? "active" : ""}" data-provider-preset-idx="${idx}" title="${escapeHtml(p.hint || p.baseUrl)}">＋ ${escapeHtml(p.name)}</button>`;
    })
    .join("");

  const activePreset = providerDraft.presetKey
    ? presets.find((p) => p.id === providerDraft.presetKey)
    : null;

  const listHtml =
    providers.length > 0
      ? providers
          .map((prov) => {
            const isEditing = editingProviderId === prov.id;
            const modelCount = Array.isArray(prov.models) ? prov.models.length : 0;
            const fetchBox =
              providerFetchStatus && providerFetchStatus.providerId === prov.id
                ? providerFetchStatus
                : null;
            const isPending = fetchBox?.state === "pending";

            return `
              <div class="provider-card ${isEditing ? "editing" : ""}">
                <div class="provider-card-head">
                  <div style="min-width:0;flex:1;">
                    <div class="provider-card-name">🏢 ${escapeHtml(prov.name)}</div>
                    <div class="provider-card-url">${escapeHtml(prov.baseUrl)}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                    <span class="badge ${modelCount > 0 ? "badge-archivist" : ""}">
                      ${modelCount > 0 ? `📦 ${modelCount} 个模型` : "暂未拉取模型"}
                    </span>
                    <span class="badge">${prov.apiKey ? "🔑 已填 Key" : "🔓 无 Key"}</span>
                  </div>
                </div>
                <div class="provider-meta-row">
                  <span class="muted-text" style="font-size:11.5px;">
                    上次获取模型：${escapeHtml(formatFetchedTime(prov.lastFetchedAt))}
                  </span>
                </div>
                <div class="provider-card-actions">
                  <button
                    type="button"
                    class="btn btn-xs btn-teal"
                    data-fetch-provider-models="${escapeHtml(prov.id)}"
                    ${isPending ? "disabled" : ""}
                  >
                    ${isPending ? "⏳ 获取中…" : "🔄 自动获取模型列表"}
                  </button>
                  <button type="button" class="btn btn-xs btn-secondary" data-use-provider="${escapeHtml(prov.id)}">
                    ➕ 用此厂商配模型
                  </button>
                  <button type="button" class="btn btn-xs" data-edit-provider="${escapeHtml(prov.id)}">
                    ✏️ 编辑
                  </button>
                  <button type="button" class="btn btn-xs btn-danger" data-delete-provider="${escapeHtml(prov.id)}">
                    🗑️ 删除
                  </button>
                </div>
                ${
                  fetchBox
                    ? `
                      <div class="test-result-box ${fetchBox.state}" style="margin-top:2px;">
                        <span>${fetchBox.state === "ok" ? "✅" : fetchBox.state === "fail" ? "❌" : "⏳"} ${escapeHtml(fetchBox.message)}</span>
                        ${typeof fetchBox.latencyMs === "number" ? `<span class="mono" style="flex-shrink:0;">${fetchBox.latencyMs} ms</span>` : ""}
                      </div>
                    `
                    : ""
                }
              </div>
            `;
          })
          .join("")
      : `
        <div class="empty-state" style="padding:28px 16px;">
          <div style="font-size:24px;margin-bottom:6px;">🏢</div>
          <div style="color:var(--text-primary);font-weight:600;margin-bottom:4px;">暂未添加 API 厂商</div>
          <div>点击右侧任意预设芯片（DeepSeek / 阿里云百炼 / 基元律动 / Kimi / 智谱 GLM 等）快速填入，保存后即可自动拉取模型列表。</div>
        </div>
      `;

  return `
    <section class="settings-step-section">
      <div class="settings-step-head">
        <div class="settings-step-title-group">
          <span class="settings-step-num">01</span>
          <div>
            <h3 class="settings-step-title">🏢 第一步：API 厂商管理（Providers）</h3>
            <div class="settings-step-sub">先录入厂商地址与 Key，即可一键拉取 <span class="mono">/models</span> 并复用于多个不同思考强度的模型实例</div>
          </div>
        </div>
        <button type="button" id="btn-new-provider" class="btn btn-sm btn-secondary">＋ 新增厂商</button>
      </div>

      <div class="profiles-workspace">
        <div class="profile-list">
          ${listHtml}
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">
              ${editingProviderId ? "✏️ 编辑 API 厂商" : "✨ 添加 API 厂商"}
            </h3>
            ${
              editingProviderId
                ? `<button type="button" id="btn-cancel-provider-edit" class="btn btn-ghost btn-xs">取消编辑</button>`
                : ""
            }
          </div>
          <div class="panel-body">
            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:7px;">一键选择常用厂商预设：</div>
            <div class="provider-preset-bar">${presetsHtml}</div>
            ${
              activePreset?.hint
                ? `<div class="muted-text" style="font-size:11.4px;margin:-6px 0 10px;">💡 预设提示：${escapeHtml(activePreset.hint)}</div>`
                : ""
            }

            <form id="provider-editor-form" autocomplete="off">
              <div class="form-group">
                <label for="prov-name">厂商名称 *</label>
                <input type="text" id="prov-name" placeholder="例如：DeepSeek / 阿里云百炼 / 基元律动" value="${escapeHtml(providerDraft.name)}" required />
              </div>

              <div class="form-group">
                <label for="prov-baseurl">API Base URL (OpenAI 兼容) *</label>
                <input type="url" id="prov-baseurl" class="mono" placeholder="https://api.deepseek.com/v1" value="${escapeHtml(providerDraft.baseUrl)}" required />
              </div>

              <div class="form-group">
                <label for="prov-apikey">API Key</label>
                <div class="password-field-wrap">
                  <input type="${showProviderApiKey ? "text" : "password"}" id="prov-apikey" class="mono" placeholder="sk-...（本地 Ollama 可留空）" value="${escapeHtml(providerDraft.apiKey)}" />
                  <button type="button" id="btn-toggle-provider-key" class="btn btn-sm" title="切换显示或隐藏 API Key">
                    ${showProviderApiKey ? "🙈 隐藏" : "👁️ 显示"}
                  </button>
                </div>
              </div>

              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:6px;">
                <button type="submit" class="btn btn-primary">
                  💾 ${editingProviderId ? "保存厂商修改" : "保存厂商"}
                </button>
              </div>
            </form>

            <div class="security-note" style="margin-top:12px;">
              🔒 API Key 仅存储在本地浏览器 <span class="mono">localStorage</span> 中。通过 <span class="mono">start.ps1</span> 启动时，获取模型列表走 <span class="mono">/api/llm-models</span>，推理请求走 <span class="mono">/api/llm-proxy</span>，零跨域阻碍。
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}

// ============================================================
// Step 2: Model Instances (Provider -> Auto Model -> Effort)
// ============================================================

function renderFilteredModelPickerInner(provider, searchText, selectedModel) {
  const allModels = Array.isArray(provider?.models) ? provider.models : [];
  if (!provider) {
    return `<div class="muted-text" style="font-size:12px;">选择厂商后可在此检索并点选缓存模型。</div>`;
  }
  if (allModels.length === 0) {
    return `
      <div class="muted-text" style="font-size:12px;line-height:1.5;">
        该厂商暂无缓存模型列表。可点击右侧「🔄 获取模型」自动拉取，或直接在下方手动输入任意 Model ID（兼容未开放 <span class="mono">/models</span> 的中转站）。
      </div>
    `;
  }

  const kw = String(searchText || "").trim().toLowerCase();
  const filtered = kw ? allModels.filter((m) => m.toLowerCase().includes(kw)) : allModels;

  const selectOptions = [
    `<option value="">— 下拉点选模型（匹配 ${filtered.length}/${allModels.length}）—</option>`,
    ...filtered.slice(0, 300).map(
      (m) =>
        `<option value="${escapeHtml(m)}" ${m === selectedModel ? "selected" : ""}>${escapeHtml(m)}</option>`
    )
  ].join("");

  const chipsHtml =
    filtered.length > 0
      ? filtered
          .slice(0, 120)
          .map(
            (m) =>
              `<button type="button" class="model-option-chip ${m === selectedModel ? "selected" : ""}" data-pick-model="${escapeHtml(m)}">${escapeHtml(m)}</button>`
          )
          .join("")
      : `<div class="muted-text" style="font-size:11.8px;">未匹配到含「${escapeHtml(searchText)}」的模型，仍可在下方手动输入。</div>`;

  return `
    <select id="prof-model-select" style="font-family:var(--font-mono, monospace);font-size:12.2px;">
      ${selectOptions}
    </select>
    <div class="model-picker-scroll">
      ${chipsHtml}
      ${filtered.length > 120 ? `<span class="muted-text" style="font-size:11px;align-self:center;">… 还有 ${filtered.length - 120} 个，请用关键词缩小范围</span>` : ""}
    </div>
  `;
}

function renderProfilesSection(providers, profiles, bindings) {
  ensureSelectedProviderDefault(providers);
  const selectedProvider = formDraft.providerId
    ? providers.find((p) => p.id === formDraft.providerId) || null
    : null;
  const cachedCount = Array.isArray(selectedProvider?.models) ? selectedProvider.models.length : 0;

  const getBoundTags = (profileId) => {
    const map = {
      director: { label: "🎬 剧情", cls: "badge-director" },
      actor: { label: "🎭 扮演", cls: "badge-actor" },
      archivist: { label: "⚙️ 中枢", cls: "badge-archivist" },
      longTermArchivist: { label: "🧠 长期记忆", cls: "badge-longterm" },
      forge: { label: "📚 铸模/建卡", cls: "badge-forge" }
    };
    return Object.entries(map)
      .filter(([k]) => bindings[k] === profileId)
      .map(([, v]) => `<span class="badge ${v.cls}">${v.label}</span>`)
      .join("");
  };

  const listHtml =
    profiles.length > 0
      ? profiles
          .map((prof) => {
            const isEditing = editingProfileId === prof.id;
            const boundTags = getBoundTags(prof.id);
            const cardTest = testStatus && testStatus.targetId === prof.id ? testStatus : null;
            const ownerProvider = prof.providerId ? providers.find((p) => p.id === prof.providerId) : null;
            const effort = normalizeReasoningEffort(prof.reasoningEffort);
            const effortMeta = getReasoningMeta(effort);
            const displayUrl = ownerProvider?.baseUrl || prof.baseUrl || "";

            return `
              <div class="profile-card ${isEditing ? "editing" : ""}">
                <div class="profile-card-top">
                  <div style="min-width:0;flex:1;">
                    <div class="profile-name">${escapeHtml(prof.name)}</div>
                    <div class="profile-model-line">Model: ${escapeHtml(prof.model)}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                    ${boundTags || `<span class="badge">未分配</span>`}
                  </div>
                </div>
                <div class="profile-url">${escapeHtml(displayUrl)}</div>
                <div class="profile-meta-row">
                  <span class="badge badge-provider">🏢 ${escapeHtml(ownerProvider?.name || "旧版/独立接口")}</span>
                  <span class="badge badge-effort-${effort}" title="${escapeHtml(effortMeta.hint)}">🧠 ${escapeHtml(formatReasoningTag(effort))}</span>
                  <span class="badge">Temp ${escapeHtml(prof.temperature ?? 0.7)}</span>
                  <span class="badge">Max ${escapeHtml(prof.maxTokens ?? 1500)}</span>
                </div>
                <div class="profile-actions">
                  <button type="button" class="btn btn-xs btn-secondary" data-edit-profile="${escapeHtml(prof.id)}">✏️ 编辑</button>
                  <button type="button" class="btn btn-xs btn-teal" data-test-profile="${escapeHtml(prof.id)}">🧪 测试连接</button>
                  <button type="button" class="btn btn-xs" data-bind-all-profile="${escapeHtml(prof.id)}" title="将所有 5 个引擎统一绑定到此模型实例">⚡ 一键全绑定</button>
                  <button type="button" class="btn btn-xs btn-danger" data-delete-profile="${escapeHtml(prof.id)}">🗑️ 删除</button>
                </div>
                ${
                  cardTest
                    ? `
                      <div class="test-result-box ${cardTest.state}">
                        <span>${cardTest.state === "ok" ? "✅" : cardTest.state === "fail" ? "❌" : "⏳"} ${escapeHtml(cardTest.message)}</span>
                        ${typeof cardTest.latencyMs === "number" ? `<span class="mono" style="flex-shrink:0;">${cardTest.latencyMs} ms</span>` : ""}
                      </div>
                    `
                    : ""
                }
              </div>
            `;
          })
          .join("")
      : `
        <div class="empty-state" style="padding:32px 18px;">
          <div style="font-size:24px;margin-bottom:6px;">🤖</div>
          <div style="color:var(--text-primary);font-weight:600;margin-bottom:4px;">暂未保存模型实例</div>
          <div>在右侧选择厂商、挑选模型并调整思考强度，即可保存为可独立绑定给五个引擎的模型配置（或继续使用离线演示模式）。</div>
        </div>
      `;

  const providerOptionsHtml = [
    providers.length === 0
      ? `<option value="">— 请先在第一步添加 API 厂商 —</option>`
      : `<option value="">— 请选择 API 厂商 —</option>`,
    ...providers.map(
      (p) =>
        `<option value="${escapeHtml(p.id)}" ${p.id === formDraft.providerId ? "selected" : ""}>🏢 ${escapeHtml(p.name)}（${Array.isArray(p.models) ? p.models.length : 0} 个模型）</option>`
    )
  ].join("");

  const currentEffort = normalizeReasoningEffort(formDraft.reasoningEffort);
  const effortButtonsHtml = REASONING_EFFORT_OPTIONS.map(
    (opt) => `
      <button
        type="button"
        class="effort-btn ${currentEffort === opt.value ? "active" : ""}"
        data-effort="${opt.value}"
        title="${escapeHtml(opt.hint)}"
      >
        <span class="effort-code">${escapeHtml(opt.label)}</span>
        <span class="effort-label">${escapeHtml(opt.shortTitle)}</span>
      </button>
    `
  ).join("");

  const editorTest = testStatus && testStatus.targetId === "editor" ? testStatus : null;
  const isFetchingSelected =
    selectedProvider &&
    providerFetchStatus?.providerId === selectedProvider.id &&
    providerFetchStatus?.state === "pending";

  return `
    <section class="settings-step-section">
      <div class="settings-step-head">
        <div class="settings-step-title-group">
          <span class="settings-step-num">02</span>
          <div>
            <h3 class="settings-step-title">🤖 第二步：模型实例配置（选厂商 → 选模型 → 调思考强度）</h3>
            <div class="settings-step-sub">同一厂商可配置多个实例，例如「剧情推演开 medium」「铸模 JSON 开 off」</div>
          </div>
        </div>
        <button type="button" id="btn-new-profile" class="btn btn-sm btn-primary">＋ 新建模型实例</button>
      </div>

      <div class="profiles-workspace">
        <!-- Left: Saved Model Instances -->
        <div class="profile-list">
          ${listHtml}
        </div>

        <!-- Right: Add / Edit Model Instance Form -->
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">
              ${editingProfileId ? "✏️ 编辑模型实例" : "✨ 新增模型实例"}
            </h3>
            ${
              editingProfileId
                ? `<button type="button" id="btn-cancel-edit" class="btn btn-ghost btn-xs">取消编辑</button>`
                : ""
            }
          </div>
          <div class="panel-body">
            ${
              providers.length === 0
                ? `<div class="empty-guide-banner">💡 还没有可用的 API 厂商。请先在上方「第一步：API 厂商管理」中添加一个厂商（或一键选择预设），再回来选择模型。</div>`
                : ""
            }

            <form id="profile-editor-form" autocomplete="off">
              <div class="form-group">
                <label for="prof-provider">所属 API 厂商 *</label>
                <div style="display:flex;gap:8px;align-items:center;">
                  <select id="prof-provider" style="flex:1;">
                    ${providerOptionsHtml}
                  </select>
                  ${
                    selectedProvider
                      ? `<button type="button" class="btn btn-sm btn-teal" id="btn-refresh-selected-models" ${isFetchingSelected ? "disabled" : ""} style="white-space:nowrap;">${isFetchingSelected ? "⏳ 获取中" : "🔄 获取模型"}</button>`
                      : ""
                  }
                </div>
              </div>

              ${
                selectedProvider
                  ? `
                    <div class="model-picker-box">
                      <div class="model-picker-toolbar">
                        <input
                          type="text"
                          id="prof-model-search"
                          class="model-picker-search"
                          placeholder="🔍 搜索已缓存模型（${cachedCount} 个）…"
                          value="${escapeHtml(modelSearchQuery)}"
                        />
                        ${
                          modelSearchQuery
                            ? `<button type="button" class="btn btn-ghost btn-xs" id="btn-clear-model-search">清空</button>`
                            : ""
                        }
                      </div>
                      <div id="prof-model-list-wrap" style="display:flex;flex-direction:column;gap:7px;">
                        ${renderFilteredModelPickerInner(selectedProvider, modelSearchQuery, formDraft.model)}
                      </div>
                    </div>
                  `
                  : ""
              }

              <div class="form-group">
                <label for="prof-model">模型 ID（支持点选上方列表，或手动输入任意 Model ID）*</label>
                <input type="text" id="prof-model" class="mono" placeholder="例如：deepseek-chat / qwen-plus / gpt-4o-mini" value="${escapeHtml(formDraft.model)}" required />
              </div>

              <div class="form-group">
                <label for="prof-name">实例别名（选填，留空则自动生成「厂商 · 模型」）</label>
                <input type="text" id="prof-name" placeholder="例如：DeepSeek 剧情推演 / 百炼铸模快跑" value="${escapeHtml(formDraft.name)}" />
              </div>

              <div class="form-group">
                <label>🧠 思考强度（reasoningEffort）</label>
                <div class="effort-segmented" role="radiogroup" aria-label="思考强度">
                  ${effortButtonsHtml}
                </div>
                <div class="effort-hint">
                  💡 铸模与结构化 JSON 推荐 <span class="mono">off</span> 或 <span class="mono">auto</span>，复杂剧情推演可开 <span class="mono">low</span> / <span class="mono">medium</span>。若中转站不支持该参数，将自动降级重试。
                </div>
              </div>

              <div class="form-row">
                <div class="form-group">
                  <label for="prof-temp">Temperature (0.0 - 2.0)</label>
                  <input type="number" id="prof-temp" step="0.05" min="0" max="2" value="${escapeHtml(formDraft.temperature ?? 0.7)}" />
                </div>
                <div class="form-group">
                  <label for="prof-maxtokens">Max Tokens</label>
                  <input type="number" id="prof-maxtokens" step="100" min="128" max="32768" value="${escapeHtml(formDraft.maxTokens ?? 1500)}" />
                </div>
              </div>

              <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:6px;">
                <button type="submit" class="btn btn-primary">
                  💾 ${editingProfileId ? "保存模型修改" : "保存模型配置"}
                </button>
                <button type="button" id="btn-test-draft" class="btn btn-teal">
                  🧪 测试连接
                </button>
              </div>
            </form>

            ${
              editorTest
                ? `
                  <div class="test-result-box ${editorTest.state}">
                    <span>${editorTest.state === "ok" ? "✅" : editorTest.state === "fail" ? "❌" : "⏳"} ${escapeHtml(editorTest.message)}</span>
                    ${typeof editorTest.latencyMs === "number" ? `<span class="mono" style="flex-shrink:0;">${editorTest.latencyMs} ms</span>` : ""}
                  </div>
                `
                : ""
            }
          </div>
        </div>
      </div>
    </section>
  `;
}

// ============================================================
// Step 3: Five-Engine Bindings & Long-Term Memory Interval
// ============================================================

function renderEngineBindingsSection(profiles, bindings) {
  const memCfg = typeof getMemoryConfig === "function" ? getMemoryConfig() : { longTermSummaryInterval: 5 };
  const interval = clampInterval(memCfg?.longTermSummaryInterval ?? 5);
  const archivistProf = bindings.archivist ? profiles.find((p) => p.id === bindings.archivist) : null;

  const cardsHtml = ENGINE_ROLES.map((role) => {
    const currentId = bindings[role.key] || "";
    const boundProfile = profiles.find((p) => p.id === currentId) || null;
    const isLongTermFallback = role.key === "longTermArchivist" && !boundProfile;
    const emptyOptionLabel =
      role.key === "longTermArchivist"
        ? archivistProf
          ? `↩️ 未单独绑定（回退至每轮总结 · ${archivistProf.name}）`
          : "🌙 未单独绑定（回退至每轮总结 / 离线整合）"
        : "🌙 离线演示模式 (Mock Demo · 免 Key 体验)";

    const optionsHtml = [
      `<option value="" ${!boundProfile ? "selected" : ""}>${escapeHtml(emptyOptionLabel)}</option>`,
      ...profiles.map((p) => {
        const effortTag = formatReasoningTag(p.reasoningEffort);
        return `<option value="${escapeHtml(p.id)}" ${p.id === currentId ? "selected" : ""}>🔌 ${escapeHtml(p.name)} · ${escapeHtml(p.model)} [思考:${escapeHtml(effortTag)}]</option>`;
      })
    ].join("");

    const boundEffort = boundProfile ? normalizeReasoningEffort(boundProfile.reasoningEffort) : null;
    const badgeText = boundProfile
      ? `${escapeHtml(boundProfile.model)} · 思考:${escapeHtml(boundEffort)}`
      : isLongTermFallback
        ? archivistProf
          ? "回退至每轮总结"
          : "离线/回退整合"
        : "离线演示模式";

    return `
      <div class="engine-role-card ${role.cardCls}">
        <div class="engine-role-top">
          <div class="engine-role-title">${role.icon} ${escapeHtml(role.title)}</div>
          <span class="badge ${boundProfile ? role.badgeCls : isLongTermFallback ? "badge-longterm" : ""}">
            ${badgeText}
          </span>
        </div>
        <p class="engine-role-desc">${escapeHtml(role.desc)}</p>
        <div class="engine-role-trait">${escapeHtml(role.trait)}</div>
        <div class="form-group" style="margin-bottom:0;margin-top:auto;">
          <label for="bind-${role.key}">分配执行模型</label>
          <select id="bind-${role.key}" data-engine-bind="${role.key}">
            ${optionsHtml}
          </select>
        </div>
      </div>
    `;
  }).join("");

  const intervalPresets = [3, 5, 10, 15]
    .map(
      (n) =>
        `<button type="button" class="preset-btn ${interval === n ? "active" : ""}" data-mem-interval-preset="${n}" style="${interval === n ? "border-color:#a78bfa;color:#ede9fe;background:rgba(167,139,250,0.22);" : ""}">每 ${n} 轮</button>`
    )
    .join("");

  return `
    <section class="settings-step-section">
      <div class="settings-step-head">
        <div class="settings-step-title-group">
          <span class="settings-step-num">03</span>
          <div>
            <h3 class="settings-step-title">🎯 第三步：五引擎独立绑定 &amp; 长期记忆自动总结间隔</h3>
            <div class="settings-step-sub">按职责分配模型与思考强度，未绑定长期记忆引擎时自动回退至每轮总结中枢</div>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="btn-reset-all-mock" class="btn btn-sm btn-ghost">🌙 全部切回离线演示</button>
        </div>
      </div>

      <div class="engine-bindings-grid">
        ${cardsHtml}
      </div>

      <div class="memory-interval-card">
        <div class="memory-interval-info">
          <div class="memory-interval-title">
            <span>🧠 长期记忆自动总结间隔</span>
            <span class="badge badge-longterm">当前：每 ${interval} 轮自动汇总</span>
          </div>
          <div class="memory-interval-desc">
            每推进 N 轮时，自动触发「长期记忆总结引擎」汇总历史每轮总结与旧编年史（范围 1–30 轮，默认 5 轮）。局内「⚙️ 总结与工具中枢」也可随时点击「立即执行长期总结」。
          </div>
        </div>
        <div class="memory-interval-controls">
          <div style="display:flex;gap:5px;flex-wrap:wrap;">${intervalPresets}</div>
          <label for="memory-summary-interval" style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">每</label>
          <input
            type="number"
            id="memory-summary-interval"
            class="memory-interval-input"
            min="1"
            max="30"
            step="1"
            value="${interval}"
            aria-label="长期记忆自动总结间隔（轮）"
          />
          <span style="font-size:12px;color:var(--text-secondary);white-space:nowrap;">轮</span>
          <button type="button" id="btn-save-memory-interval" class="btn btn-sm btn-primary">💾 保存间隔</button>
        </div>
      </div>
    </section>
  `;
}

// ============================================================
// Auxiliary: Web Search Tool Test Section
// ============================================================

function renderWebSearchTestSection() {
  const chipsHtml = WEB_TEST_PRESETS.map(
    (q) => `<button type="button" class="preset-btn" data-web-preset="${escapeHtml(q)}">🔍 ${escapeHtml(q)}</button>`
  ).join("");

  let statusHtml = "";
  if (webSearchTestState) {
    const icon =
      webSearchTestState.state === "ok"
        ? "✅"
        : webSearchTestState.state === "fail"
          ? "❌"
          : "⏳";
    const resultsHtml =
      Array.isArray(webSearchTestState.results) && webSearchTestState.results.length > 0
        ? `
          <div class="web-test-results">
            ${webSearchTestState.results
              .map(
                (r) => `
                <div class="web-test-result-item">
                  <div class="web-test-result-title">${escapeHtml(r.title || "未命名词条")}</div>
                  ${
                    r.url
                      ? `<div class="web-test-result-url"><a href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.url)}</a></div>`
                      : ""
                  }
                  <div class="web-test-result-snippet">${escapeHtml(r.snippet || "（无摘要片段）")}</div>
                </div>
              `
              )
              .join("")}
          </div>
        `
        : "";

    statusHtml = `
      <div class="test-result-box ${webSearchTestState.state}">
        <span>${icon} ${escapeHtml(webSearchTestState.message)}</span>
        ${
          typeof webSearchTestState.latencyMs === "number"
            ? `<span class="mono" style="flex-shrink:0;">${webSearchTestState.latencyMs} ms</span>`
            : ""
        }
      </div>
      ${resultsHtml}
    `;
  }

  return `
    <section class="settings-section">
      <div class="section-heading">
        <h3>🌐 联网搜索与规则转译工具连通性</h3>
        <span class="badge badge-web">POST /api/web-search · 零依赖内置代理</span>
      </div>
      <div class="web-test-card">
        <div style="font-size:12.6px;color:var(--text-secondary);line-height:1.58;">
          当原著铸模工坊或局内「总结与工具中枢」遇到生僻专有名词、修真境界、神话怪物或设定盲区时，塔模拟会自动调用本机 <span class="mono">/api/web-search</span> 检索客观资料，并将其转译为当前模组的属性与机制。
        </div>

        <div class="web-test-controls">
          <input
            type="text"
            id="web-search-test-input"
            value="${escapeHtml(webSearchQuery)}"
            placeholder="输入任意设定关键词，例如：克苏鲁神话 / 修真 筑基 / 赛博朋克"
          />
          <button
            type="button"
            id="btn-test-web-search"
            class="btn btn-web"
            ${webSearchTestState?.state === "pending" ? "disabled" : ""}
          >
            ${webSearchTestState?.state === "pending" ? "⏳ 检索中…" : "🌐 测试联网搜索工具"}
          </button>
        </div>

        <div class="web-test-chips">
          <span class="muted-text" style="font-size:11.5px;">快捷测试词：</span>
          ${chipsHtml}
        </div>

        ${statusHtml}
      </div>
    </section>
  `;
}

// ============================================================
// Event Binding
// ============================================================

function bindModelPickerChipEvents(wrapEl) {
  if (!wrapEl) return;

  const modelSelect = wrapEl.querySelector("#prof-model-select");
  if (modelSelect) {
    modelSelect.addEventListener("change", (e) => {
      const picked = e.target.value;
      if (!picked) return;
      formDraft.model = picked;
      const modelInput = containerEl?.querySelector("#prof-model");
      if (modelInput) modelInput.value = picked;
      wrapEl.querySelectorAll("[data-pick-model]").forEach((btn) => {
        btn.classList.toggle("selected", btn.dataset.pickModel === picked);
      });
    });
  }

  wrapEl.querySelectorAll("[data-pick-model]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const picked = btn.dataset.pickModel;
      if (!picked) return;
      formDraft.model = picked;
      const modelInput = containerEl?.querySelector("#prof-model");
      if (modelInput) modelInput.value = picked;
      if (modelSelect) modelSelect.value = picked;
      wrapEl.querySelectorAll("[data-pick-model]").forEach((b) => {
        b.classList.toggle("selected", b.dataset.pickModel === picked);
      });
    });
  });
}

function bindEvents() {
  if (!containerEl) return;
  const providers = getProviders() || [];

  // ---------- Step 1: Providers Events ----------
  containerEl.querySelector("#btn-new-provider")?.addEventListener("click", () => {
    editingProviderId = null;
    providerDraft = createEmptyProviderDraft();
    renderSettingsView();
    containerEl.querySelector("#prov-name")?.focus();
  });

  containerEl.querySelector("#btn-cancel-provider-edit")?.addEventListener("click", () => {
    editingProviderId = null;
    providerDraft = createEmptyProviderDraft();
    renderSettingsView();
  });

  containerEl.querySelectorAll("[data-provider-preset-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = getPresetList()[Number(btn.dataset.providerPresetIdx)];
      if (!preset) return;
      const current = readProviderDraftFromDom();
      providerDraft = {
        ...current,
        presetKey: preset.id || "",
        name: preset.name || current.name,
        baseUrl: preset.baseUrl || current.baseUrl
      };
      renderSettingsView();
      appBus?.notify(`已填入「${preset.name}」预设，请补充 API Key 后保存`, "info");
      containerEl.querySelector("#prov-apikey")?.focus();
    });
  });

  containerEl.querySelector("#btn-toggle-provider-key")?.addEventListener("click", () => {
    readProviderDraftFromDom();
    showProviderApiKey = !showProviderApiKey;
    renderSettingsView();
  });

  containerEl.querySelector("#provider-editor-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const draft = readProviderDraftFromDom();
    const err = validateProviderDraft(draft);
    if (err) {
      appBus?.notify(err, "warn");
      return;
    }

    const existing = editingProviderId ? providers.find((p) => p.id === editingProviderId) : null;
    const saved = {
      id: editingProviderId || generateId("prov"),
      name: draft.name,
      baseUrl: draft.baseUrl.replace(/\/+$/, ""),
      apiKey: draft.apiKey,
      presetKey: draft.presetKey || existing?.presetKey || "",
      models: Array.isArray(existing?.models) ? existing.models : [],
      lastFetchedAt: existing?.lastFetchedAt || null
    };

    upsertProvider(saved);
    const wasUpdate = Boolean(editingProviderId);
    editingProviderId = null;
    providerDraft = createEmptyProviderDraft();
    if (!formDraft.providerId || !wasUpdate) {
      formDraft.providerId = saved.id;
    }

    appBus?.notify(
      wasUpdate
        ? `已更新厂商「${saved.name}」`
        : `已添加厂商「${saved.name}」，可点击「🔄 自动获取模型列表」拉取模型`,
      "success"
    );
    appBus?.refreshAll?.();
  });

  containerEl.querySelectorAll("[data-fetch-provider-models]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handleFetchProviderModels(btn.dataset.fetchProviderModels);
    });
  });

  containerEl.querySelectorAll("[data-use-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      readDraftFromDom();
      const pid = btn.dataset.useProvider;
      editingProfileId = null;
      formDraft = createEmptyDraft(pid);
      modelSearchQuery = "";
      testStatus = null;
      renderSettingsView();
      const searchEl = containerEl.querySelector("#prof-model-search");
      if (searchEl) {
        searchEl.focus();
      } else {
        containerEl.querySelector("#prof-model")?.focus();
      }
    });
  });

  containerEl.querySelectorAll("[data-edit-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prov = providers.find((p) => p.id === btn.dataset.editProvider);
      if (!prov) return;
      editingProviderId = prov.id;
      providerDraft = {
        id: prov.id,
        name: prov.name || "",
        baseUrl: prov.baseUrl || "",
        apiKey: prov.apiKey || "",
        presetKey: prov.presetKey || ""
      };
      renderSettingsView();
      containerEl.querySelector("#prov-name")?.focus();
    });
  });

  containerEl.querySelectorAll("[data-delete-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.dataset.deleteProvider;
      const prov = providers.find((p) => p.id === pid);
      if (!prov) return;
      deleteProvider(pid);

      if (editingProviderId === pid) {
        editingProviderId = null;
        providerDraft = createEmptyProviderDraft();
      }
      if (formDraft.providerId === pid) {
        const remaining = (getProviders() || []).filter((p) => p.id !== pid);
        formDraft.providerId = remaining[0]?.id || "";
      }
      if (providerFetchStatus?.providerId === pid) {
        providerFetchStatus = null;
      }

      appBus?.notify(`已删除厂商「${prov.name}」`, "info");
      appBus?.refreshAll?.();
    });
  });

  // ---------- Step 2: Model Instances Events ----------
  containerEl.querySelector("#btn-new-profile")?.addEventListener("click", () => {
    editingProfileId = null;
    formDraft = createEmptyDraft(providers[0]?.id || "");
    modelSearchQuery = "";
    testStatus = null;
    renderSettingsView();
    containerEl.querySelector("#prof-model")?.focus();
  });

  containerEl.querySelector("#btn-cancel-edit")?.addEventListener("click", () => {
    editingProfileId = null;
    formDraft = createEmptyDraft(providers[0]?.id || "");
    modelSearchQuery = "";
    testStatus = null;
    renderSettingsView();
  });

  containerEl.querySelector("#prof-provider")?.addEventListener("change", (e) => {
    readDraftFromDom();
    formDraft.providerId = e.target.value || "";
    modelSearchQuery = "";
    testStatus = null;
    renderSettingsView();
  });

  containerEl.querySelector("#btn-refresh-selected-models")?.addEventListener("click", () => {
    readDraftFromDom();
    if (formDraft.providerId) {
      handleFetchProviderModels(formDraft.providerId);
    }
  });

  const modelSearchInput = containerEl.querySelector("#prof-model-search");
  const modelListWrap = containerEl.querySelector("#prof-model-list-wrap");
  if (modelSearchInput && modelListWrap) {
    modelSearchInput.addEventListener("input", (e) => {
      modelSearchQuery = e.target.value;
      const curProv = providers.find((p) => p.id === formDraft.providerId) || null;
      const curModel = containerEl.querySelector("#prof-model")?.value ?? formDraft.model;
      modelListWrap.innerHTML = renderFilteredModelPickerInner(curProv, modelSearchQuery, curModel);
      bindModelPickerChipEvents(modelListWrap);
    });
  }
  bindModelPickerChipEvents(modelListWrap);

  containerEl.querySelector("#btn-clear-model-search")?.addEventListener("click", () => {
    readDraftFromDom();
    modelSearchQuery = "";
    renderSettingsView();
    containerEl.querySelector("#prof-model-search")?.focus();
  });

  containerEl.querySelector("#prof-model")?.addEventListener("input", (e) => {
    formDraft.model = e.target.value;
    if (modelListWrap) {
      const val = e.target.value.trim();
      modelListWrap.querySelectorAll("[data-pick-model]").forEach((b) => {
        b.classList.toggle("selected", b.dataset.pickModel === val);
      });
      const sel = modelListWrap.querySelector("#prof-model-select");
      if (sel) {
        const hasOpt = Array.from(sel.options).some((opt) => opt.value === val);
        sel.value = hasOpt ? val : "";
      }
    }
  });

  // Reasoning effort segmented buttons
  containerEl.querySelectorAll("[data-effort]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextEffort = normalizeReasoningEffort(btn.dataset.effort);
      formDraft.reasoningEffort = nextEffort;
      containerEl.querySelectorAll("[data-effort]").forEach((b) => {
        b.classList.toggle("active", b.dataset.effort === nextEffort);
      });
    });
  });

  // Save Model Instance Form
  containerEl.querySelector("#profile-editor-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const draft = readDraftFromDom();
    const err = validateProfileDraft(draft, providers);
    if (err) {
      appBus?.notify(err, "warn");
      return;
    }

    const endpoint = resolveProfileEndpoint(draft, providers);
    const autoName = endpoint.provider
      ? `${endpoint.provider.name} · ${draft.model}`
      : draft.model;

    const isUpdate = Boolean(editingProfileId);
    const savedProfile = {
      id: editingProfileId || generateId("prof"),
      providerId: endpoint.provider ? endpoint.provider.id : null,
      name: draft.name || autoName,
      baseUrl: endpoint.baseUrl,
      apiKey: endpoint.apiKey,
      model: draft.model,
      reasoningEffort: normalizeReasoningEffort(draft.reasoningEffort),
      temperature: draft.temperature,
      maxTokens: draft.maxTokens
    };

    upsertProfile(savedProfile);
    editingProfileId = null;
    formDraft = createEmptyDraft(savedProfile.providerId || providers[0]?.id || "");
    modelSearchQuery = "";
    testStatus = null;
    appBus?.notify(
      isUpdate
        ? `已更新模型配置「${savedProfile.name}」`
        : `已保存模型配置「${savedProfile.name}」，可在第三步绑定至各引擎`,
      "success"
    );
    appBus?.refreshAll?.();
  });

  // Test Draft Connection
  containerEl.querySelector("#btn-test-draft")?.addEventListener("click", () => {
    const draft = readDraftFromDom();
    runConnectionTest(draft, "editor");
  });

  // Saved Profile Card Actions
  containerEl.querySelectorAll("[data-edit-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prof = (getProfiles() || []).find((p) => p.id === btn.dataset.editProfile);
      if (!prof) return;
      editingProfileId = prof.id;
      formDraft = {
        id: prof.id,
        providerId: prof.providerId || "",
        name: prof.name || "",
        baseUrl: prof.baseUrl || "",
        apiKey: prof.apiKey || "",
        model: prof.model || "",
        reasoningEffort: normalizeReasoningEffort(prof.reasoningEffort),
        temperature: prof.temperature ?? 0.7,
        maxTokens: prof.maxTokens ?? 1500
      };
      modelSearchQuery = "";
      testStatus = null;
      renderSettingsView();
      containerEl.querySelector("#prof-model")?.focus();
    });
  });

  containerEl.querySelectorAll("[data-test-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prof = (getProfiles() || []).find((p) => p.id === btn.dataset.testProfile);
      if (!prof) return;
      runConnectionTest(prof, prof.id);
    });
  });

  containerEl.querySelectorAll("[data-bind-all-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.bindAllProfile;
      const prof = (getProfiles() || []).find((p) => p.id === id);
      if (!prof) return;
      saveBindings({
        director: id,
        actor: id,
        archivist: id,
        longTermArchivist: id,
        forge: id
      });
      appBus?.notify(`已将塔模拟全部 5 个引擎统一绑定至「${prof.name}」`, "success");
      appBus?.refreshAll?.();
    });
  });

  containerEl.querySelectorAll("[data-delete-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.deleteProfile;
      const prof = (getProfiles() || []).find((p) => p.id === id);
      if (!prof) return;
      deleteProfile(id);

      const currentBindings = getBindings() || {};
      let changed = false;
      const cleaned = { ...currentBindings };
      for (const k of ENGINE_KEYS) {
        if (cleaned[k] === id) {
          cleaned[k] = null;
          changed = true;
        }
      }
      if (changed) saveBindings(cleaned);

      if (editingProfileId === id) {
        editingProfileId = null;
        formDraft = createEmptyDraft(providers[0]?.id || "");
      }
      if (testStatus?.targetId === id) {
        testStatus = null;
      }

      appBus?.notify(`已删除模型配置「${prof.name}」`, "info");
      appBus?.refreshAll?.();
    });
  });

  // ---------- Step 3: Five-Engine Bindings ----------
  containerEl.querySelectorAll("[data-engine-bind]").forEach((sel) => {
    sel.addEventListener("change", (e) => {
      const roleKey = sel.dataset.engineBind;
      const val = e.target.value || null;
      const next = { ...(getBindings() || {}), [roleKey]: val };
      saveBindings(next);
      const roleMeta = ENGINE_ROLES.find((r) => r.key === roleKey);
      appBus?.notify(
        `${roleMeta?.title || roleKey} 已切换为 ${val ? "自定义 API 模型" : "离线演示模式"}`,
        "success"
      );
      appBus?.refreshAll?.();
    });
  });

  containerEl.querySelector("#btn-reset-all-mock")?.addEventListener("click", () => {
    saveBindings({
      director: null,
      actor: null,
      archivist: null,
      longTermArchivist: null,
      forge: null
    });
    appBus?.notify("塔模拟所有 5 个引擎已切换为离线演示模式", "info");
    appBus?.refreshAll?.();
  });

  // Long-term memory auto summary interval controls
  const applyMemoryInterval = (rawVal) => {
    const clamped = clampInterval(rawVal);
    if (typeof saveMemoryConfig === "function") {
      saveMemoryConfig({ longTermSummaryInterval: clamped });
    }
    appBus?.notify(`已保存：长期记忆将每 ${clamped} 轮自动总结一次`, "success");
    renderSettingsView();
  };

  const memInput = containerEl.querySelector("#memory-summary-interval");
  if (memInput) {
    memInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyMemoryInterval(memInput.value);
      }
    });
    memInput.addEventListener("change", () => {
      applyMemoryInterval(memInput.value);
    });
  }
  containerEl.querySelector("#btn-save-memory-interval")?.addEventListener("click", () => {
    applyMemoryInterval(memInput ? memInput.value : 5);
  });
  containerEl.querySelectorAll("[data-mem-interval-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      applyMemoryInterval(btn.dataset.memIntervalPreset);
    });
  });

  // ---------- Auxiliary: Web Search Test ----------
  const webInput = containerEl.querySelector("#web-search-test-input");
  if (webInput) {
    webInput.addEventListener("input", (e) => {
      webSearchQuery = e.target.value;
    });
    webInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runWebSearchTest(webInput.value);
      }
    });
  }

  containerEl.querySelector("#btn-test-web-search")?.addEventListener("click", () => {
    const val = webInput ? webInput.value : webSearchQuery;
    runWebSearchTest(val);
  });

  containerEl.querySelectorAll("[data-web-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.webPreset;
      webSearchQuery = q;
      runWebSearchTest(q);
    });
  });
}

export function initSettingsView(el, bus) {
  containerEl = el;
  appBus = bus;
  injectSettingsV16Styles();
  renderSettingsView();
}

export function renderSettingsView() {
  if (!containerEl) return;
  injectSettingsV16Styles();
  const providers = getProviders() || [];
  const profiles = getProfiles() || [];
  const bindings = getBindings() || {};

  containerEl.innerHTML = `
    <div class="page-container">
      <div class="page-hero">
        <div>
          <h2>🔌 塔模拟 · API 厂商先行与五引擎配置</h2>
          <p>三步完成配置：① 管理 API 厂商并自动拉取模型列表 → ② 选模型并调节思考强度 → ③ 独立绑定至五引擎与设置长期记忆间隔。</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="settings-back-play">🗼 返回「塔」进行模拟</button>
      </div>

      ${renderProvidersSection(providers)}
      ${renderProfilesSection(providers, profiles, bindings)}
      ${renderEngineBindingsSection(profiles, bindings)}
      ${renderWebSearchTestSection()}
    </div>
  `;

  containerEl.querySelector("#settings-back-play")?.addEventListener("click", () => {
    appBus?.switchTab?.("tower");
  });

  bindEvents();
}
