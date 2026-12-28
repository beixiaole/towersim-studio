// js/ui/charactersView.js
// TowerSim Studio v1.4 — 全局人物卡中心（总览 / 对话式 AI 建卡 / 表单编辑）
// 严格遵循 docs/CONTRACT_V14.md，零外部依赖，全字段 XSS 转义。

import {
  loadState,
  upsertCharacterCard,
  deleteCharacterCard,
  getBindings,
  normalizeInventoryItem,
  getInventoryItemName,
  normalizePersonalHooks
} from "../core/storage.js";
import {
  sendCharacterBuilderMessage,
  normalizeCharacterDraft,
  BASE_STAT_META,
  BODY_PART_LABELS,
  INSPIRATION_CHIPS
} from "../core/characterBuilderChat.js";

const ITEM_CATEGORIES = ["装备", "道具", "线索", "强化", "消耗品", "杂物"];
const BODY_PART_KEYS = Object.keys(BODY_PART_LABELS);
const HOOK_TYPES = ["支线", "宿敌", "弱点", "执念"];
const HOOK_TYPE_META = {
  "支线": { icon: "🧭", cls: "is-side" },
  "宿敌": { icon: "⚔️", cls: "is-rival" },
  "弱点": { icon: "⚠️", cls: "is-weak" },
  "执念": { icon: "🔥", cls: "is-obsession" }
};
const MAX_PERSONAL_HOOKS = 4;

let _containerEl = null;
let _appBus = null;
let _globalListenerBound = false;
let _tooltipBound = false;
let _tooltipItemMap = new Map();
let _tooltipSeq = 0;

let _state = {
  mode: "library", // "library" | "chat" | "form"
  searchQuery: "",
  // Chat builder state
  chatHistory: [],
  currentDraft: null,
  chatInput: "",
  chatSending: false,
  chatEditingCardId: null,
  // Form editor state
  formDraft: null,
  formAugments: [],
  formHooks: [],
  formEditingCardId: null,
  focusHooksSection: false
};

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function splitTags(text) {
  return String(text || "")
    .split(/[,，、;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function getSafeItemObject(item) {
  try {
    if (typeof normalizeInventoryItem === "function") {
      const norm = normalizeInventoryItem(item);
      if (norm && norm.name) return norm;
    }
  } catch {
    // ignore
  }
  if (!item) return null;
  if (typeof item === "string") {
    const name = item.trim();
    if (!name) return null;
    return {
      name,
      category: "杂物",
      desc: "随身携带的物品。",
      effect: "暂无特殊量化效果，可在行动中描述使用方式。"
    };
  }
  if (typeof item === "object") {
    const name =
      (typeof getInventoryItemName === "function" ? getInventoryItemName(item) : "") ||
      String(item.name || item.title || item.label || "").trim();
    if (!name || name === "[object Object]") return null;
    return {
      name,
      category: String(item.category || "杂物").trim() || "杂物",
      desc: String(item.desc || item.description || "随身携带的物品。").trim(),
      effect: String(item.effect || "暂无特殊量化效果，可在行动中描述使用方式。").trim()
    };
  }
  return null;
}

function getCardsFromStorage() {
  try {
    const st = loadState();
    return Array.isArray(st?.characterCards) ? st.characterCards : [];
  } catch {
    return [];
  }
}

function getActiveEngineInfo() {
  try {
    const bindings = getBindings?.() || {};
    const state = loadState?.() || {};
    const profiles = Array.isArray(state.profiles) ? state.profiles : [];
    const activeId = bindings.forge || bindings.director || bindings.actor || null;
    const profile = activeId ? profiles.find((p) => p.id === activeId) : null;
    const hasKey = Boolean(profile?.apiKey && profile?.baseUrl);
    if (hasKey) {
      const roleLabel =
        bindings.forge === activeId
          ? "铸模/建卡引擎"
          : bindings.director === activeId
            ? "导演引擎"
            : "演员引擎";
      return { online: true, label: `AI 实时推演 · ${profile.name || profile.model || roleLabel}` };
    }
  } catch {
    // ignore
  }
  return { online: false, label: "离线智能推演模式（无需 API Key）" };
}

function registerTooltipItem(item) {
  const norm = getSafeItemObject(item);
  if (!norm) return null;
  const key = `it_${++_tooltipSeq}`;
  _tooltipItemMap.set(key, norm);
  return { key, item: norm };
}

function renderItemChipHtml(item, extraClass = "") {
  const reg = registerTooltipItem(item);
  if (!reg) return "";
  const cat = reg.item.category || "杂物";
  return `
    <span class="chars-item-chip ${extraClass}" data-chars-item-key="${escapeHtml(reg.key)}" tabindex="0">
      <span class="chars-item-cat">${escapeHtml(cat)}</span>
      <span class="chars-item-name">${escapeHtml(reg.item.name)}</span>
    </span>
  `;
}

function ensureFloatingTooltip() {
  let el = document.getElementById("chars-floating-item-tooltip");
  if (!el) {
    el = document.createElement("div");
    el.id = "chars-floating-item-tooltip";
    el.className = "item-hover-tooltip chars-floating-tooltip";
    el.setAttribute("role", "tooltip");
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function showItemTooltip(targetEl) {
  const key = targetEl?.dataset?.charsItemKey;
  if (!key) return;
  const item = _tooltipItemMap.get(key);
  if (!item) return;

  const tip = ensureFloatingTooltip();
  tip.innerHTML = `
    <div class="iht-head">
      <strong class="iht-name">${escapeHtml(item.name)}</strong>
      <span class="iht-cat">${escapeHtml(item.category || "杂物")}</span>
    </div>
    <div class="iht-desc">${escapeHtml(item.desc || "随身携带的物品。")}</div>
    <div class="iht-effect">
      <span class="iht-effect-label">效果：</span>${escapeHtml(item.effect || "暂无特殊量化效果。")}
    </div>
  `;
  tip.hidden = false;

  const rect = targetEl.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = rect.left;
  if (left + tipRect.width > vw - 12) {
    left = Math.max(12, vw - tipRect.width - 12);
  }
  let top = rect.bottom + 8;
  if (top + tipRect.height > vh - 12) {
    top = Math.max(12, rect.top - tipRect.height - 8);
  }

  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function hideItemTooltip() {
  const tip = document.getElementById("chars-floating-item-tooltip");
  if (tip) tip.hidden = true;
}

function bindTooltipListenersOnce() {
  if (_tooltipBound) return;
  _tooltipBound = true;

  document.addEventListener("mouseover", (e) => {
    const chip = e.target?.closest?.("[data-chars-item-key]");
    if (chip) showItemTooltip(chip);
  });

  document.addEventListener("mouseout", (e) => {
    const chip = e.target?.closest?.("[data-chars-item-key]");
    if (chip) hideItemTooltip();
  });

  document.addEventListener("focusin", (e) => {
    const chip = e.target?.closest?.("[data-chars-item-key]");
    if (chip) showItemTooltip(chip);
  });

  document.addEventListener("focusout", (e) => {
    const chip = e.target?.closest?.("[data-chars-item-key]");
    if (chip) hideItemTooltip();
  });

  window.addEventListener("scroll", hideItemTooltip, true);
}

function createEmptyFormDraft() {
  return normalizeCharacterDraft({
    name: "",
    occupation: "自由探索者",
    background: "",
    personality: "",
    traits: [],
    baseAttributes: {
      physique: 6,
      agility: 6,
      perception: 6,
      will: 6,
      social: 6,
      craft: 6
    },
    inventory: [
      {
        name: "防潮随身记事本",
        category: "杂物",
        desc: "记满奇怪见闻与潦草草图的小本子。",
        effect: "梳理线索或回忆细节时更有条理"
      }
    ],
    augments: {},
    personalHooks: [],
    designRationale: ""
  });
}

function getSafePersonalHooks(rawList) {
  try {
    if (typeof normalizePersonalHooks === "function") {
      return normalizePersonalHooks(rawList).map((h) => ({ ...h }));
    }
  } catch {
    // ignore
  }
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((h) => h && typeof h === "object" && String(h.title || "").trim())
    .slice(0, MAX_PERSONAL_HOOKS)
    .map((h, idx) => ({
      id: String(h.id || `hook_${Date.now()}_${idx + 1}`).trim(),
      title: String(h.title || "").trim(),
      type: HOOK_TYPES.includes(String(h.type || "").trim()) ? String(h.type).trim() : "支线",
      desc: String(h.desc || "").trim(),
      triggerHint: String(h.triggerHint || "").trim()
    }));
}

function cloneFormHooks(rawList) {
  return getSafePersonalHooks(rawList).map((h) => ({
    id: h.id || `hook_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
    title: h.title || "",
    type: HOOK_TYPES.includes(h.type) ? h.type : "支线",
    desc: h.desc || "",
    triggerHint: h.triggerHint || ""
  }));
}

function flattenAugments(augmentsMap) {
  const list = [];
  if (!augmentsMap || typeof augmentsMap !== "object") return list;
  for (const [partKey, arr] of Object.entries(augmentsMap)) {
    if (!Array.isArray(arr)) continue;
    for (const a of arr) {
      if (a && a.name) {
        list.push({
          partKey: BODY_PART_LABELS[partKey] ? partKey : "torso",
          id: a.id || `aug_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          name: String(a.name).trim(),
          effect: String(a.effect || "").trim(),
          bonus: Number.isFinite(Number(a.bonus)) ? Number(a.bonus) : 1
        });
      }
    }
  }
  return list;
}

function openChatBuilder(existingCard = null) {
  hideItemTooltip();
  _state.mode = "chat";
  _state.chatSending = false;
  _state.chatInput = "";

  if (existingCard && typeof existingCard === "object") {
    const draft = normalizeCharacterDraft(existingCard);
    _state.chatEditingCardId = draft.id || null;
    _state.currentDraft = draft;
    _state.chatHistory = [
      {
        role: "assistant",
        usedMock: false,
        systemGreeting: true,
        content: `已载入人物卡「**${draft.name}**（${draft.occupation}）」进入对话微调模式！\n你可以直接说出想改的地方，比如：「把体魄拉高一点、社交压低」「给 ta 加一件离谱道具」「换个更有反差感的口癖」或「干脆重做成一个怕黑的机械师」。`
      }
    ];
  } else {
    _state.chatEditingCardId = null;
    _state.currentDraft = null;
    _state.chatHistory = [
      {
        role: "assistant",
        usedMock: false,
        systemGreeting: true,
        content:
          "嗨！我是你的脑洞角色架构师。\n告诉我任何模糊、夸张、荒诞甚至“不合理”的角色想法——**无论多离谱都可以！** 我会认真帮你做六维数值权衡、写好思考理由，并配上自带效果的初始物品。\n\n可以先点下面的灵感芯片试试，或者直接开聊："
      }
    ];
  }

  renderCharactersView();
}

function openFormEditor(existingCard = null, options = {}) {
  hideItemTooltip();
  _state.mode = "form";
  _state.focusHooksSection = Boolean(options?.focusHooks);
  if (existingCard && typeof existingCard === "object") {
    const draft = normalizeCharacterDraft(existingCard);
    _state.formEditingCardId = draft.id || null;
    _state.formDraft = draft;
    _state.formAugments = flattenAugments(draft.augments);
    _state.formHooks = cloneFormHooks(draft.personalHooks ?? existingCard.personalHooks);
  } else {
    _state.formEditingCardId = null;
    _state.formDraft = createEmptyFormDraft();
    _state.formAugments = [];
    _state.formHooks = [];
  }
  renderCharactersView();
}

function saveDraftToLibrary(draft, existingId = null) {
  const normalized = normalizeCharacterDraft(draft);
  let mergedBackground = normalized.background.trim();
  const personalityText = normalized.personality.trim();
  if (personalityText && !mergedBackground.includes(personalityText)) {
    mergedBackground = mergedBackground
      ? `${mergedBackground}\n性格与口癖：${personalityText}`
      : `性格与口癖：${personalityText}`;
  }

  const normalizedHooks = getSafePersonalHooks(normalized.personalHooks);

  const payload = {
    ...(existingId || normalized.id ? { id: existingId || normalized.id } : {}),
    name: normalized.name.trim() || "无名旅者",
    occupation: normalized.occupation.trim() || "自由探索者",
    background: mergedBackground,
    traits: normalized.traits,
    baseAttributes: normalized.baseAttributes,
    inventory: normalized.inventory.map((it) => getSafeItemObject(it)).filter(Boolean),
    augments: normalized.augments,
    personalHooks: normalizedHooks,
    designRationale: normalized.designRationale.trim()
  };

  const saved = upsertCharacterCard(payload);
  return saved;
}

function injectCharactersStyles() {
  if (document.getElementById("towersim-characters-view-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-characters-view-styles";
  style.textContent = `
    .chars-shell {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 4px 0 28px;
    }

    .chars-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      padding: 11px 16px;
      border-radius: 12px;
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.12), rgba(56, 217, 192, 0.08));
      border: 1px solid rgba(245, 185, 99, 0.34);
      color: var(--text-gold, #f0cfa0);
      font-size: 12.8px;
      line-height: 1.5;
    }

    .chars-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }

    .chars-search-wrap {
      flex: 1;
      min-width: 220px;
      max-width: 380px;
      position: relative;
    }

    .chars-search-input {
      width: 100%;
      padding: 9px 13px 9px 34px;
      border-radius: 10px;
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
      background: rgba(16, 20, 32, 0.88);
      color: var(--text-primary, #eef1f8);
      font-size: 13px;
      outline: none;
      transition: border-color 0.15s ease;
    }

    .chars-search-input:focus {
      border-color: var(--director, #f5b963);
    }

    .chars-search-icon {
      position: absolute;
      left: 11px;
      top: 50%;
      transform: translateY(-50%);
      opacity: 0.65;
      pointer-events: none;
      font-size: 13px;
    }

    .chars-toolbar-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 9px;
    }

    /* Card Grid */
    .chars-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
      gap: 14px;
    }

    .chars-card {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 16px;
      border-radius: 14px;
      background:
        radial-gradient(ellipse 75% 40% at 8% 0%, rgba(245, 185, 99, 0.08), transparent 60%),
        linear-gradient(160deg, rgba(25, 30, 46, 0.94), rgba(16, 20, 32, 0.98));
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      transition: border-color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease;
    }

    .chars-card:hover {
      border-color: var(--border-gold, rgba(214, 181, 118, 0.5));
      transform: translateY(-1px);
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.34);
    }

    .chars-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }

    .chars-card-name {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 17px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      line-height: 1.3;
    }

    .chars-card-occ {
      font-size: 12px;
      color: var(--archivist, #38d9c0);
      font-weight: 600;
      margin-top: 2px;
    }

    .chars-stat-sum-badge {
      padding: 2px 9px;
      border-radius: 999px;
      background: rgba(245, 185, 99, 0.14);
      border: 1px solid rgba(245, 185, 99, 0.35);
      color: var(--text-gold, #f0cfa0);
      font-size: 11.2px;
      font-weight: 700;
      white-space: nowrap;
    }

    .chars-card-bio {
      font-size: 12.2px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.52;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .chars-stats-compact {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px 10px;
      padding: 9px 10px;
      border-radius: 10px;
      background: rgba(11, 14, 24, 0.72);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.12));
    }

    .chars-stat-mini {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .chars-stat-mini-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.2px;
      color: var(--text-secondary, #a8b1ca);
    }

    .chars-stat-mini-top strong {
      font-family: var(--font-mono, monospace);
      color: var(--text-primary, #eef1f8);
      font-size: 11.6px;
    }

    .chars-stat-bar-track {
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .chars-stat-bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.25s ease;
    }

    .chars-chips-row {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      align-items: center;
    }

    .chars-trait-chip {
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(192, 132, 252, 0.13);
      border: 1px solid rgba(192, 132, 252, 0.32);
      color: #e9d5ff;
      font-size: 11.2px;
      font-weight: 600;
    }

    .chars-item-chip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px 2px 4px;
      border-radius: 999px;
      background: rgba(56, 217, 192, 0.1);
      border: 1px solid rgba(56, 217, 192, 0.28);
      color: #d8f8f3;
      font-size: 11.2px;
      cursor: help;
      transition: background 0.15s ease, border-color 0.15s ease;
    }

    .chars-item-chip:hover,
    .chars-item-chip:focus {
      background: rgba(56, 217, 192, 0.2);
      border-color: rgba(56, 217, 192, 0.65);
      outline: none;
    }

    .chars-item-cat {
      padding: 1px 5px;
      border-radius: 999px;
      background: rgba(11, 14, 24, 0.72);
      color: var(--archivist, #38d9c0);
      font-size: 10px;
      font-weight: 700;
    }

    .chars-item-name {
      font-weight: 600;
    }

    .chars-card-actions {
      margin-top: auto;
      padding-top: 10px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.12));
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    /* Floating Item Tooltip */
    .chars-floating-tooltip.item-hover-tooltip {
      position: fixed;
      z-index: 9999;
      width: min(290px, calc(100vw - 24px));
      padding: 11px 13px;
      border-radius: 11px;
      background: rgba(12, 16, 28, 0.97);
      border: 1px solid rgba(56, 217, 192, 0.55);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.68);
      pointer-events: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
      backdrop-filter: blur(8px);
    }

    .chars-floating-tooltip[hidden] {
      display: none !important;
    }

    .iht-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .iht-name {
      color: var(--text-gold, #f0cfa0);
      font-size: 13px;
    }

    .iht-cat {
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(56, 217, 192, 0.16);
      border: 1px solid rgba(56, 217, 192, 0.36);
      color: #7ee8d8;
      font-size: 10.5px;
      font-weight: 700;
    }

    .iht-desc {
      font-size: 11.8px;
      color: var(--text-secondary, #b9c2d8);
      line-height: 1.5;
    }

    .iht-effect {
      font-size: 11.8px;
      color: #a7f3d0;
      background: rgba(34, 197, 94, 0.1);
      border: 1px solid rgba(34, 197, 94, 0.28);
      padding: 5px 8px;
      border-radius: 7px;
      line-height: 1.45;
    }

    .iht-effect-label {
      font-weight: 700;
      color: #86efac;
    }

    /* Mode Subheader */
    .chars-mode-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      padding: 12px 16px;
      border-radius: 13px;
      background: rgba(16, 20, 32, 0.85);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.18));
    }

    .chars-mode-title {
      margin: 0;
      font-size: 16px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    /* Chat Builder Split Layout */
    .chars-chat-layout {
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(320px, 0.95fr);
      gap: 16px;
      align-items: start;
    }

    .chars-chat-panel {
      display: flex;
      flex-direction: column;
      height: clamp(500px, 68vh, 720px);
      border-radius: 14px;
      background: rgba(13, 17, 29, 0.92);
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
      overflow: hidden;
    }

    .chars-chat-head {
      padding: 11px 15px;
      border-bottom: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      background: rgba(20, 24, 38, 0.72);
    }

    .chars-chat-messages {
      flex: 1;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .chars-msg {
      display: flex;
      flex-direction: column;
      gap: 5px;
      max-width: 90%;
    }

    .chars-msg-user {
      align-self: flex-end;
      align-items: flex-end;
    }

    .chars-msg-assistant {
      align-self: flex-start;
      align-items: flex-start;
    }

    .chars-msg-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      color: var(--text-muted, #737d9a);
    }

    .chars-engine-badge {
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 10.4px;
      font-weight: 700;
    }

    .chars-engine-badge.is-live {
      background: rgba(34, 197, 94, 0.16);
      border: 1px solid rgba(34, 197, 94, 0.36);
      color: #86efac;
    }

    .chars-engine-badge.is-mock {
      background: rgba(245, 185, 99, 0.16);
      border: 1px solid rgba(245, 185, 99, 0.38);
      color: #fde68a;
    }

    .chars-bubble {
      padding: 10px 13px;
      border-radius: 12px;
      font-size: 13px;
      line-height: 1.58;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .chars-msg-user .chars-bubble {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.22), rgba(217, 119, 6, 0.18));
      border: 1px solid rgba(245, 185, 99, 0.44);
      color: #fef3c7;
      border-bottom-right-radius: 4px;
    }

    .chars-msg-assistant .chars-bubble {
      background: rgba(26, 31, 49, 0.96);
      border: 1px solid rgba(108, 140, 255, 0.25);
      color: var(--text-primary, #eef1f8);
      border-bottom-left-radius: 4px;
    }

    .chars-inspiration-wrap {
      padding: 8px 13px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.12));
      background: rgba(18, 22, 36, 0.72);
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    .chars-insp-label {
      font-size: 11px;
      color: var(--text-muted, #8490ad);
      margin-right: 2px;
    }

    .chars-insp-chip {
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid rgba(245, 185, 99, 0.34);
      background: rgba(245, 185, 99, 0.1);
      color: var(--text-gold, #f0cfa0);
      font-family: inherit;
      font-size: 11.4px;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .chars-insp-chip:hover {
      background: rgba(245, 185, 99, 0.22);
      border-color: var(--director, #f5b963);
    }

    .chars-chat-input-bar {
      padding: 11px 13px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      display: flex;
      gap: 8px;
      align-items: flex-end;
      background: rgba(15, 19, 31, 0.96);
    }

    .chars-chat-textarea {
      flex: 1;
      resize: none;
      min-height: 46px;
      max-height: 120px;
      padding: 9px 11px;
      border-radius: 10px;
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.26));
      background: rgba(10, 13, 22, 0.92);
      color: var(--text-primary, #eef1f8);
      font-family: inherit;
      font-size: 13px;
      line-height: 1.45;
      outline: none;
    }

    .chars-chat-textarea:focus {
      border-color: var(--director, #f5b963);
    }

    /* Live Preview Card */
    .chars-preview-panel {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px;
      border-radius: 14px;
      background:
        radial-gradient(ellipse 80% 40% at 15% 0%, rgba(56, 217, 192, 0.08), transparent 60%),
        linear-gradient(160deg, rgba(24, 29, 45, 0.96), rgba(14, 18, 30, 0.98));
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.36));
    }

    .chars-rationale-box {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(245, 185, 99, 0.09);
      border: 1px solid rgba(245, 185, 99, 0.32);
      font-size: 12px;
      line-height: 1.56;
      color: #fde68a;
      white-space: pre-wrap;
    }

    .chars-rationale-title {
      font-weight: 800;
      font-size: 11.6px;
      color: var(--director, #f5b963);
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      gap: 5px;
    }

    .chars-preview-section-title {
      font-size: 11.6px;
      font-weight: 700;
      color: var(--text-muted, #8490ad);
      margin-bottom: 5px;
    }

    .chars-aug-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 8px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.32);
      color: #bae6fd;
      font-size: 11.4px;
    }

    .chars-preview-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding-top: 10px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
    }

    /* Form Mode */
    .chars-form-panel {
      display: flex;
      flex-direction: column;
      gap: 15px;
      padding: 18px;
      border-radius: 14px;
      background: rgba(16, 20, 32, 0.92);
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
    }

    .chars-form-grid-2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .chars-form-stats-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }

    .chars-stat-editor-card {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(11, 14, 24, 0.8);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .chars-stat-editor-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 12.5px;
      font-weight: 700;
    }

    .chars-stat-num {
      width: 52px;
      padding: 3px 6px;
      border-radius: 6px;
      border: 1px solid var(--border-default);
      background: rgba(20, 24, 38, 0.92);
      color: var(--text-primary);
      font-family: var(--font-mono, monospace);
      font-size: 12.5px;
      text-align: center;
    }

    .chars-editor-row {
      display: grid;
      grid-template-columns: 1.2fr 0.7fr 1.6fr 1.4fr auto;
      gap: 8px;
      align-items: center;
      padding: 9px;
      border-radius: 10px;
      background: rgba(11, 14, 24, 0.65);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
    }

    .chars-aug-editor-row {
      display: grid;
      grid-template-columns: 0.75fr 1.15fr 1.6fr 0.55fr auto;
      gap: 8px;
      align-items: center;
      padding: 9px;
      border-radius: 10px;
      background: rgba(11, 14, 24, 0.65);
      border: 1px solid rgba(56, 189, 248, 0.22);
    }

    .chars-form-panel input[type="text"],
    .chars-form-panel textarea,
    .chars-form-panel select {
      width: 100%;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
      background: rgba(10, 13, 22, 0.92);
      color: var(--text-primary, #eef1f8);
      font-family: inherit;
      font-size: 12.6px;
    }

    .chars-field-label {
      display: block;
      font-size: 12px;
      font-weight: 700;
      color: var(--text-secondary, #a8b1ca);
      margin-bottom: 5px;
    }

    /* Personal Hooks (v1.5) */
    .hook-type-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10.4px;
      font-weight: 700;
      line-height: 1.45;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .hook-type-badge.is-side {
      background: rgba(56, 189, 248, 0.16);
      border: 1px solid rgba(56, 189, 248, 0.42);
      color: #7dd3fc;
    }

    .hook-type-badge.is-rival {
      background: rgba(244, 63, 94, 0.16);
      border: 1px solid rgba(244, 63, 94, 0.44);
      color: #fda4af;
    }

    .hook-type-badge.is-weak {
      background: rgba(245, 185, 99, 0.16);
      border: 1px solid rgba(245, 185, 99, 0.44);
      color: #fde68a;
    }

    .hook-type-badge.is-obsession {
      background: rgba(192, 132, 252, 0.18);
      border: 1px solid rgba(192, 132, 252, 0.44);
      color: #e9d5ff;
    }

    .chars-hooks-row {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      align-items: center;
    }

    .chars-hook-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 8px 2px 3px;
      border-radius: 999px;
      background: rgba(17, 22, 36, 0.86);
      border: 1px solid rgba(214, 181, 118, 0.28);
      color: var(--text-primary, #eef1f8);
      font-size: 11.1px;
      line-height: 1.4;
      cursor: help;
      max-width: 100%;
    }

    .chars-hook-chip-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      max-width: 170px;
      font-weight: 600;
    }

    .chars-preview-hooks-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .chars-preview-hook-card {
      padding: 8px 10px;
      border-radius: 9px;
      background: rgba(12, 16, 28, 0.78);
      border: 1px solid rgba(214, 181, 118, 0.22);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .chars-preview-hook-head {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .chars-preview-hook-title {
      font-size: 12.4px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
    }

    .chars-preview-hook-desc {
      font-size: 11.7px;
      color: var(--text-secondary, #b2bbd3);
      line-height: 1.48;
    }

    .chars-preview-hook-trigger {
      font-size: 11px;
      color: var(--archivist, #38d9c0);
      line-height: 1.4;
    }

    .personal-hooks-section {
      padding: 13px 14px;
      border-radius: 12px;
      background:
        radial-gradient(ellipse 60% 45% at 0% 0%, rgba(245, 185, 99, 0.08), transparent 65%),
        rgba(12, 16, 28, 0.72);
      border: 1px solid rgba(214, 181, 118, 0.28);
      transition: border-color 0.25s ease, box-shadow 0.25s ease;
    }

    .personal-hooks-section.is-highlighted {
      border-color: var(--director, #f5b963);
      box-shadow: 0 0 0 2px rgba(245, 185, 99, 0.24), 0 0 22px rgba(245, 185, 99, 0.16);
    }

    .chars-hook-editor-card {
      padding: 10px 11px;
      border-radius: 10px;
      background: rgba(17, 22, 36, 0.85);
      border: 1px solid rgba(214, 181, 118, 0.18);
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .chars-hook-editor-top {
      display: grid;
      grid-template-columns: 116px 1fr auto;
      gap: 8px;
      align-items: center;
    }

    .chars-hook-editor-bottom {
      display: grid;
      grid-template-columns: 1.35fr 1fr;
      gap: 8px;
    }

    @media (max-width: 960px) {
      .chars-chat-layout {
        grid-template-columns: 1fr;
      }
      .chars-form-stats-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .chars-editor-row,
      .chars-aug-editor-row,
      .chars-hook-editor-top,
      .chars-hook-editor-bottom {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 640px) {
      .chars-form-grid-2,
      .chars-form-stats-grid,
      .chars-grid {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

// ============================================================
// Renderers
// ============================================================

function renderStatBarsHtml(baseAttributes, compact = false) {
  const attrs = baseAttributes && typeof baseAttributes === "object" ? baseAttributes : {};
  return `
    <div class="chars-stats-compact" style="${compact ? "" : "gap:8px 12px;padding:11px 12px;"}">
      ${BASE_STAT_META.map((meta) => {
        const val = Math.max(1, Math.min(10, Math.round(Number(attrs[meta.key]) || 6)));
        const pct = val * 10;
        return `
          <div class="chars-stat-mini" title="${escapeHtml(meta.label)}：${escapeHtml(meta.desc)}">
            <div class="chars-stat-mini-top">
              <span>${escapeHtml(meta.label)}</span>
              <strong>${val}</strong>
            </div>
            <div class="chars-stat-bar-track">
              <div class="chars-stat-bar-fill" style="width:${pct}%;background:${meta.color};"></div>
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderAugmentsBadgesHtml(augmentsMap) {
  const list = flattenAugments(augmentsMap);
  if (list.length === 0) return "";
  return `
    <div class="chars-chips-row">
      ${list
        .map((a) => {
          const partLabel = BODY_PART_LABELS[a.partKey] || a.partKey;
          const sign = a.bonus >= 0 ? `+${a.bonus}` : `${a.bonus}`;
          return `<span class="chars-aug-badge" title="${escapeHtml(a.effect)}">🦾 ${escapeHtml(partLabel)}·${escapeHtml(a.name)} (${escapeHtml(sign)})</span>`;
        })
        .join("")}
    </div>
  `;
}

function getHookTypeMeta(type) {
  const key = HOOK_TYPES.includes(type) ? type : "支线";
  return { type: key, ...(HOOK_TYPE_META[key] || HOOK_TYPE_META["支线"]) };
}

function renderHookTypeBadgeHtml(type) {
  const meta = getHookTypeMeta(type);
  return `<span class="hook-type-badge ${meta.cls}">${meta.icon} ${escapeHtml(meta.type)}</span>`;
}

function renderLibraryHooksBadgesHtml(rawHooks) {
  const hooks = getSafePersonalHooks(rawHooks);
  if (hooks.length === 0) return "";
  return `
    <div class="chars-hooks-row" aria-label="专属开局钩子">
      ${hooks
        .map((h) => {
          const tipLines = [`[${h.type}] ${h.title}`];
          if (h.desc) tipLines.push(`简介：${h.desc}`);
          if (h.triggerHint) tipLines.push(`触发时机：${h.triggerHint}`);
          return `
            <span class="chars-hook-chip" title="${escapeHtml(tipLines.join("\n"))}">
              ${renderHookTypeBadgeHtml(h.type)}
              <span class="chars-hook-chip-title">${escapeHtml(h.title)}</span>
            </span>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderPreviewHooksHtml(rawHooks) {
  const hooks = getSafePersonalHooks(rawHooks);
  if (hooks.length === 0) {
    return `<div class="muted-text" style="font-size:11.6px;">暂无专属钩子（可对 AI 说「加一个怕打雷的弱点」或保存后点击「🪝 改钩子」添加）</div>`;
  }
  return `
    <div class="chars-preview-hooks-list">
      ${hooks
        .map(
          (h) => `
            <div class="chars-preview-hook-card">
              <div class="chars-preview-hook-head">
                ${renderHookTypeBadgeHtml(h.type)}
                <span class="chars-preview-hook-title">${escapeHtml(h.title)}</span>
              </div>
              ${h.desc ? `<div class="chars-preview-hook-desc">${escapeHtml(h.desc)}</div>` : ""}
              ${h.triggerHint ? `<div class="chars-preview-hook-trigger">⏱ 触发时机：${escapeHtml(h.triggerHint)}</div>` : ""}
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderLibraryModeHtml() {
  const allCards = getCardsFromStorage();
  const q = _state.searchQuery.trim().toLowerCase();
  const filtered = q
    ? allCards.filter((card) => {
        const hay = [
          card.name,
          card.occupation,
          card.background,
          card.personality,
          ...(Array.isArray(card.traits) ? card.traits : []),
          ...(Array.isArray(card.inventory) ? card.inventory.map((i) => getSafeItemObject(i)?.name || "") : []),
          ...getSafePersonalHooks(card.personalHooks).map((h) => `${h.type} ${h.title} ${h.desc} ${h.triggerHint}`)
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
    : allCards;

  return `
    <div class="chars-banner">
      <span>ℹ️ <strong>提示：</strong>全局预设人物卡的新增、编辑与删除<strong>不会影响</strong>正在进行中的模拟存档。</span>
      <span class="badge badge-gold">共 ${allCards.length} 张预设人物卡</span>
    </div>

    <div class="chars-toolbar">
      <div class="chars-search-wrap">
        <span class="chars-search-icon" aria-hidden="true">🔍</span>
        <input
          type="search"
          id="chars-search-input"
          class="chars-search-input"
          value="${escapeHtml(_state.searchQuery)}"
          placeholder="搜索人物卡名称、定位、特质或物品..."
        />
      </div>
      <div class="chars-toolbar-actions">
        <button type="button" class="btn btn-primary" id="chars-open-chat-btn">💬 对话式新建人物卡</button>
        <button type="button" class="btn btn-secondary" id="chars-open-form-btn">📝 表单新建</button>
      </div>
    </div>

    ${
      filtered.length === 0
        ? `
          <div class="empty-state" style="padding:36px 18px;display:flex;flex-direction:column;align-items:center;gap:12px;">
            <div>${allCards.length === 0 ? "全局人物卡库还是空的，来打造你的第一位传奇/离谱主角吧！" : "没有匹配当前搜索条件的人物卡。"}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-sm" id="chars-empty-chat-btn">💬 对话式新建人物卡</button>
              ${q ? `<button type="button" class="btn btn-ghost btn-sm" id="chars-clear-search-btn">清除搜索</button>` : ""}
            </div>
          </div>
        `
        : `
          <div class="chars-grid">
            ${filtered
              .map((card) => {
                const attrs = card.baseAttributes || {};
                const total = BASE_STAT_META.reduce((acc, m) => acc + (Number(attrs[m.key]) || 6), 0);
                const traits = Array.isArray(card.traits) ? card.traits : [];
                const inv = Array.isArray(card.inventory) ? card.inventory : [];
                const augHtml = renderAugmentsBadgesHtml(card.augments);
                return `
                  <article class="chars-card" data-chars-card-id="${escapeHtml(card.id)}">
                    <div class="chars-card-head">
                      <div>
                        <h3 class="chars-card-name">${escapeHtml(card.name || "无名旅者")}</h3>
                        <div class="chars-card-occ">${escapeHtml(card.occupation || "自由探索者")}</div>
                      </div>
                      <span class="chars-stat-sum-badge">总点 ${total}</span>
                    </div>

                    <div class="chars-card-bio">${escapeHtml(card.background || card.personality || "暂无简介，点击「对话微调」或「表单编辑」补全故事。")}</div>

                    ${renderStatBarsHtml(attrs, true)}

                    ${
                      traits.length > 0
                        ? `<div class="chars-chips-row">
                            ${traits.map((t) => `<span class="chars-trait-chip">${escapeHtml(t)}</span>`).join("")}
                          </div>`
                        : ""
                    }

                    ${
                      inv.length > 0
                        ? `<div class="chars-chips-row">
                            ${inv.map((item) => renderItemChipHtml(item)).join("")}
                          </div>`
                        : `<div class="muted-text" style="font-size:11.4px;">无初始物品</div>`
                    }

                    ${renderLibraryHooksBadgesHtml(card.personalHooks)}

                    ${augHtml}

                    <div class="chars-card-actions">
                      <button type="button" class="btn btn-primary btn-xs" data-chars-launch="${escapeHtml(card.id)}">🚀 用此卡新建模拟</button>
                      <button type="button" class="btn btn-secondary btn-xs" data-chars-chat-edit="${escapeHtml(card.id)}">💬 对话微调</button>
                      <button type="button" class="btn btn-ghost btn-xs" data-chars-hooks-edit="${escapeHtml(card.id)}" title="直达编辑此人物卡的专属开局钩子">🪝 改钩子</button>
                      <button type="button" class="btn btn-ghost btn-xs" data-chars-form-edit="${escapeHtml(card.id)}">📝 表单编辑</button>
                      <button type="button" class="btn btn-danger btn-xs" data-chars-delete="${escapeHtml(card.id)}" style="margin-left:auto;">删除</button>
                    </div>
                  </article>
                `;
              })
              .join("")}
          </div>
        `
    }
  `;
}

function renderChatMessageBubble(msg) {
  const isUser = msg.role === "user";
  const badgeHtml = isUser
    ? ""
    : msg.systemGreeting
      ? `<span class="chars-engine-badge is-live">脑洞架构师</span>`
      : msg.usedMock
        ? `<span class="chars-engine-badge is-mock">离线智能推演</span>`
        : `<span class="chars-engine-badge is-live">AI 实时推演</span>`;

  // Simple **bold** safe formatting after escaping HTML
  const formatted = escapeHtml(msg.content).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  return `
    <div class="chars-msg ${isUser ? "chars-msg-user" : "chars-msg-assistant"}">
      <div class="chars-msg-meta">
        <span>${isUser ? "你" : "AI 建卡师"}</span>
        ${badgeHtml}
      </div>
      <div class="chars-bubble">${formatted}</div>
    </div>
  `;
}

function renderChatModeHtml() {
  const engineInfo = getActiveEngineInfo();
  const draft = _state.currentDraft;
  const isEditing = Boolean(_state.chatEditingCardId);

  let previewHtml = "";
  if (!draft) {
    previewHtml = `
      <div class="empty-state" style="padding:48px 18px;display:flex;flex-direction:column;align-items:center;gap:10px;text-align:center;">
        <div style="font-size:34px;">✨</div>
        <div style="font-weight:700;color:var(--text-gold);">等待你的脑洞降临</div>
        <div class="muted-text" style="font-size:12.4px;max-width:280px;line-height:1.55;">
          在左侧输入任意一句模糊、夸张或离谱的角色描述，这里会实时生成完整的六维面板、数值思考理由与可悬停初始物品。
        </div>
      </div>
    `;
  } else {
    const total = BASE_STAT_META.reduce((acc, m) => acc + (Number(draft.baseAttributes?.[m.key]) || 6), 0);
    const augHtml = renderAugmentsBadgesHtml(draft.augments);
    previewHtml = `
      <div class="chars-card-head">
        <div>
          <h3 class="chars-card-name" style="font-size:19px;">${escapeHtml(draft.name)}</h3>
          <div class="chars-card-occ">${escapeHtml(draft.occupation)}</div>
        </div>
        <span class="chars-stat-sum-badge">总点 ${total}</span>
      </div>

      ${renderStatBarsHtml(draft.baseAttributes, false)}

      ${
        draft.designRationale
          ? `
            <div class="chars-rationale-box">
              <div class="chars-rationale-title">🧠 AI 数值思考理由</div>
              <div>${escapeHtml(draft.designRationale)}</div>
            </div>
          `
          : ""
      }

      ${
        draft.background
          ? `<div>
              <div class="chars-preview-section-title">背景与动机</div>
              <div style="font-size:12.4px;color:var(--text-secondary);line-height:1.55;">${escapeHtml(draft.background)}</div>
            </div>`
          : ""
      }

      ${
        draft.personality
          ? `<div>
              <div class="chars-preview-section-title">性格与口癖</div>
              <div style="font-size:12.4px;color:var(--text-primary);line-height:1.5;">${escapeHtml(draft.personality)}</div>
            </div>`
          : ""
      }

      ${
        draft.traits?.length
          ? `<div>
              <div class="chars-preview-section-title">特质标签</div>
              <div class="chars-chips-row">
                ${draft.traits.map((t) => `<span class="chars-trait-chip">${escapeHtml(t)}</span>`).join("")}
              </div>
            </div>`
          : ""
      }

      <div>
        <div class="chars-preview-section-title">🪝 专属开局钩子（跨模组适配）</div>
        ${renderPreviewHooksHtml(draft.personalHooks)}
      </div>

      <div>
        <div class="chars-preview-section-title">初始物品（悬停查看简介与效果）</div>
        ${
          draft.inventory?.length
            ? `<div class="chars-chips-row">${draft.inventory.map((it) => renderItemChipHtml(it)).join("")}</div>`
            : `<div class="muted-text" style="font-size:11.6px;">暂无物品</div>`
        }
      </div>

      ${
        augHtml
          ? `<div>
              <div class="chars-preview-section-title">部位强化 / 挂载</div>
              ${augHtml}
            </div>`
          : ""
      }

      <div class="chars-preview-actions">
        <button type="button" class="btn btn-primary btn-sm" id="chars-chat-save-btn">
          💾 ${isEditing ? "保存修改入库" : "保存到人物卡库"}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" id="chars-chat-save-launch-btn">
          🚀 保存并新建模拟
        </button>
        <button type="button" class="btn btn-ghost btn-xs" id="chars-chat-to-form-btn" style="margin-left:auto;">
          📝 转表单精修
        </button>
      </div>
    `;
  }

  return `
    <div class="chars-mode-header">
      <h2 class="chars-mode-title">
        <span>💬 ${isEditing ? `对话微调人物卡 · ${escapeHtml(_state.currentDraft?.name || "")}` : "对话式新建人物卡"}</span>
        <span class="chars-engine-badge ${engineInfo.online ? "is-live" : "is-mock"}">${escapeHtml(engineInfo.label)}</span>
      </h2>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-ghost btn-sm" id="chars-back-library-btn">← 返回人物卡库</button>
      </div>
    </div>

    <div class="chars-chat-layout">
      <section class="chars-chat-panel" aria-label="对话式建卡聊天区">
        <div class="chars-chat-head">
          <span style="font-size:12.6px;font-weight:700;color:var(--text-gold);">🎲 自由描述你的角色脑洞</span>
          <button type="button" class="btn btn-ghost btn-xs" id="chars-chat-reset-btn">↺ 重开新草稿</button>
        </div>

        <div class="chars-chat-messages" id="chars-chat-messages">
          ${_state.chatHistory.map(renderChatMessageBubble).join("")}
          ${
            _state.chatSending
              ? `<div class="chars-msg chars-msg-assistant">
                  <div class="chars-msg-meta"><span>AI 建卡师</span></div>
                  <div class="chars-bubble" style="color:var(--text-gold);">正在认真权衡六维数值与设计亮点…</div>
                </div>`
              : ""
          }
        </div>

        <div class="chars-inspiration-wrap">
          <span class="chars-insp-label">💡 灵感：</span>
          ${INSPIRATION_CHIPS.map(
            (chip) => `<button type="button" class="chars-insp-chip" data-chars-insp="${escapeHtml(chip)}">${escapeHtml(chip)}</button>`
          ).join("")}
        </div>

        <div class="chars-chat-input-bar">
          <textarea
            id="chars-chat-input"
            class="chars-chat-textarea"
            rows="2"
            placeholder="输入角色概念或微调要求（Enter / Ctrl+Enter 发送，Shift+Enter 换行）..."
            ${_state.chatSending ? "disabled" : ""}
          >${escapeHtml(_state.chatInput)}</textarea>
          <button type="button" class="btn btn-primary" id="chars-chat-send-btn" ${_state.chatSending ? "disabled" : ""}>
            ${_state.chatSending ? "推演中…" : "发送"}
          </button>
        </div>
      </section>

      <aside class="chars-preview-panel" aria-label="实时人物卡预览">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span style="font-size:12.6px;font-weight:700;color:var(--archivist);">⚡ 实时预览卡</span>
          <span class="muted-text" style="font-size:11.2px;">随对话实时刷新</span>
        </div>
        ${previewHtml}
      </aside>
    </div>
  `;
}

function renderFormModeHtml() {
  const d = _state.formDraft || createEmptyFormDraft();
  const isEditing = Boolean(_state.formEditingCardId);
  const flatAugs = Array.isArray(_state.formAugments) ? _state.formAugments : flattenAugments(d.augments);
  const formHooks = Array.isArray(_state.formHooks) ? _state.formHooks : cloneFormHooks(d.personalHooks);

  return `
    <div class="chars-mode-header">
      <h2 class="chars-mode-title">
        <span>📝 ${isEditing ? `表单编辑人物卡 · ${escapeHtml(d.name || "未命名")}` : "表单新建人物卡"}</span>
      </h2>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-secondary btn-sm" id="chars-form-to-chat-btn">💬 转对话微调</button>
        <button type="button" class="btn btn-ghost btn-sm" id="chars-back-library-btn">← 返回人物卡库</button>
      </div>
    </div>

    <div class="chars-banner">
      <span>ℹ️ 全局预设人物卡的新增、编辑与删除<strong>不会影响</strong>正在进行中的模拟存档。</span>
    </div>

    <div class="chars-form-panel">
      <div class="chars-form-grid-2">
        <div>
          <label class="chars-field-label" for="cf-name">角色姓名 *</label>
          <input type="text" id="cf-name" value="${escapeHtml(d.name)}" placeholder="输入姓名或代号" />
        </div>
        <div>
          <label class="chars-field-label" for="cf-occ">定位 / 职业 / 称号</label>
          <input type="text" id="cf-occ" value="${escapeHtml(d.occupation)}" placeholder="例如：掌上电磁炮手 / 游历记录者" />
        </div>
      </div>

      <div>
        <label class="chars-field-label" for="cf-bg">背景故事与动机</label>
        <textarea id="cf-bg" rows="3" placeholder="简短介绍角色来历、执念或反差故事...">${escapeHtml(d.background)}</textarea>
      </div>

      <div class="chars-form-grid-2">
        <div>
          <label class="chars-field-label" for="cf-personality">性格与口癖</label>
          <input type="text" id="cf-personality" value="${escapeHtml(d.personality)}" placeholder="例如：冷静毒舌。口癖：「理论上不会炸。」" />
        </div>
        <div>
          <label class="chars-field-label" for="cf-traits">特质标签（逗号或顿号分隔）</label>
          <input type="text" id="cf-traits" value="${escapeHtml((d.traits || []).join("，"))}" placeholder="例如：过目不忘，冷静观察，典籍考据" />
        </div>
      </div>

      <div>
        <div class="chars-field-label">六维基础属性（1–10，入模组时自动按规则映射）</div>
        <div class="chars-form-stats-grid">
          ${BASE_STAT_META.map((meta) => {
            const val = Math.max(1, Math.min(10, Math.round(Number(d.baseAttributes?.[meta.key]) || 6)));
            return `
              <div class="chars-stat-editor-card">
                <div class="chars-stat-editor-head">
                  <span style="color:${meta.color};">${escapeHtml(meta.label)}</span>
                  <input type="number" min="1" max="10" class="chars-stat-num" data-cf-stat-num="${meta.key}" value="${val}" />
                </div>
                <input type="range" min="1" max="10" step="1" data-cf-stat-range="${meta.key}" value="${val}" style="width:100%;accent-color:${meta.color};" />
                <div class="muted-text" style="font-size:10.8px;">${escapeHtml(meta.desc)}</div>
              </div>
            `;
          }).join("")}
        </div>
      </div>

      <div>
        <label class="chars-field-label" for="cf-rationale">🧠 AI 数值思考理由（designRationale）</label>
        <textarea id="cf-rationale" rows="3" placeholder="记录为什么这样分配六维强弱、如何体现人设反差...">${escapeHtml(d.designRationale)}</textarea>
      </div>

      <section class="personal-hooks-section" id="cf-personal-hooks-section" tabindex="-1" aria-label="专属开局钩子编辑区">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="chars-field-label" style="margin:0;color:var(--text-gold,#f0cfa0);">🪝 专属开局钩子（后续可随时修改）</span>
            <span class="badge badge-gold" style="font-size:10.5px;">${formHooks.length} / ${MAX_PERSONAL_HOOKS}</span>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" id="cf-add-hook-btn" ${formHooks.length >= MAX_PERSONAL_HOOKS ? "disabled" : ""}>＋ 添加钩子</button>
        </div>
        <div class="muted-text" style="font-size:11.3px;margin-bottom:9px;line-height:1.45;">
          跨模组携带的隐藏支线、宿敌、弱点或执念；新开局时自动复制到玩家角色，导演/演员会在合适时机自然呼应。
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;" id="cf-hooks-list">
          ${
            formHooks.length === 0
              ? `<div class="muted-text" style="font-size:12px;">暂无专属开局钩子，点击「＋ 添加钩子」新增（最多 ${MAX_PERSONAL_HOOKS} 条）。</div>`
              : formHooks
                  .map(
                    (hook, idx) => `
                      <div class="chars-hook-editor-card" data-cf-hook-row="${idx}">
                        <div class="chars-hook-editor-top">
                          <select data-cf-hook-field="type" data-cf-hook-idx="${idx}" aria-label="钩子类型">
                            ${HOOK_TYPES.map(
                              (ht) => `<option value="${ht}" ${(HOOK_TYPES.includes(hook.type) ? hook.type : "支线") === ht ? "selected" : ""}>${HOOK_TYPE_META[ht].icon} ${ht}</option>`
                            ).join("")}
                          </select>
                          <input type="text" maxlength="32" placeholder="钩子标题（必填，如：寻找0号实验日志）" value="${escapeHtml(hook.title)}" data-cf-hook-field="title" data-cf-hook-idx="${idx}" />
                          <button type="button" class="btn btn-danger btn-xs" data-cf-del-hook="${idx}">删</button>
                        </div>
                        <div class="chars-hook-editor-bottom">
                          <input type="text" placeholder="钩子简介（desc，风味与潜在冲突）" value="${escapeHtml(hook.desc)}" data-cf-hook-field="desc" data-cf-hook-idx="${idx}" />
                          <input type="text" placeholder="跨模组触发时机提示（如：接触加密档案时）" value="${escapeHtml(hook.triggerHint)}" data-cf-hook-field="triggerHint" data-cf-hook-idx="${idx}" />
                        </div>
                      </div>
                    `
                  )
                  .join("")
          }
        </div>
      </section>

      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <span class="chars-field-label" style="margin:0;">🎒 初始物品列表（支持悬停预览名称/分类/简介/效果）</span>
          <button type="button" class="btn btn-secondary btn-xs" id="cf-add-item-btn">＋ 添加物品</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;" id="cf-items-list">
          ${
            d.inventory.length === 0
              ? `<div class="muted-text" style="font-size:12px;">暂无物品，点击「＋ 添加物品」新增。</div>`
              : d.inventory
                  .map(
                    (item, idx) => `
                      <div class="chars-editor-row" data-cf-item-row="${idx}">
                        <input type="text" placeholder="物品名称 *" value="${escapeHtml(item.name)}" data-cf-item-field="name" data-cf-item-idx="${idx}" />
                        <select data-cf-item-field="category" data-cf-item-idx="${idx}">
                          ${ITEM_CATEGORIES.map(
                            (cat) => `<option value="${cat}" ${item.category === cat ? "selected" : ""}>${cat}</option>`
                          ).join("")}
                        </select>
                        <input type="text" placeholder="简介 (desc)" value="${escapeHtml(item.desc)}" data-cf-item-field="desc" data-cf-item-idx="${idx}" />
                        <input type="text" placeholder="效果 (effect)" value="${escapeHtml(item.effect)}" data-cf-item-field="effect" data-cf-item-idx="${idx}" />
                        <button type="button" class="btn btn-danger btn-xs" data-cf-del-item="${idx}">删</button>
                      </div>
                    `
                  )
                  .join("")
          }
        </div>
      </div>

      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
          <span class="chars-field-label" style="margin:0;">🦾 可选部位强化 / 挂载（augments）</span>
          <button type="button" class="btn btn-secondary btn-xs" id="cf-add-aug-btn">＋ 添加强化</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${
            flatAugs.length === 0
              ? `<div class="muted-text" style="font-size:12px;">暂无部位强化，点击「＋ 添加强化」新增。</div>`
              : flatAugs
                  .map(
                    (aug, idx) => `
                      <div class="chars-aug-editor-row">
                        <select data-cf-aug-field="partKey" data-cf-aug-idx="${idx}">
                          ${BODY_PART_KEYS.map(
                            (pk) => `<option value="${pk}" ${aug.partKey === pk ? "selected" : ""}>${BODY_PART_LABELS[pk]}</option>`
                          ).join("")}
                        </select>
                        <input type="text" placeholder="强化名称" value="${escapeHtml(aug.name)}" data-cf-aug-field="name" data-cf-aug-idx="${idx}" />
                        <input type="text" placeholder="效果说明" value="${escapeHtml(aug.effect)}" data-cf-aug-field="effect" data-cf-aug-idx="${idx}" />
                        <input type="number" min="-3" max="4" value="${aug.bonus}" data-cf-aug-field="bonus" data-cf-aug-idx="${idx}" title="检定加值 (-3~4)" />
                        <button type="button" class="btn btn-danger btn-xs" data-cf-del-aug="${idx}">删</button>
                      </div>
                    `
                  )
                  .join("")}
        </div>
      </div>

      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding-top:10px;border-top:1px solid var(--border-subtle);">
        <button type="button" class="btn btn-primary" id="cf-save-btn">💾 ${isEditing ? "保存修改" : "保存到人物卡库"}</button>
        <button type="button" class="btn btn-secondary" id="cf-save-launch-btn">🚀 保存并新建模拟</button>
        <button type="button" class="btn btn-ghost" id="cf-cancel-btn">取消</button>
      </div>
    </div>
  `;
}

// ============================================================
// Event Handling
// ============================================================

async function handleSendChatMessage(overrideText = null) {
  if (_state.chatSending) return;
  const text = String(overrideText !== null ? overrideText : _state.chatInput || "").trim();
  if (!text) return;

  _state.chatInput = "";
  _state.chatHistory.push({ role: "user", content: text });
  _state.chatSending = true;
  renderCharactersView();
  scrollChatToBottom();

  try {
    const bindings = getBindings?.() || {};
    const res = await sendCharacterBuilderMessage({
      chatHistory: _state.chatHistory.slice(0, -1),
      userMessage: text,
      currentDraft: _state.currentDraft,
      bindings
    });

    if (res?.draft) {
      const nextDraft = normalizeCharacterDraft(res.draft, _state.currentDraft);
      if (_state.chatEditingCardId) {
        nextDraft.id = _state.chatEditingCardId;
      }
      _state.currentDraft = nextDraft;
    }

    _state.chatHistory.push({
      role: "assistant",
      usedMock: Boolean(res?.usedMock),
      content: res?.reply || "已完成人物卡更新！"
    });
  } catch (err) {
    _state.chatHistory.push({
      role: "assistant",
      usedMock: true,
      content: `刚才推演时出了点小状况：${err?.message || "未知错误"}。再试一次或者换个说法跟我说吧～`
    });
  } finally {
    _state.chatSending = false;
    renderCharactersView();
    scrollChatToBottom();
    const inputEl = _containerEl?.querySelector("#chars-chat-input");
    inputEl?.focus();
  }
}

function scrollChatToBottom() {
  const el = _containerEl?.querySelector("#chars-chat-messages");
  if (el) {
    el.scrollTop = el.scrollHeight;
  }
}

function syncFormAugments(flatAugs) {
  const list = Array.isArray(flatAugs) ? flatAugs : [];
  _state.formAugments = list;
  const map = {};
  for (const aug of list) {
    const name = String(aug.name || "").trim();
    if (!name) continue;
    const pk = BODY_PART_LABELS[aug.partKey] ? aug.partKey : "torso";
    if (!map[pk]) map[pk] = [];
    map[pk].push({
      id: aug.id || `aug_${pk}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name,
      effect: String(aug.effect || "").trim(),
      bonus: Math.max(-3, Math.min(4, Math.round(Number(aug.bonus) || 0)))
    });
  }
  _state.formDraft.augments = map;
}

function syncFormHooks(hooksList) {
  const list = Array.isArray(hooksList) ? hooksList.slice(0, MAX_PERSONAL_HOOKS) : [];
  _state.formHooks = list;
  if (_state.formDraft) {
    _state.formDraft.personalHooks = getSafePersonalHooks(list);
  }
}

function focusHooksSectionIfRequested() {
  if (!_state.focusHooksSection || _state.mode !== "form" || !_containerEl) return;
  _state.focusHooksSection = false;
  requestAnimationFrame(() => {
    const section = _containerEl?.querySelector("#cf-personal-hooks-section");
    if (!section) return;
    section.scrollIntoView({ behavior: "smooth", block: "center" });
    section.classList.add("is-highlighted");
    const targetInput =
      section.querySelector('[data-cf-hook-field="title"]') ||
      section.querySelector("#cf-add-hook-btn") ||
      section;
    try {
      targetInput.focus({ preventScroll: true });
    } catch {
      targetInput.focus();
    }
    setTimeout(() => {
      section.classList.remove("is-highlighted");
    }, 1800);
  });
}

function bindEvents() {
  if (!_containerEl) return;

  // Library events
  const searchInput = _containerEl.querySelector("#chars-search-input");
  searchInput?.addEventListener("input", (e) => {
    _state.searchQuery = e.target.value;
    const pos = e.target.selectionStart;
    renderCharactersView();
    const nextInput = _containerEl?.querySelector("#chars-search-input");
    if (nextInput) {
      nextInput.focus();
      try {
        nextInput.setSelectionRange(pos, pos);
      } catch {
        // ignore
      }
    }
  });

  _containerEl.querySelector("#chars-clear-search-btn")?.addEventListener("click", () => {
    _state.searchQuery = "";
    renderCharactersView();
  });

  _containerEl.querySelector("#chars-open-chat-btn")?.addEventListener("click", () => openChatBuilder(null));
  _containerEl.querySelector("#chars-empty-chat-btn")?.addEventListener("click", () => openChatBuilder(null));
  _containerEl.querySelector("#chars-open-form-btn")?.addEventListener("click", () => openFormEditor(null));

  _containerEl.querySelector("#chars-back-library-btn")?.addEventListener("click", () => {
    hideItemTooltip();
    _state.mode = "library";
    renderCharactersView();
  });

  _containerEl.querySelectorAll("[data-chars-launch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cardId = btn.dataset.charsLaunch;
      if (_appBus?.openLaunchWizard) {
        _appBus.openLaunchWizard(null, cardId);
      } else {
        _appBus?.notify?.("启动向导尚未就绪", "warn");
      }
    });
  });

  _containerEl.querySelectorAll("[data-chars-chat-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = getCardsFromStorage().find((c) => c.id === btn.dataset.charsChatEdit);
      if (card) openChatBuilder(card);
    });
  });

  _containerEl.querySelectorAll("[data-chars-hooks-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = getCardsFromStorage().find((c) => c.id === btn.dataset.charsHooksEdit);
      if (card) openFormEditor(card, { focusHooks: true });
    });
  });

  _containerEl.querySelectorAll("[data-chars-form-edit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const card = getCardsFromStorage().find((c) => c.id === btn.dataset.charsFormEdit);
      if (card) openFormEditor(card);
    });
  });

  _containerEl.querySelectorAll("[data-chars-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.charsDelete;
      const card = getCardsFromStorage().find((c) => c.id === id);
      const name = card?.name || "该人物卡";
      if (!window.confirm(`确定删除全局人物卡「${name}」吗？（不会影响正在进行中的模拟存档）`)) return;
      deleteCharacterCard(id);
      _appBus?.notify?.(`已删除全局人物卡「${name}」`, "info");
      renderCharactersView();
    });
  });

  // Chat builder events
  const chatInput = _containerEl.querySelector("#chars-chat-input");
  chatInput?.addEventListener("input", (e) => {
    _state.chatInput = e.target.value;
  });
  chatInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendChatMessage();
    }
  });

  _containerEl.querySelector("#chars-chat-send-btn")?.addEventListener("click", () => handleSendChatMessage());

  _containerEl.querySelector("#chars-chat-reset-btn")?.addEventListener("click", () => {
    openChatBuilder(null);
  });

  _containerEl.querySelectorAll("[data-chars-insp]").forEach((btn) => {
    btn.addEventListener("click", () => {
      handleSendChatMessage(btn.dataset.charsInsp);
    });
  });

  _containerEl.querySelector("#chars-chat-save-btn")?.addEventListener("click", () => {
    if (!_state.currentDraft) return;
    const saved = saveDraftToLibrary(_state.currentDraft, _state.chatEditingCardId);
    _state.chatEditingCardId = saved.id;
    _appBus?.notify?.(`已保存人物卡「${saved.name}」到全局人物卡库`, "success");
    _state.mode = "library";
    renderCharactersView();
  });

  _containerEl.querySelector("#chars-chat-save-launch-btn")?.addEventListener("click", () => {
    if (!_state.currentDraft) return;
    const saved = saveDraftToLibrary(_state.currentDraft, _state.chatEditingCardId);
    _state.chatEditingCardId = saved.id;
    _appBus?.notify?.(`已保存人物卡「${saved.name}」，正在打开新建模拟向导`, "success");
    _state.mode = "library";
    renderCharactersView();
    _appBus?.openLaunchWizard?.(null, saved.id);
  });

  _containerEl.querySelector("#chars-chat-to-form-btn")?.addEventListener("click", () => {
    if (!_state.currentDraft) return;
    openFormEditor({ ..._state.currentDraft, id: _state.chatEditingCardId || _state.currentDraft.id });
  });

  // Form mode events
  const d = _state.formDraft;
  if (_state.mode === "form" && d) {
    _containerEl.querySelector("#cf-name")?.addEventListener("input", (e) => {
      d.name = e.target.value;
    });
    _containerEl.querySelector("#cf-occ")?.addEventListener("input", (e) => {
      d.occupation = e.target.value;
    });
    _containerEl.querySelector("#cf-bg")?.addEventListener("input", (e) => {
      d.background = e.target.value;
    });
    _containerEl.querySelector("#cf-personality")?.addEventListener("input", (e) => {
      d.personality = e.target.value;
    });
    _containerEl.querySelector("#cf-traits")?.addEventListener("input", (e) => {
      d.traits = splitTags(e.target.value);
    });
    _containerEl.querySelector("#cf-rationale")?.addEventListener("input", (e) => {
      d.designRationale = e.target.value;
    });

    _containerEl.querySelectorAll("[data-cf-stat-range]").forEach((slider) => {
      slider.addEventListener("input", (e) => {
        const key = slider.dataset.cfStatRange;
        const val = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 6)));
        d.baseAttributes[key] = val;
        d.stats[key] = val;
        const numEl = _containerEl.querySelector(`[data-cf-stat-num="${key}"]`);
        if (numEl) numEl.value = String(val);
      });
    });

    _containerEl.querySelectorAll("[data-cf-stat-num]").forEach((numEl) => {
      numEl.addEventListener("input", (e) => {
        const key = numEl.dataset.cfStatNum;
        const val = Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 6)));
        d.baseAttributes[key] = val;
        d.stats[key] = val;
        const slider = _containerEl.querySelector(`[data-cf-stat-range="${key}"]`);
        if (slider) slider.value = String(val);
      });
    });

    _containerEl.querySelector("#cf-add-item-btn")?.addEventListener("click", () => {
      d.inventory.push({ name: "", category: "道具", desc: "", effect: "" });
      renderCharactersView();
    });

    _containerEl.querySelectorAll("[data-cf-item-field]").forEach((el) => {
      const eventName = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(eventName, (e) => {
        const idx = Number(el.dataset.cfItemIdx);
        const field = el.dataset.cfItemField;
        if (d.inventory[idx]) {
          d.inventory[idx][field] = e.target.value;
        }
      });
    });

    _containerEl.querySelectorAll("[data-cf-del-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cfDelItem);
        d.inventory.splice(idx, 1);
        renderCharactersView();
      });
    });

    _containerEl.querySelector("#cf-add-aug-btn")?.addEventListener("click", () => {
      const flat = Array.isArray(_state.formAugments) ? [..._state.formAugments] : flattenAugments(d.augments);
      flat.push({ partKey: "rightArm", id: `aug_${Date.now()}`, name: "新强化", effect: "提供特殊能力", bonus: 1 });
      syncFormAugments(flat);
      renderCharactersView();
    });

    _containerEl.querySelectorAll("[data-cf-aug-field]").forEach((el) => {
      const eventName = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(eventName, (e) => {
        const idx = Number(el.dataset.cfAugIdx);
        const field = el.dataset.cfAugField;
        const flat = Array.isArray(_state.formAugments) ? _state.formAugments : flattenAugments(d.augments);
        if (flat[idx]) {
          flat[idx][field] = field === "bonus" ? Number(e.target.value) : e.target.value;
          syncFormAugments(flat);
        }
      });
    });

    _containerEl.querySelectorAll("[data-cf-del-aug]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cfDelAug);
        const flat = Array.isArray(_state.formAugments) ? [..._state.formAugments] : flattenAugments(d.augments);
        flat.splice(idx, 1);
        syncFormAugments(flat);
        renderCharactersView();
      });
    });

    _containerEl.querySelector("#cf-add-hook-btn")?.addEventListener("click", () => {
      const list = Array.isArray(_state.formHooks) ? [..._state.formHooks] : cloneFormHooks(d.personalHooks);
      if (list.length >= MAX_PERSONAL_HOOKS) {
        _appBus?.notify?.(`专属开局钩子最多保留 ${MAX_PERSONAL_HOOKS} 条`, "warn");
        return;
      }
      list.push({
        id: `hook_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        title: "",
        type: "支线",
        desc: "",
        triggerHint: ""
      });
      syncFormHooks(list);
      renderCharactersView();
      const titleInputs = _containerEl?.querySelectorAll('[data-cf-hook-field="title"]');
      const lastInput = titleInputs?.[titleInputs.length - 1];
      lastInput?.focus();
    });

    _containerEl.querySelectorAll("[data-cf-hook-field]").forEach((el) => {
      const eventName = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(eventName, (e) => {
        const idx = Number(el.dataset.cfHookIdx);
        const field = el.dataset.cfHookField;
        const list = Array.isArray(_state.formHooks) ? _state.formHooks : cloneFormHooks(d.personalHooks);
        if (list[idx]) {
          list[idx][field] = e.target.value;
          syncFormHooks(list);
        }
      });
    });

    _containerEl.querySelectorAll("[data-cf-del-hook]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.cfDelHook);
        const list = Array.isArray(_state.formHooks) ? [..._state.formHooks] : cloneFormHooks(d.personalHooks);
        list.splice(idx, 1);
        syncFormHooks(list);
        renderCharactersView();
      });
    });

    _containerEl.querySelector("#chars-form-to-chat-btn")?.addEventListener("click", () => {
      syncFormHooks(_state.formHooks);
      openChatBuilder({ ...d, personalHooks: getSafePersonalHooks(_state.formHooks), id: _state.formEditingCardId || d.id });
    });

    _containerEl.querySelector("#cf-cancel-btn")?.addEventListener("click", () => {
      _state.mode = "library";
      renderCharactersView();
    });

    _containerEl.querySelector("#cf-save-btn")?.addEventListener("click", () => {
      if (!String(d.name || "").trim()) {
        _appBus?.notify?.("请填写角色姓名", "warn");
        return;
      }
      syncFormHooks(_state.formHooks);
      const saved = saveDraftToLibrary({ ...d, personalHooks: _state.formHooks }, _state.formEditingCardId);
      _appBus?.notify?.(`已保存人物卡「${saved.name}」到全局人物卡库`, "success");
      _state.mode = "library";
      renderCharactersView();
    });

    _containerEl.querySelector("#cf-save-launch-btn")?.addEventListener("click", () => {
      if (!String(d.name || "").trim()) {
        _appBus?.notify?.("请填写角色姓名", "warn");
        return;
      }
      syncFormHooks(_state.formHooks);
      const saved = saveDraftToLibrary({ ...d, personalHooks: _state.formHooks }, _state.formEditingCardId);
      _appBus?.notify?.(`已保存人物卡「${saved.name}」，正在打开新建模拟向导`, "success");
      _state.mode = "library";
      renderCharactersView();
      _appBus?.openLaunchWizard?.(null, saved.id);
    });
  }
}

// ============================================================
// Public API
// ============================================================

export function renderCharactersView() {
  if (!_containerEl) return;
  injectCharactersStyles();
  _tooltipItemMap = new Map();
  hideItemTooltip();

  let contentHtml = "";
  if (_state.mode === "chat") {
    contentHtml = renderChatModeHtml();
  } else if (_state.mode === "form") {
    contentHtml = renderFormModeHtml();
  } else {
    contentHtml = renderLibraryModeHtml();
  }

  _containerEl.innerHTML = `<div class="chars-shell">${contentHtml}</div>`;
  bindEvents();
  focusHooksSectionIfRequested();
}

export function initCharactersView(containerEl, appBus) {
  _containerEl = containerEl;
  _appBus = appBus;
  injectCharactersStyles();
  bindTooltipListenersOnce();

  if (!_globalListenerBound) {
    _globalListenerBound = true;
    document.addEventListener("towersim:open-character-builder", (e) => {
      const card = e?.detail?.card || null;
      openChatBuilder(card);
    });
  }

  renderCharactersView();
}
