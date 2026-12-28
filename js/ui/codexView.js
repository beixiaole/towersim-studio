// js/ui/codexView.js
// 📖 塔模拟 · 图鉴百科视图 (v3.0)
// Scoped to the active simulation (session + moduleData) with Fog / Omniscient cognitive modes.
// Strictly adheres to docs/CONTRACT_V3.md — zero external dependencies.

import {
  getActiveSessionId,
  getSessionById,
  getModuleById,
  getSessions,
  stripAngleBrackets,
  normalizeInventoryItem,
  getInventoryItemName,
  normalizePersonalHooks
} from "../core/storage.js";
import {
  getActiveBodyAugments,
  BODY_PART_META
} from "../core/diceAndTools.js";

const BODY_PART_ORDER = ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"];

const DIFFICULTY_LABELS = {
  regular: "常规",
  hard: "困难",
  extreme: "极难",
  auto: "自动"
};

const RESOLUTION_LABELS = {
  "2d6_tiered": "2d6 分层判定（失败 / 代价成功 / 成功 / 大成功）",
  d100_skill: "1d100 百分骰技能检定（经典跑团）",
  narrative_tags: "叙事特质标签 + 2d6 联合判定"
};

const STATUS_LABELS = {
  healthy: "完好",
  bruised: "轻伤",
  injured: "重伤",
  crippled: "濒毁"
};

let _container = null;
let _appBus = null;

const uiState = {
  activeSubTab: "world" // "world" | "npcs" | "locations" | "clues"
};

let codexTooltipItems = [];
let codexGlobalDismissBound = false;

function ensureCodexTooltipStyles() {
  if (document.getElementById("towersim-item-tooltip-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-item-tooltip-styles";
  style.textContent = `
    .item-hover-tooltip {
      position: fixed;
      z-index: 9999;
      width: min(296px, calc(100vw - 24px));
      padding: 10px 12px;
      border-radius: 11px;
      background: linear-gradient(180deg, rgba(25, 30, 48, 0.98), rgba(16, 20, 34, 0.98));
      border: 1px solid rgba(245, 185, 99, 0.48);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(56, 217, 192, 0.12);
      color: var(--text-primary, #eceef5);
      pointer-events: none;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 12px;
      line-height: 1.5;
      backdrop-filter: blur(8px);
    }
    .item-hover-tooltip[hidden] {
      display: none !important;
    }
    .item-hover-tooltip-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 5px;
      border-bottom: 1px solid rgba(214, 181, 118, 0.18);
    }
    .item-hover-tooltip-name {
      font-size: 13px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      overflow-wrap: anywhere;
    }
    .item-hover-tooltip-cat {
      font-size: 10.5px;
      font-weight: 700;
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(56, 217, 192, 0.15);
      border: 1px solid rgba(56, 217, 192, 0.38);
      color: #99f6e4;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .item-hover-tooltip-row {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .item-hover-tooltip-label {
      font-size: 10.5px;
      font-weight: 700;
      color: var(--text-muted, #8c96b2);
      letter-spacing: 0.03em;
    }
    .item-hover-tooltip-desc {
      color: var(--text-secondary, #cbd5e1);
    }
    .item-hover-tooltip-effect {
      color: #fde68a;
      font-weight: 600;
    }
  `;
  document.head.appendChild(style);
}

function getOrCreateItemTooltipEl() {
  ensureCodexTooltipStyles();
  let tip = document.getElementById("towersim-item-hover-tooltip");
  if (!tip) {
    tip = document.createElement("div");
    tip.id = "towersim-item-hover-tooltip";
    tip.className = "item-hover-tooltip";
    tip.setAttribute("role", "tooltip");
    tip.hidden = true;
    document.body.appendChild(tip);
  }
  return tip;
}

function hideItemTooltip() {
  const tip = document.getElementById("towersim-item-hover-tooltip");
  if (tip) tip.hidden = true;
}

function showItemTooltipForElement(anchorEl, normItem) {
  if (!anchorEl || !normItem) return;
  const tip = getOrCreateItemTooltipEl();
  tip.innerHTML = `
    <div class="item-hover-tooltip-head">
      <span class="item-hover-tooltip-name">${escapeHtml(getItemNameSafe(normItem))}</span>
      <span class="item-hover-tooltip-cat">${escapeHtml(normItem.category || "杂物")}</span>
    </div>
    <div class="item-hover-tooltip-row">
      <span class="item-hover-tooltip-label">简介</span>
      <span class="item-hover-tooltip-desc">${escapeHtml(normItem.desc || "随身携带的物品。")}</span>
    </div>
    <div class="item-hover-tooltip-row">
      <span class="item-hover-tooltip-label">效果</span>
      <span class="item-hover-tooltip-effect">${escapeHtml(normItem.effect || "暂无特殊量化效果，可在行动中描述使用方式。")}</span>
    </div>
  `;
  tip.hidden = false;

  const rect = anchorEl.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const margin = 12;
  const gap = 8;

  let left = rect.left;
  if (left + tipRect.width > window.innerWidth - margin) {
    left = window.innerWidth - tipRect.width - margin;
  }
  if (left < margin) left = margin;

  let top = rect.bottom + gap;
  if (top + tipRect.height > window.innerHeight - margin) {
    top = rect.top - tipRect.height - gap;
  }
  if (top < margin) top = margin;

  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function ensureCodexTooltipDismiss() {
  if (codexGlobalDismissBound) return;
  codexGlobalDismissBound = true;
  document.addEventListener("scroll", hideItemTooltip, true);
  document.addEventListener("click", (e) => {
    if (!e.target?.closest?.("[data-codex-item-idx], [data-inv-idx]")) {
      hideItemTooltip();
    }
  });
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanTitleText(raw) {
  if (typeof stripAngleBrackets === "function") {
    return stripAngleBrackets(raw || "未命名模组");
  }
  return String(raw || "未命名模组").replace(/^《+|》+$/g, "").trim() || "未命名模组";
}

function normalizeItemSafe(item) {
  if (typeof normalizeInventoryItem === "function") {
    return normalizeInventoryItem(item);
  }
  if (!item) return null;
  if (typeof item === "string") {
    const name = item.trim();
    if (!name || name === "[object Object]") return null;
    return {
      name,
      desc: "随身携带的物品。",
      effect: "暂无特殊量化效果，可在行动中描述使用方式。",
      category: "杂物"
    };
  }
  if (typeof item === "object") {
    const name = String(item.name || item.label || item.title || "").trim();
    if (!name || name === "[object Object]") return null;
    return {
      name,
      desc: String(item.desc || item.description || "随身携带的物品。").trim(),
      effect: String(item.effect || "暂无特殊量化效果，可在行动中描述使用方式。").trim(),
      category: String(item.category || "杂物").trim()
    };
  }
  return null;
}

function getItemNameSafe(item) {
  if (typeof getInventoryItemName === "function") {
    const name = getInventoryItemName(item);
    return name && name !== "[object Object]" ? name : "未命名物品";
  }
  return normalizeItemSafe(item)?.name || "未命名物品";
}

function normalizeHooksSafe(rawHooks) {
  if (typeof normalizePersonalHooks === "function") {
    try {
      const normalized = normalizePersonalHooks(rawHooks);
      if (Array.isArray(normalized)) return normalized;
    } catch {
      // fall through to safe fallback
    }
  }
  if (!Array.isArray(rawHooks)) return [];
  const validTypes = new Set(["支线", "宿敌", "弱点", "执念"]);
  return rawHooks
    .filter((h) => h && typeof h === "object")
    .map((h, idx) => {
      const title = String(h.title || "").trim();
      if (!title || title === "[object Object]") return null;
      const rawType = String(h.type || "支线").trim();
      return {
        id: String(h.id || `hook_${idx}`),
        title,
        type: validTypes.has(rawType) ? rawType : "支线",
        desc: String(h.desc || "").trim() === "[object Object]" ? "" : String(h.desc || "").trim(),
        triggerHint: String(h.triggerHint || "").trim() === "[object Object]" ? "" : String(h.triggerHint || "").trim()
      };
    })
    .filter(Boolean)
    .slice(0, 4);
}

function getHookTypeMeta(type) {
  switch (type) {
    case "宿敌":
      return { icon: "⚔️", cls: "hook-type-nemesis" };
    case "弱点":
      return { icon: "🩹", cls: "hook-type-flaw" };
    case "执念":
      return { icon: "🕯️", cls: "hook-type-obsession" };
    default:
      return { icon: "🧭", cls: "hook-type-side" };
  }
}

function injectCodexV15Styles() {
  if (document.getElementById("towersim-codex-v15-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-codex-v15-styles";
  style.textContent = `
    /* ===== TowerSim v1.5 Personal Hooks Section in Codex Overview ===== */
    .personal-hooks-section {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding-top: 12px;
      border-top: 1px solid rgba(214, 181, 118, 0.16);
    }
    .personal-hooks-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .personal-hooks-section-title {
      font-size: 13px;
      font-weight: 700;
      color: #fbcfe8;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .personal-hooks-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
      gap: 10px;
    }
    .personal-hook-card {
      padding: 10px 12px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(232, 121, 168, 0.08), rgba(15, 18, 32, 0.88));
      border: 1px solid rgba(214, 181, 118, 0.22);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .personal-hook-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .personal-hook-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      overflow-wrap: anywhere;
    }
    .hook-type-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      border: 1px solid transparent;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .hook-type-badge.hook-type-side {
      background: rgba(56, 217, 192, 0.14);
      border-color: rgba(56, 217, 192, 0.36);
      color: #99f6e4;
    }
    .hook-type-badge.hook-type-nemesis {
      background: rgba(244, 63, 94, 0.16);
      border-color: rgba(244, 63, 94, 0.38);
      color: #fda4af;
    }
    .hook-type-badge.hook-type-flaw {
      background: rgba(245, 185, 99, 0.16);
      border-color: rgba(245, 185, 99, 0.38);
      color: #fde68a;
    }
    .hook-type-badge.hook-type-obsession {
      background: rgba(167, 139, 250, 0.16);
      border-color: rgba(167, 139, 250, 0.4);
      color: #ddd6fe;
    }
    .personal-hook-desc {
      font-size: 12.2px;
      line-height: 1.5;
      color: var(--text-primary, #eceef5);
      overflow-wrap: anywhere;
    }
    .personal-hook-trigger {
      font-size: 11.2px;
      line-height: 1.4;
      color: var(--text-muted, #8c96b2);
      overflow-wrap: anywhere;
    }
    /* v1.6 NPC presence & first-appearance micro-badges */
    .codex-npc-presence-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .codex-micro-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10.8px;
      font-weight: 600;
      line-height: 1.35;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: rgba(148, 163, 184, 0.12);
      color: #cbd5e1;
      white-space: nowrap;
    }
    .codex-micro-badge.codex-obs-visible {
      background: rgba(56, 217, 192, 0.12);
      border-color: rgba(56, 217, 192, 0.36);
      color: #99f6e4;
    }
    .codex-micro-badge.codex-obs-hidden {
      background: rgba(167, 139, 250, 0.14);
      border-color: rgba(167, 139, 250, 0.4);
      color: #ddd6fe;
    }
    .codex-micro-badge.codex-obs-rumor {
      background: rgba(245, 185, 99, 0.14);
      border-color: rgba(245, 185, 99, 0.4);
      color: #fde68a;
    }
    .codex-micro-badge.codex-first-appear {
      background: rgba(56, 189, 248, 0.11);
      border-color: rgba(56, 189, 248, 0.32);
      color: #bae6fd;
    }
  `;
  document.head.appendChild(style);
}

const OBSERVABILITY_META = {
  visible: { icon: "👁️", label: "可见", cls: "codex-obs-visible" },
  hidden: { icon: "🕶️", label: "潜伏暗处", cls: "codex-obs-hidden" },
  rumor_only: { icon: "💬", label: "仅传闻", cls: "codex-obs-rumor" }
};

function renderNpcPresenceMetaBadges(npc) {
  if (!npc || typeof npc !== "object") return "";
  const badges = [];
  const firstAppear = typeof npc.firstAppearance === "string" ? npc.firstAppearance.trim() : "";
  if (firstAppear) {
    badges.push(
      `<span class="codex-micro-badge codex-first-appear" title="首次露面阶段：${escapeHtml(firstAppear)}">🕒 首现：${escapeHtml(firstAppear)}</span>`
    );
  }
  const obsKey = typeof npc.observability === "string" ? npc.observability.trim().toLowerCase() : "";
  if (obsKey && OBSERVABILITY_META[obsKey]) {
    const meta = OBSERVABILITY_META[obsKey];
    badges.push(
      `<span class="codex-micro-badge ${meta.cls}" title="当前可观测性：${meta.label}">${meta.icon} ${meta.label}</span>`
    );
  }
  if (badges.length === 0) return "";
  return `<div class="codex-npc-presence-row">${badges.join("")}</div>`;
}

function renderPersonalHooksSection(session) {
  const hooks = normalizeHooksSafe(session?.player?.personalHooks);
  if (hooks.length === 0) return "";
  return `
    <div class="personal-hooks-section" aria-label="专属开局钩子">
      <div class="personal-hooks-section-head">
        <span class="personal-hooks-section-title">🪝 专属开局钩子（${escapeHtml(session?.player?.name || "当前角色")}）</span>
        <span class="badge badge-actor">${hooks.length} 条生效中</span>
      </div>
      <div class="personal-hooks-grid">
        ${hooks
          .map((hook) => {
            const meta = getHookTypeMeta(hook.type);
            return `
              <article class="personal-hook-card">
                <div class="personal-hook-head">
                  <span class="personal-hook-title">${escapeHtml(hook.title)}</span>
                  <span class="hook-type-badge ${meta.cls}">${meta.icon} ${escapeHtml(hook.type)}</span>
                </div>
                ${hook.desc ? `<div class="personal-hook-desc">${escapeHtml(hook.desc)}</div>` : ""}
                ${hook.triggerHint ? `<div class="personal-hook-trigger">🎯 触发时机：${escapeHtml(hook.triggerHint)}</div>` : ""}
              </article>
            `;
          })
          .join("")}
      </div>
    </div>
  `;
}

function buildItemTitleTooltip(normItem) {
  if (!normItem) return "";
  const parts = [`${normItem.name}（${normItem.category || "杂物"}）`];
  if (normItem.desc) parts.push(`简介：${normItem.desc}`);
  if (normItem.effect) parts.push(`效果：${normItem.effect}`);
  return parts.join("\n");
}

function isDefaultDesc(desc) {
  const s = String(desc || "").trim();
  return !s || s === "随身携带的物品。";
}

function pickRicherItem(existing, candidate) {
  if (!existing) return candidate;
  if (!candidate) return existing;
  const score = (it) =>
    (!isDefaultDesc(it.desc) ? 2 : 0) +
    (it.effect && !it.effect.includes("暂无特殊量化效果") ? 2 : 0) +
    (it.category && it.category !== "杂物" ? 1 : 0);
  return score(candidate) > score(existing) ? candidate : existing;
}

function normalizeList(val) {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val
      .map((v) => {
        if (typeof v === "string") return v.trim();
        if (v && typeof v === "object") {
          const name = String(v.name || v.label || v.title || "").trim();
          const desc = String(v.desc || v.description || v.effect || "").trim();
          if (name && desc) return `${name}：${desc}`;
          if (name) return name;
          if (desc) return desc;
          return Object.values(v).filter((x) => typeof x === "string" || typeof x === "number").join(" ");
        }
        return String(v || "").trim();
      })
      .filter((s) => s && s !== "[object Object]");
  }
  if (typeof val === "string") {
    return val
      .split(/[\n;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => {
        const text = Array.isArray(v) ? normalizeList(v).join("、") : String(v || "").trim();
        return text && text !== "[object Object]" ? `${k}：${text}` : "";
      })
      .filter(Boolean);
  }
  return [];
}

function formatRelationships(rel) {
  if (!rel) return [];
  if (Array.isArray(rel)) {
    return rel
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (item && typeof item === "object") {
          const target = String(item.target || item.name || item.character || "").trim();
          const relation = String(item.relation || item.type || "").trim();
          const attitude = String(item.attitude || item.note || item.description || "").trim();
          return [target || "相关人物", relation ? `（${relation}）` : "", attitude ? `：${attitude}` : ""].join("");
        }
        return "";
      })
      .filter(Boolean);
  }
  if (typeof rel === "object") {
    return Object.entries(rel)
      .map(([k, v]) => {
        if (typeof v === "string") return `${k}：${v}`;
        if (v && typeof v === "object") {
          return `${k}${v.relation ? `（${v.relation}）` : ""}${v.attitude ? `：${v.attitude}` : ""}`;
        }
        return "";
      })
      .filter(Boolean);
  }
  return normalizeList(rel);
}

function resolveActiveContext() {
  const activeId = getActiveSessionId();
  let session = activeId ? getSessionById(activeId) : null;
  if (session && !getModuleById(session.moduleId)) {
    session = null;
  }
  if (!session) {
    const allSessions = getSessions() || [];
    session = allSessions.find((s) => getModuleById(s.moduleId)) || null;
  }
  const moduleData = session ? getModuleById(session.moduleId) : null;
  return { session, moduleData };
}

function safeGetBodyAugments(bodyParts) {
  if (typeof getActiveBodyAugments === "function") {
    try {
      const list = getActiveBodyAugments(bodyParts) || [];
      return list
        .filter((aug) => aug && typeof aug === "object")
        .map((aug) => ({
          ...aug,
          name: getItemNameSafe(aug.name || aug),
          effect: typeof aug.effect === "string" ? aug.effect : String(aug.effect || "")
        }));
    } catch {
      // fallback below
    }
  }
  const out = [];
  if (!bodyParts || typeof bodyParts !== "object") return out;
  for (const key of BODY_PART_ORDER) {
    const part = bodyParts[key];
    if (!part || !Array.isArray(part.augments)) continue;
    const partLabel = part.label || BODY_PART_META?.[key]?.label || key;
    for (const aug of part.augments) {
      if (!aug || typeof aug !== "object") continue;
      const augName = getItemNameSafe(aug.name || aug);
      if (!augName) continue;
      out.push({
        partKey: key,
        partLabel,
        id: aug.id || `${key}_${augName}`,
        name: augName,
        effect: typeof aug.effect === "string" ? aug.effect : "",
        bonus: Number(aug.bonus) || 0
      });
    }
  }
  return out;
}

function computeCodexAccess(session, moduleData) {
  const isOmniscient = session?.visionMode === "omniscient";
  const hasExplicitCodex = Boolean(session?.codexUnlocked && typeof session.codexUnlocked === "object");
  const raw = hasExplicitCodex ? session.codexUnlocked : {};

  const worldSet = new Set(Array.isArray(raw.world) ? raw.world : []);
  const npcsSet = new Set(Array.isArray(raw.npcs) ? raw.npcs : []);
  const npcSecretsSet = new Set(Array.isArray(raw.npcSecrets) ? raw.npcSecrets : []);
  const locationsSet = new Set(Array.isArray(raw.locations) ? raw.locations : []);
  const cluesSet = new Set([
    ...(Array.isArray(raw.clues) ? raw.clues : []),
    ...(Array.isArray(session?.discoveredClues) ? session.discoveredClues : [])
  ]);

  // Normalize all known & carried items into a Map keyed by item name (never [object Object])
  const itemsMap = new Map();
  const addItemToMap = (rawItem) => {
    const norm = normalizeItemSafe(rawItem);
    if (!norm) return;
    itemsMap.set(norm.name, pickRicherItem(itemsMap.get(norm.name), norm));
  };
  for (const it of Array.isArray(raw.items) ? raw.items : []) addItemToMap(it);
  for (const it of Array.isArray(session?.player?.inventory) ? session.player.inventory : []) addItemToMap(it);
  const itemsSet = new Set(itemsMap.keys());

  if (session?.currentLocation) {
    locationsSet.add(session.currentLocation);
  }
  if (session?.playingAsNpcId) {
    npcsSet.add(session.playingAsNpcId);
  }

  // Graceful fallback for migrated v2 sessions without explicit codexUnlocked
  if (!hasExplicitCodex) {
    worldSet.add("world_core");
    worldSet.add("rule_base");
    for (const npc of moduleData?.npcs || []) {
      const st = session?.npcStates?.[npc.id];
      const npcLoc = st?.location || npc.initialLocation;
      if (npcLoc && npcLoc === session?.currentLocation) {
        npcsSet.add(npc.id);
      }
    }
  }

  const isWorldCoreUnlocked = isOmniscient || worldSet.has("world_core") || !hasExplicitCodex;
  const isRuleBaseUnlocked = isOmniscient || worldSet.has("rule_base") || !hasExplicitCodex;

  const webKnowledge = Array.isArray(moduleData?.webKnowledge) ? moduleData.webKnowledge : [];
  const webSearchLogs = Array.isArray(session?.memory?.webSearchLogs) ? session.memory.webSearchLogs : [];
  const npcs = Array.isArray(moduleData?.npcs) ? moduleData.npcs : [];
  const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
  const clues = Array.isArray(moduleData?.clues) ? moduleData.clues : [];

  const isWebEntryUnlocked = (entry, idx) =>
    isOmniscient ||
    worldSet.has(`web_${idx}`) ||
    (entry?.query && worldSet.has(entry.query));

  const isNpcUnlocked = (npc) =>
    isOmniscient || npcsSet.has(npc.id) || npc.id === session?.playingAsNpcId;

  const isNpcSecretUnlocked = (npc) =>
    isOmniscient || npcSecretsSet.has(npc.id);

  const isChapterUnlocked = (ch, idx) =>
    isOmniscient ||
    locationsSet.has(ch.location) ||
    locationsSet.has(ch.id) ||
    ch.location === session?.currentLocation ||
    idx < (Number(session?.currentChapterIndex) || 0);

  const isClueUnlocked = (clue) =>
    isOmniscient || cluesSet.has(clue.id);

  // Tally progress counts
  let worldUnlocked = (isWorldCoreUnlocked ? 1 : 0) + (isRuleBaseUnlocked ? 1 : 0) + webSearchLogs.length;
  let worldTotal = 2 + webKnowledge.length + webSearchLogs.length;
  webKnowledge.forEach((w, idx) => {
    if (isWebEntryUnlocked(w, idx)) worldUnlocked += 1;
  });

  let npcsUnlocked = 0;
  let npcsTotal = 0;
  let npcMetCount = 0;
  for (const npc of npcs) {
    npcsTotal += 1;
    if (isNpcUnlocked(npc)) {
      npcsUnlocked += 1;
      npcMetCount += 1;
    }
    const hasSecretContent = Boolean(
      (npc.secret && npc.secret.trim()) ||
      normalizeList(npc.rpProfile?.valuesAndTaboos).length > 0
    );
    if (hasSecretContent) {
      npcsTotal += 1;
      if (isNpcSecretUnlocked(npc)) npcsUnlocked += 1;
    }
  }

  let locationsUnlocked = 0;
  const locationsTotal = chapters.length;
  chapters.forEach((ch, idx) => {
    if (isChapterUnlocked(ch, idx)) locationsUnlocked += 1;
  });

  let cluesUnlocked = 0;
  const cluesTotal = clues.length;
  clues.forEach((c) => {
    if (isClueUnlocked(c)) cluesUnlocked += 1;
  });

  const totalItems = Math.max(1, worldTotal + npcsTotal + locationsTotal + cluesTotal);
  const unlockedItems = isOmniscient
    ? totalItems
    : worldUnlocked + npcsUnlocked + locationsUnlocked + cluesUnlocked;
  const progressPct = isOmniscient
    ? 100
    : Math.min(100, Math.round((unlockedItems / totalItems) * 100));

  return {
    isOmniscient,
    worldSet,
    npcsSet,
    npcSecretsSet,
    locationsSet,
    cluesSet,
    itemsSet,
    itemsMap,
    isWorldCoreUnlocked,
    isRuleBaseUnlocked,
    isWebEntryUnlocked,
    isNpcUnlocked,
    isNpcSecretUnlocked,
    isChapterUnlocked,
    isClueUnlocked,
    counts: {
      unlockedItems,
      totalItems,
      progressPct,
      worldUnlocked,
      worldTotal,
      npcMetCount,
      npcCount: npcs.length,
      locationsUnlocked,
      locationsTotal,
      cluesUnlocked,
      cluesTotal
    }
  };
}

function injectCodexStyles() {
  if (document.getElementById("towersim-codex-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-codex-styles";
  style.textContent = `
    .codex-page {
      width: 100%;
      max-width: 1340px;
      margin: 0 auto;
      padding: 12px 16px 24px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    /* Header Banner */
    .codex-hero {
      background:
        radial-gradient(ellipse 65% 110% at 10% 0%, rgba(245, 185, 99, 0.11), transparent 60%),
        radial-gradient(ellipse 55% 100% at 92% 0%, rgba(56, 217, 192, 0.09), transparent 58%),
        var(--bg-card, #181c2b);
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.44));
      border-radius: 16px;
      padding: 18px 22px;
      box-shadow: var(--shadow-card, 0 6px 24px rgba(0,0,0,0.32));
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .codex-hero-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 14px;
    }

    .codex-title-block {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }

    .codex-title-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
    }

    .codex-title {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 21px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      letter-spacing: 0.03em;
    }

    .codex-sim-label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 12px;
      border-radius: 999px;
      background: rgba(245, 185, 99, 0.13);
      border: 1px solid rgba(245, 185, 99, 0.42);
      color: #fde68a;
      font-size: 12.5px;
      font-weight: 700;
    }

    .codex-meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }

    .codex-vision-badge {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 5px 13px;
      border-radius: 999px;
      font-size: 12.2px;
      font-weight: 700;
    }

    .codex-vision-badge.mode-fog {
      background: linear-gradient(135deg, rgba(148, 163, 184, 0.16), rgba(99, 102, 241, 0.14));
      border: 1px solid rgba(148, 163, 184, 0.44);
      color: #e2e8f0;
    }

    .codex-vision-badge.mode-omniscient {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.2), rgba(56, 217, 192, 0.14));
      border: 1px solid rgba(245, 185, 99, 0.56);
      color: #fef08a;
    }

    .codex-hero-actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-shrink: 0;
    }

    /* Fog Progress Track */
    .codex-progress-wrap {
      display: flex;
      align-items: center;
      gap: 12px;
      padding-top: 2px;
    }

    .codex-progress-track {
      flex: 1;
      height: 8px;
      border-radius: 999px;
      background: rgba(10, 13, 22, 0.85);
      border: 1px solid rgba(214, 181, 118, 0.2);
      overflow: hidden;
    }

    .codex-progress-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #6c8cff, #38d9c0 55%, #f5b963);
      transition: width 0.35s ease;
    }

    .codex-progress-text {
      font-family: var(--font-mono, monospace);
      font-size: 12px;
      font-weight: 700;
      color: var(--archivist, #38d9c0);
      white-space: nowrap;
    }

    /* Sub-tabs Navigation */
    .codex-subtabs {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      padding: 6px;
      border-radius: 14px;
      background: rgba(16, 19, 31, 0.88);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
    }

    .codex-subtab {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 9px 16px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary, #a8b1ca);
      font-family: inherit;
      font-size: 13.2px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.18s ease;
    }

    .codex-subtab:hover {
      color: var(--text-primary, #eceef5);
      background: rgba(255, 255, 255, 0.04);
    }

    .codex-subtab.active {
      color: var(--text-gold, #f0cfa0);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.16), rgba(56, 217, 192, 0.08));
      border-color: var(--border-gold, rgba(214, 181, 118, 0.44));
      box-shadow: 0 0 16px rgba(245, 185, 99, 0.12);
    }

    .codex-subtab-count {
      font-family: var(--font-mono, monospace);
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.07);
      color: var(--text-muted, #737d9a);
    }

    .codex-subtab.active .codex-subtab-count {
      background: rgba(245, 185, 99, 0.22);
      color: #fde68a;
    }

    /* Section Grid & Cards */
    .codex-section-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
    }

    .codex-section-grid.single-col {
      grid-template-columns: 1fr;
    }

    .codex-card {
      background: var(--bg-card, #181c2b);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      border-radius: 14px;
      padding: 16px 18px;
      box-shadow: var(--shadow-card, 0 6px 24px rgba(0,0,0,0.32));
      display: flex;
      flex-direction: column;
      gap: 11px;
      transition: border-color 0.18s ease, transform 0.18s ease;
    }

    .codex-card:hover {
      border-color: var(--border-default, rgba(214, 181, 118, 0.28));
    }

    .codex-card.accent-director {
      border-top: 3px solid var(--director, #f5b963);
    }

    .codex-card.accent-actor {
      border-top: 3px solid var(--actor, #e879a8);
    }

    .codex-card.accent-archivist {
      border-top: 3px solid var(--archivist, #38d9c0);
    }

    .codex-card.accent-web {
      border-top: 3px solid var(--web-cyan, #38bdf8);
    }

    .codex-card.is-playing-npc {
      border-color: rgba(245, 185, 99, 0.65);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.24), var(--shadow-card);
    }

    .codex-card.is-current-loc {
      border-color: rgba(56, 217, 192, 0.58);
      box-shadow: 0 0 0 1px rgba(56, 217, 192, 0.2), var(--shadow-card);
    }

    .codex-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }

    .codex-card-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .codex-prose {
      font-size: 13.4px;
      line-height: 1.72;
      color: var(--text-primary, #eceef5);
      white-space: pre-wrap;
    }

    .codex-kv-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .codex-kv-item {
      font-size: 12.8px;
      line-height: 1.58;
      color: var(--text-secondary, #a8b1ca);
    }

    .codex-kv-item strong {
      color: var(--text-primary, #eceef5);
      margin-right: 4px;
    }

    /* Atmospheric Fog Locked Card */
    .codex-fog-card {
      position: relative;
      overflow: hidden;
      background:
        radial-gradient(ellipse 80% 70% at 20% 10%, rgba(148, 163, 184, 0.08), transparent 65%),
        radial-gradient(ellipse 70% 80% at 85% 90%, rgba(99, 102, 241, 0.08), transparent 65%),
        rgba(15, 18, 30, 0.88);
      border: 1px dashed rgba(148, 163, 184, 0.32);
      border-radius: 14px;
      padding: 20px 18px;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 9px;
      min-height: 146px;
    }

    .codex-fog-title {
      font-size: 15px;
      font-weight: 700;
      color: #94a3b8;
      letter-spacing: 0.06em;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .codex-fog-hint {
      font-size: 12.4px;
      color: #7c87a2;
      line-height: 1.55;
    }

    .codex-fog-bars {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 4px;
      opacity: 0.32;
      pointer-events: none;
    }

    .codex-fog-bar {
      height: 8px;
      border-radius: 999px;
      background: linear-gradient(90deg, rgba(148, 163, 184, 0.35), rgba(148, 163, 184, 0.08));
    }

    /* Secret Lock Box inside Met NPC */
    .codex-secret-locked {
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(12, 15, 26, 0.78);
      border: 1px dashed rgba(232, 121, 168, 0.34);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .codex-secret-unlocked {
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(232, 121, 168, 0.08);
      border: 1px solid rgba(232, 121, 168, 0.36);
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    /* Omniscient GM Box */
    .codex-gm-box {
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(245, 185, 99, 0.08);
      border: 1px solid rgba(245, 185, 99, 0.36);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .codex-gm-label {
      font-size: 11.8px;
      font-weight: 700;
      color: var(--director, #f5b963);
      display: flex;
      align-items: center;
      gap: 6px;
    }

    /* Attribute & Resource Grids */
    .codex-attr-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(175px, 1fr));
      gap: 9px;
    }

    .codex-attr-tile {
      padding: 9px 11px;
      border-radius: 10px;
      background: rgba(13, 16, 28, 0.78);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .codex-attr-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-weight: 700;
      font-size: 12.8px;
      color: var(--text-primary, #eceef5);
    }

    .codex-attr-val {
      font-family: var(--font-mono, monospace);
      color: var(--archivist, #38d9c0);
    }

    .codex-resource-list {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .codex-res-row {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 9px 12px;
      border-radius: 10px;
      background: rgba(13, 16, 28, 0.72);
      border: 1px solid var(--border-subtle);
    }

    .codex-res-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12.8px;
      font-weight: 600;
    }

    .codex-res-track {
      height: 7px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .codex-res-fill {
      height: 100%;
      border-radius: 999px;
    }

    /* Timeline Anchor Banner */
    .codex-anchor-box {
      padding: 12px 14px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(183, 139, 250, 0.11), rgba(56, 189, 248, 0.08));
      border: 1px solid rgba(183, 139, 250, 0.36);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    /* Quotes & Facts */
    .codex-facts-list {
      margin: 0;
      padding-left: 18px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12.5px;
      color: var(--text-secondary, #a8b1ca);
    }

    .codex-quote-chip {
      padding: 6px 10px;
      border-left: 3px solid var(--actor, #e879a8);
      background: rgba(232, 121, 168, 0.07);
      border-radius: 0 8px 8px 0;
      font-size: 12.4px;
      font-style: italic;
      color: #f4d4e3;
    }

    /* Inventory & Body Augments */
    .codex-pill-cloud {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .codex-item-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 11px;
      border-radius: 9px;
      background: rgba(108, 140, 255, 0.12);
      border: 1px solid rgba(108, 140, 255, 0.35);
      color: #dbe6ff;
      font-size: 12.5px;
      font-weight: 600;
    }

    .codex-item-chip.known-only {
      background: rgba(148, 163, 184, 0.1);
      border-color: rgba(148, 163, 184, 0.28);
      color: var(--text-secondary);
    }

    .codex-body-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
    }

    .codex-body-slot {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(13, 16, 28, 0.78);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .codex-body-slot-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12.5px;
      font-weight: 700;
    }

    .codex-augment-pill {
      padding: 6px 9px;
      border-radius: 8px;
      background: rgba(56, 217, 192, 0.1);
      border: 1px solid rgba(56, 217, 192, 0.35);
      font-size: 12px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .codex-sub-heading {
      margin: 4px 0 0;
      font-size: 14.5px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    @media (max-width: 960px) {
      .codex-section-grid {
        grid-template-columns: 1fr;
      }
      .codex-body-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }

    @media (max-width: 600px) {
      .codex-page {
        padding: 12px 12px 28px;
      }
      .codex-body-grid {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

function renderWorldTab(session, moduleData, access) {
  const ruleCfg = moduleData.ruleConfig || {};
  const attrs = Array.isArray(ruleCfg.attributes) ? ruleCfg.attributes : [];
  const resources = Array.isArray(ruleCfg.resources) ? ruleCfg.resources : [];
  const playerAttrs = session.player?.attributes || {};
  const playerRes = session.player?.resources || {};
  const timelineAnchor = session.timelineAnchor || moduleData.timelineAnchor || "";
  const strictness = Number.isFinite(Number(session.ruleStrictness)) ? Number(session.ruleStrictness) : 55;
  const deviation = Number.isFinite(Number(session.canonDeviation)) ? Number(session.canonDeviation) : 50;

  const webKnowledge = Array.isArray(moduleData.webKnowledge) ? moduleData.webKnowledge : [];
  const webLogs = Array.isArray(session.memory?.webSearchLogs) ? session.memory.webSearchLogs : [];

  const worldCoreHtml = access.isWorldCoreUnlocked
    ? `
      <div class="codex-card accent-director">
        <div class="codex-card-head">
          <h3 class="codex-card-title">🌍 世界观设定与核心背景</h3>
          <span class="badge badge-gold">${escapeHtml(moduleData.genre || "高塔类跑团")}</span>
        </div>
        ${moduleData.summary ? `<div class="muted-text" style="font-size:12.8px;line-height:1.6;">${escapeHtml(moduleData.summary)}</div>` : ""}
        <div class="codex-prose">${escapeHtml(moduleData.worldSetting || "暂无详细世界观说明。")}</div>

        <div class="codex-anchor-box">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;">
            <strong style="color:#d8b4fe;font-size:12.5px;">⏳ 原著时间线锚点（防剧透隔离线）</strong>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <span class="badge badge-archivist">规则严格度 ${strictness}%</span>
              <span class="badge badge-forge">原著偏离度 ${deviation}%</span>
            </div>
          </div>
          <div style="font-size:12.8px;color:var(--text-primary);line-height:1.55;">
            ${escapeHtml(timelineAnchor || "未设定特定原著切面 — 按本模组开篇状态自然推演。")}
          </div>
        </div>
      </div>
    `
    : `
      <div class="codex-fog-card">
        <div class="codex-fog-title">☁️ 未知世界观 · 迷雾封存</div>
        <div class="codex-fog-hint">进入高塔探索并与环境互动后，逐步解锁本世界的底层真相。</div>
        <div class="codex-fog-bars"><div class="codex-fog-bar" style="width:76%;"></div><div class="codex-fog-bar" style="width:58%;"></div></div>
      </div>
    `;

  const ruleBaseHtml = access.isRuleBaseUnlocked
    ? `
      <div class="codex-card accent-archivist">
        <div class="codex-card-head">
          <h3 class="codex-card-title">⚖️ 通用规则底座与资源体系</h3>
          <span class="badge ${moduleData.playMode === "classic_trpg" ? "badge-mode-classic" : "badge-mode-tower"}">
            ${escapeHtml(ruleCfg.ruleName || moduleData.ruleSystem || "塔模拟通用规则")}
          </span>
        </div>
        <div class="codex-kv-list">
          <div class="codex-kv-item">
            <strong>检定方式：</strong>
            ${escapeHtml(RESOLUTION_LABELS[ruleCfg.resolutionStyle] || ruleCfg.resolutionStyle || "2d6 分层判定")}
          </div>
          <div class="codex-kv-item">
            <strong>适配说明：</strong>
            ${escapeHtml(ruleCfg.adaptationNotes || "本模组运行于塔模拟通用类跑团底座，结合六大解剖部位伤势自动计算减益与增幅。")}
          </div>
        </div>

        <div>
          <div class="muted-text" style="margin-bottom:7px;font-weight:700;">核心属性映射（括号为当前角色数值）</div>
          <div class="codex-attr-grid">
            ${attrs
              .map((a) => {
                const curVal = playerAttrs[a.key] ?? playerAttrs[a.label] ?? a.defaultValue ?? "-";
                return `
                  <div class="codex-attr-tile">
                    <div class="codex-attr-top">
                      <span>${escapeHtml(a.label || a.key)}</span>
                      <span class="codex-attr-val">${escapeHtml(curVal)}</span>
                    </div>
                    <div class="muted-text" style="font-size:11.5px;line-height:1.4;">${escapeHtml(a.desc || "通用能力检定")}</div>
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>

        <div>
          <div class="muted-text" style="margin-bottom:7px;font-weight:700;">动态世界资源条</div>
          <div class="codex-resource-list">
            ${
              resources.length > 0
                ? resources
                    .map((r) => {
                      const live = playerRes[r.key] || { value: r.defaultValue, max: r.max, label: r.label, color: r.color };
                      const max = Math.max(1, Number(live.max) || Number(r.max) || 10);
                      const val = Math.max(0, Math.min(max, Number(live.value) ?? max));
                      const pct = Math.round((val / max) * 100);
                      const color = live.color || r.color || "#38bdf8";
                      const fogState = pct >= 75 ? "充沛" : pct >= 45 ? "平稳" : pct >= 20 ? "紧绷" : "见底";
                      return `
                        <div class="codex-res-row">
                          <div class="codex-res-head">
                            <span style="display:inline-flex;align-items:center;gap:6px;">
                              <span style="width:9px;height:9px;border-radius:50%;background:${escapeHtml(color)};display:inline-block;"></span>
                              ${escapeHtml(live.label || r.label || r.key)}
                            </span>
                            <span class="mono" style="color:${escapeHtml(color)};">${access.isOmniscient ? `${val} / ${max}` : fogState}</span>
                          </div>
                          <div class="codex-res-track">
                            <div class="codex-res-fill" style="width:${pct}%;background:${escapeHtml(color)};"></div>
                          </div>
                        </div>
                      `;
                    })
                    .join("")
                : `<div class="muted-text">当前模组未配置额外资源条。</div>`
            }
          </div>
        </div>
      </div>
    `
    : `
      <div class="codex-fog-card">
        <div class="codex-fog-title">☁️ 规则体系尚未解锁</div>
        <div class="codex-fog-hint">开始探索并完成首次检定后解锁完整规则说明。</div>
      </div>
    `;

  const webEntriesHtml = [];
  webKnowledge.forEach((entry, idx) => {
    const unlocked = access.isWebEntryUnlocked(entry, idx);
    if (!unlocked) {
      webEntriesHtml.push(`
        <div class="codex-fog-card">
          <div class="codex-fog-title">☁️ 未考据世界词条 · ？？？</div>
          <div class="codex-fog-hint">在塔中探索、触发相关剧情或执行「🌐 联网考据」后解锁该设定条目。</div>
          <div class="codex-fog-bars"><div class="codex-fog-bar" style="width:66%;"></div><div class="codex-fog-bar" style="width:45%;"></div></div>
        </div>
      `);
      return;
    }
    webEntriesHtml.push(`
      <div class="codex-card accent-web">
        <div class="codex-card-head">
          <h4 class="codex-card-title">🌐 词条考据 · ${escapeHtml(entry.query || `词条 #${idx + 1}`)}</h4>
          <span class="badge badge-web">模组预置考据</span>
        </div>
        ${entry.summary ? `<div class="codex-kv-item"><strong>设定摘要：</strong>${escapeHtml(entry.summary)}</div>` : ""}
        ${entry.ruleMapping ? `<div class="codex-kv-item"><strong>规则转译：</strong>${escapeHtml(entry.ruleMapping)}</div>` : ""}
        ${
          Array.isArray(entry.sources) && entry.sources.length > 0
            ? `<div class="muted-text" style="font-size:11.5px;">参考来源：${escapeHtml(entry.sources.slice(0, 3).join(" · "))}</div>`
            : ""
        }
      </div>
    `);
  });

  webLogs.forEach((log) => {
    const snippets = Array.isArray(log.snippets) ? log.snippets : [];
    webEntriesHtml.push(`
      <div class="codex-card accent-web">
        <div class="codex-card-head">
          <h4 class="codex-card-title">🔎 实时检索 · ${escapeHtml(log.query || "未知检索")}</h4>
          <span class="badge badge-archivist">第 ${Number(log.turn) || 0} 回合考据</span>
        </div>
        ${log.ruleConversion ? `<div class="codex-prose" style="font-size:12.8px;">${escapeHtml(log.ruleConversion)}</div>` : ""}
        ${
          snippets.length > 0
            ? `<ul class="codex-facts-list">
                ${snippets
                  .slice(0, 3)
                  .map((s) => `<li><strong>${escapeHtml(s.title || "参考词条")}</strong>：${escapeHtml((s.snippet || "").slice(0, 120))}</li>`)
                  .join("")}
              </ul>`
            : ""
        }
      </div>
    `);
  });

  return `
    <div class="codex-section-grid">
      ${worldCoreHtml}
      ${ruleBaseHtml}
    </div>
    <h3 class="codex-sub-heading">🌐 世界词条与联网考据档案（${webKnowledge.length + webLogs.length} 项）</h3>
    ${
      webEntriesHtml.length > 0
        ? `<div class="codex-section-grid">${webEntriesHtml.join("")}</div>`
        : `<div class="empty-state">暂无联网考据词条。在「🗼 塔」中向导演提问“查一下 / 联网考据……”即可自动检索并沉淀到此图鉴。</div>`
    }
  `;
}

function renderNpcsTab(session, moduleData, access) {
  const npcs = Array.isArray(moduleData.npcs) ? moduleData.npcs : [];
  if (npcs.length === 0) {
    return `<div class="empty-state">当前模组未收录任何人物档案。</div>`;
  }

  const cards = npcs.map((npc) => {
    const isPlaying = Boolean(session.playingAsNpcId && npc.id === session.playingAsNpcId);
    const met = access.isNpcUnlocked(npc);
    const secretUnlocked = access.isNpcSecretUnlocked(npc);

    if (!met) {
      return `
        <div class="codex-fog-card">
          <div class="codex-fog-title">☁️ 未知人物 · ？？？</div>
          <div class="codex-fog-hint">在探索或交谈中遇见后解锁该人物的身份、外貌与公开情报。</div>
          <div class="codex-fog-bars">
            <div class="codex-fog-bar" style="width:72%;"></div>
            <div class="codex-fog-bar" style="width:54%;"></div>
            <div class="codex-fog-bar" style="width:38%;"></div>
          </div>
        </div>
      `;
    }

    const st = session.npcStates?.[npc.id] || {};
    const liveLoc = st.location || npc.initialLocation || "行踪未明";
    const affection = Number.isFinite(Number(st.affection)) ? Number(st.affection) : Number(npc.affection) || 0;
    const knownFacts = Array.isArray(st.knownFacts) && st.knownFacts.length > 0 ? st.knownFacts : npc.knownFacts || [];
    const rp = npc.rpProfile && typeof npc.rpProfile === "object" ? npc.rpProfile : null;
    const sampleQuotes = normalizeList(rp?.sampleQuotes).slice(0, 2);
    const coreTraits = normalizeList(rp?.coreTraits);
    const valuesAndTaboos = normalizeList(rp?.valuesAndTaboos);
    const relationships = formatRelationships(rp?.relationships);
    const surfaceVsInner =
      typeof rp?.surfaceVsInner === "string"
        ? rp.surfaceVsInner.trim()
        : rp?.surfaceVsInner && typeof rp.surfaceVsInner === "object"
          ? [rp.surfaceVsInner.surface ? `表：${rp.surfaceVsInner.surface}` : "", rp.surfaceVsInner.inner ? `里：${rp.surfaceVsInner.inner}` : ""]
              .filter(Boolean)
              .join(" ｜ ")
          : "";
    const spoilerWarnings = normalizeList(npc.webVerification?.spoilerWarnings);

    const affTone = affection >= 20 ? "badge-success" : affection <= -15 ? "badge-danger" : "badge-actor";

    const secretBlock = secretUnlocked
      ? `
        <div class="codex-secret-unlocked">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong style="color:var(--actor);font-size:12.4px;">
              ${access.isOmniscient ? "👁️ 上帝视角 · 隐藏秘密与深层人设" : "🔓 已揭露的隐藏秘密与禁忌"}
            </strong>
          </div>
          ${npc.secret ? `<div class="codex-kv-item"><strong>内心秘密：</strong>${escapeHtml(npc.secret)}</div>` : ""}
          ${surfaceVsInner ? `<div class="codex-kv-item"><strong>表里反差：</strong>${escapeHtml(surfaceVsInner)}</div>` : ""}
          ${
            valuesAndTaboos.length > 0
              ? `<div class="codex-kv-item"><strong>价值观与禁忌底线：</strong><ul class="codex-facts-list" style="margin-top:4px;">${valuesAndTaboos
                  .map((v) => `<li>${escapeHtml(v)}</li>`)
                  .join("")}</ul></div>`
              : ""
          }
          ${
            relationships.length > 0
              ? `<div class="codex-kv-item"><strong>人际关系网：</strong><ul class="codex-facts-list" style="margin-top:4px;">${relationships
                  .map((r) => `<li>${escapeHtml(r)}</li>`)
                  .join("")}</ul></div>`
              : ""
          }
          ${
            access.isOmniscient && spoilerWarnings.length > 0
              ? `<div style="margin-top:4px;padding:7px 9px;border-radius:7px;background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.34);font-size:11.8px;color:#fda4af;">
                  ⚠️ <strong>时间线后剧透隔离记录：</strong>${escapeHtml(spoilerWarnings.join("；"))}
                </div>`
              : ""
          }
        </div>
      `
      : `
        <div class="codex-secret-locked">
          <strong style="color:#d48eb0;font-size:12.2px;">🔒 深层秘密与禁忌底线 · 迷雾封存</strong>
          <div class="muted-text" style="font-size:11.8px;">
            通过深入交谈、提升好感度、洞察心理或发现关键关联线索后解锁其隐秘真相。
          </div>
        </div>
      `;

    return `
      <div class="codex-card accent-actor ${isPlaying ? "is-playing-npc" : ""}">
        <div class="codex-card-head">
          <h3 class="codex-card-title">
            🎭 ${escapeHtml(npc.name)}
            ${isPlaying ? `<span class="badge badge-director">⭐ 当前扮演</span>` : ""}
            ${st.alive === false ? `<span class="badge badge-danger">已阵亡/失联</span>` : ""}
          </h3>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-gold">${escapeHtml(npc.role || "关键人物")}</span>
            ${!isPlaying ? `<span class="badge ${affTone}">好感 ${affection >= 0 ? `+${affection}` : affection}</span>` : ""}
            <span class="badge">📍 ${escapeHtml(liveLoc)}</span>
          </div>
        </div>

        ${renderNpcPresenceMetaBadges(npc)}

        ${
          coreTraits.length > 0
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${coreTraits.slice(0, 6).map((t) => `<span class="badge badge-actor">${escapeHtml(t)}</span>`).join("")}
              </div>`
            : ""
        }

        <div class="codex-kv-list">
          ${npc.appearance ? `<div class="codex-kv-item"><strong>外貌印象：</strong>${escapeHtml(npc.appearance)}</div>` : ""}
          ${npc.personality ? `<div class="codex-kv-item"><strong>性格侧写：</strong>${escapeHtml(npc.personality)}</div>` : ""}
          ${npc.speechStyle ? `<div class="codex-kv-item"><strong>谈吐风格：</strong>${escapeHtml(npc.speechStyle)}</div>` : ""}
          ${npc.publicInfo ? `<div class="codex-kv-item"><strong>公开情报：</strong>${escapeHtml(npc.publicInfo)}</div>` : ""}
        </div>

        ${
          sampleQuotes.length > 0
            ? `<div style="display:flex;flex-direction:column;gap:6px;">
                ${sampleQuotes.map((q) => `<div class="codex-quote-chip">「${escapeHtml(q.replace(/^[「“"]|[」”"]$/g, ""))}」</div>`).join("")}
              </div>`
            : ""
        }

        ${
          knownFacts.length > 0
            ? `<div>
                <div class="muted-text" style="font-weight:700;margin-bottom:4px;">已知情报边界</div>
                <ul class="codex-facts-list">
                  ${knownFacts.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
                </ul>
              </div>`
            : ""
        }

        ${secretBlock}
      </div>
    `;
  });

  return `<div class="codex-section-grid">${cards.join("")}</div>`;
}

function renderLocationsTab(session, moduleData, access) {
  const chapters = Array.isArray(moduleData.chapters) ? moduleData.chapters : [];
  const npcs = Array.isArray(moduleData.npcs) ? moduleData.npcs : [];

  const chapterLocations = new Set();
  const cards = chapters.map((ch, idx) => {
    if (ch.location) chapterLocations.add(ch.location);
    const unlocked = access.isChapterUnlocked(ch, idx);
    const isCurrent = ch.location === session.currentLocation || idx === Number(session.currentChapterIndex);

    if (!unlocked) {
      return `
        <div class="codex-fog-card">
          <div class="codex-fog-title">☁️ 未知地点 · 第 ${idx + 1} 幕</div>
          <div class="codex-fog-hint">尚未踏足此区域 — 随着探索推进或移动至对应地点后自动解锁。</div>
          <div class="codex-fog-bars">
            <div class="codex-fog-bar" style="width:68%;"></div>
            <div class="codex-fog-bar" style="width:48%;"></div>
          </div>
        </div>
      `;
    }

    const npcsHere = npcs.filter((n) => {
      const loc = session.npcStates?.[n.id]?.location || n.initialLocation;
      if (loc !== ch.location) return false;
      return access.isNpcUnlocked(n);
    });

    const endings = Array.isArray(ch.possibleEndings) ? ch.possibleEndings.filter(Boolean) : [];

    return `
      <div class="codex-card accent-archivist ${isCurrent ? "is-current-loc" : ""}">
        <div class="codex-card-head">
          <h3 class="codex-card-title">
            🗺️ 第 ${idx + 1} 幕 · ${escapeHtml(ch.title || `章节 ${idx + 1}`)}
            ${isCurrent ? `<span class="badge badge-archivist">📍 当前所在</span>` : ""}
          </h3>
          <span class="badge badge-gold">${escapeHtml(ch.location || "未知区域")}</span>
        </div>

        <div class="codex-kv-list">
          <div class="codex-kv-item"><strong>章节目标：</strong>${escapeHtml(ch.objective || "探索当前区域并收集关键线索")}</div>
          ${
            npcsHere.length > 0
              ? `<div class="codex-kv-item">
                  <strong>已知出没人物：</strong>
                  ${npcsHere.map((n) => `<span class="badge badge-actor" style="margin-right:5px;">${escapeHtml(n.name)}</span>`).join("")}
                </div>`
              : ""
          }
        </div>

        ${
          access.isOmniscient
            ? `
              <div class="codex-gm-box">
                <div class="codex-gm-label">👁️ 全知模式 · 导演幕后笔记与结局分支</div>
                ${ch.gmNotes ? `<div class="codex-kv-item"><strong>幕后设定 (GM Notes)：</strong>${escapeHtml(ch.gmNotes)}</div>` : ""}
                ${ch.triggerToNext ? `<div class="codex-kv-item"><strong>推进触发条件：</strong>${escapeHtml(ch.triggerToNext)}</div>` : ""}
                ${
                  endings.length > 0
                    ? `<div class="codex-kv-item">
                        <strong>可能结局分支：</strong>
                        <ul class="codex-facts-list" style="margin-top:4px;">
                          ${endings.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}
                        </ul>
                      </div>`
                    : ""
                }
              </div>
            `
            : ""
        }
      </div>
    `;
  });

  // Also include dynamically discovered locations outside chapters
  const extraLocs = [...access.locationsSet].filter((loc) => loc && !chapterLocations.has(loc));
  extraLocs.forEach((loc) => {
    const isCurrent = loc === session.currentLocation;
    cards.push(`
      <div class="codex-card accent-archivist ${isCurrent ? "is-current-loc" : ""}">
        <div class="codex-card-head">
          <h3 class="codex-card-title">🧭 支线探索地点 · ${escapeHtml(loc)}</h3>
          ${isCurrent ? `<span class="badge badge-archivist">📍 当前所在</span>` : `<span class="badge">已踏足</span>`}
        </div>
        <div class="muted-text">在本次模拟自由探索过程中新开辟的场景区域。</div>
      </div>
    `);
  });

  if (cards.length === 0) {
    return `<div class="empty-state">当前模组暂无地点与章节条目。</div>`;
  }

  return `<div class="codex-section-grid">${cards.join("")}</div>`;
}

function renderCluesAndGearTab(session, moduleData, access) {
  const clues = Array.isArray(moduleData.clues) ? moduleData.clues : [];
  const rawInventory = Array.isArray(session.player?.inventory) ? session.player.inventory : [];
  const inventoryItems = rawInventory.map((it) => normalizeItemSafe(it)).filter(Boolean);
  const inventoryNameSet = new Set(inventoryItems.map((it) => it.name));

  const knownExtraItems = [];
  if (access.itemsMap instanceof Map) {
    for (const [name, norm] of access.itemsMap.entries()) {
      if (name && !inventoryNameSet.has(name)) {
        knownExtraItems.push(norm);
      }
    }
  } else {
    for (const rawIt of access.itemsSet || []) {
      const norm = normalizeItemSafe(rawIt);
      if (norm && !inventoryNameSet.has(norm.name)) {
        knownExtraItems.push(norm);
      }
    }
  }

  // Register codex tooltip lookup items safely
  codexTooltipItems = [...inventoryItems, ...knownExtraItems];

  const bodyParts = session.player?.bodyParts || {};
  const activeAugments = safeGetBodyAugments(bodyParts);

  const clueCards = clues.map((clue) => {
    const unlocked = access.isClueUnlocked(clue);
    const diffLabel = DIFFICULTY_LABELS[clue.difficulty] || clue.difficulty || "常规";

    if (!unlocked) {
      return `
        <div class="codex-fog-card">
          <div class="codex-fog-title">☁️ 未发现线索 · ？？？</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-archivist">推荐检定：${escapeHtml(clue.requiredSkill || "感知")}</span>
            <span class="badge">难度：${escapeHtml(diffLabel)}</span>
          </div>
          <div class="codex-fog-hint">在探索对应区域并完成调查/感知检定后解锁此线索。</div>
          <div class="codex-fog-bars"><div class="codex-fog-bar" style="width:65%;"></div></div>
        </div>
      `;
    }

    return `
      <div class="codex-card accent-director">
        <div class="codex-card-head">
          <h4 class="codex-card-title">🔍 ${escapeHtml(clue.title || "未命名线索")}</h4>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-gold">📍 ${escapeHtml(clue.location || "未知区域")}</span>
            <span class="badge badge-archivist">${escapeHtml(clue.requiredSkill || "感知")} · ${escapeHtml(diffLabel)}</span>
          </div>
        </div>
        <div class="codex-prose" style="font-size:13px;">${escapeHtml(clue.description || "暂无详细描述。")}</div>
        ${
          access.isOmniscient && clue.gmTruth
            ? `
              <div class="codex-gm-box">
                <div class="codex-gm-label">👁️ 全知模式 · 线索底层真相 (GM Truth)</div>
                <div class="codex-kv-item">${escapeHtml(clue.gmTruth)}</div>
              </div>
            `
            : ""
        }
      </div>
    `;
  });

  const bodySlotsHtml = BODY_PART_ORDER.map((key) => {
    const part = bodyParts[key] || {};
    const meta = BODY_PART_META?.[key] || { label: key, maxHp: 10 };
    const label = part.label || meta.label || key;
    const hp = Number.isFinite(Number(part.hp)) ? Number(part.hp) : meta.maxHp;
    const maxHp = Number.isFinite(Number(part.maxHp)) ? Number(part.maxHp) : meta.maxHp;
    const status = part.status || "healthy";
    const statusLabel = STATUS_LABELS[status] || status;
    const augments = Array.isArray(part.augments) ? part.augments : [];

    const statusColor =
      status === "crippled"
        ? "var(--body-crippled)"
        : status === "injured"
          ? "var(--body-injured)"
          : status === "bruised"
            ? "var(--body-bruised)"
            : "var(--body-healthy)";

    return `
      <div class="codex-body-slot">
        <div class="codex-body-slot-head">
          <span>${escapeHtml(label)}</span>
          <span class="mono" style="font-size:11.5px;color:${statusColor};">${access.isOmniscient ? `${hp}/${maxHp} · ${escapeHtml(statusLabel)}` : escapeHtml(statusLabel)}</span>
        </div>
        ${
          augments.length > 0
            ? augments
                .map((aug) => {
                  const augName = getItemNameSafe(aug?.name || aug);
                  const augEffect = typeof aug?.effect === "string" ? aug.effect : "";
                  const bonusNum = Number(aug?.bonus) || 0;
                  const bonusTag = bonusNum > 0 ? `+${bonusNum}` : bonusNum < 0 ? `${bonusNum}` : "特效";
                  return `
                    <div class="codex-augment-pill" title="${escapeHtml(`${augName}${augEffect ? `：${augEffect}` : ""}`)}">
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
                        <strong style="color:#a7f3d0;">⚙️ ${escapeHtml(augName)}</strong>
                        <span class="badge badge-archivist">${escapeHtml(bonusTag)}</span>
                      </div>
                      ${augEffect ? `<div class="muted-text" style="font-size:11.5px;">${escapeHtml(augEffect)}</div>` : ""}
                    </div>
                  `;
                })
                .join("")
            : `<div class="muted-text" style="font-size:11.5px;">无挂载装备</div>`
        }
      </div>
    `;
  }).join("");

  return `
    <h3 class="codex-sub-heading">🔍 关键线索档案（${access.counts.cluesUnlocked} / ${access.counts.cluesTotal}）</h3>
    ${
      clueCards.length > 0
        ? `<div class="codex-section-grid">${clueCards.join("")}</div>`
        : `<div class="empty-state">当前模组未预置独立线索卡片。</div>`
    }

    <h3 class="codex-sub-heading" style="margin-top:8px;">🎒 当前随身物品与躯体挂载（已挂载 ${activeAugments.length} 件）</h3>
    <div class="codex-section-grid">
      <div class="codex-card accent-archivist">
        <div class="codex-card-head">
          <h4 class="codex-card-title">🎒 随身物品栏（${inventoryItems.length} 件）</h4>
          <span class="badge badge-player">${escapeHtml(session.player?.name || "探索者")}</span>
        </div>
        ${
          inventoryItems.length > 0
            ? `<div class="codex-pill-cloud">
                ${inventoryItems
                  .map((item, idx) => {
                    const name = getItemNameSafe(item);
                    const tipTitle = buildItemTitleTooltip(item);
                    return `<span class="codex-item-chip" tabindex="0" data-codex-item-idx="${idx}" title="${escapeHtml(tipTitle)}">🧰 ${escapeHtml(name)}</span>`;
                  })
                  .join("")}
              </div>`
            : `<div class="muted-text">当前行囊空空如也。</div>`
        }
        ${
          knownExtraItems.length > 0
            ? `<div style="margin-top:6px;">
                <div class="muted-text" style="margin-bottom:6px;font-weight:600;">曾接触 / 已记录器物</div>
                <div class="codex-pill-cloud">
                  ${knownExtraItems
                    .map((item, extraIdx) => {
                      const name = getItemNameSafe(item);
                      const tipTitle = buildItemTitleTooltip(item);
                      const globalIdx = inventoryItems.length + extraIdx;
                      return `<span class="codex-item-chip known-only" tabindex="0" data-codex-item-idx="${globalIdx}" title="${escapeHtml(tipTitle)}">📜 ${escapeHtml(name)}</span>`;
                    })
                    .join("")}
                </div>
              </div>`
            : ""
        }
      </div>

      <div class="codex-card accent-web">
        <div class="codex-card-head">
          <h4 class="codex-card-title">🦾 解剖部位装备与义体/法宝挂载</h4>
          <span class="badge badge-archivist">${activeAugments.length} 件生效中</span>
        </div>
        <div class="codex-body-grid">${bodySlotsHtml}</div>
      </div>
    </div>
  `;
}

export function renderCodexView() {
  if (!_container) return;
  injectCodexStyles();
  injectCodexV15Styles();

  const { session, moduleData } = resolveActiveContext();

  if (!session || !moduleData) {
    _container.innerHTML = `
      <div class="codex-page">
        <div class="codex-card" style="text-align:center;padding:42px 24px;align-items:center;">
          <div style="font-size:40px;margin-bottom:6px;">📖</div>
          <h2 style="margin:0;color:var(--text-gold);font-family:var(--font-serif);">当前暂无正在进行的塔模拟</h2>
          <p class="muted-text" style="max-width:460px;margin:8px 0 18px;font-size:13px;">
            请先从模组库选择一部模组开启模拟，或返回「🗼 塔」载入已有存档，即可在此查阅对应进度的专属图鉴。
          </p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
            <button type="button" class="btn btn-primary" data-codex-go="modules">📦 前往模组库开启模拟</button>
            <button type="button" class="btn btn-secondary" data-codex-go="tower">🗼 返回塔中枢</button>
          </div>
        </div>
      </div>
    `;
    _container.querySelectorAll("[data-codex-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        _appBus?.switchTab?.(btn.dataset.codexGo);
      });
    });
    return;
  }

  const access = computeCodexAccess(session, moduleData);
  const cleanTitle = cleanTitleText(moduleData.title);
  const simNum = Number(session.simNumber) > 0 ? Number(session.simNumber) : 1;
  const simDisplayLabel = `《${cleanTitle}》· 第 ${simNum} 次模拟`;
  const isClassic = moduleData.playMode === "classic_trpg";

  const visionBadgeHtml = access.isOmniscient
    ? `<span class="codex-vision-badge mode-omniscient">👁️ 全知模式 · 上帝视角全部公开</span>`
    : `<span class="codex-vision-badge mode-fog">☁️ 迷雾模式 · 已解锁 ${access.counts.unlockedItems} / ${access.counts.totalItems} 项</span>`;

  let bodyHtml = "";
  if (uiState.activeSubTab === "world") {
    bodyHtml = renderWorldTab(session, moduleData, access);
  } else if (uiState.activeSubTab === "npcs") {
    bodyHtml = renderNpcsTab(session, moduleData, access);
  } else if (uiState.activeSubTab === "locations") {
    bodyHtml = renderLocationsTab(session, moduleData, access);
  } else {
    bodyHtml = renderCluesAndGearTab(session, moduleData, access);
  }

  _container.innerHTML = `
    <div class="codex-page">
      <header class="codex-hero">
        <div class="codex-hero-top">
          <div class="codex-title-block">
            <div class="codex-title-row">
              <h2 class="codex-title">📖 图鉴档案</h2>
              <span class="codex-sim-label">${escapeHtml(simDisplayLabel)}</span>
              <span class="badge ${isClassic ? "badge-mode-classic" : "badge-mode-tower"}">
                ${isClassic ? "🎲 纯跑团" : "🗼 类跑团"}
              </span>
            </div>
            <div class="codex-meta-row">
              ${visionBadgeHtml}
              <span class="badge">📍 当前：${escapeHtml(session.currentLocation || "未知区域")}</span>
              <span class="badge">⏱️ 第 ${Number(session.turnCount) || 0} 回合</span>
              <span class="badge badge-player">👤 ${escapeHtml(session.player?.name || "探索者")}</span>
            </div>
          </div>

          <div class="codex-hero-actions">
            <button type="button" class="btn btn-primary" id="codex-return-play-btn">
              📜 返回模拟中
            </button>
          </div>
        </div>

        ${
          !access.isOmniscient
            ? `
              <div class="codex-progress-wrap" aria-label="图鉴解锁进度">
                <div class="codex-progress-track">
                  <div class="codex-progress-fill" style="width:${access.counts.progressPct}%;"></div>
                </div>
                <span class="codex-progress-text">
                  已探索 ${access.counts.progressPct}% (${access.counts.unlockedItems}/${access.counts.totalItems})
                </span>
              </div>
            `
            : ""
        }
        ${renderPersonalHooksSection(session)}
      </header>

      <nav class="codex-subtabs" role="tablist" aria-label="图鉴分类">
        <button type="button" class="codex-subtab ${uiState.activeSubTab === "world" ? "active" : ""}" data-subtab="world" role="tab" aria-selected="${uiState.activeSubTab === "world"}">
          🌍 世界观与规则
          <span class="codex-subtab-count">${access.isOmniscient ? access.counts.worldTotal : access.counts.worldUnlocked}/${access.counts.worldTotal}</span>
        </button>
        <button type="button" class="codex-subtab ${uiState.activeSubTab === "npcs" ? "active" : ""}" data-subtab="npcs" role="tab" aria-selected="${uiState.activeSubTab === "npcs"}">
          🎭 人物图鉴
          <span class="codex-subtab-count">${access.isOmniscient ? access.counts.npcCount : access.counts.npcMetCount}/${access.counts.npcCount}</span>
        </button>
        <button type="button" class="codex-subtab ${uiState.activeSubTab === "locations" ? "active" : ""}" data-subtab="locations" role="tab" aria-selected="${uiState.activeSubTab === "locations"}">
          🗺️ 地点与章节
          <span class="codex-subtab-count">${access.isOmniscient ? access.counts.locationsTotal : access.counts.locationsUnlocked}/${access.counts.locationsTotal}</span>
        </button>
        <button type="button" class="codex-subtab ${uiState.activeSubTab === "clues" ? "active" : ""}" data-subtab="clues" role="tab" aria-selected="${uiState.activeSubTab === "clues"}">
          🔍 线索与器物
          <span class="codex-subtab-count">${access.isOmniscient ? access.counts.cluesTotal : access.counts.cluesUnlocked}/${access.counts.cluesTotal}</span>
        </button>
      </nav>

      <section class="codex-content" aria-live="polite">
        ${bodyHtml}
      </section>
    </div>
  `;

  _container.querySelector("#codex-return-play-btn")?.addEventListener("click", () => {
    if (_appBus?.enterSimulation) {
      _appBus.enterSimulation(session.id, "live");
    } else {
      _appBus?.switchTab?.("play");
    }
  });

  _container.querySelectorAll(".codex-subtab[data-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.subtab;
      if (next && next !== uiState.activeSubTab) {
        hideItemTooltip();
        uiState.activeSubTab = next;
        renderCodexView();
      }
    });
  });

  // Hover / focus item tooltip in codex clues & gear tab
  _container.querySelectorAll("[data-codex-item-idx]").forEach((chip) => {
    const idx = Number(chip.dataset.codexItemIdx);
    const item = codexTooltipItems[idx];
    if (!item) return;
    chip.addEventListener("mouseenter", () => showItemTooltipForElement(chip, item));
    chip.addEventListener("focus", () => showItemTooltipForElement(chip, item));
    chip.addEventListener("mouseleave", hideItemTooltip);
    chip.addEventListener("blur", hideItemTooltip);
  });
}

export function initCodexView(containerEl, appBus) {
  _container = containerEl;
  _appBus = appBus;
  injectCodexStyles();
  injectCodexV15Styles();
  ensureCodexTooltipDismiss();
  renderCodexView();
}
