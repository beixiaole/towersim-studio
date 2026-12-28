import {
  getProfiles,
  upsertProfile,
  deleteProfile,
  getBindings,
  saveBindings,
  getMemoryConfig,
  saveMemoryConfig
} from "../core/storage.js";
import { testConnection, webSearch } from "../core/llmClient.js";

let containerEl = null;
let appBus = null;

// Editor state
let editingProfileId = null;
let showApiKey = false;
let formDraft = createEmptyDraft();
let testStatus = null; // { state: "pending"|"ok"|"fail", message: string, latencyMs?: number, targetId?: string }

// Web Search test state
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
    desc: "独立负责按配置间隔（默认每 5 轮）或手动触发时，汇总历史每轮总结与旧编年史，沉淀长期记忆编年史与关键事实。未绑定时自动回退至「每轮总结与工具中枢」。",
    trait: "推荐模型特质：擅长跨章节信息压缩、去重归纳与长期因果提炼"
  },
  {
    key: "forge",
    icon: "📚",
    title: "原著铸模与对话建卡 (Forge)",
    cardCls: "role-forge",
    badgeCls: "badge-forge",
    desc: "负责将长篇小说/脑洞大纲铸造为自适应塔模拟规则的 .towersim 模组，并驱动「👤 人物卡」的对话式 AI 建卡与六维数值推演。",
    trait: "推荐模型特质：大上下文窗口、结构化拆解与角色概念平衡能力强"
  }
];

const API_PRESETS = [
  {
    label: "DeepSeek 官方",
    name: "DeepSeek 官方",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    temperature: 0.7,
    maxTokens: 2000,
    apiKeyHint: ""
  },
  {
    label: "OpenAI",
    name: "OpenAI GPT-4o-mini",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    temperature: 0.7,
    maxTokens: 1600,
    apiKeyHint: ""
  },
  {
    label: "Gemini OpenAI兼容",
    name: "Gemini 2.5 Flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
    temperature: 0.7,
    maxTokens: 2048,
    apiKeyHint: ""
  },
  {
    label: "Ollama 本地",
    name: "Ollama 本地模型",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:14b",
    temperature: 0.7,
    maxTokens: 1600,
    apiKeyHint: "ollama"
  },
  {
    label: "自定义中转站",
    name: "自定义 OpenAI 兼容中转站",
    baseUrl: "https://api.your-proxy.example.com/v1",
    model: "gpt-4o",
    temperature: 0.7,
    maxTokens: 1800,
    apiKeyHint: ""
  }
];

const WEB_TEST_PRESETS = ["克苏鲁神话", "修真 筑基", "赛博朋克", "塔模拟"];

function createEmptyDraft() {
  return {
    id: "",
    name: "",
    baseUrl: "",
    apiKey: "",
    model: "",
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

function generateProfileId() {
  return `provider_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function readDraftFromDom() {
  if (!containerEl) return { ...formDraft };
  const name = containerEl.querySelector("#prof-name")?.value ?? formDraft.name;
  const baseUrl = containerEl.querySelector("#prof-baseurl")?.value ?? formDraft.baseUrl;
  const apiKey = containerEl.querySelector("#prof-apikey")?.value ?? formDraft.apiKey;
  const model = containerEl.querySelector("#prof-model")?.value ?? formDraft.model;
  const tempRaw = containerEl.querySelector("#prof-temp")?.value;
  const maxRaw = containerEl.querySelector("#prof-maxtokens")?.value;

  const temperature = tempRaw !== undefined && tempRaw !== "" ? Number(tempRaw) : 0.7;
  const maxTokens = maxRaw !== undefined && maxRaw !== "" ? Number(maxRaw) : 1500;

  formDraft = {
    id: editingProfileId || formDraft.id || "",
    name: name.trim(),
    baseUrl: baseUrl.trim(),
    apiKey: apiKey.trim(),
    model: model.trim(),
    temperature: Number.isFinite(temperature) ? Math.max(0, Math.min(2, temperature)) : 0.7,
    maxTokens: Number.isFinite(maxTokens) ? Math.max(128, Math.min(32768, Math.round(maxTokens))) : 1500
  };
  return { ...formDraft };
}

function validateProfileDraft(draft) {
  if (!draft.name) return "请填写接口配置名称";
  if (!draft.baseUrl) return "请填写 API Base URL（例如 https://api.deepseek.com/v1）";
  if (!/^https?:\/\//i.test(draft.baseUrl)) return "Base URL 必须以 http:// 或 https:// 开头";
  if (!draft.model) return "请填写模型名称（例如 deepseek-chat）";
  return null;
}

async function runConnectionTest(profile, targetId = "editor") {
  const errMsg = validateProfileDraft(profile);
  if (errMsg) {
    appBus?.notify(errMsg, "warn");
    return;
  }

  testStatus = {
    state: "pending",
    message: `正在向 ${profile.model} 发送连通性探测请求…`,
    targetId
  };
  renderSettingsView();

  try {
    const res = await testConnection(profile);
    if (res && res.ok) {
      testStatus = {
        state: "ok",
        latencyMs: res.latencyMs,
        message: res.message || "接口连通成功！",
        targetId
      };
      appBus?.notify(`连通性测试成功（${res.latencyMs ?? "-"} ms）`, "success");
    } else {
      testStatus = {
        state: "fail",
        latencyMs: res?.latencyMs,
        message: res?.message || "连接失败，请核对 Base URL、API Key 与模型名称",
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

function injectSettingsV14Styles() {
  if (document.getElementById("towersim-settings-v14-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-settings-v14-styles";
  style.textContent = `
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
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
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
  `;
  document.head.appendChild(style);
}

function clampInterval(val) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(30, n));
}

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
      ...profiles.map(
        (p) =>
          `<option value="${escapeHtml(p.id)}" ${p.id === currentId ? "selected" : ""}>🔌 ${escapeHtml(p.name)} · ${escapeHtml(p.model)}</option>`
      )
    ].join("");

    const badgeText = boundProfile
      ? `已绑定 · ${escapeHtml(boundProfile.model)}`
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
    <section class="settings-section">
      <div class="section-heading">
        <h3>🎛️ 五引擎独立模型分配</h3>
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
            每推进 N 轮时，自动触发「长期记忆总结引擎」汇总历史每轮总结与旧编年史（范围 1–30 轮，默认 5 轮）。局内「⚙️ 中枢与账本」也可随时点击「立即执行长期总结」。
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
        <div style="font-size:12.8px;color:var(--text-secondary);line-height:1.58;">
          当原著铸模工坊或「塔」中进行模拟时的「总结与工具中枢」遇到生僻专有名词、修真境界、神话怪物或设定盲区时，塔模拟会自动调用本机 <span class="mono">/api/web-search</span> 检索客观资料，并将其转译为当前模组的属性与机制。你可以在此直接验证联网搜索工具是否就绪。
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

function renderProfilesSection(profiles, bindings) {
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
            return `
              <div class="profile-card ${isEditing ? "editing" : ""}">
                <div class="profile-card-top">
                  <div>
                    <div class="profile-name">${escapeHtml(prof.name)}</div>
                    <div class="profile-model-line">Model: ${escapeHtml(prof.model)}</div>
                  </div>
                  <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end;">
                    ${boundTags || `<span class="badge">未分配</span>`}
                  </div>
                </div>
                <div class="profile-url">${escapeHtml(prof.baseUrl)}</div>
                <div class="profile-meta-row">
                  <span class="badge">Temp ${escapeHtml(prof.temperature ?? 0.7)}</span>
                  <span class="badge">Max ${escapeHtml(prof.maxTokens ?? 1500)} tokens</span>
                  <span class="badge">${prof.apiKey ? "🔑 已填 Key" : "🔓 无 Key"}</span>
                </div>
                <div class="profile-actions">
                  <button type="button" class="btn btn-xs btn-secondary" data-edit-profile="${escapeHtml(prof.id)}">✏️ 编辑</button>
                  <button type="button" class="btn btn-xs btn-teal" data-test-profile="${escapeHtml(prof.id)}">🧪 测试连通性</button>
                  <button type="button" class="btn btn-xs" data-bind-all-profile="${escapeHtml(prof.id)}" title="将所有 5 个引擎统一绑定到此接口">⚡ 一键全绑定</button>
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
          <div style="font-size:24px;margin-bottom:6px;">🔌</div>
          <div style="color:var(--text-primary);font-weight:600;margin-bottom:4px;">暂未添加自定义 API 接口</div>
          <div>在右侧选择快捷模板（DeepSeek / OpenAI / Gemini / Ollama / 中转站）即可快速添加，或继续使用免配置的离线演示模式。</div>
        </div>
      `;

  const presetsHtml = API_PRESETS.map(
    (p, idx) => `<button type="button" class="preset-btn" data-preset-idx="${idx}">＋ ${escapeHtml(p.label)}</button>`
  ).join("");

  const editorTest = testStatus && testStatus.targetId === "editor" ? testStatus : null;

  return `
    <section class="settings-section">
      <div class="section-heading">
        <h3>🔌 自定义 API 接口列表 (OpenAI 兼容)</h3>
        <button type="button" id="btn-new-profile" class="btn btn-sm btn-primary">＋ 新建接口配置</button>
      </div>

      <div class="profiles-workspace">
        <!-- Left: Saved Profiles List -->
        <div class="profile-list">
          ${listHtml}
        </div>

        <!-- Right: Add / Edit Profile Form -->
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">
              ${editingProfileId ? "✏️ 编辑 API 接口配置" : "✨ 新增 API 接口配置"}
            </h3>
            ${
              editingProfileId
                ? `<button type="button" id="btn-cancel-edit" class="btn btn-ghost btn-xs">取消编辑</button>`
                : ""
            }
          </div>
          <div class="panel-body">
            <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:7px;">一键填入常用兼容预设：</div>
            <div class="preset-bar">${presetsHtml}</div>

            <form id="profile-editor-form" autocomplete="off">
              <div class="form-group">
                <label for="prof-name">配置名称 *</label>
                <input type="text" id="prof-name" placeholder="例如：DeepSeek 剧情专用 / 本地 Qwen" value="${escapeHtml(formDraft.name)}" required />
              </div>

              <div class="form-group">
                <label for="prof-baseurl">API Base URL (OpenAI 兼容) *</label>
                <input type="url" id="prof-baseurl" class="mono" placeholder="https://api.deepseek.com/v1" value="${escapeHtml(formDraft.baseUrl)}" required />
              </div>

              <div class="form-group">
                <label for="prof-apikey">API Key</label>
                <div class="password-field-wrap">
                  <input type="${showApiKey ? "text" : "password"}" id="prof-apikey" class="mono" placeholder="sk-...（Ollama 本地可留空或填 ollama）" value="${escapeHtml(formDraft.apiKey)}" />
                  <button type="button" id="btn-toggle-key" class="btn btn-sm" title="切换显示或隐藏密钥">
                    ${showApiKey ? "🙈 隐藏" : "👁️ 显示"}
                  </button>
                </div>
              </div>

              <div class="form-group">
                <label for="prof-model">模型名称 (Model ID) *</label>
                <input type="text" id="prof-model" class="mono" placeholder="例如：deepseek-chat / gpt-4o-mini / gemini-2.5-flash" value="${escapeHtml(formDraft.model)}" required />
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
                  💾 ${editingProfileId ? "保存修改" : "添加到接口列表"}
                </button>
                <button type="button" id="btn-test-draft" class="btn btn-teal">
                  🧪 测试连通性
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

            <div class="security-note">
              🔒 <strong>塔模拟隐私与本地代理说明：</strong>你的 API Key 仅保存在当前浏览器 localStorage 中，绝不上传至任何第三方服务器。通过本地 <span class="mono">start.ps1</span> 启动时，模型请求自动走 <span class="mono">/api/llm-proxy</span> 解决浏览器跨域（CORS）限制，联网检索走 <span class="mono">/api/web-search</span>。
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
}

function bindEvents() {
  if (!containerEl) return;

  // Engine Binding dropdowns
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

  // Reset all to Mock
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

  // Web Search Connectivity Test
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

  // New Profile button
  containerEl.querySelector("#btn-new-profile")?.addEventListener("click", () => {
    editingProfileId = null;
    formDraft = createEmptyDraft();
    testStatus = null;
    renderSettingsView();
    containerEl.querySelector("#prof-name")?.focus();
  });

  // Cancel Edit
  containerEl.querySelector("#btn-cancel-edit")?.addEventListener("click", () => {
    editingProfileId = null;
    formDraft = createEmptyDraft();
    testStatus = null;
    renderSettingsView();
  });

  // Preset Quick-fill buttons
  containerEl.querySelectorAll("[data-preset-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = API_PRESETS[Number(btn.dataset.presetIdx)];
      if (!preset) return;
      const currentDraft = readDraftFromDom();
      formDraft = {
        ...currentDraft,
        name: preset.name,
        baseUrl: preset.baseUrl,
        model: preset.model,
        temperature: preset.temperature,
        maxTokens: preset.maxTokens,
        apiKey: preset.apiKeyHint || currentDraft.apiKey || ""
      };
      testStatus = null;
      renderSettingsView();
      appBus?.notify(`已套用「${preset.label}」预设参数，请补充 API Key 后保存`, "info");
    });
  });

  // Toggle Show/Hide API Key
  containerEl.querySelector("#btn-toggle-key")?.addEventListener("click", () => {
    readDraftFromDom();
    showApiKey = !showApiKey;
    renderSettingsView();
  });

  // Form Submit (Add / Update Profile)
  containerEl.querySelector("#profile-editor-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const draft = readDraftFromDom();
    const err = validateProfileDraft(draft);
    if (err) {
      appBus?.notify(err, "warn");
      return;
    }

    const isUpdate = Boolean(editingProfileId);
    const savedProfile = {
      id: editingProfileId || generateProfileId(),
      name: draft.name,
      baseUrl: draft.baseUrl.replace(/\/+$/, ""),
      apiKey: draft.apiKey,
      model: draft.model,
      temperature: draft.temperature,
      maxTokens: draft.maxTokens
    };

    upsertProfile(savedProfile);
    editingProfileId = null;
    formDraft = createEmptyDraft();
    testStatus = null;
    appBus?.notify(
      isUpdate ? `已更新接口配置「${savedProfile.name}」` : `已添加接口配置「${savedProfile.name}」`,
      "success"
    );
    appBus?.refreshAll?.();
  });

  // Test Draft Connection
  containerEl.querySelector("#btn-test-draft")?.addEventListener("click", () => {
    const draft = readDraftFromDom();
    runConnectionTest(draft, "editor");
  });

  // Edit Saved Profile
  containerEl.querySelectorAll("[data-edit-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.editProfile;
      const prof = (getProfiles() || []).find((p) => p.id === id);
      if (!prof) return;
      editingProfileId = prof.id;
      formDraft = { ...prof };
      testStatus = null;
      renderSettingsView();
      containerEl.querySelector("#prof-name")?.focus();
    });
  });

  // Test Saved Profile
  containerEl.querySelectorAll("[data-test-profile]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.testProfile;
      const prof = (getProfiles() || []).find((p) => p.id === id);
      if (!prof) return;
      runConnectionTest(prof, prof.id);
    });
  });

  // Bind All Engines to One Profile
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

  // Delete Saved Profile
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
        formDraft = createEmptyDraft();
      }
      if (testStatus?.targetId === id) {
        testStatus = null;
      }

      appBus?.notify(`已删除接口配置「${prof.name}」`, "info");
      appBus?.refreshAll?.();
    });
  });
}

export function initSettingsView(el, bus) {
  containerEl = el;
  appBus = bus;
  injectSettingsV14Styles();
  renderSettingsView();
}

export function renderSettingsView() {
  if (!containerEl) return;
  injectSettingsV14Styles();
  const profiles = getProfiles() || [];
  const bindings = getBindings() || {};

  containerEl.innerHTML = `
    <div class="page-container">
      <div class="page-hero">
        <div>
          <h2>🔌 塔模拟 · API 与五引擎配置</h2>
          <p>为剧情推演总监、角色扮演演绎、每轮总结中枢、长期记忆总结引擎与原著铸模/对话建卡独立指派 OpenAI 兼容模型。</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="settings-back-play">🗼 返回「塔」进行模拟</button>
      </div>

      ${renderEngineBindingsSection(profiles, bindings)}
      ${renderWebSearchTestSection()}
      ${renderProfilesSection(profiles, bindings)}
    </div>
  `;

  containerEl.querySelector("#settings-back-play")?.addEventListener("click", () => {
    appBus?.switchTab?.("tower");
  });

  bindEvents();
}
