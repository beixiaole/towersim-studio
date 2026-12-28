// js/ui/playView.js
// 塔模拟 (TowerSim) v1.6 — Level-2 Active Simulation Workspace
// Single-Screen 100vh 2-Column Live Play + Embedded Codex + Console & Ledger
// Zero external dependencies.

import {
  getModules,
  getModuleById,
  getSessions,
  getSessionById,
  saveSession,
  getActiveSessionId,
  setActiveSessionId,
  getBindings,
  getProfiles,
  exportTowerSimPackage,
  createDefaultRuleConfig,
  stripAngleBrackets,
  normalizeInventoryItem,
  getInventoryItemName,
  getMemoryConfig,
  normalizePersonalHooks,
  snapshotGrownPlayerToCharacterCard
} from "../core/storage.js";
import {
  createSessionFromModule,
  runTrpgTurn,
  runLongTermSummaryNow,
  refreshActionOptions
} from "../core/trpgEngine.js";
import { triggerRandomSideEvent } from "../core/randomEvents.js";
import {
  captureTurnSnapshot,
  rollbackSessionToTurn,
  exportReplayHtml,
  triggerFileDownload
} from "../core/replayAndBranch.js";
import {
  getActiveBodyDebuffs,
  evaluateBodyPartState,
  computeBodyPenaltyForCheck,
  universalCheck,
  rollExpression,
  cocSkillCheck,
  BODY_PART_META,
  executeToolCall,
  createDefaultBodyParts,
  getActiveBodyAugments,
  computeBodyAugmentBonus,
  allocateGrowthPoint
} from "../core/diceAndTools.js";
import { initCodexView, renderCodexView } from "./codexView.js";

let containerEl = null;
let appBus = null;
let globalDismissBound = false;

// Level-2 sub-tab state: "live" | "codex" | "console"
let activeSubTab = "live";

// Ephemeral UI state preserved across re-renders
let isRunningTurn = false;
let isRunningLongTermSummary = false;
let isRefreshingOptions = false;
let isTriggeringRandomEvent = false;
let activeStageKey = null;
let completedStages = new Set();
let skippedStages = new Set();
let webSearchUsedThisTurn = false;
let longTermSummaryUsedThisTurn = false;
let stageDetailText = "待命 — 输入行动或点选下方行动选项后由五引擎管线推演";
let draftActionText = "";
let customDiceExpr = "2d6";
let selectedBodyPartKey = "torso";
let consoleAugmentPartKey = "torso";
let inventoryOpen = false;
let rollPopoverOpen = false;
let inventoryTooltipItems = [];

// v1.5 Inventory quick-action state (only 1 drawer expanded at a time)
let expandedInvIdx = null;
let showTargetNpcIdx = null;
// Shape: { source: "inv" | "aug", index?: number, partKey?: string, name: string, effect?: string }
let comboSourceItem = null;

// Active player-initiated dice roll attached to next turn submission
// Shape: { kind, label, attrKey, attrValue, roll, total, outcome, text, bodyPenalty, augmentBonus }
let pendingRoll = null;

const VALID_SUB_TABS = new Set(["live", "codex", "console"]);

const STAGE_ORDER = [
  { key: "archivist_pre", label: "⚙️ 意图/检定", cls: "stage-archivist" },
  { key: "web_search", label: "🌐 联网转译", cls: "stage-web-search" },
  { key: "director", label: "🎬 剧情推演", cls: "stage-director" },
  { key: "actor", label: "🎭 NPC 演出", cls: "stage-actor" },
  { key: "archivist_post", label: "⚙️ 本轮总结", cls: "stage-archivist" },
  { key: "long_term_summary", label: "🧠 长期记忆", cls: "stage-longterm" }
];

const BODY_PART_ORDER = ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"];

const DEFAULT_PART_LABELS = {
  head: "头部",
  torso: "躯干",
  leftArm: "左臂",
  rightArm: "右臂",
  leftLeg: "左腿",
  rightLeg: "右腿"
};

const STATUS_LABELS = {
  healthy: "完好",
  bruised: "轻伤",
  injured: "重伤",
  crippled: "濒毁"
};

const ARG_KEY_LABELS = {
  part: "部位",
  name: "名称",
  effect: "效果",
  bonus: "加值",
  amount: "数值",
  delta: "变化",
  reason: "原因",
  query: "检索词",
  purpose: "考据目的",
  resourceKey: "资源",
  key: "标识",
  label: "名称",
  max: "上限",
  value: "当前值",
  color: "色标",
  stat: "属性",
  skillName: "技能",
  skill: "技能",
  attr: "属性",
  attrName: "属性",
  difficulty: "难度",
  expr: "骰式",
  clueId: "线索ID",
  title: "标题",
  npcId: "角色",
  npc: "角色",
  location: "地点",
  item: "物品",
  fact: "事实",
  category: "分类",
  entryId: "词条ID"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanTitle(raw) {
  if (typeof stripAngleBrackets === "function") {
    return stripAngleBrackets(raw || "");
  }
  return String(raw || "").trim().replace(/^《+|》+$/g, "");
}

function formatSessionBadgeText(sess, mod) {
  const simNum = Number(sess?.simNumber) > 0 ? Number(sess.simNumber) : 1;
  const baseTitle = cleanTitle(mod?.title || sess?.moduleTitle || "未命名模组") || "未命名模组";
  return `《${baseTitle}》· 第 ${simNum} 次模拟`;
}

function formatSessionOptionLabel(sess, mod) {
  const visionIcon = sess?.visionMode === "omniscient" ? "👁️" : "☁️";
  const turnTag = `T${sess?.turnCount ?? 0}`;
  return `${visionIcon} ${formatSessionBadgeText(sess, mod)} (${turnTag})`;
}

function formatTimeShort(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "";
  }
}

function clampPercent(val, max) {
  const safeMax = Number(max) > 0 ? Number(max) : 1;
  const safeVal = Math.max(0, Number(val) || 0);
  return Math.min(100, Math.round((safeVal / safeMax) * 100));
}

function describeResourceQualitative(val, max) {
  const pct = clampPercent(val, max);
  if (pct >= 75) return { text: "充沛", cls: "qual-high" };
  if (pct >= 45) return { text: "平稳", cls: "qual-mid" };
  if (pct >= 20) return { text: "紧绷", cls: "qual-low" };
  return { text: "见底", cls: "qual-empty" };
}

function resolvePlayMode(moduleData) {
  if (moduleData?.playMode === "classic_trpg" || moduleData?.ruleConfig?.playMode === "classic_trpg") {
    return "classic_trpg";
  }
  if (moduleData?.playMode === "tower_sim" || moduleData?.ruleConfig?.playMode === "tower_sim") {
    return "tower_sim";
  }
  if (moduleData?.ruleSystem === "COC7" || moduleData?.ruleSystem === "DND5E") {
    return "classic_trpg";
  }
  return "tower_sim";
}

function resolveRuleConfig(moduleData) {
  const playMode = resolvePlayMode(moduleData);
  if (moduleData?.ruleConfig && Array.isArray(moduleData.ruleConfig.attributes)) {
    return moduleData.ruleConfig;
  }
  if (typeof createDefaultRuleConfig === "function") {
    return createDefaultRuleConfig(playMode);
  }
  return {
    playMode,
    ruleName: playMode === "classic_trpg" ? "经典检定规则" : "塔模拟·泛用叙事规则",
    resolutionStyle: playMode === "classic_trpg" ? "d100_skill" : "2d6_tiered",
    attributes: [],
    resources: [],
    adaptationNotes: ""
  };
}

function ensureBodyParts(player, moduleData) {
  const source =
    player?.bodyParts && typeof player.bodyParts === "object"
      ? player.bodyParts
      : moduleData?.playerTemplate?.bodyParts && typeof moduleData.playerTemplate.bodyParts === "object"
        ? moduleData.playerTemplate.bodyParts
        : typeof createDefaultBodyParts === "function"
          ? createDefaultBodyParts()
          : {
              head: { key: "head", label: "头部", hp: 10, maxHp: 10, status: "healthy", debuffs: [], augments: [] },
              torso: { key: "torso", label: "躯干", hp: 16, maxHp: 16, status: "healthy", debuffs: [], augments: [] },
              leftArm: { key: "leftArm", label: "左臂", hp: 10, maxHp: 10, status: "healthy", debuffs: [], augments: [] },
              rightArm: { key: "rightArm", label: "右臂", hp: 10, maxHp: 10, status: "healthy", debuffs: [], augments: [] },
              leftLeg: { key: "leftLeg", label: "左腿", hp: 12, maxHp: 12, status: "healthy", debuffs: [], augments: [] },
              rightLeg: { key: "rightLeg", label: "右腿", hp: 12, maxHp: 12, status: "healthy", debuffs: [], augments: [] }
            };

  const normalized = {};
  for (const key of BODY_PART_ORDER) {
    const raw = source[key] || {};
    const metaLabel = BODY_PART_META?.[key]?.label || DEFAULT_PART_LABELS[key] || key;
    const maxHp = Number(raw.maxHp) > 0 ? Number(raw.maxHp) : key === "torso" ? 16 : key.includes("Leg") ? 12 : 10;
    const hp = Number.isFinite(Number(raw.hp)) ? Math.max(0, Math.min(maxHp, Number(raw.hp))) : maxHp;
    const partObj = {
      key,
      label: raw.label || metaLabel,
      hp,
      maxHp,
      status: raw.status || "healthy",
      debuffs: Array.isArray(raw.debuffs) ? [...raw.debuffs] : [],
      augments: Array.isArray(raw.augments) ? raw.augments.map((a) => ({ ...a })) : []
    };
    const evaluated = typeof evaluateBodyPartState === "function" ? evaluateBodyPartState(partObj) : null;
    normalized[key] = {
      ...partObj,
      status: evaluated?.status || partObj.status || "healthy",
      statusLabel: evaluated?.statusLabel || STATUS_LABELS[evaluated?.status || partObj.status] || "完好",
      debuffs: Array.isArray(evaluated?.debuffs) ? evaluated.debuffs : partObj.debuffs,
      penalty: Number(evaluated?.penalty) || 0,
      augments: partObj.augments
    };
  }
  return normalized;
}

function resolveResources(player, ruleConfig) {
  const playerRes = player?.resources && typeof player.resources === "object" ? player.resources : null;
  const configRes = Array.isArray(ruleConfig?.resources) ? ruleConfig.resources : [];
  const items = [];
  const seen = new Set();

  for (const cfg of configRes) {
    if (!cfg || !cfg.key) continue;
    seen.add(cfg.key);
    const pr = playerRes?.[cfg.key];
    const max = Number(pr?.max ?? cfg.max) || 100;
    const value = Number.isFinite(Number(pr?.value))
      ? Number(pr.value)
      : Number.isFinite(Number(cfg.defaultValue))
        ? Number(cfg.defaultValue)
        : max;
    items.push({
      key: cfg.key,
      label: pr?.label || cfg.label || cfg.key,
      value: Math.max(0, value),
      max,
      color: pr?.color || cfg.color || "#38bdf8"
    });
  }

  if (playerRes) {
    for (const [k, pr] of Object.entries(playerRes)) {
      if (seen.has(k) || !pr || typeof pr !== "object") continue;
      seen.add(k);
      items.push({
        key: k,
        label: pr.label || k,
        value: Math.max(0, Number(pr.value) || 0),
        max: Number(pr.max) || 100,
        color: pr.color || "#957bf7"
      });
    }
  }

  if (items.length === 0) {
    if (player && (player.san !== undefined || player.maxSan !== undefined)) {
      items.push({
        key: "san",
        label: "理智 SAN",
        value: Number(player.san) || 0,
        max: Number(player.maxSan) || 99,
        color: "#957bf7"
      });
    }
    if (player && (player.mp !== undefined || player.maxMp !== undefined)) {
      items.push({
        key: "mp",
        label: "魔力 MP",
        value: Number(player.mp) || 0,
        max: Number(player.maxMp) || 12,
        color: "#3db8f5"
      });
    }
  }

  return items;
}

function getBodyDebuffSummary(bodyParts) {
  const list = typeof getActiveBodyDebuffs === "function" ? getActiveBodyDebuffs(bodyParts) || [] : [];
  let totalPenalty = 0;
  for (const item of list) {
    totalPenalty += Math.abs(Number(item?.penalty) || 0);
  }
  return { list, totalPenalty };
}

function getBodyAugmentsSummary(bodyParts) {
  const list =
    typeof getActiveBodyAugments === "function"
      ? getActiveBodyAugments(bodyParts) || []
      : BODY_PART_ORDER.flatMap((key) =>
          (bodyParts?.[key]?.augments || []).map((aug) => ({
            partKey: key,
            partLabel: bodyParts[key].label || DEFAULT_PART_LABELS[key] || key,
            ...aug
          }))
        );
  const totalBonus =
    typeof computeBodyAugmentBonus === "function"
      ? Number(computeBodyAugmentBonus(bodyParts)) || 0
      : list.reduce((sum, a) => sum + (Number(a.bonus) || 0), 0);
  return { list, totalBonus };
}

function resolveActiveContext() {
  const modules = getModules() || [];
  const allSessions = (getSessions() || []).filter((s) => Boolean(getModuleById(s.moduleId)));
  let session = null;
  const activeId = getActiveSessionId();
  if (activeId) {
    session = getSessionById(activeId);
    if (session && !getModuleById(session.moduleId)) {
      session = null;
    }
  }
  if (!session) {
    session = allSessions[0] || null;
  }
  const moduleData = session ? getModuleById(session.moduleId) : null;
  return { modules, sessions: allSessions, session, moduleData };
}

function resolveEngineBindingLabel(engineKey) {
  const bindings = getBindings() || {};
  const profiles = getProfiles() || [];
  const profileId = bindings[engineKey];
  if (!profileId) {
    if (engineKey === "longTermArchivist") {
      const archId = bindings.archivist;
      const archProf = archId ? profiles.find((p) => p.id === archId) : null;
      if (archProf) {
        return {
          bound: false,
          fallback: true,
          label: `回退至每轮总结 (${archProf.name || "Archivist"})`,
          model: archProf.model || "default"
        };
      }
      return {
        bound: false,
        fallback: true,
        label: "未单独绑定 · 回退至每轮总结",
        model: "离线整合"
      };
    }
    return { bound: false, fallback: false, label: "离线演示模式", model: "Mock Demo" };
  }
  const prof = profiles.find((p) => p.id === profileId);
  if (!prof) {
    return { bound: false, fallback: false, label: "离线演示模式", model: "配置已移除" };
  }
  return { bound: true, fallback: false, label: prof.name || "未命名接口", model: prof.model || "default" };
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
        desc: String(h.desc || "").trim(),
        triggerHint: String(h.triggerHint || "").trim()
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

function getPresentNpcs(session, moduleData) {
  const npcStates = session?.npcStates || {};
  return (Array.isArray(moduleData?.npcs) ? moduleData.npcs : []).filter((npc) => {
    if (session?.playingAsNpcId && npc.id === session.playingAsNpcId) return false;
    const st = npcStates[npc.id];
    if (st?.isPlayerControlled) return false;
    const alive = st ? st.alive !== false : true;
    const loc = st?.location || npc.initialLocation || "";
    return alive && loc === session?.currentLocation;
  });
}

function truncateShortEffect(effect) {
  const cleaned = String(effect || "").replace(/\s+/g, " ").trim();
  if (!cleaned || cleaned === "[object Object]" || cleaned.includes("暂无特殊量化效果")) {
    return "发挥其特性辅助行动";
  }
  return cleaned.length > 20 ? `${cleaned.slice(0, 20)}…` : cleaned;
}

function clampTrustPercent(rawVal) {
  const n = Number(rawVal);
  if (!Number.isFinite(n)) return 50;
  if (n < 0) {
    return Math.max(0, Math.min(100, Math.round((n + 100) / 2)));
  }
  return Math.max(0, Math.min(100, Math.round(n)));
}

function getAttitudeBadgeInfo(attitude) {
  const s = String(attitude || "观察中").trim();
  if (/信任|挚友|盟友|友善|亲近|爱慕|敬重/.test(s)) return { text: s, cls: "att-positive" };
  if (/敌对|仇恨|厌恶|杀意|威胁|反目/.test(s)) return { text: s, cls: "att-hostile" };
  if (/戒备|怀疑|警惕|冷淡|疏离/.test(s)) return { text: s, cls: "att-cautious" };
  return { text: s, cls: "att-neutral" };
}

function normalizeWorldlineEvents(memory) {
  const raw = Array.isArray(memory?.worldlineEvents) ? memory.worldlineEvents : [];
  return raw
    .filter((ev) => ev && typeof ev === "object" && String(ev.title || "").trim())
    .map((ev, idx) => ({
      id: String(ev.id || `wl_${idx}`),
      turn: Number.isFinite(Number(ev.turn)) ? Number(ev.turn) : 0,
      title: String(ev.title || "").trim(),
      impact: String(ev.impact || "").trim(),
      originalDivergence: String(ev.originalDivergence || "").trim(),
      irreversible: ev.irreversible !== false
    }))
    .sort((a, b) => b.turn - a.turn);
}

function aggregateRelationshipTimeline(session, moduleData) {
  const raw = Array.isArray(session?.memory?.relationshipTimeline)
    ? session.memory.relationshipTimeline
    : [];
  const npcList = Array.isArray(moduleData?.npcs) ? moduleData.npcs : [];
  const npcByName = new Map(npcList.map((n) => [String(n.name || "").trim(), n]));
  const npcStates = session?.npcStates || {};
  const map = new Map();

  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== "object") continue;
    const npcName = String(entry.npcName || "").trim();
    if (!npcName || npcName === "[object Object]") continue;
    const turn = Number.isFinite(Number(entry.turn)) ? Number(entry.turn) : 0;
    const trust = clampTrustPercent(entry.trust);
    const trustDelta = Number.isFinite(Number(entry.trustDelta)) ? Math.round(Number(entry.trustDelta)) : 0;
    const attitude = String(entry.attitude || "观察中").trim();
    const note = String(entry.note || "").trim();

    if (!map.has(npcName)) {
      map.set(npcName, {
        npcName,
        role: npcByName.get(npcName)?.role || "",
        entries: []
      });
    }
    map.get(npcName).entries.push({
      id: String(entry.id || `rel_${i}`),
      turn,
      attitude,
      trust,
      trustDelta,
      note
    });
  }

  const groups = [];
  for (const group of map.values()) {
    group.entries.sort((a, b) => a.turn - b.turn);
    const latest = group.entries[group.entries.length - 1];
    const modNpc = npcByName.get(group.npcName);
    const liveState = modNpc ? npcStates[modNpc.id] : null;
    const fallbackTrust = liveState && Number.isFinite(Number(liveState.affection))
      ? clampTrustPercent(Number(liveState.affection))
      : latest.trust;
    groups.push({
      npcName: group.npcName,
      role: group.role,
      currentAttitude: latest.attitude || "观察中",
      currentTrust: Number.isFinite(latest.trust) ? latest.trust : fallbackTrust,
      latestDelta: latest.trustDelta || 0,
      latestTurn: latest.turn,
      entries: [...group.entries].reverse()
    });
  }

  groups.sort((a, b) => b.latestTurn - a.latestTurn || b.currentTrust - a.currentTrust);
  return groups;
}

function classifyStyleBadge(styleText) {
  const s = String(styleText || "").trim();
  if (!s) return null;
  if (/激进|强攻|突袭|破局|硬刚/.test(s)) return { text: s.slice(0, 3), cls: "style-aggro" };
  if (/交涉|说服|安抚|共鸣|谈判/.test(s)) return { text: s.slice(0, 3), cls: "style-social" };
  if (/巧取|潜行|欺诈|伪装|偷窃|暗手/.test(s)) return { text: s.slice(0, 3), cls: "style-trick" };
  if (/防守|戒备|稳守|回避|保守/.test(s)) return { text: s.slice(0, 3), cls: "style-defend" };
  return { text: s.slice(0, 3), cls: "style-explore" };
}

function ensureItemTooltipStyles() {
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
  ensureItemTooltipStyles();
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
  const gap = 10;

  // Prefer displaying to the right of the sidebar item; fall back safely inside viewport
  let left = rect.right + gap;
  if (left + tipRect.width > window.innerWidth - margin) {
    left = rect.left - tipRect.width - gap;
  }
  if (left < margin) {
    left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - tipRect.width - margin));
  }

  let top = rect.top - 6;
  if (top + tipRect.height > window.innerHeight - margin) {
    top = window.innerHeight - tipRect.height - margin;
  }
  if (top < margin) top = margin;

  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function resolveCurrentOptions(session) {
  const raw = Array.isArray(session?.currentOptions) ? session.currentOptions : [];
  return raw
    .filter((o) => o && (o.label || o.action))
    .slice(0, 3)
    .map((o, idx) => ({
      id: Number(o.id) >= 1 && Number(o.id) <= 3 ? Number(o.id) : idx + 1,
      label: String(o.label || `行动选项 ${idx + 1}`).trim(),
      action: String(o.action || o.label || "").trim(),
      focus: String(o.focus || "").trim(),
      risk: String(o.risk || "").trim(),
      style: String(o.style || "").trim(),
      reward: String(o.reward || "").trim()
    }));
}

function isOptionSelectedInText(opt, text) {
  if (!opt || !text) return false;
  const tag = `【选项${opt.id}】`;
  return String(text).includes(tag);
}

function syncOptionChipsSelectedState() {
  if (!containerEl) return;
  const textarea = containerEl.querySelector("#play-action-input");
  const curText = textarea ? textarea.value : draftActionText;
  containerEl.querySelectorAll(".action-option-chip[data-option-id]").forEach((btn) => {
    const id = Number(btn.dataset.optionId);
    const selected = id >= 1 && id <= 3 && String(curText || "").includes(`【选项${id}】`);
    btn.classList.toggle("is-selected", selected);
    btn.setAttribute("aria-pressed", String(selected));
  });
}

function handleActionOptionClick(opt) {
  if (isRunningTurn || !opt) return;
  const textarea = containerEl?.querySelector("#play-action-input");
  const current = textarea ? textarea.value : draftActionText;
  const trimmed = String(current || "").trim();
  const tag = `【选项${opt.id}】`;
  const snippet = `${tag}${opt.action}`;

  let next;
  if (!trimmed) {
    next = snippet;
  } else if (trimmed.includes(tag)) {
    // Toggle off if clicked again and exact snippet is present
    const escapedSnippet = snippet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const removed = trimmed
      .replace(new RegExp(`(^|\\n|；并结合\\s*)${escapedSnippet}`, "g"), "")
      .replace(/\n{2,}/g, "\n")
      .replace(/^；并结合\s*/, "")
      .trim();
    next = removed;
  } else if (trimmed.includes("【选项")) {
    next = `${trimmed}\n${snippet}`;
  } else {
    next = `${trimmed}；并结合 ${snippet}`;
  }

  draftActionText = next;
  if (textarea) {
    textarea.value = next;
    textarea.focus();
    textarea.setSelectionRange(next.length, next.length);
  }
  syncOptionChipsSelectedState();
}

function describeStrictness(val) {
  const v = Number(val);
  if (v <= 25) return "叙事爽文";
  if (v <= 45) return "宽松演出";
  if (v <= 65) return "均衡推演";
  if (v <= 84) return "严谨判定";
  return "硬核数值";
}

function describeDeviation(val) {
  const v = Number(val);
  if (v <= 25) return "忠实原著";
  if (v <= 45) return "微调支线";
  if (v <= 65) return "动态演进";
  if (v <= 84) return "大幅改写";
  return "蝴蝶魔改";
}

function stripDebuffPenaltyNumbers(text) {
  return String(text || "")
    .replace(/[（(][^）)]*[-+]\d+[^）)]*[）)]/g, "")
    .replace(/\s*[-+]\d+\s*/g, "")
    .trim() || String(text || "");
}

function formatArgsCleanly(args) {
  let obj = args;
  if (typeof args === "string") {
    try {
      obj = JSON.parse(args);
    } catch {
      return `<div class="tool-kv-list"><div class="tool-kv-row"><span class="tool-kv-val">${escapeHtml(args)}</span></div></div>`;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return `<div class="tool-kv-list"><div class="tool-kv-row"><span class="tool-kv-val">${escapeHtml(String(obj ?? "无参数"))}</span></div></div>`;
  }

  const entries = Object.entries(obj).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (entries.length === 0) {
    return `<div class="muted-text" style="font-size:11px;">无附加参数</div>`;
  }

  return `
    <div class="tool-kv-list">
      ${entries
        .map(([k, v]) => {
          const label = ARG_KEY_LABELS[k] || k;
          const displayVal = typeof v === "object" ? JSON.stringify(v) : String(v);
          return `
            <div class="tool-kv-row">
              <span class="tool-kv-key">${escapeHtml(label)}</span>
              <span class="tool-kv-val">${escapeHtml(displayVal)}</span>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function injectPlayV14Styles() {
  ensureItemTooltipStyles();
  if (document.getElementById("towersim-play-v14-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-play-v14-styles";
  style.textContent = `
    /* ===== TowerSim v1.4 Action Options Strip (ultra-compact single row above composer) ===== */
    .action-options-strip {
      flex-shrink: 0;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
      padding: 5px 12px 4px;
      background: rgba(12, 15, 26, 0.94);
      border-top: 1px solid rgba(214, 181, 118, 0.16);
    }
    .action-option-chip {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
      height: 30px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid rgba(214, 181, 118, 0.22);
      background: linear-gradient(135deg, rgba(28, 33, 52, 0.92), rgba(20, 24, 38, 0.92));
      color: var(--text-primary, #eceef5);
      font-size: 11.6px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
      transition: border-color 0.15s ease, background 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
    }
    .action-option-chip:hover:not(:disabled) {
      border-color: rgba(245, 185, 99, 0.56);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.14), rgba(56, 217, 192, 0.08));
      transform: translateY(-1px);
    }
    .action-option-chip.is-selected {
      border-color: rgba(56, 217, 192, 0.72);
      background: linear-gradient(135deg, rgba(56, 217, 192, 0.2), rgba(245, 185, 99, 0.12));
      color: #ecfeff;
      box-shadow: 0 0 0 1px rgba(56, 217, 192, 0.24), 0 0 12px rgba(56, 217, 192, 0.16);
    }
    .action-option-chip:disabled {
      opacity: 0.52;
      cursor: not-allowed;
    }
    .action-option-num {
      width: 17px;
      height: 17px;
      border-radius: 5px;
      background: rgba(245, 185, 99, 0.18);
      border: 1px solid rgba(245, 185, 99, 0.42);
      color: #fde68a;
      font-family: var(--font-mono, monospace);
      font-size: 10.5px;
      font-weight: 800;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .action-option-chip.is-selected .action-option-num {
      background: rgba(56, 217, 192, 0.28);
      border-color: #38d9c0;
      color: #fff;
    }
    .action-option-label {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .action-option-risk {
      font-size: 9.8px;
      font-weight: 700;
      padding: 0 5px;
      border-radius: 4px;
      flex-shrink: 0;
      line-height: 1.5;
      white-space: nowrap;
    }
    .action-option-risk.risk-low {
      background: rgba(56, 217, 192, 0.14);
      color: #5eead4;
    }
    .action-option-risk.risk-mid {
      background: rgba(245, 185, 99, 0.16);
      color: #fde68a;
    }
    .action-option-risk.risk-high {
      background: rgba(244, 63, 94, 0.18);
      color: #fda4af;
    }

    /* Tighten composer slightly to guarantee 1440x900 single-screen fit with action strip */
    .sim-composer {
      padding: 7px 12px 8px;
      gap: 6px;
    }
    .sim-composer-row textarea {
      min-height: 42px;
      max-height: 82px;
      padding: 7px 11px;
    }

    /* 5-Engine Long-Term Archivist & Forge Badges */
    .pipeline-step.stage-longterm.active {
      border-color: rgba(167, 139, 250, 0.72);
      background: rgba(167, 139, 250, 0.18);
      color: #ede9fe;
    }
    .engine-mini-badge.bind-longterm {
      border-left: 3px solid #a78bfa;
    }
    .engine-mini-badge.bind-forge {
      border-left: 3px solid #60a5fa;
    }
    .badge.badge-longterm {
      background: rgba(167, 139, 250, 0.16);
      border: 1px solid rgba(167, 139, 250, 0.45);
      color: #ddd6fe;
    }

    /* Long-Term Memory Chronicle & Turn Summaries List */
    .longterm-meta-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 8px;
    }
    .longterm-meta-pills {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .longterm-chronicle-box {
      padding: 10px 12px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(167, 139, 250, 0.1), rgba(56, 217, 192, 0.05));
      border: 1px solid rgba(167, 139, 250, 0.34);
      font-size: 12.6px;
      line-height: 1.65;
      color: var(--text-primary, #eceef5);
      white-space: pre-wrap;
    }
    .turn-summaries-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
      max-height: 220px;
      overflow-y: auto;
      padding-right: 3px;
    }
    .turn-summary-item {
      padding: 8px 10px;
      border-radius: 9px;
      background: rgba(12, 15, 25, 0.78);
      border: 1px solid rgba(56, 217, 192, 0.18);
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
      line-height: 1.5;
    }
    .turn-summary-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .turn-summary-turn {
      font-family: var(--font-mono, monospace);
      font-size: 11px;
      font-weight: 700;
      color: var(--archivist, #38d9c0);
    }
    .turn-summary-events {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      margin-top: 2px;
    }
    .turn-summary-event-tag {
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(245, 185, 99, 0.12);
      border: 1px solid rgba(245, 185, 99, 0.28);
      color: #fde68a;
    }

    @media (max-width: 960px) {
      .action-options-strip {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

function injectPlayV15Styles() {
  if (document.getElementById("towersim-play-v15-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-play-v15-styles";
  style.textContent = `
    /* ===== TowerSim v1.5 Action Options Strip (3 chips + refresh btn, ~40px total height) ===== */
    .action-options-strip {
      grid-template-columns: repeat(3, minmax(0, 1fr)) auto !important;
      align-items: center;
      gap: 5px;
      padding: 5px 12px 4px;
    }
    .action-option-chip {
      gap: 4px;
      padding: 0 7px;
      height: 30px;
      overflow: hidden;
      white-space: nowrap;
    }
    .action-option-style {
      font-size: 9.6px;
      font-weight: 700;
      padding: 0 4px;
      border-radius: 4px;
      line-height: 1.5;
      flex-shrink: 0;
      white-space: nowrap;
      border: 1px solid transparent;
    }
    .action-option-style.style-aggro {
      background: rgba(244, 63, 94, 0.16);
      border-color: rgba(244, 63, 94, 0.34);
      color: #fda4af;
    }
    .action-option-style.style-social {
      background: rgba(232, 121, 168, 0.16);
      border-color: rgba(232, 121, 168, 0.36);
      color: #f9a8d4;
    }
    .action-option-style.style-trick {
      background: rgba(167, 139, 250, 0.16);
      border-color: rgba(167, 139, 250, 0.36);
      color: #ddd6fe;
    }
    .action-option-style.style-defend {
      background: rgba(56, 189, 248, 0.15);
      border-color: rgba(56, 189, 248, 0.34);
      color: #bae6fd;
    }
    .action-option-style.style-explore {
      background: rgba(56, 217, 192, 0.15);
      border-color: rgba(56, 217, 192, 0.34);
      color: #99f6e4;
    }
    .action-option-reward {
      font-size: 9.6px;
      font-weight: 700;
      padding: 0 4px;
      border-radius: 4px;
      line-height: 1.5;
      flex-shrink: 0;
      white-space: nowrap;
      background: rgba(245, 185, 99, 0.14);
      border: 1px solid rgba(245, 185, 99, 0.32);
      color: #fde68a;
    }
    .action-option-risk {
      font-size: 9.4px;
      padding: 0 4px;
    }
    .action-options-refresh-btn {
      height: 30px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid rgba(214, 181, 118, 0.34);
      background: linear-gradient(135deg, rgba(35, 42, 66, 0.94), rgba(22, 27, 44, 0.94));
      color: var(--text-gold, #f0cfa0);
      font-size: 11.2px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: border-color 0.15s ease, background 0.15s ease, color 0.15s ease;
    }
    .action-options-refresh-btn:hover:not(:disabled) {
      border-color: rgba(245, 185, 99, 0.65);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.2), rgba(56, 217, 192, 0.12));
      color: #fff8e7;
    }
    .action-options-refresh-btn:disabled {
      opacity: 0.56;
      cursor: not-allowed;
    }
    .action-options-refresh-btn.is-refreshing .refresh-spin-icon {
      display: inline-block;
      animation: towersimSpin 0.85s linear infinite;
    }
    @keyframes towersimSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    /* ===== Compact Personal Hook Badge in Left Char Header ===== */
    .sim-hook-pill {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 1px 6px;
      border-radius: 999px;
      border: 1px solid rgba(232, 121, 168, 0.42);
      background: rgba(232, 121, 168, 0.14);
      color: #fbcfe8;
      font-size: 9.8px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 0.14s ease, border-color 0.14s ease;
    }
    .sim-hook-pill:hover {
      background: rgba(232, 121, 168, 0.26);
      border-color: rgba(232, 121, 168, 0.68);
      color: #fff;
    }

    /* ===== TowerSim v1.5 Inventory Quick-Action Drawer & Combo Mode ===== */
    .sim-inv-body {
      max-height: 175px;
      padding: 5px 7px 7px;
      gap: 5px;
    }
    .inv-combo-banner {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 5px 7px;
      border-radius: 7px;
      border: 1px dashed rgba(245, 185, 99, 0.65);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.16), rgba(167, 139, 250, 0.12));
      color: #fef08a;
      font-size: 10.6px;
      line-height: 1.35;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .inv-combo-banner:hover {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.24), rgba(167, 139, 250, 0.2));
    }
    .inv-item-wrap {
      display: flex;
      flex-direction: column;
      border-radius: 7px;
      border: 1px solid rgba(108, 140, 255, 0.22);
      background: rgba(108, 140, 255, 0.06);
      overflow: hidden;
      transition: border-color 0.14s ease, background 0.14s ease, box-shadow 0.14s ease;
    }
    .inv-item-wrap.is-expanded {
      border-color: rgba(245, 185, 99, 0.48);
      background: rgba(24, 30, 48, 0.9);
    }
    .inv-item-wrap.is-combo-source {
      border-color: rgba(245, 185, 99, 0.85);
      background: rgba(245, 185, 99, 0.16);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.34);
    }
    .inv-item-wrap.is-combo-target {
      border-color: rgba(56, 217, 192, 0.52);
      border-style: dashed;
      background: rgba(56, 217, 192, 0.08);
    }
    .inv-item-row {
      display: flex;
      align-items: center;
      min-width: 0;
    }
    .inv-item-main-btn {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      padding: 4px 6px 4px 7px;
      background: transparent;
      border: none;
      color: #dbeafe;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      text-align: left;
    }
    .inv-item-main-btn:hover {
      background: rgba(255, 255, 255, 0.04);
      color: #fff;
    }
    .inv-item-caret {
      font-size: 9px;
      opacity: 0.7;
      flex-shrink: 0;
    }
    .inv-use-btn {
      padding: 4px 7px;
      border: none;
      border-left: 1px solid rgba(108, 140, 255, 0.18);
      background: rgba(108, 140, 255, 0.12);
      color: #bfdbfe;
      font-size: 10px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 0.14s ease, color 0.14s ease;
    }
    .inv-use-btn:hover {
      background: rgba(108, 140, 255, 0.3);
      color: #fff;
    }
    .inv-use-btn.is-combo-pick {
      background: rgba(56, 217, 192, 0.18);
      border-left-color: rgba(56, 217, 192, 0.32);
      color: #99f6e4;
    }
    .inv-use-btn.is-combo-pick:hover {
      background: rgba(56, 217, 192, 0.34);
      color: #ecfeff;
    }
    .inv-action-drawer {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 4px 6px 5px;
      border-top: 1px solid rgba(214, 181, 118, 0.16);
      background: rgba(11, 14, 24, 0.85);
    }
    .inv-action-btns {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 4px;
    }
    .inv-act-btn {
      padding: 3px 4px;
      border-radius: 5px;
      border: 1px solid rgba(214, 181, 118, 0.24);
      background: rgba(30, 36, 56, 0.92);
      color: #e2e8f0;
      font-size: 10px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
      transition: border-color 0.12s ease, background 0.12s ease, color 0.12s ease;
    }
    .inv-act-btn:hover {
      border-color: rgba(245, 185, 99, 0.56);
      background: rgba(245, 185, 99, 0.18);
      color: #fff6df;
    }
    .inv-act-btn.is-active {
      border-color: rgba(56, 217, 192, 0.6);
      background: rgba(56, 217, 192, 0.18);
      color: #99f6e4;
    }
    .inv-npc-target-row {
      display: flex;
      flex-wrap: wrap;
      gap: 3px;
      padding-top: 2px;
    }
    .inv-npc-target-btn {
      padding: 2px 6px;
      border-radius: 999px;
      border: 1px solid rgba(232, 121, 168, 0.38);
      background: rgba(232, 121, 168, 0.12);
      color: #fbcfe8;
      font-size: 9.8px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .inv-npc-target-btn:hover {
      background: rgba(232, 121, 168, 0.28);
      color: #fff;
    }
    .sim-inv-aug-chip.is-combo-target {
      cursor: pointer;
      border-style: dashed;
      border-color: rgba(56, 217, 192, 0.62);
      background: rgba(56, 217, 192, 0.14);
      color: #99f6e4;
    }
    .sim-inv-aug-chip.is-combo-target:hover {
      background: rgba(56, 217, 192, 0.26);
      color: #fff;
    }

    /* ===== TowerSim v1.5 Personal Hooks Card (in Console Ledger) ===== */
    .personal-hooks-section {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .personal-hook-card {
      padding: 9px 11px;
      border-radius: 10px;
      background: rgba(13, 16, 28, 0.8);
      border: 1px solid rgba(214, 181, 118, 0.2);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .personal-hook-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .personal-hook-title {
      font-size: 12.8px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
    }
    .hook-type-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      border: 1px solid transparent;
      white-space: nowrap;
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
      font-size: 12px;
      line-height: 1.5;
      color: var(--text-primary, #eceef5);
    }
    .personal-hook-trigger {
      font-size: 11px;
      color: var(--text-muted, #8c96b2);
    }

    /* ===== TowerSim v1.5 Tiered Long-Term Memory Cards ===== */
    .worldline-event-list {
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .worldline-event-card {
      position: relative;
      padding: 10px 12px 10px 14px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(167, 139, 250, 0.08), rgba(15, 18, 32, 0.9));
      border: 1px solid rgba(167, 139, 250, 0.28);
      border-left: 3px solid #a78bfa;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .worldline-event-card.is-irreversible {
      border-color: rgba(245, 185, 99, 0.34);
      border-left-color: #f5b963;
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.08), rgba(167, 139, 250, 0.06), rgba(15, 18, 32, 0.92));
    }
    .worldline-event-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }
    .worldline-event-title {
      font-size: 12.8px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .worldline-event-meta {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }
    .worldline-event-impact {
      font-size: 12px;
      line-height: 1.5;
      color: var(--text-primary, #eceef5);
    }
    .worldline-event-divergence {
      padding: 5px 8px;
      border-radius: 6px;
      background: rgba(56, 189, 248, 0.08);
      border: 1px solid rgba(56, 189, 248, 0.24);
      font-size: 11.4px;
      line-height: 1.45;
      color: #bae6fd;
    }

    .rel-graph-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 10px;
    }
    .rel-graph-card {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(13, 16, 28, 0.84);
      border: 1px solid rgba(232, 121, 168, 0.24);
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .rel-graph-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
    }
    .rel-npc-name {
      font-size: 13px;
      font-weight: 800;
      color: #fce7f3;
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }
    .rel-att-badge {
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      border: 1px solid transparent;
    }
    .rel-att-badge.att-positive {
      background: rgba(56, 217, 192, 0.16);
      border-color: rgba(56, 217, 192, 0.4);
      color: #99f6e4;
    }
    .rel-att-badge.att-neutral {
      background: rgba(148, 163, 184, 0.16);
      border-color: rgba(148, 163, 184, 0.34);
      color: #e2e8f0;
    }
    .rel-att-badge.att-cautious {
      background: rgba(245, 185, 99, 0.16);
      border-color: rgba(245, 185, 99, 0.38);
      color: #fde68a;
    }
    .rel-att-badge.att-hostile {
      background: rgba(244, 63, 94, 0.16);
      border-color: rgba(244, 63, 94, 0.4);
      color: #fda4af;
    }
    .rel-trust-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
    }
    .rel-trust-bar {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }
    .rel-trust-fill {
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, #e879a8, #f5b963 55%, #38d9c0);
      transition: width 0.25s ease;
    }
    .rel-trust-delta {
      font-family: var(--font-mono, monospace);
      font-size: 10.5px;
      font-weight: 700;
    }
    .rel-trust-delta.is-pos { color: #5eead4; }
    .rel-trust-delta.is-neg { color: #fda4af; }
    .rel-trust-delta.is-zero { color: var(--text-muted, #8c96b2); }
    .rel-timeline-list {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding-left: 9px;
      border-left: 1px dashed rgba(232, 121, 168, 0.34);
      max-height: 140px;
      overflow-y: auto;
    }
    .rel-timeline-item {
      display: flex;
      flex-direction: column;
      gap: 2px;
      font-size: 11.2px;
      line-height: 1.4;
      color: var(--text-secondary, #cbd5e1);
    }
    .rel-timeline-top {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
    }
    .rel-timeline-turn {
      font-family: var(--font-mono, monospace);
      font-size: 10px;
      font-weight: 700;
      color: #f9a8d4;
    }

    @media (max-width: 960px) {
      .action-options-strip {
        grid-template-columns: 1fr !important;
      }
      .rel-graph-grid {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

function injectPlayV13Styles() {
  if (document.getElementById("towersim-play-v13-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-play-v13-styles";
  style.textContent = `
    /* ===== TowerSim v1.3 Level-2 Simulation Workspace ===== */
    .sim-workspace {
      display: flex;
      flex-direction: column;
      height: calc(100vh - var(--header-height, 54px));
      min-height: 0;
      overflow: hidden;
      background: var(--bg-base, #0f111a);
    }

    /* Compact Single-Line Level-2 Sub-Header (~42px) */
    .sim-subbar {
      height: 44px;
      min-height: 44px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 0 14px;
      background: linear-gradient(180deg, rgba(20, 24, 38, 0.96), rgba(15, 18, 30, 0.96));
      border-bottom: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      z-index: 20;
    }

    .sim-subbar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      overflow: hidden;
    }

    .sim-back-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.44));
      background: rgba(245, 185, 99, 0.1);
      color: var(--text-gold, #f0cfa0);
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: all 0.15s ease;
    }

    .sim-back-btn:hover {
      background: rgba(245, 185, 99, 0.22);
      color: #fff6e0;
    }

    .sim-title-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(245, 185, 99, 0.12);
      border: 1px solid rgba(245, 185, 99, 0.36);
      color: var(--text-gold, #f0cfa0);
      font-size: 12.2px;
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 280px;
    }

    .sim-switcher-select {
      width: auto !important;
      max-width: 190px;
      padding: 3px 8px !important;
      font-size: 11.5px !important;
      line-height: 1.3 !important;
      border-radius: 999px !important;
      background: rgba(12, 15, 25, 0.9) !important;
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.2)) !important;
      color: var(--text-secondary, #a8b1ca) !important;
      flex-shrink: 0;
    }

    .sim-switcher-select:hover,
    .sim-switcher-select:focus {
      border-color: var(--border-gold, rgba(214, 181, 118, 0.44)) !important;
      color: var(--text-primary, #eceef5) !important;
    }

    .sim-meta-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11.3px;
      font-weight: 600;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .sim-meta-pill.vision-fog {
      background: rgba(139, 92, 246, 0.14);
      border: 1px solid rgba(167, 139, 250, 0.4);
      color: #ddd6fe;
    }

    .sim-meta-pill.vision-omniscient {
      background: rgba(245, 185, 99, 0.15);
      border: 1px solid rgba(245, 185, 99, 0.48);
      color: #fde68a;
    }

    .sim-meta-pill.loc-pill {
      background: rgba(56, 217, 192, 0.1);
      border: 1px solid rgba(56, 217, 192, 0.34);
      color: #99f6e4;
      max-width: 190px;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sim-subbar-tabs {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px;
      border-radius: 999px;
      background: rgba(11, 14, 24, 0.86);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      flex-shrink: 0;
    }

    .sim-subtab-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 12px;
      border-radius: 999px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary, #a8b1ca);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: all 0.15s ease;
    }

    .sim-subtab-btn:hover {
      color: var(--text-primary, #eceef5);
      background: rgba(255, 255, 255, 0.05);
    }

    .sim-subtab-btn.active {
      color: var(--text-gold, #f0cfa0);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.2), rgba(56, 217, 192, 0.08));
      border-color: var(--border-gold, rgba(214, 181, 118, 0.46));
      box-shadow: 0 0 12px rgba(245, 185, 99, 0.14);
    }

    /* ===== Sub-Tab 1: Ultra-Compact Single-Screen 2-Column Layout ===== */
    .sim-live-grid {
      flex: 1;
      min-height: 0;
      display: grid;
      grid-template-columns: 248px minmax(0, 1fr);
      gap: 10px;
      padding: 10px 12px;
      overflow: hidden;
    }

    /* Left Compact Column (Fits 100vh without outer scroll) */
    .sim-left-compact {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-height: 0;
      overflow: hidden;
      padding: 10px 11px;
      background: var(--bg-card, #181c2b);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      border-radius: 14px;
      box-shadow: var(--shadow-card, 0 6px 24px rgba(0, 0, 0, 0.32));
    }

    .sim-char-line {
      display: flex;
      align-items: center;
      gap: 8px;
      padding-bottom: 7px;
      border-bottom: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      flex-shrink: 0;
    }

    .sim-char-avatar {
      width: 30px;
      height: 30px;
      border-radius: 9px;
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.24), rgba(108, 140, 255, 0.22));
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.44));
      color: var(--text-gold, #f0cfa0);
      font-weight: 800;
      font-size: 13.5px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .sim-char-info {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      line-height: 1.25;
    }

    .sim-char-name-row {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }

    .sim-char-name {
      font-size: 13.5px;
      font-weight: 800;
      color: var(--text-primary, #eceef5);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sim-char-occ {
      font-size: 11px;
      color: var(--text-muted, #737d9a);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Pure SVG 6-Part Body Silhouette Box */
    .sim-body-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 5px;
      padding: 6px 8px 7px;
      border-radius: 10px;
      background: radial-gradient(ellipse 70% 60% at 50% 40%, rgba(56, 217, 192, 0.05), rgba(11, 14, 24, 0.78));
      border: 1px solid rgba(214, 181, 118, 0.14);
      flex-shrink: 0;
    }

    .sim-body-legend {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      color: var(--text-muted, #737d9a);
    }

    .sim-body-legend-dots {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .sim-body-legend-dot {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }

    .sim-body-legend-dot i {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      display: inline-block;
    }

    .sim-body-svg {
      width: 142px;
      height: 168px;
      display: block;
      user-select: none;
    }

    .sim-body-svg .bp-zone {
      cursor: pointer;
      transition: filter 0.16s ease, opacity 0.16s ease;
    }

    .sim-body-svg .bp-zone:hover {
      filter: brightness(1.18);
    }

    .sim-body-svg .bp-zone .bp-fill {
      stroke-width: 1.5;
      transition: fill 0.2s ease, stroke 0.2s ease;
    }

    .sim-body-svg .bp-zone.status-healthy .bp-fill {
      fill: rgba(56, 217, 192, 0.24);
      stroke: #38d9c0;
    }

    .sim-body-svg .bp-zone.status-bruised .bp-fill {
      fill: rgba(245, 185, 99, 0.3);
      stroke: #f5b963;
    }

    .sim-body-svg .bp-zone.status-injured .bp-fill {
      fill: rgba(251, 146, 60, 0.36);
      stroke: #fb923c;
    }

    .sim-body-svg .bp-zone.status-crippled .bp-fill {
      fill: rgba(244, 63, 94, 0.44);
      stroke: #f43f5e;
      animation: simPartPulse 1.4s ease-in-out infinite;
    }

    .sim-body-svg .bp-zone.selected .bp-fill {
      stroke-width: 2.5;
      filter: drop-shadow(0 0 6px rgba(245, 185, 99, 0.55));
    }

    .sim-body-svg .bp-hp-label {
      font-family: var(--font-mono, monospace);
      font-size: 9px;
      font-weight: 700;
      fill: #f1f5f9;
      text-anchor: middle;
      pointer-events: none;
    }

    @keyframes simPartPulse {
      0%, 100% { fill: rgba(244, 63, 94, 0.48); }
      50% { fill: rgba(244, 63, 94, 0.2); }
    }

    /* Compact 1-line Selected Part Tooltip Strip */
    .sim-part-tooltip {
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px 8px;
      border-radius: 8px;
      background: rgba(12, 15, 25, 0.88);
      border: 1px solid rgba(214, 181, 118, 0.16);
      font-size: 11px;
    }

    .sim-part-tooltip-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .sim-part-title {
      font-weight: 700;
      color: var(--text-primary, #eceef5);
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    .sim-part-status-tag {
      padding: 1px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
    }

    .sim-part-status-tag.status-healthy { background: rgba(56, 217, 192, 0.15); color: #5eead4; }
    .sim-part-status-tag.status-bruised { background: rgba(245, 185, 99, 0.18); color: #fde68a; }
    .sim-part-status-tag.status-injured { background: rgba(251, 146, 60, 0.2); color: #fdba74; }
    .sim-part-status-tag.status-crippled { background: rgba(244, 63, 94, 0.22); color: #fda4af; }

    .sim-part-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .sim-mini-chip {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 10px;
      line-height: 1.35;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .sim-mini-chip.chip-debuff {
      background: rgba(244, 63, 94, 0.14);
      border: 1px solid rgba(244, 63, 94, 0.32);
      color: #fda4af;
    }

    .sim-mini-chip.chip-aug {
      background: rgba(245, 185, 99, 0.14);
      border: 1px solid rgba(245, 185, 99, 0.34);
      color: #fde68a;
    }

    .sim-active-debuffs-strip {
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    /* Read-Only World Resource Bars */
    .sim-resources-box {
      display: flex;
      flex-direction: column;
      gap: 6px;
      flex-shrink: 0;
    }

    .sim-res-item {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .sim-res-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      font-weight: 600;
      line-height: 1.2;
    }

    .sim-res-qual {
      font-size: 10.5px;
      font-weight: 700;
      padding: 0 5px;
      border-radius: 4px;
    }

    .sim-res-qual.qual-high { color: #5eead4; }
    .sim-res-qual.qual-mid { color: #bae6fd; }
    .sim-res-qual.qual-low { color: #fde68a; }
    .sim-res-qual.qual-empty { color: #fda4af; }

    .sim-res-track {
      width: 100%;
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .sim-res-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.25s ease;
    }

    /* Collapsible Inventory Panel */
    .sim-left-compact .inventory-collapsible {
      border-radius: 9px;
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      background: rgba(12, 15, 25, 0.72);
      overflow: hidden;
      flex-shrink: 1;
      display: flex;
      flex-direction: column;
      min-height: 31px;
    }

    .sim-left-compact .inventory-toggle-bar {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 9px;
      background: transparent;
      border: none;
      color: var(--text-primary, #eceef5);
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      flex-shrink: 0;
    }

    .sim-left-compact .inventory-toggle-bar:hover {
      background: rgba(255, 255, 255, 0.04);
    }

    .sim-inv-body {
      padding: 0 8px 7px;
      overflow-y: auto;
      max-height: 112px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      border-top: 1px solid rgba(214, 181, 118, 0.1);
    }

    .sim-inv-item-btn {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 4px 7px;
      border-radius: 6px;
      border: 1px solid rgba(108, 140, 255, 0.22);
      background: rgba(108, 140, 255, 0.08);
      color: #dbeafe;
      font-size: 11px;
      cursor: pointer;
      text-align: left;
      transition: all 0.14s ease;
    }

    .sim-inv-item-btn:hover {
      background: rgba(108, 140, 255, 0.2);
      border-color: rgba(108, 140, 255, 0.5);
    }

    .sim-inv-aug-summary {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding-top: 3px;
    }

    /* Ultra-Compact Present NPCs Row */
    .sim-npcs-compact {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: auto;
      padding-top: 6px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      flex-shrink: 0;
    }

    .sim-npcs-label {
      font-size: 10.5px;
      font-weight: 700;
      color: var(--text-muted, #737d9a);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .sim-npc-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .sim-npc-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid var(--actor-border, rgba(232, 121, 168, 0.36));
      background: var(--actor-soft, rgba(232, 121, 168, 0.12));
      color: #fbcfe8;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.14s ease;
    }

    .sim-npc-pill:hover {
      background: rgba(232, 121, 168, 0.24);
      color: #fff;
    }

    /* ===== Main Column: Story Stream + Compact Pipeline + Composer ===== */
    .sim-main-col {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      background: var(--bg-card, #181c2b);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      border-radius: 14px;
      box-shadow: var(--shadow-card, 0 6px 24px rgba(0, 0, 0, 0.32));
    }

    /* Thin Pipeline Strip (auto-compacts when idle, expands when running) */
    .sim-pipeline-strip {
      flex-shrink: 0;
      padding: 5px 12px;
      background: rgba(12, 15, 25, 0.85);
      border-bottom: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      display: flex;
      flex-direction: column;
      gap: 4px;
      transition: padding 0.18s ease;
    }

    .sim-pipeline-strip.idle {
      padding: 4px 12px;
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .sim-pipeline-strip.idle .pipeline-steps {
      display: none;
    }

    .sim-pipeline-idle-meta {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      font-size: 11.5px;
      color: var(--text-secondary, #a8b1ca);
    }

    .sim-pipeline-strip:not(.idle) .sim-pipeline-idle-meta {
      display: none;
    }

    .sim-main-col .story-stream {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 14px 18px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    /* Compact Bottom Composer & Active Roll Popover */
    .sim-composer {
      position: relative;
      flex-shrink: 0;
      padding: 9px 12px 10px;
      background: rgba(13, 16, 27, 0.96);
      border-top: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .pending-roll-chip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 10px;
      border-radius: 8px;
      background: linear-gradient(135deg, rgba(56, 217, 192, 0.14), rgba(245, 185, 99, 0.12));
      border: 1px solid rgba(56, 217, 192, 0.45);
      color: #ccfbf1;
      font-size: 12px;
      font-weight: 600;
    }

    .pending-roll-clear {
      border: none;
      background: rgba(244, 63, 94, 0.18);
      color: #fda4af;
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 700;
      cursor: pointer;
      flex-shrink: 0;
    }

    .pending-roll-clear:hover {
      background: rgba(244, 63, 94, 0.34);
      color: #fff;
    }

    /* Floating Active Roll Popover (.roll-popover) */
    .roll-popover {
      position: absolute;
      left: 12px;
      right: 12px;
      bottom: calc(100% + 8px);
      max-width: 560px;
      max-height: min(62vh, 420px);
      overflow-y: auto;
      z-index: 60;
      padding: 12px 14px;
      border-radius: 13px;
      background: linear-gradient(180deg, #1b2034, #141828);
      border: 1px solid var(--border-strong, rgba(245, 185, 99, 0.65));
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(245, 185, 99, 0.16);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .roll-popover[hidden] {
      display: none !important;
    }

    .roll-popover-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 7px;
      border-bottom: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.18));
    }

    .roll-popover-title {
      font-size: 13px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }

    .roll-popover-mods {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11px;
    }

    .roll-popover-section-label {
      font-size: 11px;
      font-weight: 700;
      color: var(--text-muted, #737d9a);
      margin-bottom: 4px;
    }

    .roll-attr-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 6px;
    }

    .roll-check-btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 9px;
      border-radius: 8px;
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
      background: rgba(15, 19, 32, 0.88);
      color: var(--text-primary, #eceef5);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.14s ease;
    }

    .roll-check-btn:hover {
      border-color: var(--director, #f5b963);
      background: rgba(245, 185, 99, 0.14);
      transform: translateY(-1px);
    }

    .roll-check-val {
      font-family: var(--font-mono, monospace);
      font-size: 11.5px;
      color: var(--archivist, #38d9c0);
      font-weight: 700;
    }

    .roll-custom-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding-top: 6px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      flex-wrap: wrap;
    }

    .roll-custom-row input {
      width: 110px !important;
      padding: 4px 8px !important;
      font-family: var(--font-mono, monospace);
      font-size: 12px !important;
    }

    .sim-composer-row {
      display: flex;
      align-items: stretch;
      gap: 7px;
    }

    .sim-composer-row textarea {
      flex: 1;
      min-height: 46px;
      max-height: 92px;
      padding: 8px 11px;
      font-size: 13px;
      line-height: 1.45;
      resize: none;
    }

    .sim-composer-actions {
      display: flex;
      align-items: stretch;
      gap: 6px;
      flex-shrink: 0;
    }

    .sim-composer-btn {
      padding: 0 11px;
      font-size: 12.2px;
      font-weight: 700;
      border-radius: 8px;
      white-space: nowrap;
    }

    .sim-roll-btn.has-roll,
    .sim-roll-btn.is-open {
      background: rgba(56, 217, 192, 0.18);
      border-color: var(--archivist, #38d9c0);
      color: #a7f3d0;
    }

    /* ===== Sub-Tab 2 & 3 Scrollable Host ===== */
    .sim-subpage-scroll {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 16px 20px 36px;
    }

    /* ===== Sub-Tab 3: Console & Ledger 2-Column Page ===== */
    .console-grid {
      max-width: 1320px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
      gap: 16px;
      align-items: start;
    }

    .console-col {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
    }

    .console-tools-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    .console-aug-form {
      margin-top: 10px;
      padding-top: 10px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .console-aug-grid {
      display: grid;
      grid-template-columns: 110px minmax(0, 1fr) 74px;
      gap: 7px;
    }

    @media (max-width: 960px) {
      .sim-workspace {
        height: auto;
        min-height: calc(100vh - var(--header-height, 54px));
        overflow: visible;
      }
      .sim-live-grid {
        grid-template-columns: 1fr;
        overflow: visible;
      }
      .sim-left-compact {
        overflow: visible;
      }
      .sim-main-col {
        min-height: 520px;
        max-height: 76vh;
      }
      .console-grid {
        grid-template-columns: 1fr;
      }
      .roll-attr-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
  `;
  document.head.appendChild(style);
}

function renderWebSearchCard(log, compact = false) {
  const query = log?.query || "未知词条";
  const snippets = Array.isArray(log?.snippets)
    ? log.snippets
    : typeof log?.snippets === "string" && log.snippets
      ? [log.snippets]
      : [];
  const ruleConversion = log?.ruleConversion || log?.ruleMapping || log?.result || "";
  const turnTag = typeof log?.turn === "number" ? `T${log.turn}` : "";
  const timeTag = formatTimeShort(log?.timestamp || log?.fetchedAt);

  const snippetsHtml =
    snippets.length > 0
      ? `
        <div class="web-search-snippets">
          ${snippets
            .slice(0, compact ? 2 : 3)
            .map((sn) => {
              const text =
                typeof sn === "string"
                  ? sn
                  : sn?.title
                    ? `${sn.title}：${sn.snippet || ""}`
                    : JSON.stringify(sn);
              return `<div class="web-search-snippet-item">• ${escapeHtml(text)}</div>`;
            })
            .join("")}
        </div>
      `
      : "";

  return `
    <div class="web-search-card">
      <div class="web-search-card-top">
        <span class="web-search-query">🌐 ${escapeHtml(query)}</span>
        <span class="badge badge-web">${escapeHtml([turnTag, timeTag].filter(Boolean).join(" · ") || "联网转译")}</span>
      </div>
      ${snippetsHtml}
      ${
        ruleConversion
          ? `<div class="web-search-mapping"><strong>⚖️ 规则转译：</strong>${escapeHtml(ruleConversion)}</div>`
          : ""
      }
    </div>
  `;
}

function extractArchivistExpGain(entry) {
  if (Number(entry?.expGained) > 0) return Math.round(Number(entry.expGained));
  if (Array.isArray(entry?.toolCalls)) {
    let sum = 0;
    for (const tc of entry.toolCalls) {
      if (tc?.tool === "gain_exp") {
        const val = Number(tc.args?.amount ?? tc.args?.delta ?? 0);
        if (val > 0) sum += val;
      }
    }
    if (sum > 0) return Math.round(sum);
  }
  const m = String(entry?.content || "").match(/(?:EXP|经验)\s*\+\s*(\d+)/i);
  if (m) return Number(m[1]);
  return 0;
}

function summarizeSingleLine(text, maxLen = 58) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "已记录本轮状态与工具结算";
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

function ensureGrowthState(session) {
  const g = session?.growth && typeof session.growth === "object" ? session.growth : {};
  const level = Math.max(1, Math.round(Number(g.level) || 1));
  const nextLevelExp = Math.max(10, Math.round(Number(g.nextLevelExp) || 100));
  const exp = Math.max(0, Math.round(Number(g.exp) || 0));
  const totalExp = Math.max(exp, Math.round(Number(g.totalExp) || exp));
  const skillPoints = Math.max(0, Math.round(Number(g.skillPoints) || 0));
  const milestones = Array.isArray(g.milestones) ? g.milestones : [];
  return { level, exp, nextLevelExp, totalExp, skillPoints, milestones };
}

function renderStoryEntry(entry) {
  const role = entry.role || "system";
  const turnLabel = typeof entry.turn === "number" ? `第 ${entry.turn} 回合` : "";
  const timeLabel = formatTimeShort(entry.timestamp);
  const metaRight = [turnLabel, timeLabel].filter(Boolean).join(" · ");

  let roleBadge = `<span class="badge badge-gold">📜 系统旁白</span>`;
  if (role === "director") {
    roleBadge = `<span class="badge badge-director">🎬 剧情推进引擎</span>`;
  } else if (role === "actor") {
    roleBadge = `<span class="badge badge-actor">🎭 角色扮演引擎</span>`;
    if (entry.speaker) {
      roleBadge += `<span class="actor-speaker-chip">${escapeHtml(entry.speaker)}</span>`;
    }
  } else if (role === "archivist") {
    roleBadge = `<span class="badge badge-archivist">⚙️ 总结与工具中枢</span>`;
  } else if (role === "player") {
    roleBadge = `<span class="badge badge-player">🗼 玩家行动</span>`;
  }

  let toolCallsHtml = "";
  const toolCount = Array.isArray(entry.toolCalls) ? entry.toolCalls.length : 0;
  if (toolCount > 0) {
    const items = entry.toolCalls
      .map((tc) => {
        const isWeb = tc.tool === "web_search";
        const resultStr = String(tc.result ?? "");
        const kvHtml = formatArgsCleanly(tc.args);

        if (isWeb) {
          const query = tc.args?.query || "设定检索";
          const snippets = Array.isArray(tc.snippets)
            ? tc.snippets
            : Array.isArray(tc.detail?.snippets)
              ? tc.detail.snippets
              : [];
          return `
            <details class="tool-call-details is-web-search" open>
              <summary>
                <span class="tool-call-summary-left">
                  <span>🌐</span>
                  <span class="tool-name-pill web-pill">联网搜索与规则转译</span>
                  <span class="tool-result-preview">「${escapeHtml(query)}」</span>
                </span>
                <span class="muted-text" style="font-size:11px;flex-shrink:0;">收起/展开 ▾</span>
              </summary>
              <div class="tool-call-body">
                ${kvHtml}
                ${
                  snippets.length > 0
                    ? `<div class="web-search-snippets" style="margin-top:6px;">
                        ${snippets
                          .slice(0, 3)
                          .map((s) => `<div class="web-search-snippet-item">• ${escapeHtml(typeof s === "string" ? s : s?.snippet || s?.title || "")}</div>`)
                          .join("")}
                      </div>`
                    : ""
                }
                <div class="web-search-mapping" style="margin-top:5px;">
                  <strong>⚖️ 转译落地：</strong>${escapeHtml(resultStr || "已检索并同步至当前规则上下文")}
                </div>
              </div>
            </details>
          `;
        }

        return `
          <details class="tool-call-details">
            <summary>
              <span class="tool-call-summary-left">
                <span>🔧</span>
                <span class="tool-name-pill">${escapeHtml(tc.tool || "tool")}</span>
                <span class="tool-result-preview">${escapeHtml(resultStr)}</span>
              </span>
              <span class="muted-text" style="font-size:11px;flex-shrink:0;">详情 ▾</span>
            </summary>
            <div class="tool-call-body">
              <div class="muted-text" style="font-size:10.5px;">调用参数：</div>
              ${kvHtml}
              <div class="muted-text" style="font-size:10.5px;margin-top:4px;">执行结果：</div>
              <div style="color:#8bf2d3;margin-top:2px;overflow-wrap:anywhere;">${escapeHtml(resultStr)}</div>
            </div>
          </details>
        `;
      })
      .join("");
    toolCallsHtml = `<div class="tool-calls-wrap">${items}</div>`;
  }

  let explicitWebHtml = "";
  if (entry.webSearch && typeof entry.webSearch === "object") {
    explicitWebHtml = renderWebSearchCard(entry.webSearch, false);
  }

  // v1.6: Collapsible compact single-line settlement bar for Archivist entries
  if (role === "archivist") {
    const turnHeading = typeof entry.turn === "number" ? `第${entry.turn}轮结算` : "结算记录";
    const previewText = summarizeSingleLine(entry.content, 64);
    const expGain = extractArchivistExpGain(entry);
    return `
      <details class="story-entry role-archivist archivist-collapsible">
        <summary class="archivist-collapsible-summary">
          <span class="archivist-sum-left">
            <span class="archivist-sum-title">⚙️ ${escapeHtml(turnHeading)}</span>
            <span class="archivist-sum-preview" title="${escapeHtml(entry.content || "")}">${escapeHtml(previewText)}</span>
          </span>
          <span class="archivist-sum-right">
            ${toolCount > 0 ? `<span class="archivist-chip chip-tools">🔧 ${toolCount}</span>` : ""}
            ${expGain > 0 ? `<span class="archivist-chip chip-exp">EXP +${expGain}</span>` : ""}
            ${entry.webSearch ? `<span class="archivist-chip chip-web">🌐</span>` : ""}
            ${timeLabel ? `<span class="archivist-sum-time">${escapeHtml(timeLabel)}</span>` : ""}
            <span class="archivist-toggle-label">展开</span>
            <span class="archivist-caret" aria-hidden="true">▾</span>
          </span>
        </summary>
        <div class="archivist-collapsible-body">
          <div class="entry-content">${escapeHtml(entry.content || "")}</div>
          ${toolCallsHtml}
          ${explicitWebHtml}
        </div>
      </details>
    `;
  }

  return `
    <article class="story-entry role-${escapeHtml(role)}">
      <div class="entry-meta">
        <div class="entry-role-wrap">${roleBadge}</div>
        <span class="entry-turn-time">${escapeHtml(metaRight)}</span>
      </div>
      <div class="entry-content">${escapeHtml(entry.content || "")}</div>
      ${toolCallsHtml}
      ${explicitWebHtml}
    </article>
  `;
}

function renderPipelineInner(chapterTitle, chapterObjective) {
  const stepsHtml = STAGE_ORDER.map((st, idx) => {
    const isActive = isRunningTurn && activeStageKey === st.key;
    const isDone = completedStages.has(st.key);
    const isSkipped = skippedStages.has(st.key) && !isActive && !isDone;
    const stateCls = isActive ? "active" : isDone ? "done" : isSkipped ? "skipped" : "";
    const prefix = isDone && !isActive ? "✓ " : "";
    const arrow = idx < STAGE_ORDER.length - 1 ? `<span class="pipeline-arrow">→</span>` : "";
    return `<div class="pipeline-step ${st.cls} ${stateCls}" data-stage="${st.key}">${prefix}${st.label}</div>${arrow}`;
  }).join("");

  return `
    <div class="sim-pipeline-idle-meta">
      <span style="color:var(--text-gold);font-weight:700;white-space:nowrap;">🗼 ${escapeHtml(chapterTitle || "序幕")}</span>
      ${
        chapterObjective
          ? `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(chapterObjective)}">· ${escapeHtml(chapterObjective)}</span>`
          : ""
      }
    </div>
    <div class="pipeline-steps">${stepsHtml}</div>
    <div class="pipeline-detail" id="play-pipeline-detail" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(stageDetailText)}</div>
  `;
}

function updatePipelineDomLive(chapterTitle, chapterObjective) {
  if (!containerEl) return;
  const bar = containerEl.querySelector("#play-pipeline-bar");
  if (!bar) return;
  bar.classList.toggle("idle", !isRunningTurn);
  bar.innerHTML = renderPipelineInner(chapterTitle, chapterObjective);
}

function scrollStreamToBottom() {
  if (!containerEl) return;
  const stream = containerEl.querySelector("#play-story-stream");
  if (stream) {
    stream.scrollTop = stream.scrollHeight;
  }
}

/* ===== Pure SVG 6-Part Body Silhouette (NO 6-row text bars, Fog-safe!) ===== */
function renderPureBodySilhouetteSvg(bodyParts, isFog) {
  const partAttr = (key) => {
    const p = bodyParts[key];
    const sel = selectedBodyPartKey === key ? "selected" : "";
    const augNote = p.augments?.length ? ` · 改装${p.augments.length}` : "";
    const ariaText = isFog
      ? `${p.label} ${p.statusLabel}${augNote}`
      : `${p.label} ${p.hp}/${p.maxHp} ${p.statusLabel}${augNote}`;
    return `class="bp-zone status-${escapeHtml(p.status)} ${sel}" data-body-part="${key}" role="button" tabindex="0" aria-label="${escapeHtml(ariaText)}"`;
  };

  const titleText = (p) =>
    isFog
      ? `${p.label}：${p.statusLabel}`
      : `${p.label}：${p.hp}/${p.maxHp}（${p.statusLabel}）`;

  const pH = bodyParts.head;
  const pT = bodyParts.torso;
  const pLA = bodyParts.leftArm;
  const pRA = bodyParts.rightArm;
  const pLL = bodyParts.leftLeg;
  const pRL = bodyParts.rightLeg;

  return `
    <svg class="sim-body-svg" viewBox="0 0 180 214" fill="none" xmlns="http://www.w3.org/2000/svg">
      <line x1="90" y1="12" x2="90" y2="202" stroke="rgba(168,177,202,0.12)" stroke-dasharray="3 3" stroke-width="1" />

      <!-- Head -->
      <g ${partAttr("head")}>
        <title>${escapeHtml(titleText(pH))}</title>
        <path class="bp-fill" d="M90 10 C102 10 109 19 109 30 C109 40 103 47 97 49 L97 54 L83 54 L83 49 C77 47 71 40 71 30 C71 19 78 10 90 10 Z" />
        ${!isFog ? `<text class="bp-hp-label" x="90" y="31">${pH.hp}/${pH.maxHp}</text>` : ""}
        ${pH.augments?.length ? `<circle cx="105" cy="17" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <!-- Torso -->
      <g ${partAttr("torso")}>
        <title>${escapeHtml(titleText(pT))}</title>
        <path class="bp-fill" d="M68 57 L112 57 C118 57 121 63 119 71 L114 114 C113 121 108 125 101 125 L79 125 C72 125 67 121 66 114 L61 71 C59 63 62 57 68 57 Z" />
        <line x1="74" y1="81" x2="106" y2="81" stroke="rgba(255,255,255,0.13)" stroke-width="1" />
        ${!isFog ? `<text class="bp-hp-label" x="90" y="95">${pT.hp}/${pT.maxHp}</text>` : ""}
        ${pT.augments?.length ? `<circle cx="111" cy="66" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <!-- Right Arm -->
      <g ${partAttr("rightArm")}>
        <title>${escapeHtml(titleText(pRA))}</title>
        <path class="bp-fill" d="M57 60 C51 61 46 66 44 74 L33 117 C31 123 35 129 41 130 C46 131 51 127 52 121 L60 80 C61 73 61 65 57 60 Z" />
        ${!isFog ? `<text class="bp-hp-label" x="45" y="98">${pRA.hp}</text>` : ""}
        ${pRA.augments?.length ? `<circle cx="48" cy="70" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <!-- Left Arm -->
      <g ${partAttr("leftArm")}>
        <title>${escapeHtml(titleText(pLA))}</title>
        <path class="bp-fill" d="M123 60 C129 61 134 66 136 74 L147 117 C149 123 145 129 139 130 C134 131 129 127 128 121 L120 80 C119 73 119 65 123 60 Z" />
        ${!isFog ? `<text class="bp-hp-label" x="135" y="98">${pLA.hp}</text>` : ""}
        ${pLA.augments?.length ? `<circle cx="132" cy="70" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <!-- Right Leg -->
      <g ${partAttr("rightLeg")}>
        <title>${escapeHtml(titleText(pRL))}</title>
        <path class="bp-fill" d="M68 129 L86 129 L84 196 C84 202 79 206 73 206 C67 206 63 202 63 195 L64 140 C64 134 65 131 68 129 Z" />
        ${!isFog ? `<text class="bp-hp-label" x="74" y="167">${pRL.hp}</text>` : ""}
        ${pRL.augments?.length ? `<circle cx="71" cy="142" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <!-- Left Leg -->
      <g ${partAttr("leftLeg")}>
        <title>${escapeHtml(titleText(pLL))}</title>
        <path class="bp-fill" d="M94 129 L112 129 C115 131 116 134 116 140 L117 195 C117 202 113 206 107 206 C101 206 96 202 96 196 L94 129 Z" />
        ${!isFog ? `<text class="bp-hp-label" x="106" y="167">${pLL.hp}</text>` : ""}
        ${pLL.augments?.length ? `<circle cx="109" cy="142" r="4" fill="#f5b963" stroke="#11131d" stroke-width="1.2" />` : ""}
      </g>

      <circle cx="62" cy="64" r="2" fill="rgba(240,207,160,0.4)" />
      <circle cx="118" cy="64" r="2" fill="rgba(240,207,160,0.4)" />
      <circle cx="75" cy="130" r="2" fill="rgba(240,207,160,0.4)" />
      <circle cx="105" cy="130" r="2" fill="rgba(240,207,160,0.4)" />
    </svg>
  `;
}

/* ===== Compact Left Column (248px, fits 100vh, ZERO attribute/skill numbers!) ===== */
function renderCompactLeftColumn(session, moduleData) {
  const player = session.player || moduleData.playerTemplate || {};
  const isFog = session.visionMode !== "omniscient";
  const ruleConfig = resolveRuleConfig(moduleData);
  const bodyParts = ensureBodyParts(player, moduleData);
  const { list: activeDebuffs } = getBodyDebuffSummary(bodyParts);
  const { list: allAugments } = getBodyAugmentsSummary(bodyParts);
  const resources = resolveResources(player, ruleConfig);

  const selectedPart = bodyParts[selectedBodyPartKey] || bodyParts.torso;
  const selectedPartAugs = allAugments.filter((a) => a.partKey === selectedPart.key);
  const selectedPartDebuffs = Array.isArray(selectedPart.debuffs) ? selectedPart.debuffs : [];

  const avatarInitial = (player.name || "塔").trim().slice(0, 1);

  // Selected part 1-line tooltip strip (HP numbers ONLY in omniscient mode!)
  const selectedPartChipsHtml = [
    ...selectedPartDebuffs.map((d) => {
      const display = isFog ? stripDebuffPenaltyNumbers(d) : d;
      return `<span class="sim-mini-chip chip-debuff" title="${escapeHtml(display)}">⚠️ ${escapeHtml(display)}</span>`;
    }),
    ...selectedPartAugs.map((a) => {
      const bonusStr = !isFog && Number(a.bonus) ? ` ${a.bonus > 0 ? `+${a.bonus}` : a.bonus}` : "";
      return `<span class="sim-mini-chip chip-aug" title="${escapeHtml(a.effect || a.name)}">🛡️ ${escapeHtml(a.name)}${bonusStr}</span>`;
    })
  ].join("");

  // Active debuffs across other parts
  const otherDebuffs = activeDebuffs.filter((d) => d.partKey !== selectedPart.key);
  const otherDebuffsHtml =
    otherDebuffs.length > 0
      ? `
        <div class="sim-active-debuffs-strip">
          ${otherDebuffs
            .slice(0, 3)
            .map((d) => {
              const label = `${d.partLabel}·${d.statusLabel}`;
              return `<span class="sim-mini-chip chip-debuff" title="${escapeHtml(isFog ? stripDebuffPenaltyNumbers(d.debuff) : d.debuff)}">🩹 ${escapeHtml(label)}</span>`;
            })
            .join("")}
        </div>
      `
      : "";

  // Read-only World Resource Bars (NO "+ 添加条条" button/form!)
  const resourcesHtml =
    resources.length > 0
      ? `
        <div class="sim-resources-box">
          ${resources
            .slice(0, 4)
            .map((r) => {
              const pct = clampPercent(r.value, r.max);
              const qual = describeResourceQualitative(r.value, r.max);
              const rightLabel = isFog
                ? `<span class="sim-res-qual ${qual.cls}">${qual.text}</span>`
                : `<span class="mono" style="color:${escapeHtml(r.color)};font-size:10.5px;">${escapeHtml(r.value)} / ${escapeHtml(r.max)}</span>`;
              return `
                <div class="sim-res-item" title="${escapeHtml(r.label)}">
                  <div class="sim-res-head">
                    <span style="color:${escapeHtml(r.color)};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">⚡ ${escapeHtml(r.label)}</span>
                    ${rightLabel}
                  </div>
                  <div class="sim-res-track">
                    <div class="sim-res-fill" style="width:${pct}%;background:${escapeHtml(r.color)};"></div>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  // Present NPCs (needed for inventory Show action and compact NPC pills)
  const presentNpcs = getPresentNpcs(session, moduleData);
  const hooks = normalizeHooksSafe(player.personalHooks);
  const hookSummaryTitle = hooks.length > 0
    ? `专属开局钩子（${hooks.length}条）\n` + hooks.map((h) => `[${h.type}] ${h.title}`).join("\n") + "\n点击前往「⚙️ 中枢与账本」查看详情"
    : "";

  // Collapsible Inventory Panel (Collapsed by default) — structured items with hover tooltip + quick actions
  const rawInventory = Array.isArray(player.inventory) ? player.inventory : [];
  inventoryTooltipItems = rawInventory.map((item) => normalizeItemSafe(item)).filter(Boolean);
  if (expandedInvIdx !== null && expandedInvIdx >= inventoryTooltipItems.length) {
    expandedInvIdx = null;
    showTargetNpcIdx = null;
  }
  if (comboSourceItem?.source === "inv" && comboSourceItem.index >= inventoryTooltipItems.length) {
    comboSourceItem = null;
  }
  const inComboMode = Boolean(comboSourceItem);

  const comboBannerHtml = inComboMode
    ? `
      <button type="button" class="inv-combo-banner" id="inv-combo-cancel-btn" title="点击取消组合选择">
        <span>⚗️ 已选「${escapeHtml(comboSourceItem.name)}」，请点选另一件物品或部位装备进行组合，点此取消</span>
      </button>
    `
    : "";

  const inventoryHtml = `
    <div class="inventory-collapsible ${inventoryOpen ? "is-open" : ""}">
      <button type="button" class="inventory-toggle-bar" id="play-inventory-toggle" aria-expanded="${String(inventoryOpen)}">
        <span>🎒 背包 (${inventoryTooltipItems.length} 件)${allAugments.length > 0 ? ` · ⚙️${allAugments.length}` : ""}${inComboMode ? " · ⚗️" : ""}</span>
        <span aria-hidden="true">${inventoryOpen ? "▴" : "▾"}</span>
      </button>
      ${
        inventoryOpen
          ? `
            <div class="sim-inv-body">
              ${comboBannerHtml}
              ${
                inventoryTooltipItems.length > 0
                  ? inventoryTooltipItems
                      .map((item, idx) => {
                        const name = getItemNameSafe(item);
                        const isSource = inComboMode && comboSourceItem.source === "inv" && comboSourceItem.index === idx;
                        const isTarget = inComboMode && !isSource;
                        const isExpanded = !inComboMode && expandedInvIdx === idx;
                        const showNpcTargets = isExpanded && showTargetNpcIdx === idx && presentNpcs.length > 1;
                        return `
                        <div class="inv-item-wrap ${isExpanded ? "is-expanded" : ""} ${isSource ? "is-combo-source" : ""} ${isTarget ? "is-combo-target" : ""}">
                          <div class="inv-item-row">
                            <button
                              type="button"
                              class="inv-item-main-btn"
                              data-inv-idx="${idx}"
                              data-inv-toggle-drawer="${idx}"
                              aria-expanded="${String(isExpanded)}"
                            >
                              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">• ${escapeHtml(name)}</span>
                              <span class="inv-item-caret" aria-hidden="true">${isSource ? "源" : isTarget ? "选" : isExpanded ? "▴" : "▾"}</span>
                            </button>
                            ${
                              isTarget
                                ? `<button type="button" class="inv-use-btn is-combo-pick" data-combo-target-inv="${idx}">组合</button>`
                                : isSource
                                  ? `<button type="button" class="inv-use-btn" data-combo-cancel="1">取消</button>`
                                  : `<button type="button" class="inv-use-btn" data-use-item="${escapeHtml(name)}">使用</button>`
                            }
                          </div>
                          ${
                            isExpanded
                              ? `
                                <div class="inv-action-drawer" data-inv-drawer="${idx}">
                                  <div class="inv-action-btns">
                                    <button type="button" class="inv-act-btn ${showNpcTargets ? "is-active" : ""}" data-inv-act="show" data-inv-act-idx="${idx}" title="向在场人物出示此物品">👁️ 出示</button>
                                    <button type="button" class="inv-act-btn" data-inv-act="bind" data-inv-act-idx="${idx}" title="保留现有输入并追加结合此物品">🔗 结合</button>
                                    <button type="button" class="inv-act-btn" data-inv-act="combo" data-inv-act-idx="${idx}" title="选择另一件物品或部位装备组合/强化">⚗️ 组合</button>
                                  </div>
                                  ${
                                    showNpcTargets
                                      ? `
                                        <div class="inv-npc-target-row">
                                          ${presentNpcs
                                            .map(
                                              (npc) => `<button type="button" class="inv-npc-target-btn" data-show-item-idx="${idx}" data-show-npc="${escapeHtml(npc.name)}">→ ${escapeHtml(npc.name)}</button>`
                                            )
                                            .join("")}
                                          <button type="button" class="inv-npc-target-btn" data-show-item-idx="${idx}" data-show-npc="在场众人">→ 众人</button>
                                        </div>
                                      `
                                      : ""
                                  }
                                </div>
                              `
                              : ""
                          }
                        </div>
                      `;
                      })
                      .join("")
                  : `<div class="muted-text" style="font-size:11px;padding:3px 0;">行囊暂无随身物品</div>`
              }
              ${
                allAugments.length > 0
                  ? `
                    <div class="sim-inv-aug-summary">
                      ${allAugments
                        .map((a) => {
                          const canPickAug = inComboMode;
                          return canPickAug
                            ? `<button type="button" class="sim-mini-chip chip-aug sim-inv-aug-chip is-combo-target" data-combo-target-aug-name="${escapeHtml(a.name)}" data-combo-target-aug-part="${escapeHtml(a.partLabel)}" title="点击与「${escapeHtml(comboSourceItem.name)}」组合/强化">⚙️ ${escapeHtml(a.partLabel)}·${escapeHtml(a.name)} ＋</button>`
                            : `<span class="sim-mini-chip chip-aug sim-inv-aug-chip" title="${escapeHtml(a.partLabel)}：${escapeHtml(a.effect || a.name)}">⚙️ ${escapeHtml(a.partLabel)}·${escapeHtml(a.name)}</span>`;
                        })
                        .join("")}
                    </div>
                  `
                  : ""
              }
            </div>
          `
          : ""
      }
    </div>
  `;

  const npcsHtml = `
    <div class="sim-npcs-compact">
      <div class="sim-npcs-label">
        <span>👥 在场人物</span>
        <span>${presentNpcs.length} 人</span>
      </div>
      <div class="sim-npc-pills">
        ${
          presentNpcs.length > 0
            ? presentNpcs
                .map(
                  (npc) => `
                  <button type="button" class="sim-npc-pill" data-talk-npc="${escapeHtml(npc.name)}" title="${escapeHtml(npc.role || "登场人物")} · 点击填入对话">
                    🎭 ${escapeHtml(npc.name)}
                  </button>
                `
                )
                .join("")
            : `<span class="muted-text" style="font-size:11px;">当前场景暂无其他在场人物</span>`
        }
      </div>
    </div>
  `;

  const growthEnabled = session.enableCharacterGrowth === true;
  const growth = growthEnabled ? ensureGrowthState(session) : null;

  return `
    <aside class="sim-left-compact">
      <!-- 1. Compact 1-Line Character Header -->
      <div class="sim-char-line">
        <div class="sim-char-avatar">${escapeHtml(avatarInitial)}</div>
        <div class="sim-char-info">
          <div class="sim-char-name-row">
            <span class="sim-char-name" title="${escapeHtml(player.name || "无名行者")}">${escapeHtml(player.name || "无名行者")}</span>
            ${
              growth
                ? `<button type="button" class="sim-lv-badge ${growth.skillPoints > 0 ? "has-points" : ""}" id="sim-char-lv-btn" title="Lv.${growth.level} · 经验 ${growth.exp}/${growth.nextLevelExp}${growth.skillPoints > 0 ? ` · ${growth.skillPoints} 点未分配` : ""}（点击前往中枢管理）">Lv.${growth.level}${growth.skillPoints > 0 ? ` +${growth.skillPoints}` : ""}</button>`
                : ""
            }
            ${session.playingAsNpcId ? `<span class="badge badge-director" style="padding:1px 6px;font-size:10px;">⭐ 扮演</span>` : ""}
            ${
              hooks.length > 0
                ? `<button type="button" class="sim-hook-pill" id="sim-char-hooks-btn" title="${escapeHtml(hookSummaryTitle)}">🪝 ${hooks.length}</button>`
                : ""
            }
          </div>
          <span class="sim-char-occ" title="${escapeHtml(player.occupation || "登塔行者")}">${escapeHtml(player.occupation || "登塔行者")}</span>
        </div>
      </div>

      <!-- 2. Pure SVG 6-Part Body Silhouette ONLY -->
      <div class="sim-body-card">
        <div class="sim-body-legend">
          <span>🫀 躯体状态</span>
          <span class="sim-body-legend-dots">
            <span class="sim-body-legend-dot"><i style="background:#38d9c0"></i>完好</span>
            <span class="sim-body-legend-dot"><i style="background:#f5b963"></i>轻</span>
            <span class="sim-body-legend-dot"><i style="background:#fb923c"></i>重</span>
            <span class="sim-body-legend-dot"><i style="background:#f43f5e"></i>濒毁</span>
          </span>
        </div>

        ${renderPureBodySilhouetteSvg(bodyParts, isFog)}

        <!-- Compact 1-Line Selected Part Tooltip Strip -->
        <div class="sim-part-tooltip">
          <div class="sim-part-tooltip-top">
            <span class="sim-part-title">
              ${escapeHtml(selectedPart.label)}
              ${!isFog ? `<span class="mono" style="font-size:10.5px;color:var(--text-secondary);">${selectedPart.hp}/${selectedPart.maxHp}</span>` : ""}
            </span>
            <span class="sim-part-status-tag status-${escapeHtml(selectedPart.status)}">${escapeHtml(selectedPart.statusLabel)}</span>
          </div>
          ${selectedPartChipsHtml ? `<div class="sim-part-chips">${selectedPartChipsHtml}</div>` : ""}
        </div>

        ${otherDebuffsHtml}
      </div>

      <!-- 3. Read-Only World Resource Bars -->
      ${resourcesHtml}

      <!-- 4. Collapsible Inventory Panel -->
      ${inventoryHtml}

      <!-- 5. Ultra-Compact Present NPCs -->
      ${npcsHtml}
    </aside>
  `;
}

/* ===== Floating Active Roll Popover (ONLY place concrete attr/skill numbers appear!) ===== */
function renderRollPopover(session, moduleData) {
  const player = session.player || moduleData.playerTemplate || {};
  const playMode = resolvePlayMode(moduleData);
  const ruleConfig = resolveRuleConfig(moduleData);
  const bodyParts = ensureBodyParts(player, moduleData);
  const { totalPenalty } = getBodyDebuffSummary(bodyParts);
  const { totalBonus: totalAugBonus } = getBodyAugmentsSummary(bodyParts);

  const playerAttrs = player.attributes || {};
  const configAttrs =
    Array.isArray(ruleConfig.attributes) && ruleConfig.attributes.length > 0
      ? ruleConfig.attributes
      : Object.keys(playerAttrs).map((k) => ({ key: k, label: k, desc: "", defaultValue: playerAttrs[k] ?? 5 }));

  const attrsHtml =
    configAttrs.length > 0
      ? `
        <div>
          <div class="roll-popover-section-label">
            📊 角色属性检定（${playMode === "tower_sim" ? "2d6 + 修正 - 伤势 + 改装" : "1d100 检定"}）
          </div>
          <div class="roll-attr-grid">
            ${configAttrs
              .map((a) => {
                const val = Number.isFinite(Number(playerAttrs[a.key]))
                  ? Number(playerAttrs[a.key])
                  : Number(a.defaultValue ?? 5);
                const mod = Math.floor((val - 5) / 2);
                const modStr = mod >= 0 ? `+${mod}` : `${mod}`;
                return `
                  <button
                    type="button"
                    class="roll-check-btn"
                    data-roll-attr="1"
                    data-attr-key="${escapeHtml(a.key)}"
                    data-attr-label="${escapeHtml(a.label || a.key)}"
                    data-attr-val="${escapeHtml(val)}"
                    title="${escapeHtml(a.desc || a.label)}"
                  >
                    <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(a.label || a.key)}</span>
                    <span class="roll-check-val">${escapeHtml(val)}${playMode === "tower_sim" ? `(${modStr})` : ""}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
        </div>
      `
      : "";

  const skillsEntries = Object.entries(player.skills || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
  const skillsHtml =
    skillsEntries.length > 0
      ? `
        <div>
          <div class="roll-popover-section-label">🎯 专精技能检定</div>
          <div class="roll-attr-grid">
            ${skillsEntries
              .slice(0, 12)
              .map(
                ([skillName, skillVal]) => `
                <button
                  type="button"
                  class="roll-check-btn"
                  data-roll-skill="1"
                  data-skill-name="${escapeHtml(skillName)}"
                  data-skill-val="${escapeHtml(skillVal)}"
                >
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(skillName)}</span>
                  <span class="roll-check-val">${escapeHtml(skillVal)}${playMode === "classic_trpg" ? "%" : ""}</span>
                </button>
              `
              )
              .join("")}
          </div>
        </div>
      `
      : "";

  return `
    <div class="roll-popover" id="play-roll-popover" ${rollPopoverOpen ? "" : "hidden"} role="dialog" aria-label="主动掷骰小界面">
      <div class="roll-popover-head">
        <span class="roll-popover-title">🎲 主动掷骰检定（随下一次行动一并结算）</span>
        <button type="button" class="btn btn-ghost btn-xs" id="play-roll-popover-close">✕</button>
      </div>

      <div class="roll-popover-mods">
        ${
          totalPenalty > 0
            ? `<span class="badge badge-danger">🩹 部位伤势减益 -${totalPenalty}</span>`
            : `<span class="badge badge-success">✅ 无伤势减益</span>`
        }
        ${
          totalAugBonus !== 0
            ? `<span class="badge badge-director">⚙️ 部位改装修正 ${totalAugBonus > 0 ? `+${totalAugBonus}` : totalAugBonus}</span>`
            : ""
        }
        <span class="badge">${playMode === "tower_sim" ? "2d6 分层判定" : "1d100 技能判定"}</span>
      </div>

      ${attrsHtml}
      ${skillsHtml}

      <div class="roll-custom-row">
        <span class="muted-text" style="font-size:11px;font-weight:600;">自定义骰式：</span>
        <button type="button" class="btn btn-xs" data-custom-preset="2d6">2d6</button>
        <button type="button" class="btn btn-xs" data-custom-preset="1d100">1d100</button>
        <button type="button" class="btn btn-xs" data-custom-preset="1d20">1d20</button>
        <input type="text" id="play-custom-dice-input" value="${escapeHtml(customDiceExpr)}" placeholder="2d6 / 1d100" aria-label="自定义骰式" />
        <button type="button" class="btn btn-xs btn-primary" id="play-custom-dice-roll-btn">🎲 投掷</button>
      </div>
    </div>
  `;
}

function classifyRiskBadge(riskText) {
  const s = String(riskText || "").trim();
  if (!s) return null;
  if (/高|险|致命|危|激进/.test(s)) return { text: s.slice(0, 4), cls: "risk-high" };
  if (/低|稳|安全|保守/.test(s)) return { text: s.slice(0, 4), cls: "risk-low" };
  return { text: s.slice(0, 4), cls: "risk-mid" };
}

function renderActionOptionsStrip(session) {
  const options = resolveCurrentOptions(session);
  if (options.length === 0) return "";

  const chipsHtml = options
    .map((opt) => {
      const selected = isOptionSelectedInText(opt, draftActionText);
      const styleInfo = classifyStyleBadge(opt.style);
      const rewardText = opt.reward ? String(opt.reward).trim().slice(0, 5) : "";
      const riskInfo = classifyRiskBadge(opt.risk);
      const tooltipParts = [`选项 ${opt.id}：${opt.label}`, `行动：${opt.action}`];
      if (opt.style) tooltipParts.push(`风格：${opt.style}`);
      if (opt.reward) tooltipParts.push(`收益：${opt.reward}`);
      if (opt.focus) tooltipParts.push(`焦点：${opt.focus}`);
      if (opt.risk) tooltipParts.push(`风险：${opt.risk}`);
      tooltipParts.push("点击填入输入框（支持多选组合或修改细节）");
      return `
        <button
          type="button"
          class="action-option-chip ${selected ? "is-selected" : ""}"
          data-option-id="${opt.id}"
          aria-pressed="${String(selected)}"
          title="${escapeHtml(tooltipParts.join("\n"))}"
          ${isRunningTurn || isRefreshingOptions ? "disabled" : ""}
        >
          <span class="action-option-num">${opt.id}</span>
          <span class="action-option-label">${escapeHtml(opt.label)}</span>
          ${styleInfo ? `<span class="action-option-style ${styleInfo.cls}">${escapeHtml(styleInfo.text)}</span>` : ""}
          ${rewardText ? `<span class="action-option-reward">${escapeHtml(rewardText)}</span>` : ""}
          ${riskInfo ? `<span class="action-option-risk ${riskInfo.cls}">${escapeHtml(riskInfo.text)}</span>` : ""}
        </button>
      `;
    })
    .join("");

  return `
    <div class="action-options-strip" id="play-action-options-strip" role="group" aria-label="本轮定制行动选项">
      ${chipsHtml}
      <button
        type="button"
        id="play-refresh-options-btn"
        class="action-options-refresh-btn ${isRefreshingOptions ? "is-refreshing" : ""}"
        title="换一批不同风格与切入角度的行动选项"
        ${isRunningTurn || isRefreshingOptions ? "disabled" : ""}
      >
        <span class="refresh-spin-icon" aria-hidden="true">🔄</span>
        <span>${isRefreshingOptions ? "刷新中" : "换一批"}</span>
      </button>
    </div>
  `;
}

/* ===== Sub-Tab 1: Live Play Workspace ===== */
function renderLiveSubTab(session, moduleData) {
  const chapters = Array.isArray(moduleData.chapters) ? moduleData.chapters : [];
  const chapIdx = Math.max(0, Math.min(chapters.length - 1, session.currentChapterIndex || 0));
  const currentChapter = chapters[chapIdx] || { title: "序幕", objective: "" };
  const chapTitle = `第 ${chapIdx + 1} 章 · ${currentChapter.title}`;
  const rollingSummary = String(session.memory?.shortTermSummary || "").trim();
  const rollingPreview = rollingSummary
    ? summarizeSingleLine(rollingSummary, 48)
    : currentChapter.objective
      ? summarizeSingleLine(currentChapter.objective, 48)
      : "尚未产生近期摘要，推演回合后自动滚动更新";
  const activeCorrection = String(session.memory?.activeTemporaryCorrection || "").trim();
  const randomEventsEnabled = session.enableRandomEvents === true;

  const history = Array.isArray(session.history) ? session.history : [];
  const historyHtml =
    history.length > 0
      ? history.map((entry) => renderStoryEntry(entry)).join("")
      : `<div class="empty-state">序幕即将展开，请输入你的第一步行动…</div>`;

  const pendingChipHtml = pendingRoll
    ? `
      <div class="pending-roll-chip" id="play-pending-roll-chip">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(pendingRoll.text)}">
          🎲 已主动投点：${escapeHtml(pendingRoll.text)}
        </span>
        <button type="button" class="pending-roll-clear" id="play-pending-roll-clear">× 清除</button>
      </div>
    `
    : "";

  return `
    <div class="sim-live-grid">
      ${renderCompactLeftColumn(session, moduleData)}

      <section class="sim-main-col">
        <!-- Compact Pipeline Strip (expands while running) -->
        <div class="sim-pipeline-strip ${isRunningTurn ? "" : "idle"}" id="play-pipeline-bar">
          ${renderPipelineInner(chapTitle, currentChapter.objective)}
        </div>

        <!-- v1.6 Compact Single-Line Collapsible Chapter & Rolling Summary Strip -->
        <details class="sim-chapter-strip chapter-strip-collapsible">
          <summary class="chapter-strip-summary">
            <span class="chapter-strip-left">
              <span class="chapter-strip-title">📖 ${escapeHtml(chapTitle)}</span>
              <span class="chapter-strip-preview">${escapeHtml(rollingPreview)}</span>
              ${activeCorrection ? `<span class="divergence-badge level-warn" style="font-size:9.8px;padding:0 5px;">⚠️ 校准生效中</span>` : ""}
            </span>
            <span class="chapter-strip-right">
              <span class="chapter-strip-toggle-label">展开</span>
              <span class="archivist-caret" aria-hidden="true">▾</span>
            </span>
          </summary>
          <div class="chapter-strip-body">
            ${
              currentChapter.objective
                ? `<div class="chapter-strip-row"><strong>🎯 当前目标：</strong>${escapeHtml(currentChapter.objective)}</div>`
                : ""
            }
            <div class="chapter-strip-row"><strong>📝 近期摘要：</strong>${escapeHtml(rollingSummary || "模拟刚刚开始，推进回合后将自动沉淀近期摘要。")}</div>
            ${
              activeCorrection
                ? `<div class="chapter-strip-row is-correction"><strong>⚠️ 临时校准：</strong>${escapeHtml(activeCorrection)}</div>`
                : ""
            }
          </div>
        </details>

        <!-- Spacious Multi-Engine Story Stream -->
        <div class="story-stream" id="play-story-stream">
          ${historyHtml}
        </div>

        <!-- Ultra-Compact 3 Role-Tailored Action Options Strip -->
        ${renderActionOptionsStrip(session)}

        <!-- Compact Bottom Composer + Floating Roll Popover -->
        <div class="sim-composer">
          ${renderRollPopover(session, moduleData)}
          ${pendingChipHtml}

          <div class="sim-composer-row">
            <textarea
              id="play-action-input"
              placeholder='描述行动，或可直接说"选1"、"1和3一起"或补充细节（点上方选项可插入并组合；Enter 提交）'
              ${isRunningTurn ? "disabled" : ""}
            >${escapeHtml(draftActionText)}</textarea>

            <div class="sim-composer-actions">
              <button
                type="button"
                id="play-roll-popover-btn"
                class="btn sim-composer-btn sim-roll-btn ${rollPopoverOpen ? "is-open" : ""} ${pendingRoll ? "has-roll" : ""}"
                title="打开主动掷骰面板查看属性/技能并主动投点"
                ${isRunningTurn ? "disabled" : ""}
              >
                🎲 掷骰
              </button>
              <button
                type="button"
                id="play-web-search-helper-btn"
                class="btn btn-web sim-composer-btn"
                title="插入联网考据前缀，检索生僻原著设定并转译为当前规则"
                ${isRunningTurn ? "disabled" : ""}
              >
                🌐 考据
              </button>
              ${
                randomEventsEnabled
                  ? `<button
                      type="button"
                      id="play-random-event-btn"
                      class="btn sim-composer-btn random-event-btn"
                      title="立即触发一次非主线偶遇 / 遭遇战 / 搜刮 / 奇遇"
                      ${isRunningTurn || isTriggeringRandomEvent ? "disabled" : ""}
                    >
                      ${isTriggeringRandomEvent ? "⏳ 偶遇中" : "⚔️ 偶遇"}
                    </button>`
                  : ""
              }
              <button
                type="button"
                id="play-send-btn"
                class="btn btn-primary sim-composer-btn"
                ${isRunningTurn ? "disabled" : ""}
              >
                ${isRunningTurn ? "⏳ 推演中" : "⚔️ 提交行动"}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;
}

/* ===== Sub-Tab 3: Console & Ledger Secondary Page (5 Engines + Long-Term Memory) ===== */
function renderConsoleSubTab(session, moduleData) {
  const memory = session.memory || {};
  const shortSummary = memory.shortTermSummary || "模拟刚刚启程，每轮总结与工具中枢将在回合推进后自动记录本轮要点。";
  const longChronicle =
    String(memory.longTermChronicle || "").trim() ||
    "尚未生成长期记忆编年史。推进至自动总结间隔回合，或点击右上角「🧠 立即执行长期总结」即可沉淀。";
  const longFacts = Array.isArray(memory.longTermFacts) ? memory.longTermFacts : [];
  const lastLongTurn = Number(memory.lastLongTermSummaryTurn) || 0;
  const memCfg = typeof getMemoryConfig === "function" ? getMemoryConfig() : { longTermSummaryInterval: 5 };
  const autoInterval = Math.max(1, Math.min(30, Math.round(Number(memCfg?.longTermSummaryInterval) || 5)));
  const turnSummaries = Array.isArray(memory.turnSummaries)
    ? [...memory.turnSummaries].sort((a, b) => (Number(b?.turn) || 0) - (Number(a?.turn) || 0))
    : [];

  const webSearchLogs = Array.isArray(memory.webSearchLogs) ? [...memory.webSearchLogs].reverse() : [];
  const moduleWebKnowledge = Array.isArray(moduleData?.webKnowledge) ? moduleData.webKnowledge : [];
  const toolLogs = Array.isArray(memory.recentToolLogs) ? [...memory.recentToolLogs].reverse() : [];

  const visionMode = session.visionMode === "omniscient" ? "omniscient" : "fog";
  const strictness = Number.isFinite(Number(session.ruleStrictness)) ? Number(session.ruleStrictness) : 55;
  const deviation = Number.isFinite(Number(session.canonDeviation)) ? Number(session.canonDeviation) : 50;
  const timelineAnchor = String(session.timelineAnchor || moduleData?.timelineAnchor || "").trim();

  const dirBind = resolveEngineBindingLabel("director");
  const actBind = resolveEngineBindingLabel("actor");
  const arcBind = resolveEngineBindingLabel("archivist");
  const ltBind = resolveEngineBindingLabel("longTermArchivist");
  const forgeBind = resolveEngineBindingLabel("forge");

  const bodyParts = ensureBodyParts(session.player || {}, moduleData);
  const { list: allAugments, totalBonus: totalAugBonus } = getBodyAugmentsSummary(bodyParts);
  const personalHooks = normalizeHooksSafe(session.player?.personalHooks);
  const worldlineEvents = normalizeWorldlineEvents(memory);
  const relationshipGroups = aggregateRelationshipTimeline(session, moduleData);

  const personalHooksCardHtml =
    personalHooks.length > 0
      ? `
        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title" style="color:#fbcfe8;">🪝 专属开局钩子</h3>
            <span class="badge badge-actor">${personalHooks.length} 条生效中</span>
          </div>
          <div class="panel-body">
            <div class="personal-hooks-section">
              ${personalHooks
                .map((hook) => {
                  const meta = getHookTypeMeta(hook.type);
                  return `
                    <div class="personal-hook-card">
                      <div class="personal-hook-head">
                        <span class="personal-hook-title">${escapeHtml(hook.title)}</span>
                        <span class="hook-type-badge ${meta.cls}">${meta.icon} ${escapeHtml(hook.type)}</span>
                      </div>
                      ${hook.desc ? `<div class="personal-hook-desc">${escapeHtml(hook.desc)}</div>` : ""}
                      ${hook.triggerHint ? `<div class="personal-hook-trigger">🎯 触发时机：${escapeHtml(hook.triggerHint)}</div>` : ""}
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        </div>
      `
      : "";

  const worldlineEventsHtml =
    worldlineEvents.length > 0
      ? `
        <div class="worldline-event-list">
          ${worldlineEvents
            .map(
              (ev) => `
                <article class="worldline-event-card ${ev.irreversible ? "is-irreversible" : ""}">
                  <div class="worldline-event-head">
                    <span class="worldline-event-title">
                      <span class="badge badge-longterm" style="font-size:10px;padding:1px 6px;">T${escapeHtml(ev.turn)}</span>
                      <span>${escapeHtml(ev.title)}</span>
                    </span>
                    <div class="worldline-event-meta">
                      ${
                        ev.irreversible
                          ? `<span class="badge badge-director" style="font-size:10px;padding:1px 6px;">不可逆</span>`
                          : `<span class="badge" style="font-size:10px;padding:1px 6px;">可演变</span>`
                      }
                    </div>
                  </div>
                  ${ev.impact ? `<div class="worldline-event-impact"><strong>⚡ 局势影响：</strong>${escapeHtml(ev.impact)}</div>` : ""}
                  ${
                    ev.originalDivergence
                      ? `<div class="worldline-event-divergence"><strong>🦋 原著偏离：</strong>${escapeHtml(ev.originalDivergence)}</div>`
                      : ""
                  }
                </article>
              `
            )
            .join("")}
        </div>
      `
      : `<div class="empty-state" style="padding:14px;">尚未记录不可逆世界线大事记。推进关键剧情或执行「🧠 立即执行长期总结」后自动凝练沉淀。</div>`;

  const relGraphHtml =
    relationshipGroups.length > 0
      ? `
        <div class="rel-graph-grid">
          ${relationshipGroups
            .map((grp) => {
              const att = getAttitudeBadgeInfo(grp.currentAttitude);
              const deltaCls = grp.latestDelta > 0 ? "is-pos" : grp.latestDelta < 0 ? "is-neg" : "is-zero";
              const deltaStr = grp.latestDelta > 0 ? `+${grp.latestDelta}` : grp.latestDelta < 0 ? `${grp.latestDelta}` : "±0";
              return `
                <article class="rel-graph-card">
                  <div class="rel-graph-head">
                    <span class="rel-npc-name">🎭 ${escapeHtml(grp.npcName)}${grp.role ? `<span class="muted-text" style="font-size:10.5px;font-weight:500;">· ${escapeHtml(grp.role)}</span>` : ""}</span>
                    <span class="rel-att-badge ${att.cls}">${escapeHtml(att.text)}</span>
                  </div>
                  <div class="rel-trust-row">
                    <span class="muted-text">信任度 <strong class="mono" style="color:var(--text-primary);">${grp.currentTrust}</strong> / 100</span>
                    <span class="rel-trust-delta ${deltaCls}">近期 ${deltaStr}</span>
                  </div>
                  <div class="rel-trust-bar" aria-label="信任度 ${grp.currentTrust}/100">
                    <div class="rel-trust-fill" style="width:${grp.currentTrust}%;"></div>
                  </div>
                  <div class="rel-timeline-list">
                    ${grp.entries
                      .slice(0, 6)
                      .map((en) => {
                        const enDeltaCls = en.trustDelta > 0 ? "is-pos" : en.trustDelta < 0 ? "is-neg" : "is-zero";
                        const enDeltaStr = en.trustDelta > 0 ? `+${en.trustDelta}` : en.trustDelta < 0 ? `${en.trustDelta}` : "";
                        return `
                          <div class="rel-timeline-item">
                            <div class="rel-timeline-top">
                              <span class="rel-timeline-turn">T${escapeHtml(en.turn)}</span>
                              <span style="color:var(--text-primary);font-weight:600;">${escapeHtml(en.attitude)}</span>
                              <span class="mono muted-text" style="font-size:10px;">(${en.trust})</span>
                              ${enDeltaStr ? `<span class="rel-trust-delta ${enDeltaCls}" style="font-size:10px;">${enDeltaStr}</span>` : ""}
                            </div>
                            ${en.note ? `<div>${escapeHtml(en.note)}</div>` : ""}
                          </div>
                        `;
                      })
                      .join("")}
                  </div>
                </article>
              `;
            })
            .join("")}
        </div>
      `
      : `<div class="empty-state" style="padding:14px;">尚未生成人物关系演化节点。与 NPC 交互或执行长期总结后将自动绘制态度与信任度时间轴。</div>`;

  const augmentsListHtml =
    allAugments.length > 0
      ? `
        <div class="augment-list" style="margin-top:6px;">
          ${allAugments
            .map((aug) => {
              const b = Number(aug.bonus) || 0;
              const bonusTag = b !== 0 ? `<span class="augment-bonus-pill">${b > 0 ? `+${b}` : b}</span>` : "";
              return `
                <div class="augment-chip">
                  <div class="augment-chip-main">
                    <div class="augment-chip-name">
                      <span class="badge" style="font-size:10px;padding:1px 6px;">${escapeHtml(aug.partLabel)}</span>
                      <span>🛡️ ${escapeHtml(aug.name)}</span>
                      ${bonusTag}
                    </div>
                    ${aug.effect ? `<div class="augment-chip-effect">${escapeHtml(aug.effect)}</div>` : ""}
                  </div>
                  <button
                    type="button"
                    class="augment-remove-btn"
                    data-remove-augment="1"
                    data-aug-part="${escapeHtml(aug.partKey)}"
                    data-aug-name="${escapeHtml(aug.name)}"
                    title="卸下该部位装备/改造"
                  >✕</button>
                </div>
              `;
            })
            .join("")}
        </div>
      `
      : `<div class="muted-text" style="font-size:12px;">当前各部位尚未挂载任何护甲、法宝或义体改造。</div>`;

  const partOptionsHtml = BODY_PART_ORDER.map((k) => {
    const label = bodyParts[k]?.label || DEFAULT_PART_LABELS[k] || k;
    return `<option value="${k}" ${consoleAugmentPartKey === k ? "selected" : ""}>${escapeHtml(label)}</option>`;
  }).join("");

  const factsHtml =
    longFacts.length > 0
      ? `<ul class="facts-list">${longFacts.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>`
      : `<div class="muted-text" style="font-size:12px;">尚未沉淀长期关键事实</div>`;

  const turnSummariesHtml =
    turnSummaries.length > 0
      ? `<div class="turn-summaries-list">
          ${turnSummaries
            .slice(0, 20)
            .map((ts) => {
              const keyEvents = Array.isArray(ts?.keyEvents) ? ts.keyEvents.filter(Boolean) : [];
              return `
                <div class="turn-summary-item">
                  <div class="turn-summary-top">
                    <span class="turn-summary-turn">第 ${escapeHtml(ts?.turn ?? "-")} 回合</span>
                    ${ts?.createdAt ? `<span class="muted-text mono" style="font-size:10px;">${escapeHtml(formatTimeShort(ts.createdAt))}</span>` : ""}
                  </div>
                  <div style="color:var(--text-primary);">${escapeHtml(ts?.summary || "本轮已结算")}</div>
                  ${
                    keyEvents.length > 0
                      ? `<div class="turn-summary-events">
                          ${keyEvents
                            .slice(0, 4)
                            .map((ev) => `<span class="turn-summary-event-tag">${escapeHtml(ev)}</span>`)
                            .join("")}
                        </div>`
                      : ""
                  }
                </div>
              `;
            })
            .join("")}
        </div>`
      : `<div class="muted-text" style="font-size:12px;padding:6px 0;">暂无每轮总结记录（推演回合后自动写入）</div>`;

  const webLogsHtml =
    webSearchLogs.length > 0 || moduleWebKnowledge.length > 0
      ? `<div class="web-logs-list">
          ${webSearchLogs.slice(0, 10).map((log) => renderWebSearchCard(log, true)).join("")}
          ${moduleWebKnowledge
            .slice(0, 8)
            .map((wk) =>
              renderWebSearchCard(
                {
                  query: wk.query,
                  snippets: wk.summary ? [wk.summary] : [],
                  ruleConversion: wk.ruleMapping,
                  timestamp: wk.fetchedAt
                },
                true
              )
            )
            .join("")}
        </div>`
      : `<div class="empty-state" style="padding:14px;">尚无联网规则转译记录</div>`;

  const totalWebLogsCount = webSearchLogs.length + moduleWebKnowledge.length;

  // v1.6 Growth & Random Events state
  const growthEnabled = session.enableCharacterGrowth === true;
  const randomEventsEnabled = session.enableRandomEvents === true;
  const randomEventFrequency = ["low", "medium", "high"].includes(session.randomEventFrequency)
    ? session.randomEventFrequency
    : "medium";
  const growth = ensureGrowthState(session);
  const growthExpPct = clampPercent(growth.exp, growth.nextLevelExp);
  const ruleConfig = resolveRuleConfig(moduleData);
  const playerAttrs = session.player?.attributes || {};
  const configAttrs =
    Array.isArray(ruleConfig.attributes) && ruleConfig.attributes.length > 0
      ? ruleConfig.attributes
      : Object.keys(playerAttrs).map((k) => ({ key: k, label: k, defaultValue: playerAttrs[k] ?? 5 }));

  const growthAttrRowsHtml = configAttrs
    .map((a) => {
      const val = Number.isFinite(Number(playerAttrs[a.key]))
        ? Number(playerAttrs[a.key])
        : Number(a.defaultValue ?? 5);
      return `
        <div class="growth-attr-alloc-row">
          <span class="growth-attr-label">${escapeHtml(a.label || a.key)}</span>
          <span class="growth-attr-val mono">${escapeHtml(val)}</span>
          <button
            type="button"
            class="growth-plus-btn"
            data-alloc-attr="${escapeHtml(a.key)}"
            title="消耗 1 点成长点提升「${escapeHtml(a.label || a.key)}」"
            ${growth.skillPoints <= 0 ? "disabled" : ""}
          >+1</button>
        </div>
      `;
    })
    .join("");

  const milestonesHtml =
    growth.milestones.length > 0
      ? `<div class="growth-milestones-list">
          ${[...growth.milestones]
            .reverse()
            .slice(0, 8)
            .map(
              (m) => `
              <div class="growth-milestone-item">
                <span class="badge badge-archivist" style="font-size:10px;padding:0 5px;">T${escapeHtml(m?.turn ?? "-")}</span>
                <span>${escapeHtml(m?.text || "")}</span>
              </div>
            `
            )
            .join("")}
        </div>`
      : `<div class="muted-text" style="font-size:11.5px;">暂无成长里程碑，推演关键节点、检定突破或触发偶遇时自动积累经验。</div>`;

  const growthAndEventsCardHtml = `
    <div class="panel growth-panel-card">
      <div class="panel-header">
        <h3 class="panel-title" style="color:#86efac;">🌱 人物卡成长与随机事件池</h3>
        <span class="badge ${growthEnabled ? "badge-success" : ""}">
          ${growthEnabled ? `Lv.${growth.level}${growth.skillPoints > 0 ? ` · 待加 ${growth.skillPoints}` : ""}` : "可选功能"}
        </span>
      </div>
      <div class="panel-body">
        <div class="growth-toggle-grid">
          <label class="growth-switch-row">
            <input type="checkbox" id="console-toggle-growth" ${growthEnabled ? "checked" : ""} />
            <span>
              <strong>启用人物卡成长</strong>
              <small class="muted-text">积累经验升级、自由加点并支持另存成长后人物卡</small>
            </span>
          </label>

          <label class="growth-switch-row">
            <input type="checkbox" id="console-toggle-random-events" ${randomEventsEnabled ? "checked" : ""} />
            <span>
              <strong>启用非主线随机事件池</strong>
              <small class="muted-text">输入栏显示「⚔️ 偶遇」按钮，随时触发支线遭遇/搜刮/奇遇</small>
            </span>
          </label>
        </div>

        <div class="growth-freq-row">
          <span class="muted-text" style="font-size:11.5px;font-weight:600;">🎲 随机事件频率：</span>
          <div class="growth-freq-pills" role="group" aria-label="随机事件频率">
            <button type="button" class="growth-freq-pill ${randomEventFrequency === "low" ? "active" : ""}" data-rand-freq="low">低频</button>
            <button type="button" class="growth-freq-pill ${randomEventFrequency === "medium" ? "active" : ""}" data-rand-freq="medium">中频</button>
            <button type="button" class="growth-freq-pill ${randomEventFrequency === "high" ? "active" : ""}" data-rand-freq="high">高频</button>
          </div>
        </div>

        ${
          growthEnabled
            ? `
              <div class="growth-status-box">
                <div class="growth-level-head">
                  <div class="growth-level-left">
                    <span class="sim-lv-badge ${growth.skillPoints > 0 ? "has-points" : ""}">Lv.${growth.level}</span>
                    <span class="mono" style="font-size:12px;color:var(--text-primary);">EXP ${growth.exp} / ${growth.nextLevelExp}</span>
                  </div>
                  <div class="growth-level-right">
                    <span class="muted-text" style="font-size:11px;">累计 ${growth.totalExp}</span>
                    <span class="badge ${growth.skillPoints > 0 ? "badge-director" : ""}">成长点 ${growth.skillPoints}</span>
                  </div>
                </div>
                <div class="growth-exp-bar" aria-label="经验进度 ${growthExpPct}%">
                  <div class="growth-exp-fill" style="width:${growthExpPct}%;"></div>
                </div>
                <div class="sub-section-title" style="margin:6px 0 4px;"><span>⚡ 属性成长点分配</span></div>
                <div class="growth-attr-alloc-grid">
                  ${growthAttrRowsHtml}
                </div>
                <div class="sub-section-title" style="margin:8px 0 4px;"><span>🏅 成长里程碑</span></div>
                ${milestonesHtml}
                <div class="growth-actions-row">
                  <button type="button" class="btn btn-sm btn-teal" id="play-snapshot-grown-card-btn">🪪 另存成长后人物卡</button>
                </div>
              </div>
            `
            : `<div class="muted-text" style="font-size:11.5px;margin-top:8px;">开启「启用人物卡成长」后可查看等级、经验进度条、分配成长点并将成长后角色另存为新人物卡（不会覆盖原卡）。</div>`
        }
      </div>
    </div>
  `;

  // v1.6 Major Divergence Assessment & Temporary Calibration Card
  const divergenceAlerts = Array.isArray(memory.divergenceAlerts) ? memory.divergenceAlerts : [];
  const activeAlerts = divergenceAlerts.filter((a) => a && !a.resolved);
  const latestAlert = activeAlerts.length > 0 ? activeAlerts[activeAlerts.length - 1] : null;
  const activeTempCorrection = String(memory.activeTemporaryCorrection || "").trim();
  const hasDivergenceAttention = Boolean(latestAlert || activeTempCorrection);
  const divergenceLevelRaw = String(latestAlert?.level || (activeTempCorrection ? "medium" : "none")).toLowerCase();
  const divergenceBadgeMeta =
    divergenceLevelRaw === "high" || divergenceLevelRaw === "critical" || divergenceLevelRaw === "severe"
      ? { label: "重大偏移", cls: "level-high" }
      : divergenceLevelRaw === "medium" || divergenceLevelRaw === "moderate" || divergenceLevelRaw === "warn"
        ? { label: "中度偏移", cls: "level-warn" }
        : { label: "偏移提醒", cls: "level-low" };

  const divergenceCardHtml = hasDivergenceAttention
    ? `
      <div class="panel divergence-alert-card has-alert">
        <div class="panel-header">
          <h3 class="panel-title" style="color:#fde68a;">⚠️ 剧情重大偏移评估 & 临时校准指令</h3>
          <span class="divergence-badge ${divergenceBadgeMeta.cls}">${divergenceBadgeMeta.label}${latestAlert?.turn !== undefined ? ` · T${escapeHtml(latestAlert.turn)}` : ""}</span>
        </div>
        <div class="panel-body">
          ${
            latestAlert
              ? `
                <div class="divergence-reason-box">
                  <div><strong>📌 偏移原因：</strong>${escapeHtml(latestAlert.reason || "检测到当前剧情偏离原著核心锚点")}</div>
                  ${latestAlert.suggestion ? `<div style="margin-top:4px;"><strong>🧭 校准建议：</strong>${escapeHtml(latestAlert.suggestion)}</div>` : ""}
                </div>
              `
              : ""
          }
          <label for="play-temp-correction-input" style="font-size:11.5px;margin-top:8px;">临时校准指令（将自动注入后续 Director 推演提示词）：</label>
          <textarea
            id="play-temp-correction-input"
            class="divergence-textarea"
            rows="3"
            placeholder="例如：接下来两轮将节奏收束回核心主线线索，并让关键人物自然给出下一步提示…"
          >${escapeHtml(activeTempCorrection || latestAlert?.suggestion || "")}</textarea>
          <div class="divergence-actions-row">
            <button type="button" class="btn btn-sm btn-primary" id="play-save-correction-btn">💾 保存校准</button>
            <button type="button" class="btn btn-sm btn-danger" id="play-clear-correction-btn">✕ 解除校准</button>
          </div>
        </div>
      </div>
    `
    : `
      <div class="panel divergence-alert-card is-calm">
        <div class="panel-header">
          <h3 class="panel-title" style="color:#99f6e4;">⚠️ 剧情重大偏移评估 & 临时校准指令</h3>
          <span class="divergence-badge level-ok">✓ 暂无重大剧情偏移</span>
        </div>
        <div class="panel-body" style="padding:10px 14px;">
          <details class="divergence-manual-details">
            <summary class="muted-text" style="font-size:12px;cursor:pointer;">当前叙事轨道稳定 · 如需手动注入临时校准指令可点击展开 ▾</summary>
            <div style="margin-top:8px;display:flex;flex-direction:column;gap:7px;">
              <textarea
                id="play-temp-correction-input"
                class="divergence-textarea"
                rows="2"
                placeholder="手动输入临时导演校准指令（保存后注入后续 Director 提示词）…"
              ></textarea>
              <div class="divergence-actions-row">
                <button type="button" class="btn btn-sm btn-primary" id="play-save-correction-btn">💾 保存校准</button>
              </div>
            </div>
          </details>
        </div>
      </div>
    `;

  const toolLedgerHtml =
    toolLogs.length > 0
      ? `<div class="tool-ledger">${toolLogs
          .slice(0, 20)
          .map((log) => {
            const isWeb = log.tool === "web_search";
            return `
              <div class="tool-ledger-item ${isWeb ? "is-web" : ""}">
                <div class="tool-ledger-top">
                  <span class="tool-name-pill ${isWeb ? "web-pill" : ""}">${escapeHtml(log.tool || "tool")}</span>
                  <span class="muted-text mono" style="font-size:10.5px;">T${escapeHtml(log.turn ?? "-")} · ${escapeHtml(formatTimeShort(log.timestamp))}</span>
                </div>
                <div class="tool-ledger-args">${formatArgsCleanly(log.args)}</div>
                <div class="tool-ledger-result">↳ ${escapeHtml(log.result || "")}</div>
              </div>
            `;
          })
          .join("")}</div>`
      : `<div class="empty-state" style="padding:14px;">尚无工具调用记录</div>`;

  return `
    <div class="sim-subpage-scroll">
      <div class="console-grid">
        <!-- Left Column: Params + Tools/Augments + 3-Engine Bindings -->
        <div class="console-col">
          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">🎛️ 本次模拟参数</h3>
              <span class="badge ${visionMode === "omniscient" ? "badge-director" : "badge-forge"}">
                ${visionMode === "omniscient" ? "👁️ 全知模式" : "☁️ 迷雾模式"}
              </span>
            </div>
            <div class="panel-body">
              <div class="sim-sliders-box">
                <div class="muted-text" style="font-size:12px;line-height:1.5;">
                  ${
                    visionMode === "omniscient"
                      ? "👁️ 全知模式：已公开解剖耐久数值、资源数值、图鉴真相与导演幕后设定。"
                      : "☁️ 迷雾模式：主界面隐藏精确耐久与资源数值，仅以状态色与定性描述呈现沉浸式探索体验。"
                  }
                </div>

                ${
                  timelineAnchor
                    ? `<div class="sim-anchor-pill">⏳ <strong>时间线锚点：</strong>${escapeHtml(timelineAnchor)}</div>`
                    : `<div class="muted-text" style="font-size:11.5px;">⏳ 未设定特定原著时间线锚点</div>`
                }

                <div class="sim-slider-group">
                  <div class="sim-slider-header">
                    <span>⚖️ 规则严格度</span>
                    <span class="sim-slider-val" id="play-strictness-val">${strictness} · ${describeStrictness(strictness)}</span>
                  </div>
                  <input
                    type="range"
                    id="play-strictness-slider"
                    class="sim-range"
                    min="0"
                    max="100"
                    step="5"
                    value="${strictness}"
                    aria-label="规则严格度"
                  />
                  <div class="sim-slider-ends">
                    <span>叙事爽文</span>
                    <span>硬核数值</span>
                  </div>
                </div>

                <div class="sim-slider-group">
                  <div class="sim-slider-header">
                    <span>🦋 原著偏离度</span>
                    <span class="sim-slider-val" id="play-deviation-val">${deviation} · ${describeDeviation(deviation)}</span>
                  </div>
                  <input
                    type="range"
                    id="play-deviation-slider"
                    class="sim-range"
                    min="0"
                    max="100"
                    step="5"
                    value="${deviation}"
                    aria-label="原著偏离度"
                  />
                  <div class="sim-slider-ends">
                    <span>贴合原著</span>
                    <span>蝴蝶魔改</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          ${growthAndEventsCardHtml}

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">🧰 模拟操作与部位改装管理</h3>
              ${totalAugBonus !== 0 ? `<span class="badge badge-archivist">改装总修正 ${totalAugBonus > 0 ? `+${totalAugBonus}` : totalAugBonus}</span>` : ""}
            </div>
            <div class="panel-body">
              <div class="console-tools-row">
                <button type="button" class="btn btn-sm" id="play-rollback-btn">🕰️ 回溯上回合</button>
                <button type="button" class="btn btn-sm btn-danger" id="play-restart-btn">🔄 重开本次模拟</button>
                <button type="button" class="btn btn-sm btn-secondary" id="play-replay-btn">📜 导出精排战报</button>
                <button type="button" class="btn btn-sm btn-web" id="play-export-btn">📦 导出 .towersim</button>
              </div>

              <div class="console-aug-form">
                <div style="font-size:12.5px;font-weight:700;color:var(--text-gold);">🦾 部位改装 / 局部护具管理（${allAugments.length} 件生效中）</div>
                ${augmentsListHtml}
                <div class="console-aug-grid" style="margin-top:4px;">
                  <select id="console-aug-part" aria-label="选择部位">${partOptionsHtml}</select>
                  <input type="text" id="play-aug-name" placeholder="改装/护具名（如：护心玉符 / 义体臂）" maxlength="32" />
                  <input type="number" id="play-aug-bonus" value="1" min="-3" max="5" step="1" title="检定加值" aria-label="检定加值" />
                </div>
                <div style="display:flex;gap:7px;">
                  <input type="text" id="play-aug-effect" placeholder="效果简述（如：抵御重击 / 格斗+1）" maxlength="80" style="flex:1;" />
                  <button type="button" class="btn btn-sm btn-primary" id="play-aug-submit">+ 挂载装备</button>
                </div>
              </div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">🤖 五引擎绑定状态</h3>
              <button type="button" class="btn btn-ghost btn-xs" data-jump-settings="1">前往配置 →</button>
            </div>
            <div class="panel-body">
              <div class="engine-bindings-mini">
                <button type="button" class="engine-mini-badge bind-director" data-jump-settings="1">
                  <div class="engine-mini-left">
                    <span class="engine-mini-role">🎬 剧情推演总监 (Director)</span>
                    <span class="engine-mini-model">${escapeHtml(dirBind.label)} · ${escapeHtml(dirBind.model)}</span>
                  </div>
                  <span class="badge ${dirBind.bound ? "badge-director" : ""}">${dirBind.bound ? "API" : "演示"}</span>
                </button>

                <button type="button" class="engine-mini-badge bind-actor" data-jump-settings="1">
                  <div class="engine-mini-left">
                    <span class="engine-mini-role">🎭 角色扮演演绎 (Actor)</span>
                    <span class="engine-mini-model">${escapeHtml(actBind.label)} · ${escapeHtml(actBind.model)}</span>
                  </div>
                  <span class="badge ${actBind.bound ? "badge-actor" : ""}">${actBind.bound ? "API" : "演示"}</span>
                </button>

                <button type="button" class="engine-mini-badge bind-archivist" data-jump-settings="1">
                  <div class="engine-mini-left">
                    <span class="engine-mini-role">⚙️ 每轮总结与工具中枢 (Archivist)</span>
                    <span class="engine-mini-model">${escapeHtml(arcBind.label)} · ${escapeHtml(arcBind.model)}</span>
                  </div>
                  <span class="badge ${arcBind.bound ? "badge-archivist" : ""}">${arcBind.bound ? "API" : "演示"}</span>
                </button>

                <button type="button" class="engine-mini-badge bind-longterm" data-jump-settings="1">
                  <div class="engine-mini-left">
                    <span class="engine-mini-role">🧠 长期记忆总结引擎 (LongTerm Archivist)</span>
                    <span class="engine-mini-model">${escapeHtml(ltBind.label)} · ${escapeHtml(ltBind.model)}</span>
                  </div>
                  <span class="badge ${ltBind.bound ? "badge-longterm" : ltBind.fallback ? "badge-longterm" : ""}">${ltBind.bound ? "独立 API" : "回退"}</span>
                </button>

                <button type="button" class="engine-mini-badge bind-forge" data-jump-settings="1">
                  <div class="engine-mini-left">
                    <span class="engine-mini-role">📚 原著铸模与对话建卡 (Forge)</span>
                    <span class="engine-mini-model">${escapeHtml(forgeBind.label)} · ${escapeHtml(forgeBind.model)}</span>
                  </div>
                  <span class="badge ${forgeBind.bound ? "badge-forge" : ""}">${forgeBind.bound ? "API" : "演示"}</span>
                </button>
              </div>
            </div>
          </div>

          ${personalHooksCardHtml}
        </div>

        <!-- Right Column: Divergence Calibration + Long-Term Memory + Turn Summaries + Web Search Logs + Tool Ledger -->
        <div class="console-col">
          ${divergenceCardHtml}

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title" style="color:#ddd6fe;">🧠 长期记忆编年史与每轮总结</h3>
              <button
                type="button"
                id="play-run-longterm-summary-btn"
                class="btn btn-xs btn-primary"
                ${isRunningLongTermSummary || isRunningTurn ? "disabled" : ""}
              >
                ${isRunningLongTermSummary ? "⏳ 总结中…" : "🧠 立即执行长期总结"}
              </button>
            </div>
            <div class="panel-body">
              <div class="longterm-meta-bar">
                <div class="longterm-meta-pills">
                  <span class="badge badge-longterm">上次总结：第 ${lastLongTurn} 回合</span>
                  <span class="badge badge-archivist">自动间隔：每 ${autoInterval} 轮</span>
                  <span class="badge">${longFacts.length} 条长期事实</span>
                </div>
                <span class="muted-text" style="font-size:11px;">当前第 ${Number(session.turnCount) || 0} 回合</span>
              </div>

              <div class="sub-section-title" style="margin-top:0;"><span>📜 长期记忆编年史 (longTermChronicle)</span></div>
              <div class="longterm-chronicle-box">${escapeHtml(longChronicle)}</div>

              <div class="sub-section-title"><span>📌 长期关键事实要点</span></div>
              ${factsHtml}

              <div class="sub-section-title"><span>🗂️ 每轮总结记录（倒序最新优先 · ${turnSummaries.length} 条）</span></div>
              ${turnSummariesHtml}

              <div class="sub-section-title"><span>📝 短期滚动摘要</span></div>
              <div class="memory-summary-box">${escapeHtml(shortSummary)}</div>
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title" style="color:#fde68a;">🌀 不可逆世界线大事记</h3>
              <span class="badge badge-director">${worldlineEvents.length} 条</span>
            </div>
            <div class="panel-body">
              ${worldlineEventsHtml}
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title" style="color:#fbcfe8;">🕸️ 人物关系演化图谱</h3>
              <span class="badge badge-actor">${relationshipGroups.length} 位人物</span>
            </div>
            <div class="panel-body">
              ${relGraphHtml}
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title" style="color:#7dd3fc;">🌐 联网规则转译记录</h3>
              <span class="badge badge-web">${totalWebLogsCount} 条</span>
            </div>
            <div class="panel-body">
              ${webLogsHtml}
            </div>
          </div>

          <div class="panel">
            <div class="panel-header">
              <h3 class="panel-title">🔧 工具调用账本</h3>
              <span class="badge">${toolLogs.length} 条</span>
            </div>
            <div class="panel-body">
              ${toolLedgerHtml}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ===== Active Roll Handlers (Inside Floating Roll Popover) ===== */
function setPendingRollAndClosePopover(rollObj) {
  pendingRoll = rollObj;
  rollPopoverOpen = false;
  appBus?.notify(`🎲 已挂载主动投点：${rollObj.label} → ${rollObj.outcome}`, "info");
  renderPlayView();
  containerEl?.querySelector("#play-action-input")?.focus();
}

function handleActiveAttrRoll(attrKey, attrLabel, attrValue) {
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return;

  const playMode = resolvePlayMode(moduleData);
  const bodyParts = ensureBodyParts(session.player || {}, moduleData);
  const penaltyInfo =
    typeof computeBodyPenaltyForCheck === "function"
      ? computeBodyPenaltyForCheck(bodyParts, attrKey || attrLabel)
      : { penalty: getBodyDebuffSummary(bodyParts).totalPenalty };
  const bodyPenalty = Number(penaltyInfo?.penalty) || 0;
  const augmentBonus = getBodyAugmentsSummary(bodyParts).totalBonus;
  const numVal = Number(attrValue) || (playMode === "tower_sim" ? 5 : 50);

  if (playMode === "tower_sim" && typeof universalCheck === "function") {
    const res = universalCheck(attrLabel, numVal, bodyPenalty, augmentBonus);
    setPendingRollAndClosePopover({
      kind: "universal_check",
      label: attrLabel,
      attrKey,
      attrValue: numVal,
      roll: res.diceSum ?? res.roll,
      total: res.total,
      outcome: res.outcome || "完成",
      text: res.text || `[${attrLabel}] 2d6 = ${res.total} · ${res.outcome}`,
      bodyPenalty,
      augmentBonus
    });
  } else {
    const res = cocSkillCheck(attrLabel, numVal, "regular");
    setPendingRollAndClosePopover({
      kind: "skill_check",
      label: attrLabel,
      attrKey,
      attrValue: numVal,
      roll: res.roll,
      total: res.roll,
      outcome: res.outcome || res.tier || "完成",
      text: res.text || `[${attrLabel}] 1d100 = ${res.roll} · ${res.outcome}`,
      bodyPenalty,
      augmentBonus
    });
  }
}

function handleActiveSkillRoll(skillName, skillVal) {
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return;

  const playMode = resolvePlayMode(moduleData);
  const bodyParts = ensureBodyParts(session.player || {}, moduleData);
  const penaltyInfo =
    typeof computeBodyPenaltyForCheck === "function"
      ? computeBodyPenaltyForCheck(bodyParts, skillName)
      : { penalty: getBodyDebuffSummary(bodyParts).totalPenalty };
  const bodyPenalty = Number(penaltyInfo?.penalty) || 0;
  const augmentBonus = getBodyAugmentsSummary(bodyParts).totalBonus;
  const numVal = Number(skillVal) || 50;

  if (playMode === "tower_sim" && numVal <= 12 && typeof universalCheck === "function") {
    const res = universalCheck(skillName, numVal, bodyPenalty, augmentBonus);
    setPendingRollAndClosePopover({
      kind: "universal_check",
      label: skillName,
      attrKey: skillName,
      attrValue: numVal,
      roll: res.diceSum ?? res.roll,
      total: res.total,
      outcome: res.outcome || "完成",
      text: res.text || `[${skillName}] 2d6 = ${res.total} · ${res.outcome}`,
      bodyPenalty,
      augmentBonus
    });
  } else {
    const res = cocSkillCheck(skillName, numVal, "regular");
    setPendingRollAndClosePopover({
      kind: "skill_check",
      label: skillName,
      attrKey: skillName,
      attrValue: numVal,
      roll: res.roll,
      total: res.roll,
      outcome: res.outcome || res.tier || "完成",
      text: res.text || `[${skillName}] 1d100 = ${res.roll} · ${res.outcome}`,
      bodyPenalty,
      augmentBonus
    });
  }
}

function handleActiveCustomDiceRoll(expr) {
  const cleanExpr = String(expr || "").trim() || "2d6";
  customDiceExpr = cleanExpr;
  try {
    const res = rollExpression(cleanExpr);
    setPendingRollAndClosePopover({
      kind: "custom_dice",
      label: res.expr || cleanExpr,
      attrKey: "",
      attrValue: 0,
      roll: res.total,
      total: res.total,
      outcome: `总计 ${res.total}`,
      text: res.text || `${res.expr || cleanExpr} = ${res.total}`,
      bodyPenalty: 0,
      augmentBonus: 0
    });
  } catch (err) {
    appBus?.notify(`骰式无效：${err?.message || cleanExpr}`, "warn");
  }
}

/* ===== Turn Execution ===== */
async function handleSubmitAction() {
  if (isRunningTurn) return;
  const textarea = containerEl?.querySelector("#play-action-input");
  const rawInput = (textarea ? textarea.value : draftActionText).trim();
  if (!rawInput) {
    appBus?.notify("请先输入你的角色行动、调查意图或对话内容", "warn");
    textarea?.focus();
    return;
  }

  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) {
    appBus?.notify("当前没有可用的模拟，请先返回塔中选择或新建模拟", "error");
    return;
  }

  const chapters = Array.isArray(moduleData.chapters) ? moduleData.chapters : [];
  const chapIdx = Math.max(0, Math.min(chapters.length - 1, session.currentChapterIndex || 0));
  const currentChapter = chapters[chapIdx] || { title: "序幕", objective: "" };
  const chapTitle = `第 ${chapIdx + 1} 章 · ${currentChapter.title}`;

  const attachedPendingRoll = pendingRoll ? { ...pendingRoll } : null;

  isRunningTurn = true;
  rollPopoverOpen = false;
  hideItemTooltip();
  activeStageKey = "archivist_pre";
  completedStages = new Set();
  skippedStages = new Set();
  webSearchUsedThisTurn = false;
  longTermSummaryUsedThisTurn = false;
  stageDetailText = attachedPendingRoll
    ? `正携主动投点【${attachedPendingRoll.label}】进入五引擎管线…`
    : "正在启动塔模拟五引擎协同管线…";

  draftActionText = "";
  pendingRoll = null;

  if (textarea) {
    textarea.value = "";
    textarea.disabled = true;
  }
  const sendBtn = containerEl?.querySelector("#play-send-btn");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "⏳ 推演中";
  }
  const pendingChipEl = containerEl?.querySelector("#play-pending-roll-chip");
  if (pendingChipEl) pendingChipEl.remove();

  // Optimistic player entry preview
  const streamEl = containerEl?.querySelector("#play-story-stream");
  if (streamEl) {
    const tempDiv = document.createElement("div");
    const optimisticContent = attachedPendingRoll
      ? `${rawInput}\n[主动投点：${attachedPendingRoll.text}]`
      : rawInput;
    tempDiv.innerHTML = renderStoryEntry({
      role: "player",
      turn: (session.turnCount || 0) + 1,
      content: optimisticContent,
      timestamp: new Date().toISOString()
    });
    streamEl.appendChild(tempDiv.firstElementChild);
    scrollStreamToBottom();
  }
  updatePipelineDomLive(chapTitle, currentChapter.objective);

  captureTurnSnapshot(session);

  try {
    const result = await runTrpgTurn({
      session,
      moduleData,
      playerInput: rawInput,
      pendingRoll: attachedPendingRoll,
      onStage: (stageName, detail) => {
        if (stageName === "web_search") {
          webSearchUsedThisTurn = true;
          skippedStages.delete("web_search");
        }
        if (stageName === "long_term_summary") {
          longTermSummaryUsedThisTurn = true;
          skippedStages.delete("long_term_summary");
        }
        const targetIdx = STAGE_ORDER.findIndex((s) => s.key === stageName);
        if (targetIdx > 0) {
          for (let i = 0; i < targetIdx; i++) {
            const prevKey = STAGE_ORDER[i].key;
            if (prevKey === "web_search" && !webSearchUsedThisTurn) {
              skippedStages.add("web_search");
            } else if (prevKey === "long_term_summary" && !longTermSummaryUsedThisTurn) {
              skippedStages.add("long_term_summary");
            } else {
              completedStages.add(prevKey);
            }
          }
        }
        activeStageKey = stageName;
        if (detail) {
          stageDetailText = detail;
        }
        updatePipelineDomLive(chapTitle, currentChapter.objective);
      }
    });

    if (result && result.session) {
      saveSession(result.session);
      setActiveSessionId(result.session.id);
    }

    if (Array.isArray(result?.newlyUnlockedCodex) && result.newlyUnlockedCodex.length > 0) {
      const labels = result.newlyUnlockedCodex
        .map((entry) => entry?.label || entry?.entryId || "")
        .filter(Boolean);
      if (labels.length > 0) {
        appBus?.notify(`📖 图鉴已解锁：${labels.join("、")}`, "codex");
      }
    }

    STAGE_ORDER.forEach((s) => {
      if (s.key === "web_search" && !webSearchUsedThisTurn) {
        skippedStages.add("web_search");
      } else if (s.key === "long_term_summary" && !longTermSummaryUsedThisTurn) {
        skippedStages.add("long_term_summary");
      } else {
        completedStages.add(s.key);
      }
    });
    activeStageKey = null;
    stageDetailText = longTermSummaryUsedThisTurn
      ? "本回合已完成剧情推演与长期记忆编年史汇总"
      : webSearchUsedThisTurn
        ? "本回合已完成联网规则转译与五引擎协同推演"
        : "本回合推演完成，等待下一次行动或点选行动选项";
  } catch (err) {
    console.error("[PlayView] runTrpgTurn failed:", err);
    stageDetailText = `推演中断：${err?.message || "未知错误"}`;
    appBus?.notify(`回合推演失败：${err?.message || "请检查 API 配置"}`, "error");
  } finally {
    isRunningTurn = false;
    renderPlayView();
    if (activeSubTab === "live") {
      scrollStreamToBottom();
      containerEl?.querySelector("#play-action-input")?.focus();
    }
  }
}

function setComposerTextExact(text) {
  const next = String(text || "");
  draftActionText = next;
  const textarea = containerEl?.querySelector("#play-action-input");
  if (textarea) {
    textarea.value = next;
    textarea.focus();
    textarea.setSelectionRange(next.length, next.length);
  }
  syncOptionChipsSelectedState();
}

function insertSnippetIntoComposer(snippet) {
  const textarea = containerEl?.querySelector("#play-action-input");
  const current = textarea ? textarea.value : draftActionText;
  const next = current.trim() ? `${current.trim()} ${snippet}` : snippet;
  setComposerTextExact(next);
}

function handleShowItemToNpc(normItem, npcName) {
  if (!normItem) return;
  const name = getItemNameSafe(normItem);
  const target = String(npcName || "").trim();
  const promptText = target
    ? `【出示物品：${name}】向 ${target} 出示并观察其反应`
    : `【出示物品：${name}】举起并展示此物，观察周围动静`;
  expandedInvIdx = null;
  showTargetNpcIdx = null;
  hideItemTooltip();
  renderPlayView();
  setComposerTextExact(promptText);
  appBus?.notify(`👁️ 已填入向${target || "周围"}出示「${name}」的行动`, "info");
}

function handleBindItemToComposer(normItem) {
  if (!normItem) return;
  const name = getItemNameSafe(normItem);
  const effectShort = truncateShortEffect(normItem.effect);
  const tag = `【结合物品：${name}（${effectShort}）】`;
  const textarea = containerEl?.querySelector("#play-action-input");
  const current = (textarea ? textarea.value : draftActionText).trim();
  const next = current ? `${current} ${tag}` : tag;
  expandedInvIdx = null;
  showTargetNpcIdx = null;
  hideItemTooltip();
  renderPlayView();
  setComposerTextExact(next);
  appBus?.notify(`🔗 已将「${name}」追加结合至当前行动`, "info");
}

function handleCompleteItemCombo(targetName, targetPartLabel = "") {
  if (!comboSourceItem) return;
  const sourceName = comboSourceItem.name;
  const cleanTarget = String(targetName || "").trim();
  if (!cleanTarget) return;
  const displayTarget = targetPartLabel ? `${targetPartLabel}·${cleanTarget}` : cleanTarget;
  const text = `【物品组合/强化】尝试将「${sourceName}」与「${displayTarget}」结合使用或临时改造，看看会产生什么新效果`;
  comboSourceItem = null;
  expandedInvIdx = null;
  showTargetNpcIdx = null;
  hideItemTooltip();
  renderPlayView();
  setComposerTextExact(text);
  appBus?.notify(`⚗️ 已生成「${sourceName} × ${displayTarget}」组合行动`, "success");
}

async function handleRefreshActionOptions() {
  if (isRefreshingOptions || isRunningTurn) return;
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) {
    appBus?.notify("当前没有可用的模拟存档", "warn");
    return;
  }

  isRefreshingOptions = true;
  renderPlayView();

  try {
    if (typeof refreshActionOptions !== "function") {
      throw new Error("引擎尚未提供 refreshActionOptions 接口");
    }
    const res = await refreshActionOptions({ session, moduleData });
    if (res?.options && Array.isArray(res.options)) {
      session.currentOptions = res.options;
      saveSession(session);
    }
    const modeTag = res?.usedMock ? "离线变体" : "API 推演";
    appBus?.notify(`🔄 已换一批行动选项（${modeTag}）`, "success");
  } catch (err) {
    console.error("[PlayView] refreshActionOptions failed:", err);
    appBus?.notify(`换一批选项失败：${err?.message || "请稍后重试"}`, "warn");
  } finally {
    isRefreshingOptions = false;
    renderPlayView();
  }
}

function handleWebSearchPrefixHelper() {
  const textarea = containerEl?.querySelector("#play-action-input");
  const current = (textarea ? textarea.value : draftActionText).trim();
  const prefix = "【联网考据】请检索并按当前规则转译：";

  if (!current) {
    const template = `${prefix}「」——`;
    draftActionText = template;
    if (textarea) {
      textarea.value = template;
      textarea.focus();
      const caret = prefix.length + 1;
      textarea.setSelectionRange(caret, caret);
    }
  } else if (!current.startsWith("【联网考据】")) {
    const next = `${prefix}${current}`;
    draftActionText = next;
    if (textarea) {
      textarea.value = next;
      textarea.focus();
      textarea.setSelectionRange(next.length, next.length);
    }
  } else {
    textarea?.focus();
  }
  appBus?.notify("已插入联网考据前缀，输入原著词条或冷门概念即可触发检索转译", "info");
}

function triggerDownload(filename, content) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function handleExportCurrentModule() {
  const { moduleData } = resolveActiveContext();
  if (!moduleData) {
    appBus?.notify("当前没有可导出的模组", "warn");
    return;
  }
  try {
    const exported = exportTowerSimPackage(moduleData);
    triggerDownload(exported.filename, exported.content);
    appBus?.notify(`已导出便携模组包：${exported.filename}`, "success");
  } catch (err) {
    appBus?.notify(`导出 .towersim 失败：${err?.message || "未知错误"}`, "error");
  }
}

function handleRollbackPrevTurn() {
  if (isRunningTurn) {
    appBus?.notify("当前回合正在推演中，请稍后再回溯", "warn");
    return;
  }
  const { session } = resolveActiveContext();
  if (!session) return;
  const snaps = Array.isArray(session.snapshots) ? session.snapshots : [];
  if (snaps.length === 0 || (session.turnCount || 0) <= 0) {
    appBus?.notify("当前还没有可回溯的历史回合快照", "warn");
    return;
  }
  const targetTurn = Math.max(0, (session.turnCount || 1) - 1);
  const res = rollbackSessionToTurn(session, targetTurn);
  if (res.ok) {
    saveSession(res.session);
    pendingRoll = null;
    stageDetailText = `已回溯至第 ${targetTurn} 回合，可重新选择行动分支`;
    appBus?.notify(res.message || `已回溯至第 ${targetTurn} 回合`, "success");
    renderPlayView();
  } else {
    appBus?.notify(res.message || "回溯失败", "warn");
  }
}

function handleRestartSimulation() {
  if (isRunningTurn) {
    appBus?.notify("当前回合正在推演中，请稍后再操作", "warn");
    return;
  }
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return;

  const ok = window.confirm(
    `确定要重开 ${formatSessionBadgeText(session, moduleData)} 吗？\n当前回合历史将被清空并回到开篇第 0 回合。`
  );
  if (!ok) return;

  const fresh = createSessionFromModule(moduleData, {
    visionMode: session.visionMode || "fog",
    simNumber: session.simNumber || 1,
    ruleStrictness: session.ruleStrictness,
    canonDeviation: session.canonDeviation,
    timelineAnchor: session.timelineAnchor,
    characterOrigin: session.characterOrigin,
    playingAsNpcId: session.playingAsNpcId,
    enableCharacterGrowth: session.enableCharacterGrowth === true,
    enableRandomEvents: session.enableRandomEvents === true,
    randomEventFrequency: session.randomEventFrequency || "medium"
  });
  fresh.id = session.id;
  fresh.displayLabel = formatSessionBadgeText(session, moduleData);
  saveSession(fresh);
  setActiveSessionId(fresh.id);

  pendingRoll = null;
  draftActionText = "";
  expandedInvIdx = null;
  showTargetNpcIdx = null;
  comboSourceItem = null;
  completedStages = new Set();
  skippedStages = new Set();
  webSearchUsedThisTurn = false;
  longTermSummaryUsedThisTurn = false;
  activeStageKey = null;
  stageDetailText = "已重开本次模拟，回到序幕";
  activeSubTab = "live";
  hideItemTooltip();
  appBus?.notify(`🔄 已重开 ${fresh.displayLabel}`, "success");
  renderPlayView();
}

function handleExportReplay() {
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) {
    appBus?.notify("当前没有可导出的战报", "warn");
    return;
  }
  try {
    const html = exportReplayHtml(session, moduleData);
    const safeTitle = cleanTitle(moduleData.title || "塔模拟").replace(/[<>:"/\\|?*]/g, "");
    const fname = `塔模拟战报_${safeTitle}_第${session.simNumber || 1}次模拟_T${session.turnCount || 0}.html`;
    triggerFileDownload(fname, html, "text/html;charset=utf-8");
    appBus?.notify(`已导出精排 HTML 战报：${fname}`, "success");
  } catch (err) {
    appBus?.notify(`导出战报失败：${err?.message || "未知错误"}`, "error");
  }
}

function handleEquipBodyAugment() {
  const partSelect = containerEl?.querySelector("#console-aug-part");
  const nameInput = containerEl?.querySelector("#play-aug-name");
  const effectInput = containerEl?.querySelector("#play-aug-effect");
  const bonusInput = containerEl?.querySelector("#play-aug-bonus");

  const partKey = partSelect?.value || consoleAugmentPartKey || "torso";
  const name = (nameInput?.value || "").trim();
  const effect = (effectInput?.value || "").trim() || "局部防护与强化改装";
  const bonus = Number.isFinite(Number(bonusInput?.value)) ? Number(bonusInput.value) : 0;

  if (!name) {
    appBus?.notify("请输入装备或部位改造的名称", "warn");
    nameInput?.focus();
    return;
  }

  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return;

  consoleAugmentPartKey = partKey;
  const res = executeToolCall(session, moduleData, "equip_body_augment", {
    part: partKey,
    name,
    effect,
    bonus
  });

  if (res?.ok) {
    saveSession(session);
    appBus?.notify(res.summary || `已为该部位挂载【${name}】`, "success");
    renderPlayView();
  } else {
    appBus?.notify(res?.summary || "挂载装备/改造失败", "warn");
  }
}

function handleRemoveBodyAugment(partKey, name) {
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return;
  const res = executeToolCall(session, moduleData, "remove_body_augment", {
    part: partKey,
    name
  });
  if (res?.ok) {
    saveSession(session);
    appBus?.notify(res.summary || `已卸下【${name}】`, "info");
    renderPlayView();
  } else {
    appBus?.notify(res?.summary || "卸下装备失败", "warn");
  }
}

async function handleRunLongTermSummaryNow() {
  if (isRunningLongTermSummary || isRunningTurn) return;
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) {
    appBus?.notify("当前没有可用的模拟存档", "warn");
    return;
  }

  isRunningLongTermSummary = true;
  renderPlayView();

  try {
    const res = await runLongTermSummaryNow({
      session,
      moduleData,
      onStage: (stage, detail) => {
        if (detail) stageDetailText = detail;
      }
    });

    saveSession(session);
    if (res && res.ok) {
      const modeTag = res.usedMock ? "离线整合" : "API 总结";
      const wlCount = Array.isArray(res.worldlineEvents)
        ? res.worldlineEvents.length
        : Array.isArray(session.memory?.worldlineEvents)
          ? session.memory.worldlineEvents.length
          : 0;
      const relCount = Array.isArray(res.relationshipTimeline)
        ? res.relationshipTimeline.length
        : Array.isArray(session.memory?.relationshipTimeline)
          ? session.memory.relationshipTimeline.length
          : 0;
      const divCheck = res.majorDivergenceCheck;
      if (divCheck?.hasMajorDivergence) {
        appBus?.notify(
          `⚠️ 检测到剧情偏移（${divCheck.divergenceLevel || "注意"}）：已生成临时校准指令，请在「中枢与账本」审阅`,
          "warn"
        );
      } else {
        appBus?.notify(
          `🧠 长期记忆总结完成（截至第 ${res.turn ?? session.turnCount ?? 0} 回合 · ${modeTag} · 世界线 ${wlCount} / 关系节点 ${relCount} 已同步）`,
          "success"
        );
      }
    } else {
      appBus?.notify("长期记忆总结已完成（未返回额外内容）", "info");
    }
  } catch (err) {
    console.error("[PlayView] runLongTermSummaryNow failed:", err);
    appBus?.notify(`长期记忆总结失败：${err?.message || "未知错误"}`, "error");
  } finally {
    isRunningLongTermSummary = false;
    renderPlayView();
  }
}

/* ===== v1.6 Random Side Event / Character Growth / Divergence Handlers ===== */
async function handleTriggerRandomEvent() {
  if (isRunningTurn || isTriggeringRandomEvent) return;
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) {
    appBus?.notify("当前没有可用的模拟存档", "warn");
    return;
  }

  isTriggeringRandomEvent = true;
  renderPlayView();

  try {
    if (typeof triggerRandomSideEvent !== "function") {
      throw new Error("引擎尚未提供 triggerRandomSideEvent 接口");
    }
    const res = await triggerRandomSideEvent({
      session,
      moduleData,
      onStage: (_stage, detail) => {
        if (detail) stageDetailText = detail;
      }
    });
    saveSession(session);
    const modeTag = res?.usedMock ? "离线生成" : "API 推演";
    const evTitle = res?.eventTitle || "突发偶遇";
    const evType = res?.eventType ? ` · ${res.eventType}` : "";
    appBus?.notify(`⚔️ 已触发偶遇：${evTitle}${evType}（${modeTag}）`, "success");
  } catch (err) {
    console.error("[PlayView] triggerRandomSideEvent failed:", err);
    appBus?.notify(`触发随机事件失败：${err?.message || "请检查 API 配置"}`, "error");
  } finally {
    isTriggeringRandomEvent = false;
    renderPlayView();
    if (activeSubTab === "live") {
      scrollStreamToBottom();
    }
  }
}

function handleAllocateGrowthPoint(attrKey) {
  if (!attrKey) return;
  const { session } = resolveActiveContext();
  if (!session) return;
  try {
    const res = allocateGrowthPoint(session, attrKey);
    if (res?.ok) {
      saveSession(session);
      appBus?.notify(res.message || `已提升属性至 ${res.newValue}（剩余 ${res.remainingPoints} 点）`, "success");
      renderPlayView();
    } else {
      appBus?.notify(res?.message || "当前没有可分配的成长点", "warn");
    }
  } catch (err) {
    appBus?.notify(`分配成长点失败：${err?.message || "未知错误"}`, "error");
  }
}

function handleSnapshotGrownCharacter() {
  const { session } = resolveActiveContext();
  if (!session) return;
  try {
    const saved = snapshotGrownPlayerToCharacterCard(session);
    const cardName = saved?.name || session.player?.name || "成长后角色";
    appBus?.notify(`🪪 已另存为新人物卡「${cardName}」（未覆盖原卡），请前往「👤 人物卡」查看`, "success");
  } catch (err) {
    appBus?.notify(`另存人物卡失败：${err?.message || "未知错误"}`, "error");
  }
}

function handleSaveTemporaryCorrection() {
  const { session } = resolveActiveContext();
  if (!session) return;
  const input = containerEl?.querySelector("#play-temp-correction-input");
  const text = String(input?.value || "").trim();
  if (!session.memory || typeof session.memory !== "object") session.memory = {};
  session.memory.activeTemporaryCorrection = text;
  saveSession(session);
  appBus?.notify(
    text ? "💾 已保存临时校准指令，将在后续 Director 推演中自动注入" : "已清空临时校准指令",
    text ? "success" : "info"
  );
  renderPlayView();
}

function handleClearTemporaryCorrection() {
  const { session } = resolveActiveContext();
  if (!session) return;
  if (!session.memory || typeof session.memory !== "object") session.memory = {};
  session.memory.activeTemporaryCorrection = "";
  if (Array.isArray(session.memory.divergenceAlerts)) {
    session.memory.divergenceAlerts = session.memory.divergenceAlerts.map((a) =>
      a ? { ...a, resolved: true } : a
    );
  }
  saveSession(session);
  appBus?.notify("✕ 已解除临时校准指令并标记偏移提示为已处理", "info");
  renderPlayView();
}

function ensureGlobalPopoverDismiss() {
  if (globalDismissBound) return;
  globalDismissBound = true;

  document.addEventListener("scroll", hideItemTooltip, true);

  document.addEventListener("click", (e) => {
    if (!e.target?.closest?.("[data-inv-idx], [data-codex-item-idx]")) {
      hideItemTooltip();
    }
    if (!rollPopoverOpen || !containerEl) return;
    const popover = containerEl.querySelector("#play-roll-popover");
    const toggleBtn = containerEl.querySelector("#play-roll-popover-btn");
    if (!popover) return;
    if (popover.contains(e.target) || (toggleBtn && toggleBtn.contains(e.target))) {
      return;
    }
    rollPopoverOpen = false;
    popover.hidden = true;
    toggleBtn?.classList.remove("is-open");
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideItemTooltip();
      if (rollPopoverOpen && containerEl) {
        rollPopoverOpen = false;
        const popover = containerEl.querySelector("#play-roll-popover");
        const toggleBtn = containerEl.querySelector("#play-roll-popover-btn");
        if (popover) popover.hidden = true;
        toggleBtn?.classList.remove("is-open");
      }
    }
  });
}

function bindEvents() {
  if (!containerEl) return;

  // Level-2 Sub-Header: Back to Tower
  containerEl.querySelector("#sim-back-tower-btn")?.addEventListener("click", () => {
    rollPopoverOpen = false;
    hideItemTooltip();
    appBus?.switchTab?.("tower");
  });

  // Level-2 Sub-Header: Switch parallel simulation
  containerEl.querySelector("#play-session-select")?.addEventListener("change", (e) => {
    const sessId = e.target.value;
    if (!sessId) return;
    pendingRoll = null;
    rollPopoverOpen = false;
    expandedInvIdx = null;
    showTargetNpcIdx = null;
    comboSourceItem = null;
    hideItemTooltip();
    completedStages = new Set();
    skippedStages = new Set();
    webSearchUsedThisTurn = false;
    longTermSummaryUsedThisTurn = false;
    activeStageKey = null;
    stageDetailText = "已切换至目标模拟，等待下一次行动";
    if (appBus?.enterSimulation) {
      appBus.enterSimulation(sessId, activeSubTab);
    } else {
      appBus?.selectSession?.(sessId);
    }
  });

  // Level-2 Sub-Tab Switching ("live" | "codex" | "console")
  containerEl.querySelectorAll("[data-sim-subtab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.simSubtab;
      if (next && VALID_SUB_TABS.has(next)) {
        setPlaySubTab(next);
      }
    });
  });

  // ===== Live Sub-Tab Bindings =====
  if (activeSubTab === "live") {
    // Pure SVG 6-part click selection
    containerEl.querySelectorAll("[data-body-part]").forEach((el) => {
      const selectPart = () => {
        const key = el.dataset.bodyPart;
        if (!key || !BODY_PART_ORDER.includes(key)) return;
        selectedBodyPartKey = key;
        renderPlayView();
      };
      el.addEventListener("click", selectPart);
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectPart();
        }
      });
    });

    // Compact hook & level badges jump to Console Ledger
    containerEl.querySelector("#sim-char-hooks-btn")?.addEventListener("click", () => {
      setPlaySubTab("console");
    });
    containerEl.querySelector("#sim-char-lv-btn")?.addEventListener("click", () => {
      setPlaySubTab("console");
    });

    // Collapsible Inventory Toggle, hover tooltip, quick-action drawer & combo mode
    const { session: liveSession, moduleData: liveModuleData } = resolveActiveContext();
    const presentNpcs = getPresentNpcs(liveSession, liveModuleData);

    containerEl.querySelector("#play-inventory-toggle")?.addEventListener("click", () => {
      hideItemTooltip();
      inventoryOpen = !inventoryOpen;
      if (!inventoryOpen) {
        expandedInvIdx = null;
        showTargetNpcIdx = null;
      }
      renderPlayView();
    });

    // Combo cancel banner or cancel button on source item
    containerEl.querySelector("#inv-combo-cancel-btn")?.addEventListener("click", () => {
      comboSourceItem = null;
      hideItemTooltip();
      renderPlayView();
    });
    containerEl.querySelectorAll("[data-combo-cancel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        comboSourceItem = null;
        hideItemTooltip();
        renderPlayView();
      });
    });

    // Click item main button: either complete combo (when combo mode active) or toggle quick-action drawer
    containerEl.querySelectorAll("[data-inv-toggle-drawer]").forEach((btn) => {
      const idx = Number(btn.dataset.invIdx);
      const normItem = Number.isFinite(idx) ? inventoryTooltipItems[idx] : null;
      if (normItem) {
        btn.addEventListener("mouseenter", () => {
          if (!comboSourceItem) showItemTooltipForElement(btn, normItem);
        });
        btn.addEventListener("focus", () => {
          if (!comboSourceItem) showItemTooltipForElement(btn, normItem);
        });
        btn.addEventListener("mouseleave", hideItemTooltip);
        btn.addEventListener("blur", hideItemTooltip);
      }
      btn.addEventListener("click", () => {
        hideItemTooltip();
        if (!normItem) return;
        if (comboSourceItem) {
          if (comboSourceItem.source === "inv" && comboSourceItem.index === idx) {
            comboSourceItem = null;
          } else {
            handleCompleteItemCombo(getItemNameSafe(normItem));
            return;
          }
          renderPlayView();
          return;
        }
        if (expandedInvIdx === idx) {
          expandedInvIdx = null;
          showTargetNpcIdx = null;
        } else {
          expandedInvIdx = idx;
          showTargetNpcIdx = null;
        }
        renderPlayView();
      });
    });

    // Preserved 1-click "使用" button
    containerEl.querySelectorAll("[data-use-item]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        hideItemTooltip();
        const itemName = btn.dataset.useItem;
        if (itemName) insertSnippetIntoComposer(`我使用「${itemName}」`);
      });
    });

    // Explicit "组合" target button on another inventory item
    containerEl.querySelectorAll("[data-combo-target-inv]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.comboTargetInv);
        const normItem = Number.isFinite(idx) ? inventoryTooltipItems[idx] : null;
        if (normItem) {
          handleCompleteItemCombo(getItemNameSafe(normItem));
        }
      });
    });

    // Equipped body-part augment target button during combo mode
    containerEl.querySelectorAll("[data-combo-target-aug-name]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleCompleteItemCombo(btn.dataset.comboTargetAugName, btn.dataset.comboTargetAugPart || "");
      });
    });

    // Hide hover tooltip whenever pointer/focus enters the action drawer or its buttons
    containerEl.querySelectorAll(".inv-action-drawer, .inv-act-btn").forEach((el) => {
      el.addEventListener("mouseenter", hideItemTooltip);
      el.addEventListener("mousedown", hideItemTooltip);
      el.addEventListener("focusin", hideItemTooltip);
    });

    // Quick-action drawer buttons: Show / Bind / Combo
    containerEl.querySelectorAll("[data-inv-act]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        hideItemTooltip();
        const act = btn.dataset.invAct;
        const idx = Number(btn.dataset.invActIdx);
        const normItem = Number.isFinite(idx) ? inventoryTooltipItems[idx] : null;
        if (!normItem) return;

        if (act === "show") {
          if (presentNpcs.length === 0) {
            handleShowItemToNpc(normItem, "");
          } else if (presentNpcs.length === 1) {
            handleShowItemToNpc(normItem, presentNpcs[0].name);
          } else {
            showTargetNpcIdx = showTargetNpcIdx === idx ? null : idx;
            renderPlayView();
          }
        } else if (act === "bind") {
          handleBindItemToComposer(normItem);
        } else if (act === "combo") {
          comboSourceItem = {
            source: "inv",
            index: idx,
            name: getItemNameSafe(normItem),
            effect: normItem.effect || ""
          };
          expandedInvIdx = null;
          showTargetNpcIdx = null;
          renderPlayView();
          appBus?.notify(`⚗️ 已进入组合模式：请再点选一件背包物品或部位装备`, "info");
        }
      });
    });

    // Inline multi-NPC target picker buttons for "👁️ 出示"
    containerEl.querySelectorAll("[data-show-npc]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.showItemIdx);
        const normItem = Number.isFinite(idx) ? inventoryTooltipItems[idx] : null;
        if (normItem) {
          handleShowItemToNpc(normItem, btn.dataset.showNpc || "");
        }
      });
    });

    // Role-tailored action options chips (1 / 2 / 3) & Refresh button
    const currentOpts = resolveCurrentOptions(liveSession);
    containerEl.querySelectorAll(".action-option-chip[data-option-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const optId = Number(btn.dataset.optionId);
        const opt = currentOpts.find((o) => o.id === optId);
        if (opt) handleActionOptionClick(opt);
      });
    });
    containerEl.querySelector("#play-refresh-options-btn")?.addEventListener("click", handleRefreshActionOptions);

    // Present NPC quick talk pill
    containerEl.querySelectorAll("[data-talk-npc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const npcName = btn.dataset.talkNpc;
        if (npcName) insertSnippetIntoComposer(`我对${npcName}说道：`);
      });
    });

    // Active Roll Popover Toggle & Close
    containerEl.querySelector("#play-roll-popover-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      rollPopoverOpen = !rollPopoverOpen;
      const popover = containerEl.querySelector("#play-roll-popover");
      const toggleBtn = containerEl.querySelector("#play-roll-popover-btn");
      if (popover) popover.hidden = !rollPopoverOpen;
      toggleBtn?.classList.toggle("is-open", rollPopoverOpen);
    });

    containerEl.querySelector("#play-roll-popover-close")?.addEventListener("click", () => {
      rollPopoverOpen = false;
      const popover = containerEl.querySelector("#play-roll-popover");
      const toggleBtn = containerEl.querySelector("#play-roll-popover-btn");
      if (popover) popover.hidden = true;
      toggleBtn?.classList.remove("is-open");
    });

    // Active Roll: Attribute buttons
    containerEl.querySelectorAll("[data-roll-attr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleActiveAttrRoll(btn.dataset.attrKey, btn.dataset.attrLabel, btn.dataset.attrVal);
      });
    });

    // Active Roll: Skill buttons
    containerEl.querySelectorAll("[data-roll-skill]").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleActiveSkillRoll(btn.dataset.skillName, btn.dataset.skillVal);
      });
    });

    // Active Roll: Custom Dice Presets & Input
    containerEl.querySelectorAll("[data-custom-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleActiveCustomDiceRoll(btn.dataset.customPreset);
      });
    });

    const customInput = containerEl.querySelector("#play-custom-dice-input");
    if (customInput) {
      customInput.addEventListener("input", (e) => {
        customDiceExpr = e.target.value;
      });
      customInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          handleActiveCustomDiceRoll(customInput.value);
        }
      });
    }
    containerEl.querySelector("#play-custom-dice-roll-btn")?.addEventListener("click", () => {
      handleActiveCustomDiceRoll(customInput ? customInput.value : customDiceExpr);
    });

    // Clear Pending Roll Chip
    containerEl.querySelector("#play-pending-roll-clear")?.addEventListener("click", () => {
      pendingRoll = null;
      renderPlayView();
    });

    // Web Search Prefix Helper & Random Side Event Button
    containerEl.querySelector("#play-web-search-helper-btn")?.addEventListener("click", handleWebSearchPrefixHelper);
    containerEl.querySelector("#play-random-event-btn")?.addEventListener("click", handleTriggerRandomEvent);

    // Composer Textarea & Submit
    const textarea = containerEl.querySelector("#play-action-input");
    if (textarea) {
      textarea.addEventListener("input", (e) => {
        draftActionText = e.target.value;
        syncOptionChipsSelectedState();
      });
      textarea.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          handleSubmitAction();
        }
      });
    }
    containerEl.querySelector("#play-send-btn")?.addEventListener("click", handleSubmitAction);
  }

  // ===== Console Sub-Tab Bindings =====
  if (activeSubTab === "console") {
    containerEl.querySelector("#play-run-longterm-summary-btn")?.addEventListener("click", handleRunLongTermSummaryNow);
    containerEl.querySelector("#play-save-correction-btn")?.addEventListener("click", handleSaveTemporaryCorrection);
    containerEl.querySelector("#play-clear-correction-btn")?.addEventListener("click", handleClearTemporaryCorrection);

    containerEl.querySelector("#console-toggle-growth")?.addEventListener("change", (e) => {
      const { session } = resolveActiveContext();
      if (!session) return;
      session.enableCharacterGrowth = Boolean(e.target.checked);
      saveSession(session);
      appBus?.notify(
        session.enableCharacterGrowth ? "🌱 已开启本局人物卡成长系统" : "已关闭本局人物卡成长系统（保留已有进度）",
        "info"
      );
      renderPlayView();
    });

    containerEl.querySelector("#console-toggle-random-events")?.addEventListener("change", (e) => {
      const { session } = resolveActiveContext();
      if (!session) return;
      session.enableRandomEvents = Boolean(e.target.checked);
      saveSession(session);
      appBus?.notify(
        session.enableRandomEvents ? "⚔️ 已开启非主线随机事件池，底部输入栏已显示「偶遇」按钮" : "已关闭非主线随机事件池",
        "info"
      );
      renderPlayView();
    });

    containerEl.querySelectorAll("[data-rand-freq]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const freq = btn.dataset.randFreq;
        if (!["low", "medium", "high"].includes(freq)) return;
        const { session } = resolveActiveContext();
        if (!session) return;
        session.randomEventFrequency = freq;
        saveSession(session);
        const labelMap = { low: "低频", medium: "中频", high: "高频" };
        appBus?.notify(`🎲 随机事件频率已调整为：${labelMap[freq]}`, "info");
        renderPlayView();
      });
    });

    containerEl.querySelectorAll("[data-alloc-attr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleAllocateGrowthPoint(btn.dataset.allocAttr);
      });
    });

    containerEl.querySelector("#play-snapshot-grown-card-btn")?.addEventListener("click", handleSnapshotGrownCharacter);
    const strictSlider = containerEl.querySelector("#play-strictness-slider");
    const strictValEl = containerEl.querySelector("#play-strictness-val");
    if (strictSlider) {
      const syncStrict = () => {
        const val = Number(strictSlider.value);
        if (strictValEl) strictValEl.textContent = `${val} · ${describeStrictness(val)}`;
        const { session } = resolveActiveContext();
        if (session) {
          session.ruleStrictness = val;
          saveSession(session);
        }
      };
      strictSlider.addEventListener("input", syncStrict);
      strictSlider.addEventListener("change", syncStrict);
    }

    const devSlider = containerEl.querySelector("#play-deviation-slider");
    const devValEl = containerEl.querySelector("#play-deviation-val");
    if (devSlider) {
      const syncDev = () => {
        const val = Number(devSlider.value);
        if (devValEl) devValEl.textContent = `${val} · ${describeDeviation(val)}`;
        const { session } = resolveActiveContext();
        if (session) {
          session.canonDeviation = val;
          saveSession(session);
        }
      };
      devSlider.addEventListener("input", syncDev);
      devSlider.addEventListener("change", syncDev);
    }

    containerEl.querySelector("#play-rollback-btn")?.addEventListener("click", handleRollbackPrevTurn);
    containerEl.querySelector("#play-restart-btn")?.addEventListener("click", handleRestartSimulation);
    containerEl.querySelector("#play-replay-btn")?.addEventListener("click", handleExportReplay);
    containerEl.querySelector("#play-export-btn")?.addEventListener("click", handleExportCurrentModule);

    containerEl.querySelector("#console-aug-part")?.addEventListener("change", (e) => {
      consoleAugmentPartKey = e.target.value || "torso";
    });
    containerEl.querySelector("#play-aug-submit")?.addEventListener("click", handleEquipBodyAugment);
    containerEl.querySelector("#play-aug-name")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        handleEquipBodyAugment();
      }
    });
    containerEl.querySelectorAll("[data-remove-augment]").forEach((btn) => {
      btn.addEventListener("click", () => {
        handleRemoveBodyAugment(btn.dataset.augPart, btn.dataset.augName);
      });
    });

    containerEl.querySelectorAll("[data-jump-settings]").forEach((el) => {
      el.addEventListener("click", () => {
        appBus?.switchTab?.("settings");
      });
    });
  }
}

export function runQuickTool(toolName, args) {
  const { session, moduleData } = resolveActiveContext();
  if (!session || !moduleData) return null;
  const res = executeToolCall(session, moduleData, toolName, args);
  if (res?.mutated) {
    saveSession(session);
    renderPlayView();
  }
  return res;
}

export function setPlaySubTab(subTab) {
  const next = VALID_SUB_TABS.has(subTab) ? subTab : "live";
  activeSubTab = next;
  rollPopoverOpen = false;
  hideItemTooltip();
  renderPlayView();
}

export function initPlayView(el, bus) {
  containerEl = el;
  appBus = bus;
  injectPlayV13Styles();
  injectPlayV14Styles();
  injectPlayV15Styles();
  ensureGlobalPopoverDismiss();
  renderPlayView();
}

export function renderPlayView() {
  if (!containerEl) return;
  injectPlayV13Styles();
  injectPlayV14Styles();
  injectPlayV15Styles();

  const { sessions, session, moduleData } = resolveActiveContext();

  if (!session || !moduleData) {
    containerEl.innerHTML = `
      <div class="sim-workspace">
        <div class="sim-subbar">
          <div class="sim-subbar-left">
            <button type="button" class="sim-back-btn" id="sim-empty-back-tower">← 返回塔</button>
            <span class="sim-title-badge">🗼 暂无进行中的模拟</span>
          </div>
        </div>
        <div class="sim-subpage-scroll">
          <div class="empty-state" style="max-width:560px;margin:40px auto;padding:42px 24px;">
            <h3 style="color:var(--text-gold);margin-bottom:8px;">🗼 当前尚未进入任何模拟</h3>
            <p class="muted-text" style="margin-bottom:18px;">请返回「🗼 塔」中枢选择已有模拟存档，或开启一次全新的塔模拟冒险。</p>
            <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="play-go-tower">🗼 返回塔中枢</button>
              <button type="button" class="btn btn-secondary" id="play-go-modules">📦 前往模组库</button>
            </div>
          </div>
        </div>
      </div>
    `;
    containerEl.querySelector("#sim-empty-back-tower")?.addEventListener("click", () => appBus?.switchTab?.("tower"));
    containerEl.querySelector("#play-go-tower")?.addEventListener("click", () => appBus?.switchTab?.("tower"));
    containerEl.querySelector("#play-go-modules")?.addEventListener("click", () => appBus?.switchTab?.("modules"));
    return;
  }

  const isOmniscient = session.visionMode === "omniscient";
  const simBadgeText = formatSessionBadgeText(session, moduleData);
  const currentLoc = session.currentLocation || moduleData.chapters?.[0]?.location || "未知场景";

  const sessionSwitcherHtml =
    sessions.length > 1
      ? `
        <select id="play-session-select" class="sim-switcher-select" aria-label="切换平行模拟" title="快速切换其他平行模拟">
          ${sessions
            .map((s) => {
              const m = getModuleById(s.moduleId);
              return `<option value="${escapeHtml(s.id)}" ${s.id === session.id ? "selected" : ""}>${escapeHtml(formatSessionOptionLabel(s, m))}</option>`;
            })
            .join("")}
        </select>
      `
      : "";

  let bodyHtml = "";
  if (activeSubTab === "live") {
    bodyHtml = renderLiveSubTab(session, moduleData);
  } else if (activeSubTab === "codex") {
    bodyHtml = `<div id="sim-codex-host" class="sim-subpage-scroll"></div>`;
  } else {
    bodyHtml = renderConsoleSubTab(session, moduleData);
  }

  containerEl.innerHTML = `
    <div class="sim-workspace">
      <!-- Level-2 Compact Single-Line Sub-Header -->
      <header class="sim-subbar">
        <div class="sim-subbar-left">
          <button type="button" class="sim-back-btn" id="sim-back-tower-btn">← 返回塔</button>
          <span class="sim-title-badge" title="${escapeHtml(simBadgeText)}">${escapeHtml(simBadgeText)}</span>
          ${sessionSwitcherHtml}
          <span class="sim-meta-pill ${isOmniscient ? "vision-omniscient" : "vision-fog"}">
            ${isOmniscient ? "👁️ 全知" : "☁️ 迷雾"}
          </span>
          <span class="sim-meta-pill loc-pill" title="当前所在：${escapeHtml(currentLoc)}">
            📍 ${escapeHtml(currentLoc)}
          </span>
        </div>

        <nav class="sim-subbar-tabs" role="tablist" aria-label="模拟内部页面">
          <button
            type="button"
            class="sim-subtab-btn ${activeSubTab === "live" ? "active" : ""}"
            data-sim-subtab="live"
            role="tab"
            aria-selected="${String(activeSubTab === "live")}"
          >
            📜 模拟中
          </button>
          <button
            type="button"
            class="sim-subtab-btn ${activeSubTab === "codex" ? "active" : ""}"
            data-sim-subtab="codex"
            role="tab"
            aria-selected="${String(activeSubTab === "codex")}"
          >
            📖 图鉴
          </button>
          <button
            type="button"
            class="sim-subtab-btn ${activeSubTab === "console" ? "active" : ""}"
            data-sim-subtab="console"
            role="tab"
            aria-selected="${String(activeSubTab === "console")}"
          >
            ⚙️ 中枢与账本
          </button>
        </nav>
      </header>

      ${bodyHtml}
    </div>
  `;

  bindEvents();

  if (activeSubTab === "codex") {
    const codexHost = containerEl.querySelector("#sim-codex-host");
    if (codexHost) {
      initCodexView(codexHost, appBus);
      renderCodexView();
    }
  } else if (activeSubTab === "live") {
    scrollStreamToBottom();
  }
}
