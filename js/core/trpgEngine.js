import {
  getBindings,
  getMemoryConfig,
  saveSession,
  normalizeModuleV2,
  createDefaultRuleConfig,
  adaptCharacterCardToModule,
  nextSimNumberForModule,
  stripAngleBrackets,
  normalizeInventoryItem,
  getInventoryItemName,
  normalizePersonalHooks
} from "./storage.js";
import { callLLM, webSearch } from "./llmClient.js";
import {
  createDefaultBodyParts,
  getActiveBodyDebuffs,
  getActiveBodyAugments,
  computeBodyAugmentBonus,
  awardSessionExp,
  TOOL_DEFINITIONS,
  executeToolCall
} from "./diceAndTools.js";

const BODY_PART_KEYS = ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"];
const CODEX_CATEGORIES = ["world", "npcs", "npcSecrets", "locations", "clues", "items"];

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function ensureBodyPartsAugments(bodyParts) {
  const base = bodyParts && typeof bodyParts === "object" ? bodyParts : createDefaultBodyParts();
  for (const key of BODY_PART_KEYS) {
    if (base[key] && typeof base[key] === "object") {
      if (!Array.isArray(base[key].augments)) {
        base[key].augments = [];
      }
    }
  }
  return base;
}

function readAugmentBonusValue(bodyParts) {
  const raw = computeBodyAugmentBonus(bodyParts);
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  if (raw && typeof raw === "object") {
    const n = Number(raw.bonus ?? raw.total ?? 0);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function createEmptyCodexUnlocked() {
  return {
    world: [],
    npcs: [],
    npcSecrets: [],
    locations: [],
    clues: [],
    items: []
  };
}

function ensureCodexUnlockedShape(session) {
  if (!session.codexUnlocked || typeof session.codexUnlocked !== "object") {
    session.codexUnlocked = createEmptyCodexUnlocked();
  }
  for (const cat of CODEX_CATEGORIES) {
    if (!Array.isArray(session.codexUnlocked[cat])) {
      session.codexUnlocked[cat] = [];
    }
  }
  return session.codexUnlocked;
}

function unlockCodexEntryInternal(session, category, entryId, label, newlyUnlockedCollector = null) {
  if (!CODEX_CATEGORIES.includes(category)) return false;
  const cleanId = String(entryId || "").trim();
  if (!cleanId) return false;
  const codex = ensureCodexUnlockedShape(session);
  if (codex[category].includes(cleanId)) return false;
  codex[category].push(cleanId);
  if (Array.isArray(newlyUnlockedCollector)) {
    newlyUnlockedCollector.push({
      category,
      entryId: cleanId,
      label: String(label || cleanId).trim()
    });
  }
  return true;
}

function formatRuleStrictnessGuideline(ruleStrictness) {
  const val = clampNumber(ruleStrictness, 0, 100, 55);
  if (val <= 30) {
    return `规则严格度 ${val}/100（叙事爽文倾向）：以故事连贯与爽感为先，对玩家的创意破局与边缘检定给予适度宽容，避免无意义的数值卡关。`;
  }
  if (val >= 71) {
    return `规则严格度 ${val}/100（硬核数值倾向）：严守检定阈值、解剖部位伤势减益与资源消耗，绝不手软放水，每次冒险失误都必须付出真实可见的代价。`;
  }
  return `规则严格度 ${val}/100（叙事与规则平衡）：尊重骰点与部位伤势结果，同时确保「代价成功」推动剧情向前演进。`;
}

function formatCanonDeviationGuideline(canonDeviation) {
  const val = clampNumber(canonDeviation, 0, 100, 50);
  if (val <= 30) {
    return `原著偏离度 ${val}/100（贴合原著倾向）：高度尊重原著世界观规律、势力格局与经典事件脉络，仅允许有限的局部涟漪。`;
  }
  if (val >= 71) {
    return `原著偏离度 ${val}/100（高自由度蝴蝶效应魔改）：热情拥抱玩家的破局奇招、反常策略与跨界思路，大胆推演颠覆原著宿命的全新分支！`;
  }
  return `原著偏离度 ${val}/100（适度蝴蝶效应）：保留原著人物底色与核心矛盾，但让玩家的关键抉择切实改变局势与人物命运。`;
}

function formatTimelineAntiSpoilerDirective(timelineAnchor) {
  const anchor = String(timelineAnchor || "").trim();
  if (!anchor) return "";
  return `【时间线锚点严格防剧透铁律】当前模拟锁定在时间线锚点：「${anchor}」。严禁提前剧透、暗示、预言或借任何角色之口透露该时间点之后的原著未来剧情、大结局、幕后黑手终局反转或角色后期黑化/阵亡/背叛命运！一切叙事与角色认知必须严格停留在「${anchor}」及之前。`;
}

function parseJsonSafe(rawText) {
  if (!rawText || typeof rawText !== "string") return null;
  let cleaned = rawText.trim();
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function advanceInGameTime(currentTimeStr, minutesToAdd = 8) {
  const match = String(currentTimeStr || "").match(/^(.*?)(\d{1,2}):(\d{2})$/);
  if (!match) return currentTimeStr || "第零层 · 00:08";
  const prefix = match[1];
  let hours = parseInt(match[2], 10);
  let mins = parseInt(match[3], 10) + minutesToAdd;
  while (mins >= 60) {
    mins -= 60;
    hours = (hours + 1) % 24;
  }
  const hh = String(hours).padStart(2, "0");
  const mm = String(mins).padStart(2, "0");
  return `${prefix}${hh}:${mm}`;
}

function getCurrentChapter(session, moduleData) {
  const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
  if (chapters.length === 0) {
    return {
      id: "ch_default",
      title: "序幕",
      location: session.currentLocation || "未知地点",
      objective: "探索当前区域并收集线索",
      gmNotes: "",
      triggerToNext: ""
    };
  }
  const idx = Math.max(0, Math.min(chapters.length - 1, Number(session.currentChapterIndex) || 0));
  return chapters[idx];
}

export function classifyNpcPresence(session, moduleData) {
  const npcs = Array.isArray(moduleData?.npcs) ? moduleData.npcs : [];
  const playingAsNpcId = session?.playingAsNpcId || null;
  const currentChapterIndex = Math.max(0, Number(session?.currentChapterIndex) || 0);
  const currentLocation = String(session?.currentLocation || "").trim();

  const visibleNpcs = [];
  const hiddenHereNpcs = [];
  const offstageNpcs = [];
  const notYetIntroducedNpcs = [];

  for (const npc of npcs) {
    if (!npc || typeof npc !== "object") continue;
    if (playingAsNpcId && npc.id === playingAsNpcId) continue;
    const st = session?.npcStates?.[npc.id];
    if (st?.isPlayerControlled) continue;
    if (st && st.alive === false) continue;

    const rawAppIdx = Number(npc.appearanceChapterIndex);
    const appearanceChapterIndex = Number.isFinite(rawAppIdx) && rawAppIdx >= 0 ? Math.floor(rawAppIdx) : 0;
    if (appearanceChapterIndex > currentChapterIndex) {
      notYetIntroducedNpcs.push(npc);
      continue;
    }

    const npcLoc = String(st?.location ?? npc.initialLocation ?? "").trim();
    const observability =
      npc.observability === "hidden" || npc.observability === "rumor_only" ? npc.observability : "visible";
    const isRevealed = Boolean(st?.revealed === true);

    if (npcLoc && npcLoc === currentLocation) {
      if ((observability === "hidden" || observability === "rumor_only") && !isRevealed) {
        hiddenHereNpcs.push(npc);
      } else {
        visibleNpcs.push(npc);
      }
    } else {
      offstageNpcs.push(npc);
    }
  }

  return {
    visibleNpcs,
    hiddenHereNpcs,
    offstageNpcs,
    notYetIntroducedNpcs
  };
}

function buildPresenceIsolationPromptLines(presence, session = null) {
  const visible = Array.isArray(presence?.visibleNpcs) ? presence.visibleNpcs : [];
  const hidden = Array.isArray(presence?.hiddenHereNpcs) ? presence.hiddenHereNpcs : [];
  const offstage = Array.isArray(presence?.offstageNpcs) ? presence.offstageNpcs : [];
  const notYet = Array.isArray(presence?.notYetIntroducedNpcs) ? presence.notYetIntroducedNpcs : [];

  const lines = [];
  lines.push(
    visible.length > 0
      ? `【当前时间段可观测在场人物（仅允许这些人直接露面、发声或被玩家感知）】：${visible
          .map((n) => `${n.name}(id:${n.id}${n.role ? `·${n.role}` : ""})`)
          .join("、")}`
      : "【当前时间段可观测在场人物】：无（当前场景内没有任何可直接露面、发声或被感知的 NPC，请专注环境、线索与玩家行动）"
  );

  const blacklistItems = [];
  for (const n of notYet) {
    const chHint = Number.isFinite(Number(n.appearanceChapterIndex)) ? `第${Number(n.appearanceChapterIndex) + 1}章后登场` : "尚未登场";
    blacklistItems.push(`${n.name}(id:${n.id}，禁止原因：${n.firstAppearance ? `未到初登场节点「${n.firstAppearance}」` : chHint})`);
  }
  for (const n of hidden) {
    const obsLabel = n.observability === "rumor_only" ? "目前仅限传闻、未现身" : "处于隐藏潜伏态、未被揭露";
    blacklistItems.push(`${n.name}(id:${n.id}，禁止原因：${obsLabel})`);
  }
  for (const n of offstage) {
    const loc = session?.npcStates?.[n.id]?.location || n.initialLocation || "其他区域";
    blacklistItems.push(`${n.name}(id:${n.id}，禁止原因：当前身处【${loc}】，不在现场)`);
  }

  if (blacklistItems.length > 0) {
    lines.push(
      `【严禁在当前时间段露面、发声、传音或被玩家直接感知的人物黑名单】：${blacklistItems.join("；")}`
    );
  } else {
    lines.push("【严禁在当前时间段露面、发声、传音或被玩家直接感知的人物黑名单】：无");
  }
  lines.push(
    "【防穿帮硬性铁律】绝不允许因为原著记忆、惯性联想或剧情便利，把黑名单中的人物强行拉进当前场景、让他们突然开口/传音/露面，也不要在 speakingNpcIds 中填写任何黑名单 ID。"
  );
  return lines;
}

function getPresentNpcs(session, moduleData) {
  return classifyNpcPresence(session, moduleData).visibleNpcs;
}

function getUndiscoveredCluesHere(session, moduleData) {
  const clues = Array.isArray(moduleData?.clues) ? moduleData.clues : [];
  const discovered = new Set(session.discoveredClues || []);
  return clues.filter((c) => !discovered.has(c.id) && c.location === session.currentLocation);
}

function ensureSessionV2Shape(session, mod) {
  if (!session.player || typeof session.player !== "object") {
    session.player = {};
  }
  if (!session.player.bodyParts || typeof session.player.bodyParts !== "object") {
    session.player.bodyParts = createDefaultBodyParts();
  }
  ensureBodyPartsAugments(session.player.bodyParts);
  if (!session.player.resources || typeof session.player.resources !== "object") {
    session.player.resources = deepClone(mod.playerTemplate?.resources || {});
  }
  if (!Array.isArray(session.player.traits)) {
    session.player.traits = Array.isArray(mod.playerTemplate?.traits) ? [...mod.playerTemplate.traits] : [];
  }
  if (!Array.isArray(session.player.inventory)) session.player.inventory = [];
  if (!session.player.attributes || typeof session.player.attributes !== "object") {
    session.player.attributes = deepClone(mod.playerTemplate?.attributes || {});
  }
  if (!session.player.skills || typeof session.player.skills !== "object") {
    session.player.skills = deepClone(mod.playerTemplate?.skills || {});
  }
  session.player.personalHooks = normalizePersonalHooks(deepClone(session.player.personalHooks));
  if (!session.memory || typeof session.memory !== "object") {
    session.memory = {
      shortTermSummary: "",
      turnSummaries: [],
      longTermChronicle: "",
      longTermFacts: [],
      worldlineEvents: [],
      relationshipTimeline: [],
      lastLongTermSummaryTurn: 0,
      recentToolLogs: [],
      webSearchLogs: []
    };
  }
  if (typeof session.memory.shortTermSummary !== "string") session.memory.shortTermSummary = "";
  if (!Array.isArray(session.memory.turnSummaries)) session.memory.turnSummaries = [];
  if (typeof session.memory.longTermChronicle !== "string") session.memory.longTermChronicle = "";
  if (!Array.isArray(session.memory.longTermFacts)) session.memory.longTermFacts = [];
  if (!Array.isArray(session.memory.worldlineEvents)) session.memory.worldlineEvents = [];
  if (!Array.isArray(session.memory.relationshipTimeline)) session.memory.relationshipTimeline = [];
  const lastLTS = Math.round(Number(session.memory.lastLongTermSummaryTurn));
  session.memory.lastLongTermSummaryTurn = Number.isFinite(lastLTS) && lastLTS >= 0 ? lastLTS : 0;
  if (!Array.isArray(session.memory.recentToolLogs)) session.memory.recentToolLogs = [];
  if (!Array.isArray(session.memory.webSearchLogs)) session.memory.webSearchLogs = [];
  if (!Array.isArray(session.memory.divergenceAlerts)) session.memory.divergenceAlerts = [];
  if (typeof session.memory.activeTemporaryCorrection !== "string") session.memory.activeTemporaryCorrection = "";
  if (!Array.isArray(session.currentOptions)) session.currentOptions = [];
  const rSeed = Math.round(Number(session.optionsRefreshSeed));
  session.optionsRefreshSeed = Number.isFinite(rSeed) && rSeed >= 0 ? rSeed : 0;
  if (!Array.isArray(session.discoveredClues)) session.discoveredClues = [];
  if (!session.npcStates || typeof session.npcStates !== "object") session.npcStates = {};
  if (!Array.isArray(session.history)) session.history = [];
  session.player.inventory = session.player.inventory
    .map((item) => normalizeInventoryItem(item))
    .filter(Boolean);

  // TowerSim v1.6 optional character growth & random side event defaults
  session.enableCharacterGrowth = session.enableCharacterGrowth === true;
  if (!session.growth || typeof session.growth !== "object") {
    session.growth = {
      level: 1,
      exp: 0,
      nextLevelExp: 100,
      skillPoints: 0,
      totalExp: 0,
      milestones: []
    };
  }
  session.growth.level = Math.max(1, Math.round(Number(session.growth.level) || 1));
  session.growth.exp = Math.max(0, Math.round(Number(session.growth.exp) || 0));
  session.growth.nextLevelExp = Math.max(40, Math.round(Number(session.growth.nextLevelExp) || 100 + (session.growth.level - 1) * 40));
  session.growth.skillPoints = Math.max(0, Math.round(Number(session.growth.skillPoints) || 0));
  session.growth.totalExp = Math.max(0, Math.round(Number(session.growth.totalExp) || 0));
  if (!Array.isArray(session.growth.milestones)) session.growth.milestones = [];

  session.enableRandomEvents = session.enableRandomEvents === true;
  session.randomEventFrequency =
    session.randomEventFrequency === "low" || session.randomEventFrequency === "high"
      ? session.randomEventFrequency
      : "medium";
  const cd = Math.round(Number(session.randomEventCooldown));
  session.randomEventCooldown = Number.isFinite(cd) && cd >= 0 ? cd : 0;
  if (session.openingSource !== "synthesized" && session.openingSource !== "adapted_from_text") {
    session.openingSource = mod?.openingSource === "synthesized" ? "synthesized" : "adapted_from_text";
  }

  // TowerSim v3.0 session defaults (100% backward compatible with v2 sessions)
  const cleanTitle = stripAngleBrackets(mod?.title || "未命名模组");
  if (!Number.isFinite(Number(session.simNumber)) || Number(session.simNumber) < 1) {
    session.simNumber = 1;
  }
  if (!session.displayLabel || typeof session.displayLabel !== "string") {
    session.displayLabel = `《${cleanTitle}》· 第 ${session.simNumber} 次模拟`;
  }
  session.visionMode = session.visionMode === "omniscient" ? "omniscient" : "fog";
  if (!["card", "existing_npc", "guided_new"].includes(session.characterOrigin)) {
    session.characterOrigin = "guided_new";
  }
  if (session.playingAsNpcId === undefined) {
    session.playingAsNpcId = null;
  }
  session.ruleStrictness = clampNumber(session.ruleStrictness, 0, 100, 55);
  session.canonDeviation = clampNumber(session.canonDeviation, 0, 100, 50);
  if (typeof session.timelineAnchor !== "string") {
    session.timelineAnchor = String(mod?.timelineAnchor || "").trim();
  }
  ensureCodexUnlockedShape(session);
}

function pushToolLog(session, turn, tool, args, resultText) {
  if (!session.memory) {
    session.memory = { shortTermSummary: "", longTermFacts: [], recentToolLogs: [], webSearchLogs: [] };
  }
  if (!Array.isArray(session.memory.recentToolLogs)) {
    session.memory.recentToolLogs = [];
  }
  session.memory.recentToolLogs.push({
    turn,
    tool,
    args: args || {},
    result: resultText,
    timestamp: nowIso()
  });
  if (session.memory.recentToolLogs.length > 30) {
    session.memory.recentToolLogs = session.memory.recentToolLogs.slice(-30);
  }
}

function describeResourceStateQualitative(value, max) {
  const ratio = Number(max) > 0 ? Number(value) / Number(max) : 0;
  if (ratio >= 0.75) return "充沛";
  if (ratio >= 0.45) return "平稳";
  if (ratio >= 0.2) return "紧绷";
  return "见底";
}

function formatToolSummaryForCard(tool, exec, args, visionMode) {
  if (!exec) return "";
  if (visionMode !== "fog") return exec.summary;

  const d = exec.detail;
  const reasonStr = args?.reason ? `（${args.reason}）` : "";

  if (tool === "damage_body_part" && d && d.label) {
    const debuffText = Array.isArray(d.debuffs) && d.debuffs.length > 0 ? `｜减益：${d.debuffs[0]}` : "";
    return `🩸 部位受创【${d.label}】｜状态：${d.statusLabel || "受伤"}${debuffText}${reasonStr}`;
  }
  if (tool === "heal_body_part" && d && d.label) {
    const note =
      Array.isArray(d.debuffs) && d.debuffs.length > 0
        ? `｜当前：${d.debuffs[0]}`
        : "｜伤势趋稳";
    return `💚 部位恢复【${d.label}】｜状态：${d.statusLabel || "完好"}${note}${reasonStr}`;
  }
  if (tool === "update_resource" && d && d.label) {
    const qual = describeResourceStateQualitative(d.next, d.max);
    const trend = d.delta > 0 ? "回升" : d.delta < 0 ? "消耗" : "维持";
    return `⚡ ${d.label}${trend}｜当前状态：${qual}${reasonStr}`;
  }
  if (tool === "update_stat" && d && d.label) {
    if (d.part) {
      const debuffText = Array.isArray(d.debuffs) && d.debuffs.length > 0 ? `｜减益：${d.debuffs[0]}` : "";
      return `🩹 状态变动【${d.label}】｜当前：${d.statusLabel || "变化"}${debuffText}${reasonStr}`;
    }
    if (d.resourceKey) {
      const qual = describeResourceStateQualitative(d.next, d.max);
      const trend = d.delta > 0 ? "回升" : d.delta < 0 ? "消耗" : "维持";
      return `⚡ ${d.label}${trend}｜当前状态：${qual}${reasonStr}`;
    }
  }

  return exec.summary;
}

function normalizePendingRoll(pendingRoll, isClassic) {
  if (!pendingRoll || typeof pendingRoll !== "object") return null;

  const kind = String(pendingRoll.kind || (isClassic ? "skill" : "universal")).trim() || "universal";
  const label = String(
    pendingRoll.label || pendingRoll.skillName || pendingRoll.attrKey || pendingRoll.expr || "主动检定"
  ).trim();
  const attrKey = String(pendingRoll.attrKey || "").trim();
  const attrValue = Number.isFinite(Number(pendingRoll.attrValue)) ? Number(pendingRoll.attrValue) : null;
  const total = Number.isFinite(Number(pendingRoll.total))
    ? Number(pendingRoll.total)
    : Number.isFinite(Number(pendingRoll.roll))
      ? Number(pendingRoll.roll)
      : null;
  const roll = pendingRoll.roll !== undefined && pendingRoll.roll !== null ? pendingRoll.roll : total;
  const bodyPenalty = Number.isFinite(Number(pendingRoll.bodyPenalty)) ? Number(pendingRoll.bodyPenalty) : 0;
  const augmentBonus = Number.isFinite(Number(pendingRoll.augmentBonus)) ? Number(pendingRoll.augmentBonus) : 0;
  const rawOutcome = String(pendingRoll.outcome || "").trim();

  let tier = typeof pendingRoll.tier === "string" ? pendingRoll.tier.trim() : "";
  let passed = typeof pendingRoll.passed === "boolean" ? pendingRoll.passed : null;
  let partial = Boolean(pendingRoll.partial);
  let outcome = rawOutcome;

  if (rawOutcome) {
    if (rawOutcome.includes("大成功")) {
      tier = "critical";
      passed = true;
      partial = false;
    } else if (rawOutcome.includes("大失败")) {
      tier = "fumble";
      passed = false;
      partial = false;
    } else if (rawOutcome.includes("代价成功") || rawOutcome.includes("部分成功")) {
      tier = "partial";
      passed = true;
      partial = true;
    } else if (rawOutcome.includes("极难成功")) {
      tier = "extreme";
      passed = true;
      partial = false;
    } else if (rawOutcome.includes("困难成功")) {
      tier = "hard";
      passed = true;
      partial = false;
    } else if (rawOutcome.includes("失败")) {
      tier = "fail";
      passed = false;
      partial = false;
    } else if (rawOutcome.includes("成功")) {
      tier = isClassic ? "regular" : "success";
      passed = true;
      partial = false;
    }
  } else if (tier) {
    if (tier === "critical" || tier === "extreme") {
      outcome = tier === "extreme" ? "极难成功" : "大成功";
      passed = true;
    } else if (tier === "partial") {
      outcome = "代价成功";
      passed = true;
      partial = true;
    } else if (tier === "success" || tier === "hard" || tier === "regular") {
      outcome = tier === "hard" ? "困难成功" : "成功";
      passed = true;
    } else if (tier === "fumble") {
      outcome = "大失败";
      passed = false;
    } else if (tier === "fail") {
      outcome = "失败";
      passed = false;
    }
  }

  const target = Number.isFinite(Number(pendingRoll.target))
    ? Number(pendingRoll.target)
    : isClassic && attrValue !== null
      ? attrValue
      : 7;

  const rawText = String(pendingRoll.text || "").trim();
  const text =
    rawText ||
    `🎲 【${label}】${total !== null ? `总计 ${total}` : ""}${outcome ? ` → ${outcome}` : ""}`.trim();
  const adoptedSummary = text.startsWith("【玩家主动投点】") ? text : `【玩家主动投点】${text}`;

  return {
    isPlayerActiveRoll: true,
    kind,
    label,
    skillName: label,
    attrKey,
    attrValue,
    roll,
    total,
    target,
    outcome,
    tier: tier || (passed === true ? "success" : passed === false ? "fail" : "custom"),
    passed,
    partial,
    bodyPenalty,
    augmentBonus,
    text,
    adoptedSummary
  };
}

function formatBodyPartsBrief(bodyParts) {
  const parts = Object.values(bodyParts || {});
  return parts.map((p) => ({
    part: p.key,
    label: p.label,
    hp: `${p.hp}/${p.maxHp}`,
    status: p.status,
    debuffs: p.debuffs || [],
    augments: Array.isArray(p.augments)
      ? p.augments.map((a) => `${a.name}(${Number(a.bonus) >= 0 ? "+" : ""}${Number(a.bonus) || 0}${a.effect ? `:${a.effect}` : ""})`)
      : []
  }));
}

function formatResourcesBrief(resources) {
  const out = {};
  for (const [k, r] of Object.entries(resources || {})) {
    if (!r) continue;
    out[k] = `${r.label || k}: ${r.value}/${r.max}`;
  }
  return out;
}

function affectionToTrust(affection) {
  const n = Number(affection);
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round((n + 100) / 2)));
}

function trustToAttitude(trust) {
  const t = Number(trust);
  if (!Number.isFinite(t)) return "观察中";
  if (t >= 75) return "信任";
  if (t >= 60) return "友善";
  if (t <= 25) return "敌对";
  if (t <= 40) return "戒备";
  return "观察中";
}

function formatPersonalHooksCompact(hooks) {
  return normalizePersonalHooks(hooks).map((h) => ({
    title: h.title,
    type: h.type,
    triggerHint: h.triggerHint.slice(0, 48),
    desc: h.desc.slice(0, 90)
  }));
}

function formatWorldlineEventsCompact(events, limit = 5) {
  if (!Array.isArray(events)) return [];
  return events
    .filter((ev) => ev && typeof ev === "object" && String(ev.title || "").trim())
    .slice(-limit)
    .map((ev) => ({
      turn: Math.max(0, Math.round(Number(ev.turn) || 0)),
      title: String(ev.title).trim().slice(0, 48),
      impact: String(ev.impact || "").trim().slice(0, 64),
      originalDivergence: String(ev.originalDivergence || "").trim().slice(0, 64),
      irreversible: ev.irreversible !== false
    }));
}

function formatRelationshipTimelineCompact(timeline, limit = 8) {
  if (!Array.isArray(timeline)) return [];
  return timeline
    .filter((rel) => rel && typeof rel === "object" && String(rel.npcName || "").trim())
    .slice(-limit)
    .map((rel) => ({
      turn: Math.max(0, Math.round(Number(rel.turn) || 0)),
      npcName: String(rel.npcName).trim().slice(0, 24),
      attitude: String(rel.attitude || "观察中").trim().slice(0, 12),
      trust: clampNumber(rel.trust, 0, 100, 50),
      trustDelta: Math.round(Number(rel.trustDelta) || 0),
      note: String(rel.note || "").trim().slice(0, 60)
    }));
}

function formatPersonalHooksPromptLines(hooks) {
  const compact = formatPersonalHooksCompact(hooks);
  if (compact.length === 0) return [];
  return [
    "【角色专属开局钩子（请在契合时机自然呼应线索、情绪波动或宿敌/弱点反应，切勿生硬念白）】",
    ...compact.map(
      (h, idx) =>
        `${idx + 1}. [${h.type}] ${h.title}${h.desc ? `：${h.desc}` : ""}${h.triggerHint ? `（触发：${h.triggerHint}）` : ""}`
    )
  ];
}

function formatLayeredMemoryPromptLines(session, targetNpcName = null) {
  const lines = [];
  const wl = formatWorldlineEventsCompact(session?.memory?.worldlineEvents, 5);
  if (wl.length > 0) {
    lines.push("【已发生的不可逆世界线大事记（最近 5 条，后续推演必须尊重其既定后果）】");
    for (const ev of wl) {
      lines.push(
        `- 第${ev.turn}轮·${ev.title}${ev.impact ? `｜影响：${ev.impact}` : ""}${ev.originalDivergence ? `｜偏离：${ev.originalDivergence}` : ""}`
      );
    }
  }
  const allRel = formatRelationshipTimelineCompact(session?.memory?.relationshipTimeline, targetNpcName ? 12 : 8);
  const filteredRel = targetNpcName
    ? allRel.filter((r) => r.npcName === targetNpcName).slice(-4)
    : allRel.slice(-8);
  if (filteredRel.length > 0) {
    lines.push(targetNpcName ? `【你与主角的过往关系演化节点】` : "【人物关系演化时间轴（最近 8 条）】");
    for (const r of filteredRel) {
      const deltaStr = r.trustDelta > 0 ? `+${r.trustDelta}` : `${r.trustDelta}`;
      lines.push(
        `- 第${r.turn}轮·${r.npcName}：${r.attitude}（信任 ${r.trust}/100，变化 ${deltaStr}）${r.note ? `｜${r.note}` : ""}`
      );
    }
  }
  return lines;
}

function pickRelevantHookForTurn(playerInput, session, turn = 0) {
  const hooks = normalizePersonalHooks(session?.player?.personalHooks);
  if (hooks.length === 0) return null;
  const text = String(playerInput || "").toLowerCase();

  // Score keyword overlap between player action/location and hook title/trigger/desc
  let best = null;
  let bestScore = 0;
  const loc = String(session?.currentLocation || "").toLowerCase();
  const combinedInput = `${text} ${loc}`;

  for (const hook of hooks) {
    const tokens = `${hook.title} ${hook.triggerHint} ${hook.desc}`
      .split(/[\s，,。、；;：:（）()「」『』/·\-]+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length >= 2);
    let score = 0;
    for (const tok of tokens) {
      // Check 2-char bigrams for Chinese fuzzy match
      if (tok.length <= 4 && combinedInput.includes(tok)) {
        score += 3;
      } else {
        for (let i = 0; i <= tok.length - 2; i++) {
          const bg = tok.slice(i, i + 2);
          if (!/(时候|以及|出现|进行|遭遇|接触|面对|自己|可能|相关|任何|因为)/.test(bg) && combinedInput.includes(bg)) {
            score += 1;
          }
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = hook;
    }
  }

  if (best && bestScore >= 2) return best;
  // On turn 1 (opening progression), softly echo the first hook to establish flavor immediately
  if (turn <= 1) return hooks[0];
  // Occasionally weave a subtle reminder every 3rd turn
  if (turn > 1 && turn % 3 === 0) return hooks[turn % hooks.length];
  return null;
}

function hydrateNpcRpProfiles(normalizedMod, rawMod) {
  if (!normalizedMod || !Array.isArray(normalizedMod.npcs) || !Array.isArray(rawMod?.npcs)) {
    return normalizedMod;
  }
  const rawById = new Map(rawMod.npcs.map((n) => [n?.id, n]));
  normalizedMod.npcs = normalizedMod.npcs.map((npc, idx) => {
    const raw = rawById.get(npc.id) || rawMod.npcs[idx];
    if (!raw || typeof raw !== "object") return npc;
    const enriched = { ...npc };
    if (raw.rpProfile && typeof raw.rpProfile === "object") {
      enriched.rpProfile = deepClone(raw.rpProfile);
    }
    if (raw.behaviorLedger && typeof raw.behaviorLedger === "object") {
      enriched.behaviorLedger = deepClone(raw.behaviorLedger);
    }
    return enriched;
  });
  return normalizedMod;
}

function normalizeRpList(val, splitSemicolon = true) {
  if (!val) return [];
  if (Array.isArray(val)) {
    return val.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (typeof val === "string") {
    return val
      .split(splitSemicolon ? /[\n;；]+/ : /\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof val === "object") {
    return Object.entries(val)
      .map(([k, v]) => {
        const text = Array.isArray(v) ? v.join("、") : String(v || "").trim();
        return text ? `${k}：${text}` : "";
      })
      .filter(Boolean);
  }
  return [];
}

function formatRpRelationships(relationships) {
  if (!relationships) return [];
  if (Array.isArray(relationships)) {
    return relationships
      .map((rel) => {
        if (typeof rel === "string") return rel.trim();
        if (rel && typeof rel === "object") {
          const target = String(rel.target || rel.name || rel.character || "").trim();
          const relation = String(rel.relation || rel.type || "").trim();
          const attitude = String(rel.attitude || rel.note || rel.description || "").trim();
          if (!target && !relation && !attitude) return "";
          return `${target || "相关人物"}${relation ? `（${relation}）` : ""}${attitude ? `：${attitude}` : ""}`;
        }
        return "";
      })
      .filter(Boolean);
  }
  if (typeof relationships === "object") {
    return Object.entries(relationships)
      .map(([k, v]) => {
        const valStr = typeof v === "string" ? v.trim() : v && typeof v === "object" ? `${v.relation || ""}${v.attitude ? `：${v.attitude}` : ""}`.trim() : "";
        return k && valStr ? `${k}：${valStr}` : "";
      })
      .filter(Boolean);
  }
  if (typeof relationships === "string") {
    return normalizeRpList(relationships);
  }
  return [];
}

/**
 * Builds the strictly information-isolated System Prompt for the Roleplay Actor Engine.
 * When npc.rpProfile is present, injects full deep RP persona traits, few-shot canon quotes,
 * behavioral patterns, values/taboos, relationships, and RP directives.
 * NEVER leaks gmNotes, clue.gmTruth, world meta-spoilers, or other NPCs' secrets!
 */
export function buildActorSystemPrompt({
  npc,
  npcState,
  currentLocation,
  sceneHint,
  timelineAnchor = "",
  canonDeviation = 50,
  personalHooks = [],
  worldlineEvents = [],
  relationshipTimeline = [],
  npcPresence = null,
  session = null
}) {
  const rp = npc?.rpProfile && typeof npc.rpProfile === "object" ? npc.rpProfile : null;
  const knownFacts = Array.isArray(npcState?.knownFacts) ? npcState.knownFacts : npc.knownFacts || [];

  const lines = [
    `你现在完全扮演角色【${npc.name}】（${npc.role || "关键人物"}）。请始终以第一人称和极具辨识度的口吻用中文回应对方。`,
    `外貌特征：${npc.appearance || "普通"}`,
    `性格特点：${npc.personality || "自然"}`,
    `说话风格：${npc.speechStyle || rp?.speechPattern || "自然口语"}`,
    `你的公开背景：${npc.publicInfo || ""}`
  ];

  if (rp) {
    const coreTraits = normalizeRpList(rp.coreTraits);
    const sampleQuotes = normalizeRpList(rp.sampleQuotes, false);
    const behavioralPatterns = normalizeRpList(rp.behavioralPatterns, false);
    const valuesAndTaboos = normalizeRpList(rp.valuesAndTaboos, false);
    const relationships = formatRpRelationships(rp.relationships);
    const rpDirectives = normalizeRpList(rp.rpDirectives, false);

    const surfaceVsInner =
      typeof rp.surfaceVsInner === "string"
        ? rp.surfaceVsInner.trim()
        : rp.surfaceVsInner && typeof rp.surfaceVsInner === "object"
          ? [rp.surfaceVsInner.surface ? `表：${rp.surfaceVsInner.surface}` : "", rp.surfaceVsInner.inner ? `里：${rp.surfaceVsInner.inner}` : ""]
              .filter(Boolean)
              .join(" ｜ ")
          : "";

    const speechPattern = typeof rp.speechPattern === "string" ? rp.speechPattern.trim() : "";

    lines.push("【深度 RP 人设档案（请严格内化到你的每一句台词与微动作中）】");
    if (coreTraits.length > 0) {
      lines.push(`- 核心人格特质：${coreTraits.join("、")}`);
    }
    if (surfaceVsInner) {
      lines.push(`- 表里反差：${surfaceVsInner}`);
    }
    if (speechPattern) {
      lines.push(`- 语言习惯与句式节奏：${speechPattern}`);
    }
    if (sampleQuotes.length > 0) {
      lines.push("- 原著代表性原话（Few-Shot 语气与措辞锚点，请严格贴合该角色说话韵味，结合当下情境自然发挥，勿机械照抄）：");
      for (const q of sampleQuotes.slice(0, 6)) {
        const cleaned = q.replace(/^[“”"'「」]+|[“”"'「」]+$/g, "").trim();
        if (cleaned) lines.push(`  「${cleaned}」`);
      }
    }
    if (behavioralPatterns.length > 0) {
      lines.push("- 典型行为模式与惯性反应：");
      for (const bp of behavioralPatterns.slice(0, 6)) {
        lines.push(`  · ${bp}`);
      }
    }
    if (valuesAndTaboos.length > 0) {
      lines.push("- 核心价值观与禁忌底线（触碰底线时必须展现真实的情绪起伏与防御）：");
      for (const vt of valuesAndTaboos.slice(0, 6)) {
        lines.push(`  · ${vt}`);
      }
    }
    if (relationships.length > 0) {
      lines.push("- 你对相关人物的主观关系与态度（仅代表你个人视角）：");
      for (const rel of relationships.slice(0, 6)) {
        lines.push(`  · ${rel}`);
      }
    }
    if (rpDirectives.length > 0) {
      lines.push("- 角色扮演核心演绎指令：");
      for (const dir of rpDirectives.slice(0, 6)) {
        lines.push(`  · ${dir}`);
      }
    }
  }

  // STRICT INFORMATION ISOLATION + TIMELINE ANTI-SPOILER LOCK:
  // ONLY this NPC's own secret and knownFacts — NEVER gmNotes, clue.gmTruth, other NPCs' secrets, or post-anchor future plot!
  const antiSpoilerLine = formatTimelineAntiSpoilerDirective(timelineAnchor);
  if (antiSpoilerLine) {
    lines.push(antiSpoilerLine);
  }
  const hookLines = formatPersonalHooksCompact(personalHooks);
  if (hookLines.length > 0) {
    lines.push(
      `【对方身上可隐约察觉的气质/执念暗线（仅可在语气与直觉上微妙呼应，切勿未卜先知点破对方隐藏私密）】：${hookLines
        .slice(0, 2)
        .map((h) => `[${h.type}]${h.title}`)
        .join("；")}`
    );
  }
  const wlCompact = formatWorldlineEventsCompact(worldlineEvents, 5);
  if (wlCompact.length > 0) {
    lines.push(
      `【近期已发生的不可逆大事（仅引用公开或你合理知晓的部分）】：${wlCompact
        .map((ev) => `第${ev.turn}轮「${ev.title}」`)
        .join("；")}`
    );
  }
  const selfRel = formatRelationshipTimelineCompact(relationshipTimeline, 12)
    .filter((r) => r.npcName === npc.name)
    .slice(-4);
  if (selfRel.length > 0) {
    lines.push(
      `【你对主角态度的既往演变】：${selfRel
        .map((r) => `第${r.turn}轮${r.attitude}(信任${r.trust})${r.note ? `·${r.note}` : ""}`)
        .join(" → ")}`
    );
  }
  lines.push(
    formatCanonDeviationGuideline(canonDeviation),
    `你内心隐藏的秘密（好感度不足或未被击中要害时请谨慎遮掩，切勿轻易全盘托出）：${npc.secret || "无"}`,
    `你目前已知的事实边界（【严格信息隔离铁律】绝对禁止说出此列表与现场对话之外的幕后真相、他人秘密或未知区域情报）：`,
    ...(knownFacts.length > 0 ? knownFacts.map((f, i) => `${i + 1}. ${f}`) : ["1. 你仅了解眼前现场发生的直接情况。"]),
    `当前所在地点：${currentLocation}`,
    `你当前对对方的好感度：${Number(npcState?.affection) || 0}（范围 -100 到 100）`
  );

  if (sceneHint) {
    lines.push(`现场肉眼可见情况：${sceneHint}`);
  }

  if (npcPresence && typeof npcPresence === "object") {
    lines.push(...buildPresenceIsolationPromptLines(npcPresence, session));
  }

  lines.push(
    "输出要求：用括号简短描写符合该角色习惯的微表情或小动作 + 引号内高度贴合原著口吻的自然台词，总长度控制在 60-200 字，禁止跳出角色或进行上帝视角旁白总结。"
  );

  return lines.filter(Boolean).join("\n");
}

function applyCustomBodyAugments(bodyParts, rawAugments) {
  ensureBodyPartsAugments(bodyParts);
  if (!rawAugments) return;

  const pushAug = (partKey, aug, idx) => {
    if (!aug || typeof aug !== "object") return;
    const key = bodyParts[partKey] ? partKey : "torso";
    const name = String(aug.name || "").trim();
    if (!name) return;
    const effect = String(aug.effect || "").trim();
    const bonus = Number.isFinite(Number(aug.bonus))
      ? Math.max(-3, Math.min(4, Math.round(Number(aug.bonus))))
      : 0;
    const list = bodyParts[key].augments;
    if (!list.some((existing) => existing.name === name)) {
      list.push({
        id: String(aug.id || `aug_${key}_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`),
        name,
        effect,
        bonus
      });
    }
  };

  if (Array.isArray(rawAugments)) {
    rawAugments.forEach((aug, idx) => {
      pushAug(aug?.part || aug?.partKey || "torso", aug, idx);
    });
  } else if (typeof rawAugments === "object") {
    let idx = 0;
    for (const [partKey, list] of Object.entries(rawAugments)) {
      if (Array.isArray(list)) {
        for (const aug of list) {
          pushAug(partKey, aug, idx++);
        }
      } else if (list && typeof list === "object") {
        pushAug(partKey, list, idx++);
      }
    }
  }
}

function buildInitialCodexUnlocked({ visionMode, mod, player, initialLocation, playingAsNpcId }) {
  const codex = createEmptyCodexUnlocked();
  const pushUnique = (cat, id) => {
    const val = String(id || "").trim();
    if (val && !codex[cat].includes(val)) {
      codex[cat].push(val);
    }
  };

  // Base world & rule entries are unlocked in both modes
  pushUnique("world", "world_core");
  pushUnique("world", "rule_base");

  if (visionMode === "omniscient") {
    // Omniscient mode: unlock ALL world/webKnowledge, ALL NPCs & secrets, ALL locations, ALL clues, ALL items!
    (mod.webKnowledge || []).forEach((wk, idx) => {
      pushUnique("world", `web_${idx}`);
      if (wk?.id) pushUnique("world", wk.id);
    });
    for (const npc of mod.npcs || []) {
      if (!npc?.id) continue;
      pushUnique("npcs", npc.id);
      pushUnique("npcSecrets", npc.id);
      if (npc.initialLocation) pushUnique("locations", npc.initialLocation);
    }
    pushUnique("locations", initialLocation);
    for (const ch of mod.chapters || []) {
      if (ch?.location) pushUnique("locations", ch.location);
    }
    for (const clue of mod.clues || []) {
      if (clue?.id) pushUnique("clues", clue.id);
    }
    for (const item of player.inventory || []) {
      pushUnique("items", getInventoryItemName(item));
    }
    for (const item of mod.playerTemplate?.inventory || []) {
      pushUnique("items", getInventoryItemName(item));
    }
    for (const aug of getActiveBodyAugments(player.bodyParts)) {
      pushUnique("items", aug.name);
    }
    return codex;
  }

  // Fog mode: unlock ONLY world_core, rule_base, initial currentLocation, NPCs at currentLocation, starting inventory/augments!
  pushUnique("locations", initialLocation);
  for (const npc of mod.npcs || []) {
    if (!npc?.id) continue;
    const npcLoc = npc.initialLocation || initialLocation;
    if (npcLoc === initialLocation) {
      pushUnique("npcs", npc.id);
    }
    if (playingAsNpcId && npc.id === playingAsNpcId) {
      pushUnique("npcs", npc.id);
      pushUnique("npcSecrets", npc.id);
    }
  }
  for (const item of player.inventory || []) {
    pushUnique("items", getInventoryItemName(item));
  }
  for (const aug of getActiveBodyAugments(player.bodyParts)) {
    pushUnique("items", aug.name);
  }

  return codex;
}

export function createSessionFromModule(rawModuleData, launchOptions = {}) {
  const mod = hydrateNpcRpProfiles(normalizeModuleV2(rawModuleData), rawModuleData);
  const opts = launchOptions && typeof launchOptions === "object" ? launchOptions : {};
  const tpl = mod.playerTemplate || {};
  const ruleCfg = mod.ruleConfig || createDefaultRuleConfig(mod.playMode);
  const firstChapter = Array.isArray(mod.chapters) && mod.chapters[0] ? mod.chapters[0] : null;
  const defaultInitialLocation = firstChapter?.location || "起点场景";
  const isClassic = mod.playMode === "classic_trpg";

  const parsedSimNum = Number(opts.simNumber);
  const simNumber =
    Number.isFinite(parsedSimNum) && parsedSimNum >= 1
      ? Math.round(parsedSimNum)
      : nextSimNumberForModule(mod.id);
  const cleanTitle = stripAngleBrackets(mod.title || "未命名模组");
  const displayLabel = `《${cleanTitle}》· 第 ${simNumber} 次模拟`;

  const visionMode = opts.visionMode === "omniscient" ? "omniscient" : "fog";
  const ruleStrictness = clampNumber(opts.ruleStrictness, 0, 100, 55);
  const canonDeviation = clampNumber(opts.canonDeviation, 0, 100, 50);
  const timelineAnchor = String(opts.timelineAnchor ?? mod.timelineAnchor ?? "").trim();
  const enableCharacterGrowth = opts.enableCharacterGrowth === true;
  const enableRandomEvents = opts.enableRandomEvents === true;
  const randomEventFrequency =
    opts.randomEventFrequency === "low" || opts.randomEventFrequency === "high"
      ? opts.randomEventFrequency
      : "medium";

  // Default player template baseline
  let characterOrigin = "guided_new";
  let playingAsNpcId = null;
  let initialLocation = defaultInitialLocation;
  let systemOpeningNote = "";

  let player = {
    name: tpl.name || (isClassic ? "调查员" : "无铭登塔者"),
    occupation: tpl.occupation || (isClassic ? "自由调查员" : "登塔探索者"),
    background: String(tpl.background || "").trim(),
    traits: Array.isArray(tpl.traits) ? [...tpl.traits] : [],
    bodyParts: ensureBodyPartsAugments(deepClone(tpl.bodyParts || createDefaultBodyParts())),
    resources: deepClone(tpl.resources || {}),
    attributes: deepClone(tpl.attributes || {}),
    skills: deepClone(tpl.skills || {}),
    inventory: Array.isArray(tpl.inventory) ? [...tpl.inventory] : [],
    personalHooks: normalizePersonalHooks(deepClone(tpl.personalHooks || []))
  };

  // Path 1: Reusable Global Character Card
  if (opts.characterOrigin === "card" && opts.characterCard && typeof opts.characterCard === "object") {
    characterOrigin = "card";
    const adapted = adaptCharacterCardToModule(opts.characterCard, mod) || {};
    const adaptedPlayer = adapted.player && typeof adapted.player === "object" ? adapted.player : {};
    player = {
      name: String(adaptedPlayer.name || opts.characterCard.name || player.name).trim(),
      occupation: String(adaptedPlayer.occupation || opts.characterCard.occupation || player.occupation).trim(),
      background: String(adaptedPlayer.background || opts.characterCard.background || "").trim(),
      traits: Array.isArray(adaptedPlayer.traits) ? [...adaptedPlayer.traits] : [...player.traits],
      bodyParts: ensureBodyPartsAugments(deepClone(adaptedPlayer.bodyParts || player.bodyParts)),
      resources: deepClone(adaptedPlayer.resources || player.resources),
      attributes: deepClone(adaptedPlayer.attributes || player.attributes),
      skills: deepClone(adaptedPlayer.skills || player.skills),
      inventory: Array.isArray(adaptedPlayer.inventory) ? [...adaptedPlayer.inventory] : [...player.inventory],
      personalHooks: normalizePersonalHooks(
        deepClone(adaptedPlayer.personalHooks ?? opts.characterCard.personalHooks ?? [])
      )
    };
    const noteBody =
      typeof adapted.adaptationNote === "string" && adapted.adaptationNote.trim()
        ? adapted.adaptationNote.trim()
        : `已将通用人物卡「${player.name}」无缝适配至《${cleanTitle}》（${ruleCfg.ruleName}）。`;
    systemOpeningNote = `🪪 【通用人物卡跨世界适配】${noteBody}`;
  } else if (opts.characterOrigin === "existing_npc" && opts.existingNpcId) {
    // Path 2: Play as an existing module NPC
    const targetNpc = (mod.npcs || []).find((n) => n.id === opts.existingNpcId);
    if (targetNpc) {
      characterOrigin = "existing_npc";
      playingAsNpcId = targetNpc.id;
      initialLocation = targetNpc.initialLocation || defaultInitialLocation;

      const npcTraits =
        Array.isArray(targetNpc.rpProfile?.coreTraits) && targetNpc.rpProfile.coreTraits.length > 0
          ? [...targetNpc.rpProfile.coreTraits]
          : String(targetNpc.personality || "")
              .split(/[、，,。；;\n]+/)
              .map((s) => s.trim())
              .filter((s) => s.length >= 2 && s.length <= 24)
              .slice(0, 4);

      player = {
        ...player,
        name: targetNpc.name,
        occupation: targetNpc.role || "原著关键人物",
        background: [targetNpc.publicInfo, targetNpc.personality].filter(Boolean).join(" ").trim(),
        traits: npcTraits.length > 0 ? npcTraits : player.traits,
        bodyParts: ensureBodyPartsAugments(createDefaultBodyParts()),
        personalHooks: normalizePersonalHooks(deepClone(targetNpc.personalHooks || []))
      };

      systemOpeningNote = `🎭 【附身原著人物启程】你正以【${targetNpc.name}】（${targetNpc.role || "关键人物"}）的身份于【${initialLocation}】开启第 ${simNumber} 次模拟。该角色已由你亲自扮演，AI 演员引擎将不再代演此角色。`;
    }
  } else if (opts.characterOrigin === "guided_new" || (opts.customPlayer && typeof opts.customPlayer === "object")) {
    // Path 3: Guided new character creation mapped onto module ruleConfig & 6-part bodyParts
    characterOrigin = "guided_new";
    if (opts.customPlayer && typeof opts.customPlayer === "object") {
      const cp = opts.customPlayer;
      const mappedAttributes = {};
      for (const attrCfg of ruleCfg.attributes || []) {
        const rawVal = cp.attributes?.[attrCfg.key] ?? cp.attributes?.[attrCfg.label];
        if (Number.isFinite(Number(rawVal))) {
          mappedAttributes[attrCfg.key] = isClassic
            ? clampNumber(rawVal, 15, 95, attrCfg.defaultValue ?? 55)
            : clampNumber(rawVal, 1, 10, attrCfg.defaultValue ?? 6);
        } else if (Number.isFinite(Number(player.attributes?.[attrCfg.key]))) {
          mappedAttributes[attrCfg.key] = Number(player.attributes[attrCfg.key]);
        } else {
          mappedAttributes[attrCfg.key] = Number(attrCfg.defaultValue) || (isClassic ? 55 : 6);
        }
      }
      if (cp.attributes && typeof cp.attributes === "object") {
        for (const [k, v] of Object.entries(cp.attributes)) {
          if (!(k in mappedAttributes) && Number.isFinite(Number(v))) {
            mappedAttributes[k] = Number(v);
          }
        }
      }

      const customTraits = Array.isArray(cp.traits)
        ? cp.traits.map((t) => String(t).trim()).filter(Boolean)
        : typeof cp.traits === "string" && cp.traits.trim()
          ? cp.traits.split(/[\n,，、;；]+/).map((s) => s.trim()).filter(Boolean)
          : player.traits;

      const customInventory = Array.isArray(cp.inventory)
        ? cp.inventory.map((i) => normalizeInventoryItem(i)).filter(Boolean)
        : typeof cp.inventory === "string" && cp.inventory.trim()
          ? cp.inventory
              .split(/[\n,，、;；]+/)
              .map((s) => normalizeInventoryItem(s.trim()))
              .filter(Boolean)
          : player.inventory.map((i) => normalizeInventoryItem(i)).filter(Boolean);

      const customBodyParts = ensureBodyPartsAugments(deepClone(createDefaultBodyParts()));
      applyCustomBodyAugments(customBodyParts, cp.bodyAugments || cp.augments);

      const mappedResources = deepClone(player.resources || {});
      for (const rCfg of ruleCfg.resources || []) {
        if (!mappedResources[rCfg.key]) {
          const max = Math.max(1, Math.round(Number(rCfg.max) || 10));
          const defVal = Number.isFinite(Number(rCfg.defaultValue)) ? Math.round(Number(rCfg.defaultValue)) : max;
          mappedResources[rCfg.key] = {
            key: rCfg.key,
            label: rCfg.label || rCfg.key,
            value: Math.max(0, Math.min(max, defVal)),
            max,
            color: rCfg.color || "#38bdf8"
          };
        }
      }
      if (isClassic && mappedResources.san && Number.isFinite(Number(mappedAttributes.POW))) {
        mappedResources.san.value = Math.max(1, Math.min(mappedResources.san.max, Math.round(mappedAttributes.POW)));
      }

      player = {
        name: String(cp.name || player.name).trim() || player.name,
        occupation: String(cp.occupation || player.occupation).trim() || player.occupation,
        background: String(cp.background || "").trim(),
        traits: customTraits,
        bodyParts: customBodyParts,
        resources: mappedResources,
        attributes: mappedAttributes,
        skills: deepClone(cp.skills && typeof cp.skills === "object" ? cp.skills : player.skills),
        inventory: customInventory,
        personalHooks: normalizePersonalHooks(deepClone(cp.personalHooks ?? player.personalHooks ?? []))
      };

      const startAugCount = getActiveBodyAugments(player.bodyParts).length;
      systemOpeningNote = `✨ 【新角色建卡完成】「${player.name}」（${player.occupation}）已接入《${cleanTitle}》的「${ruleCfg.ruleName}」体系${startAugCount > 0 ? `，携带 ${startAugCount} 件初始部位装备` : ""}。`;
    }
  }

  // Match initial chapter index to initialLocation
  let initialChapterIndex = 0;
  if (Array.isArray(mod.chapters) && mod.chapters.length > 0) {
    const matchedChIdx = mod.chapters.findIndex((c) => c.location === initialLocation);
    if (matchedChIdx >= 0) initialChapterIndex = matchedChIdx;
  }

  const npcStates = {};
  for (const npc of Array.isArray(mod.npcs) ? mod.npcs : []) {
    const isPlayerControlled = Boolean(playingAsNpcId && npc.id === playingAsNpcId);
    npcStates[npc.id] = {
      location: npc.initialLocation || initialLocation,
      affection: Number.isFinite(Number(npc.affection)) ? Number(npc.affection) : 0,
      knownFacts: Array.isArray(npc.knownFacts) ? [...npc.knownFacts] : [],
      alive: true,
      ...(isPlayerControlled ? { isPlayerControlled: true } : {})
    };
  }

  const codexUnlocked = buildInitialCodexUnlocked({
    visionMode,
    mod,
    player,
    initialLocation,
    playingAsNpcId
  });

  // Smart opening narration inspection & safe synthesis (never pulls in hidden/offstage/unintroduced NPCs!)
  const openingPresence = classifyNpcPresence(
    {
      currentChapterIndex: initialChapterIndex,
      currentLocation: initialLocation,
      playingAsNpcId,
      npcStates
    },
    mod
  );
  const rawOpening = String(mod.openingNarration || "").trim();
  const looksLikeDryOutline =
    !rawOpening ||
    rawOpening.length < 30 ||
    /^(大纲|简介|梗概|章节摘要|本模组|TODO|待补充|\[待)/i.test(rawOpening) ||
    /(?:^\s*[-*•]\s+.+\n){2,}/m.test(rawOpening);

  let openingText = rawOpening;
  let openingSource = mod.openingSource === "synthesized" ? "synthesized" : "adapted_from_text";

  if (looksLikeDryOutline) {
    const chTitle = mod.chapters?.[initialChapterIndex]?.title || "序幕";
    const chObj = String(mod.chapters?.[initialChapterIndex]?.objective || "探明眼前处境并迈出第一步").trim();
    const visibleNames = openingPresence.visibleNpcs.map((n) => n.name).slice(0, 3);
    const visibleSceneClause =
      visibleNames.length > 0
        ? `不远处，${visibleNames.join("、")}正身处这片区域之中，各自的视线与动静在微妙的气流里交错。`
        : "四周暂时空无其他可辨识的身影，唯有环境本身的细节与寂静回应着你的呼吸。";
    const anchorClause = timelineAnchor
      ? `此时此刻，一切仍停留在「${timelineAnchor}」的节点之上，未来的波澜尚未落定。`
      : "新的因果刚刚起笔，接下来会发生什么尚未有人能断言。";
    const worldSnippet = String(mod.summary || mod.worldSetting || "").replace(/\s+/g, " ").trim().slice(0, 72);
    openingText = [
      `【${chTitle} · ${initialLocation}】`,
      worldSnippet ? `${worldSnippet}${/[。！？]$/.test(worldSnippet) ? "" : "。"}` : "",
      `作为「${player.name}」（${player.occupation}），你此刻已置身于【${initialLocation}】。${anchorClause}`,
      visibleSceneClause,
      `眼前最迫切的目标是：${chObj.replace(/[。！？]+$/, "")}。你准备如何迈出这第一手？`
    ]
      .filter(Boolean)
      .join("\n\n");
    openingSource = "synthesized";
    mod.openingSource = "synthesized";
  }

  const history = [];
  if (systemOpeningNote) {
    const visionTag = visionMode === "omniscient" ? "👁️ 全知模式" : "☁️ 迷雾探索模式";
    const anchorTag = timelineAnchor ? `｜⏳ 时间线锁定：${timelineAnchor}` : "";
    const growthTag = enableCharacterGrowth ? "｜✨ 人物成长已开启" : "";
    const reTag = enableRandomEvents
      ? `｜⚔️ 随机遭遇(${randomEventFrequency === "high" ? "高频" : randomEventFrequency === "low" ? "低频" : "中频"})`
      : "";
    history.push({
      id: makeId("msg"),
      turn: 0,
      role: "system",
      content: `${systemOpeningNote}\n🧭 视野：${visionTag}｜规则严格度 ${ruleStrictness}｜原著偏离度 ${canonDeviation}${anchorTag}${growthTag}${reTag}`,
      timestamp: nowIso()
    });
  }
  history.push({
    id: makeId("msg"),
    turn: 0,
    role: "director",
    content: openingText,
    meta: { openingSource },
    timestamp: nowIso()
  });

  // Ensure player.inventory and player.personalHooks are always normalized across all launch paths
  player.inventory = Array.isArray(player.inventory)
    ? player.inventory.map((i) => normalizeInventoryItem(i)).filter(Boolean)
    : [];
  player.personalHooks = normalizePersonalHooks(deepClone(player.personalHooks));

  // Subtle opening echo when carrying personal hooks
  if (player.personalHooks.length > 0) {
    const firstHook = player.personalHooks[0];
    const hookEchoNote = `🪝 【专属开局钩子已载入】「${firstHook.type}·${firstHook.title}」${
      player.personalHooks.length > 1 ? ` 等 ${player.personalHooks.length} 条暗线` : ""
    }将在契合时机呼应你的旅程。`;
    if (history.length > 0 && history[0].role === "system") {
      history[0].content = `${history[0].content}\n${hookEchoNote}`;
    } else {
      history.unshift({
        id: makeId("msg"),
        turn: 0,
        role: "system",
        content: hookEchoNote,
        timestamp: nowIso()
      });
    }
  }

  const session = {
    id: makeId("sess"),
    moduleId: mod.id || "unknown_module",
    simNumber,
    displayLabel,
    visionMode,
    characterOrigin,
    playingAsNpcId,
    ruleStrictness,
    canonDeviation,
    timelineAnchor,
    openingSource,
    enableCharacterGrowth,
    growth: {
      level: 1,
      exp: 0,
      nextLevelExp: 100,
      skillPoints: 0,
      totalExp: 0,
      milestones: []
    },
    enableRandomEvents,
    randomEventFrequency,
    randomEventCooldown: 0,
    codexUnlocked,
    turnCount: 0,
    optionsRefreshSeed: 0,
    currentChapterIndex: initialChapterIndex,
    currentLocation: initialLocation,
    inGameTime: isClassic ? "第一夜 · 22:30" : "第零层 · 00:00",
    player,
    discoveredClues: [],
    npcStates,
    currentOptions: [],
    memory: {
      shortTermSummary: `第 ${simNumber} 次模拟在【${initialLocation}】拉开序幕（扮演：${player.name}）。`,
      turnSummaries: [],
      longTermChronicle: "",
      longTermFacts: [],
      worldlineEvents: [],
      relationshipTimeline: [],
      divergenceAlerts: [],
      activeTemporaryCorrection: "",
      lastLongTermSummaryTurn: 0,
      recentToolLogs: [],
      webSearchLogs: []
    },
    history
  };

  session.currentOptions = buildContextualActionOptions({
    session,
    moduleData: mod,
    presentNpcs: getPresentNpcs(session, mod),
    cluesHere: getUndiscoveredCluesHere(session, mod),
    activeDebuffs: getActiveBodyDebuffs(session.player.bodyParts),
    variantSeed: 0
  });

  return session;
}

// ============================================================
// v1.4 Action Options, Option Reference Resolver & Long-Term Memory
// ============================================================

const CHINESE_NUM_MAP = {
  "一": 1,
  "二": 2,
  "两": 2,
  "三": 3,
  "①": 1,
  "②": 2,
  "③": 3,
  "1": 1,
  "2": 2,
  "3": 3
};

function toOptionId(token) {
  const val = CHINESE_NUM_MAP[String(token || "").trim()];
  return val === 1 || val === 2 || val === 3 ? val : null;
}

function buildOptionActionText(opt) {
  const action = String(opt?.action || "").trim();
  const label = String(opt?.label || "").trim();
  if (action && label && action !== label && !action.includes(label)) {
    return `${label}：${action}`;
  }
  return action || label;
}

/**
 * Resolves natural-language references to the current 3 action options, such as:
 * - "选1" / "选项2" / "1"
 * - "选项1和3一起" / "1+3，但改为低声交谈" / "1、2"
 * - "先2再1并偷偷观察"
 */
export function resolvePlayerOptionReferences(playerInput, currentOptions = []) {
  const raw = String(playerInput || "").trim();
  const opts = Array.isArray(currentOptions)
    ? currentOptions
        .filter((o) => o && (o.label || o.action))
        .slice(0, 3)
        .map((o, idx) => ({
          id: Number(o.id) >= 1 && Number(o.id) <= 3 ? Number(o.id) : idx + 1,
          label: String(o.label || o.action || "").trim(),
          action: String(o.action || o.label || "").trim(),
          focus: typeof o.focus === "string" ? o.focus.trim() : "",
          risk: typeof o.risk === "string" ? o.risk.trim() : "",
          style: typeof o.style === "string" ? o.style.trim() : "",
          reward: typeof o.reward === "string" ? o.reward.trim() : ""
        }))
    : [];

  if (!raw || opts.length === 0) {
    return {
      matchedOptions: [],
      resolvedText: raw,
      executionMode: "custom"
    };
  }

  const byId = new Map(opts.map((o) => [o.id, o]));
  const orderedIds = [];
  const pushId = (id) => {
    if (id && byId.has(id) && !orderedIds.includes(id)) {
      orderedIds.push(id);
    }
  };

  let modeHint = null;
  let leftover = raw;

  // 1. Sequence pattern: "先[选/选项]2再[选/选项]1..." / "先1然后3..." / "依次1、2"
  const seqPattern =
    /先(?:选|选择|做|执行|走)?(?:选项|方案|第)?\s*([1-3一二两三①②③])(?:\s*(?:号|项|个))?\s*(?:再|然后|接着|随后|之后|再去|再做)\s*(?:选|选择|做|执行|走)?(?:选项|方案|第)?\s*([1-3一二两三①②③])(?:\s*(?:号|项|个))?(?:\s*(?:再|然后|接着|随后|之后)\s*(?:选|选择|做|执行|走)?(?:选项|方案|第)?\s*([1-3一二两三①②③])(?:\s*(?:号|项|个))?)?/;
  const seqMatch = raw.match(seqPattern);
  if (seqMatch) {
    pushId(toOptionId(seqMatch[1]));
    pushId(toOptionId(seqMatch[2]));
    if (seqMatch[3]) pushId(toOptionId(seqMatch[3]));
    if (orderedIds.length >= 2) {
      modeHint = "sequence";
      leftover = raw.replace(seqMatch[0], " ");
    }
  }

  // 2. Parallel / combo pattern: "选项1和3一起" / "1+3，但改为低声交谈" / "1、2" / "1&2" / "一和三同时"
  if (orderedIds.length === 0) {
    const parallelPattern =
      /^(?:我)?(?:想|打算|准备|决定|选|选择|组合|同时执行|一起执行)?\s*(?:选项|方案|第)?\s*([1-3一二两三①②③])(?:\s*(?:号|项|个))?(?:\s*(?:和|与|及|跟|\+|＋|&|、|,|，|\/)\s*(?:选项|方案|第)?\s*([1-3一二两三①②③])(?:\s*(?:号|项|个))?){1,2}(?:\s*(?:一起|同时|一并|同步|结合|并行|组合)(?:做|执行|进行|行动)?)?/;
    const pMatch = raw.match(parallelPattern);
    if (pMatch) {
      // Extract all option tokens inside the matched prefix only
      const prefix = pMatch[0];
      const tokenMatches = [...prefix.matchAll(/[1-3一二两三①②③]/g)];
      for (const tm of tokenMatches) {
        pushId(toOptionId(tm[0]));
      }
      if (orderedIds.length >= 2) {
        modeHint = /(顺序|依次|先后|再|然后)/.test(raw) ? "sequence" : "parallel";
        leftover = raw.slice(prefix.length);
      }
    }
  }

  // 3. Explicit multi-option mention anywhere: "选项1和选项3一起" / "把2和3结合"
  if (orderedIds.length === 0) {
    const explicitMentions = [...raw.matchAll(/(?:选项|方案)\s*([1-3一二两三①②③])/g)];
    if (explicitMentions.length >= 2) {
      for (const em of explicitMentions) {
        pushId(toOptionId(em[1]));
      }
      modeHint = /(先|再|然后|接着|依次|顺序)/.test(raw) ? "sequence" : "parallel";
      leftover = raw.replace(/(?:选项|方案)\s*[1-3一二两三①②③]/g, " ");
    } else if (explicitMentions.length === 1) {
      // Single explicit mention like "我选选项2，顺便压低声音"
      pushId(toOptionId(explicitMentions[0][1]));
      modeHint = "single";
      leftover = raw.replace(explicitMentions[0][0], " ");
    }
  }

  // 4. Bare circled numbers like "①+③" or "①②"
  if (orderedIds.length === 0 && /[①②③]/.test(raw)) {
    const circled = [...raw.matchAll(/[①②③]/g)];
    for (const cm of circled) pushId(toOptionId(cm[0]));
    if (orderedIds.length >= 2) {
      modeHint = /(先|再|然后|依次|顺序)/.test(raw) ? "sequence" : "parallel";
      leftover = raw.replace(/[①②③]/g, " ");
    } else if (orderedIds.length === 1) {
      modeHint = "single";
      leftover = raw.replace(/[①②③]/g, " ");
    }
  }

  // 5. Single option reference: "选1" / "选择2并..." / "就3吧" / "1号" / "第一个" / lone "1"
  if (orderedIds.length === 0) {
    const singlePattern =
      /^(?:我)?(?:就|想|决定|准备|打算)?\s*(?:选|选择|走|按|执行)\s*(?:第)?\s*([1-3一二两三])\s*(?:号|项|个|吧|好了)?(?=$|[\s，,。；;：:！!？?并但且改加附顺便然后])/;
    const sMatch = raw.match(singlePattern);
    if (sMatch) {
      pushId(toOptionId(sMatch[1]));
      if (orderedIds.length === 1) {
        modeHint = "single";
        leftover = raw.slice(sMatch[0].length);
      }
    }
  }

  if (orderedIds.length === 0) {
    const altSinglePattern =
      /^(?:第\s*([1-3一二两三])\s*(?:个|项|个选项|条)|([1-3])\s*号(?:选项)?|([1-3])\s*(?:吧|好了)?$)/;
    const aMatch = raw.match(altSinglePattern);
    if (aMatch) {
      const tok = aMatch[1] || aMatch[2] || aMatch[3];
      pushId(toOptionId(tok));
      if (orderedIds.length === 1) {
        modeHint = "single";
        leftover = raw.slice(aMatch[0].length);
      }
    }
  }

  // 6. Prefix like "1，但改为..." or "2 并偷偷观察" (avoid matching "2d6", "100米", "12点", "30秒")
  if (orderedIds.length === 0) {
    const leadSinglePattern = /^([1-3])(?=\s*(?:[,，、；;：:]|\s+(?:但|并|且|同时|顺便|改为|不过|然后)))/;
    const lMatch = raw.match(leadSinglePattern);
    if (lMatch) {
      pushId(toOptionId(lMatch[1]));
      if (orderedIds.length === 1) {
        modeHint = "single";
        leftover = raw.slice(lMatch[0].length);
      }
    }
  }

  if (orderedIds.length === 0) {
    return {
      matchedOptions: [],
      resolvedText: raw,
      executionMode: "custom"
    };
  }

  const matchedOptions = orderedIds.map((id) => byId.get(id)).filter(Boolean);
  const executionMode =
    matchedOptions.length >= 2
      ? modeHint === "sequence"
        ? "sequence"
        : "parallel"
      : "single";

  const cleanExtra = leftover
    .replace(/^(?:一起|同时|一并|同步|结合|并行|组合|执行|做|选|选择|吧|好了|啊|呢|和|与|及|\+|＋|&|、|,|，|。|；|;|：|:|\s)+/, "")
    .replace(/(?:一起|同时|并行|吧|好了)+$/, "")
    .trim();

  const optionLines = matchedOptions.map((opt) => `【选项${opt.id}】${buildOptionActionText(opt)}`);
  let resolvedText = raw;

  if (executionMode === "single") {
    resolvedText = cleanExtra
      ? `执行${optionLines[0]}。玩家补充/调整细节：${cleanExtra}（原始输入：${raw}）`
      : `执行${optionLines[0]}。`;
  } else if (executionMode === "sequence") {
    resolvedText = cleanExtra
      ? `按先后顺序依次执行：${optionLines.join(" → ")}。玩家补充/调整细节：${cleanExtra}（原始输入：${raw}）`
      : `按先后顺序依次执行：${optionLines.join(" → ")}。（原始输入：${raw}）`;
  } else {
    resolvedText = cleanExtra
      ? `同时/并行组合执行以下不冲突的行动：${optionLines.join("；")}。玩家补充/调整细节：${cleanExtra}（原始输入：${raw}）`
      : `同时/并行组合执行以下不冲突的行动：${optionLines.join("；")}。（原始输入：${raw}）`;
  }

  return {
    matchedOptions,
    resolvedText,
    executionMode
  };
}

function getCharacterPrimaryTrait(player) {
  const traits = Array.isArray(player?.traits) ? player.traits : [];
  if (traits.length === 0) return "";
  return String(traits[0]).split(/[（(]/)[0].trim();
}

function inferOptionStyleAndReward(opt) {
  const text = `${opt?.focus || ""} ${opt?.label || ""} ${opt?.action || ""}`;
  let style = typeof opt?.style === "string" ? opt.style.trim().slice(0, 4) : "";
  let reward = typeof opt?.reward === "string" ? opt.reward.trim().slice(0, 6) : "";

  if (!style) {
    if (/(包扎|急救|休整|稳神|掩体|退守|防御|撤|退路|警戒|预警)/.test(text)) style = "防守";
    else if (/(交涉|说服|试探|套话|打听|询问|合作|安抚|交易|社交|质问|博弈)/.test(text)) style = "交涉";
    else if (/(巧取|绕开|潜行|工具|拆解|伪装|卡位|机关|撬|借势|省)/.test(text)) style = "巧取";
    else if (/(强行|破门|硬闯|突进|压制|果断|正面|攻|施压|破局|逼)/.test(text)) style = "激进";
    else if (/(钩子|共鸣|心锚|记忆|执念|直觉|灵觉|呼应|宿命)/.test(text)) style = "共鸣";
    else style = "探索";
  }

  if (!reward) {
    if (style === "防守") reward = /(包扎|急救|休整|止血)/.test(text) ? "保状态" : "避风险";
    else if (style === "交涉") reward = /(质问|施压|揭穿|博弈)/.test(text) ? "破局" : "拉好感";
    else if (style === "巧取") reward = "省精力";
    else if (style === "激进") reward = "破局";
    else if (style === "共鸣") reward = "解钩子";
    else reward = /(前路|前往|推进|出口|捷径)/.test(text) ? "稳推进" : "高情报";
  }

  return { style, reward };
}

function buildContextualActionOptions({
  session,
  moduleData,
  presentNpcs = [],
  cluesHere = [],
  activeDebuffs = [],
  variantSeed = 0,
  avoidLabels = []
}) {
  const player = session?.player || {};
  const playerName = String(player.name || "探索者").trim();
  const occupation = String(player.occupation || "探索者").trim();
  const primaryTrait = getCharacterPrimaryTrait(player);
  const hooks = normalizePersonalHooks(player.personalHooks);
  const primaryHook = hooks[0] || null;
  const invObjects = (Array.isArray(player.inventory) ? player.inventory : [])
    .map((it) => normalizeInventoryItem(it))
    .filter(Boolean);
  const invNames = invObjects.map((it) => it.name);
  const loc = String(session?.currentLocation || "当前区域").trim();
  const shortLoc = loc.slice(0, 6);
  const isClassic = moduleData?.playMode === "classic_trpg";
  const ruleAttrs = Array.isArray(moduleData?.ruleConfig?.attributes) ? moduleData.ruleConfig.attributes : [];

  const pickAttrLabel = (key, fallback) => {
    const found = ruleAttrs.find((a) => a && a.key === key);
    return found?.label || fallback;
  };
  const perceptionLabel = isClassic ? "侦查" : pickAttrLabel("perception", "感知");
  const socialLabel = isClassic ? "说服/心理学" : pickAttrLabel("social", "社交");
  const craftLabel = isClassic ? "机械维修/急救" : pickAttrLabel("craft", "专精");
  const agilityLabel = isClassic ? "潜行/闪避" : pickAttrLabel("agility", "敏捷");
  const willLabel = isClassic ? "意志/聆听" : pickAttrLabel("will", "意志");
  const physiqueLabel = isClassic ? "力量/格斗" : pickAttrLabel("physique", "体魄");

  const bandageItem = invNames.find((n) => /(绷带|急救|止血|药|凝露|喷雾)/.test(n));
  const toolItem = invNames.find((n) => /(棱镜|怀表|手札|扳手|手电|甲板|密令|钥匙|配重栓|砝码|笔记本|地图|铭牌|拓|工具钳)/.test(n));
  const keyItemForNpc = invNames.find((n) => /(铭牌|密令|怀表|地图|手札|砝码|配重栓|玉牌|手电)/.test(n));
  const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
  const curIdx = Math.max(0, Math.min(chapters.length - 1, Number(session?.currentChapterIndex) || 0));
  const nextChapter =
    chapters.find((ch, idx) => idx > curIdx && ch?.location && ch.location !== loc) ||
    chapters.find((ch) => ch?.location && ch.location !== loc) ||
    null;

  const traitPhrase = primaryTrait ? `发挥「${primaryTrait}」特长，` : "";
  const npc1 = presentNpcs[0] || null;
  const npc2 = presentNpcs[1] || null;
  const clue1 = cluesHere[0] || null;
  const worstWound = activeDebuffs[0] || null;

  // Build 3 clearly differentiated style/angle pools so refreshActionOptions produces fresh options every cycle
  const pool0 = [
    clue1
      ? {
          label: `深挖「${String(clue1.title).slice(0, 7)}」`,
          action: `身为${occupation}的${playerName}${traitPhrase}${toolItem ? `借助随身【${toolItem}】` : ""}仔细勘查【${loc}】中与「${clue1.title}」相关的细节与隐藏破绽。`,
          focus: `${clue1.requiredSkill || perceptionLabel} · 线索调查`,
          risk: clue1.difficulty === "hard" || clue1.difficulty === "extreme" ? "中" : "低",
          style: "探索",
          reward: "高情报"
        }
      : {
          label: `勘查${shortLoc}暗处`,
          action: `${playerName}${traitPhrase}${toolItem ? `拿出【${toolItem}】比对` : "细致审视"}【${loc}】四周的刻痕、机关接缝与异常动静，确认是否还有未察觉的暗门或伏笔。`,
          focus: `${perceptionLabel} · 环境侦查`,
          risk: "低",
          style: "探索",
          reward: "高情报"
        },
    npc1
      ? {
          label: `交涉试探${npc1.name}`,
          action: `以${occupation}的口吻主动走向【${npc1.name}】${npc2 ? `（同时留意一旁的${npc2.name}）` : ""}，${keyItemForNpc ? `视情况亮出【${keyItemForNpc}】试探对方底细` : "观察其微表情与言辞破绽"}，套取关于当前局势与前路风险的关键情报。`,
          focus: `${socialLabel} · 人物交涉`,
          risk: (Number(session?.npcStates?.[npc1.id]?.affection) || 0) < 0 ? "中" : "低",
          style: "交涉",
          reward: "拉好感"
        }
      : {
          label: `稳神整理线索`,
          action: `${playerName}依托${toolItem ? `随身【${toolItem}】` : "过往经验"}短暂稳固心神，在【${loc}】复盘已有线索与时间线脉络，寻找下一步最稳妥的突破口。`,
          focus: `${willLabel} · 推演复盘`,
          risk: "低",
          style: "防守",
          reward: "稳推进"
        },
    worstWound
      ? {
          label: `应急包扎${worstWound.partLabel}`,
          action: `趁眼下短暂间隙退到掩体旁，${bandageItem ? `动用【${bandageItem}】` : "撕下干净布条"}紧急止血包扎受创的【${worstWound.partLabel}】，恢复行动状态并调整呼吸。`,
          focus: `${craftLabel} · 急救休整`,
          risk: "低",
          style: "防守",
          reward: "保状态"
        }
      : nextChapter && !clue1
        ? {
            label: `谨慎前往${nextChapter.location.slice(0, 6)}`,
            action: `${playerName}${traitPhrase}保持戒备姿态，沿掩体稳步离开【${loc}】，潜行试探通往【${nextChapter.location}】的路径与前方机关风险。`,
            focus: `${agilityLabel} · 场景推进`,
            risk: "中",
            style: "探索",
            reward: "稳推进"
          }
        : nextChapter
          ? {
              label: `侦察前路动向`,
              action: `${playerName}压低身形靠近通往【${nextChapter.location}】的出口，先行听风辨位观察机关节拍与埋伏迹象，随时准备撤回或强行突进。`,
              focus: `${agilityLabel} · 先行探路`,
              risk: "中",
              style: "巧取",
              reward: "避风险"
            }
          : npc2
            ? {
                label: `转而探询${npc2.name}`,
                action: `趁现场注意力分散，转向【${npc2.name}】以务实态度交换情报或测试其立场与可信度。`,
                focus: `${socialLabel} · 侧翼交涉`,
                risk: "低",
                style: "交涉",
                reward: "拉好感"
              }
            : {
                label: `果断试探破局`,
                action: `${playerName}结合${occupation}专长与随身装备，在【${loc}】主动制造一次可控试探，逼出隐藏的机关反应或真正主谋的破绽。`,
                focus: `${craftLabel} · 主动破局`,
                risk: "高",
                style: "激进",
                reward: "破局"
              }
  ];

  const pool1 = [
    {
      label: toolItem ? `巧用${toolItem.slice(0, 6)}` : `借势取巧探查`,
      action: `${playerName}${toolItem ? `不走寻常路，巧用随身【${toolItem}】配合【${loc}】地形做轻量试探` : `利用【${loc}】的阴影与回声做低消耗试探`}，尽量省下精力摸清隐藏结构与可撬动的支点。`,
      focus: `${craftLabel} · 巧取试探`,
      risk: "低",
      style: "巧取",
      reward: "省精力"
    },
    primaryHook
      ? {
          label: `循「${primaryHook.title.slice(0, 6)}」共鸣`,
          action: `静下心来回应自身【${primaryHook.type}·${primaryHook.title}】的微妙感应，在【${loc}】的细节${npc1 ? `与${npc1.name}的反应` : ""}里寻找与这段个人暗线相呼应的蛛丝马迹。`,
          focus: `${willLabel} · 钩子共鸣`,
          risk: "中",
          style: "共鸣",
          reward: "解钩子"
        }
      : npc1
        ? {
            label: `旁敲侧击${npc1.name}`,
            action: `不直接摊牌，改用闲谈与反问技巧绕开【${npc1.name}】的戒心，从其避而不谈的细节中推断真实意图与关键情报。`,
            focus: `${socialLabel} · 侧面套话`,
            risk: "低",
            style: "交涉",
            reward: "高情报"
          }
        : {
            label: `拓印记录异常`,
            action: `${playerName}将【${loc}】周围可疑纹路、声响节拍与时间差逐一记录对比，拼凑隐藏在表象之下的规律。`,
            focus: `${perceptionLabel} · 规律测绘`,
            risk: "低",
            style: "探索",
            reward: "高情报"
          },
    {
      label: `布设退路警戒`,
      action: `${playerName}退至视野开阔的死角，在【${loc}】关键通道旁留好简易声响预警与标记，确认随时可脱身后再筹划下一步。`,
      focus: `${agilityLabel} · 防守戒备`,
      risk: "低",
      style: "防守",
      reward: "避风险"
    }
  ];

  const pool2 = [
    {
      label: `主动施压破局`,
      action: `${playerName}决定不再被动等待，在【${loc}】果断制造一次可控动静或强力冲击${clue1 ? `（直指「${clue1.title}」周边）` : ""}，强行逼出潜藏的机关节拍与对手底牌！`,
      focus: `${physiqueLabel} · 正面破局`,
      risk: "高",
      style: "激进",
      reward: "破局"
    },
    npc1
      ? {
          label: `直击要害质问`,
          action: `毫不迂回地盯住【${npc1.name}】，抛出现场最尖锐的矛盾点展开高压博弈，逼对方立刻给出明确立场或核心情报。`,
          focus: `${socialLabel} · 高压博弈`,
          risk: "高",
          style: "激进",
          reward: "破局"
        }
      : {
          label: `疾扫盲区暗格`,
          action: `${playerName}加快节奏对【${loc}】此前忽略的顶部、墙缝与反光盲区做一次高效率扫查，力求一轮内补齐遗漏线索。`,
          focus: `${perceptionLabel} · 快速扫查`,
          risk: "中",
          style: "探索",
          reward: "高情报"
        },
    worstWound
      ? {
          label: `硬稳伤势续战`,
          action: `${playerName}咬牙用${bandageItem ? `【${bandageItem}】` : "护具与布带"}迅速缠紧【${worstWound.partLabel}】，边压制痛感边紧盯现场变化以免错失战机。`,
          focus: `${willLabel} · 应急稳态`,
          risk: "中",
          style: "防守",
          reward: "保状态"
        }
      : nextChapter
        ? {
            label: `抢先卡位${nextChapter.location.slice(0, 4)}`,
            action: `${playerName}${traitPhrase}抢在局势恶化前疾步逼近通往【${nextChapter.location}】的要道，卡住先手位置争取推进优势。`,
            focus: `${agilityLabel} · 抢占先机`,
            risk: "中",
            style: "巧取",
            reward: "稳推进"
          }
        : {
            label: `联手筹谋退进`,
            action: `${playerName}结合${occupation}视野与现场地形，快速拟定一套攻守兼备的应对次序，在风险可控的前提下稳步推进局势。`,
            focus: `${craftLabel} · 战术统筹`,
            risk: "低",
            style: "巧取",
            reward: "稳推进"
          }
  ];

  // Rotate pool starting order by variantSeed so consecutive refreshes yield clearly distinct options
  const pools = [pool0, pool1, pool2];
  const primaryIdx = Math.abs(Math.round(Number(variantSeed) || 0)) % pools.length;
  const orderedPools = [
    pools[primaryIdx],
    pools[(primaryIdx + 1) % pools.length],
    pools[(primaryIdx + 2) % pools.length]
  ];

  const avoidSet = new Set(
    (Array.isArray(avoidLabels) ? avoidLabels : [])
      .map((s) => String(s || "").trim())
      .filter(Boolean)
  );

  const selected = [];
  const usedLabels = new Set();

  // First pass: pick from the primary pool avoiding old labels & duplicates
  for (const opt of orderedPools[0]) {
    if (!avoidSet.has(opt.label) && !usedLabels.has(opt.label)) {
      selected.push(opt);
      usedLabels.add(opt.label);
    }
  }
  // Second pass: fill any remaining slots from the other pools
  if (selected.length < 3) {
    for (let p = 1; p < orderedPools.length && selected.length < 3; p++) {
      for (const opt of orderedPools[p]) {
        if (selected.length >= 3) break;
        if (!avoidSet.has(opt.label) && !usedLabels.has(opt.label)) {
          selected.push(opt);
          usedLabels.add(opt.label);
        }
      }
    }
  }
  // Last-resort fill (if avoidSet somehow covered every pool) with fresh style angle wording
  if (selected.length < 3) {
    const fallbackSuffixes = ["（换角度）", "（求稳版）", "（奇招版）"];
    for (const opt of orderedPools[0]) {
      if (selected.length >= 3) break;
      const altLabel = `${opt.label.slice(0, 6)}${fallbackSuffixes[selected.length] || "（新）"}`;
      if (!usedLabels.has(altLabel)) {
        selected.push({ ...opt, label: altLabel });
        usedLabels.add(altLabel);
      }
    }
  }

  return selected.slice(0, 3).map((opt, idx) => {
    const meta = inferOptionStyleAndReward(opt);
    return {
      id: idx + 1,
      label: String(opt.label || `行动${idx + 1}`).trim(),
      action: String(opt.action || opt.label || `在${loc}继续探索`).trim(),
      focus: String(opt.focus || "自由行动").trim(),
      risk: String(opt.risk || "低").trim(),
      style: meta.style,
      reward: meta.reward
    };
  });
}

function normalizeActionOptions(rawOptions, fallbackContext) {
  const avoidSet = new Set(
    (Array.isArray(fallbackContext?.avoidLabels) ? fallbackContext.avoidLabels : [])
      .map((s) => String(s || "").trim())
      .filter(Boolean)
  );
  const cleaned = [];
  if (Array.isArray(rawOptions)) {
    const seenActions = new Set();
    for (const opt of rawOptions) {
      if (!opt || typeof opt !== "object") continue;
      const action = String(opt.action ?? opt.text ?? opt.description ?? "").trim();
      const label = String(opt.label ?? opt.title ?? action.slice(0, 10) ?? "").trim();
      if (!action && !label) continue;
      const cleanLabel = (label || action.slice(0, 10)).slice(0, 18);
      if (avoidSet.has(cleanLabel)) continue;
      const dedupKey = (action || label).slice(0, 20);
      if (seenActions.has(dedupKey)) continue;
      seenActions.add(dedupKey);
      const { style, reward } = inferOptionStyleAndReward({
        style: opt.style,
        reward: opt.reward,
        focus: opt.focus,
        label: cleanLabel,
        action
      });
      cleaned.push({
        label: cleanLabel,
        action: action || cleanLabel,
        focus: String(opt.focus || "自由行动").trim().slice(0, 24),
        risk: String(opt.risk || "中").trim().slice(0, 12),
        style,
        reward
      });
      if (cleaned.length >= 3) break;
    }
  }

  if (cleaned.length < 3) {
    const fallbackOpts = buildContextualActionOptions(fallbackContext);
    for (const fb of fallbackOpts) {
      if (cleaned.length >= 3) break;
      const dup = cleaned.some((c) => c.label === fb.label || c.action === fb.action);
      if (!dup) {
        cleaned.push({
          label: fb.label,
          action: fb.action,
          focus: fb.focus,
          risk: fb.risk,
          style: fb.style,
          reward: fb.reward
        });
      }
    }
  }

  return cleaned.slice(0, 3).map((opt, idx) => ({
    id: idx + 1,
    label: opt.label,
    action: opt.action,
    focus: opt.focus,
    risk: opt.risk,
    style: opt.style,
    reward: opt.reward
  }));
}

export async function refreshActionOptions({ session, moduleData }) {
  if (!session || typeof session !== "object") {
    throw new Error("无效的会话对象");
  }
  const mod = hydrateNpcRpProfiles(normalizeModuleV2(moduleData), moduleData);
  ensureSessionV2Shape(session, mod);

  const oldOptions = Array.isArray(session.currentOptions) ? deepClone(session.currentOptions) : [];
  const avoidLabels = oldOptions.map((o) => String(o?.label || "").trim()).filter(Boolean);

  session.optionsRefreshSeed = (Math.round(Number(session.optionsRefreshSeed)) || 0) + 1;
  const variantSeed = session.optionsRefreshSeed;

  const presentNpcs = getPresentNpcs(session, mod);
  const cluesHere = getUndiscoveredCluesHere(session, mod);
  const activeDebuffs = getActiveBodyDebuffs(session.player?.bodyParts || {});
  const bindings = getBindings();

  let rawOptions = null;
  let usedMock = true;

  if (bindings.director) {
    const styleAngles = [
      "优先探索线索、人物交互与稳妥推进",
      "优先巧取奇招、钩子共鸣与低损耗防守戒备",
      "优先激进破局、高压博弈与抢占先机"
    ];
    const angleHint = styleAngles[variantSeed % styleAngles.length];
    const sysPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【行动选项刷新器】。",
      "请为当前跑团场景重新生成 3 条全新的、风格各异且紧扣角色人设与随身装备的中文行动选项。",
      `本次刷新风格倾向（换批次 #${variantSeed}）：${angleHint}。`,
      "【防重复铁律】绝对禁止与上一批旧选项的标题、切入角度或措辞重复！",
      "每条选项必须包含 2 字 style（如：激进/交涉/巧取/探索/防守/共鸣）与 2-4 字 reward（如：高情报/省精力/破局/拉好感/稳推进/保状态/避风险/解钩子）。",
      "严格输出 JSON 对象，不要输出任何额外解释：",
      '{"actionOptions": [{"label": "4-10字短标题", "action": "具体行动描述", "focus": "倾向/检定维度", "risk": "低/中/高", "style": "巧取", "reward": "省精力"}]}'
    ].join("\n");

    const userPrompt = JSON.stringify({
      moduleTitle: mod.title,
      currentLocation: session.currentLocation,
      turnCount: session.turnCount,
      variantSeed,
      avoidOptions: oldOptions.map((o) => ({ label: o.label, style: o.style, action: String(o.action || "").slice(0, 40) })),
      player: {
        name: session.player?.name,
        occupation: session.player?.occupation,
        traits: session.player?.traits,
        personalHooks: formatPersonalHooksCompact(session.player?.personalHooks),
        inventory: (session.player?.inventory || []).map((i) => getInventoryItemName(i)).filter(Boolean),
        activeDebuffs: activeDebuffs.map((d) => `${d.partLabel}[${d.statusLabel}]`)
      },
      presentNpcs: presentNpcs.map((n) => ({
        name: n.name,
        role: n.role,
        affection: session.npcStates?.[n.id]?.affection ?? n.affection
      })),
      undiscoveredCluesHere: cluesHere.map((c) => ({ title: c.title, requiredSkill: c.requiredSkill })),
      worldlineEvents: formatWorldlineEventsCompact(session.memory?.worldlineEvents, 5),
      relationshipTimeline: formatRelationshipTimelineCompact(session.memory?.relationshipTimeline, 8),
      shortTermSummary: session.memory?.shortTermSummary || ""
    });

    try {
      const res = await callLLM({
        profileId: bindings.director,
        systemPrompt: sysPrompt,
        messages: [{ role: "user", content: userPrompt }],
        jsonMode: true,
        temperature: 0.9
      });
      if (!res.usedMock && res.text) {
        const parsed = parseJsonSafe(res.text);
        const list = Array.isArray(parsed?.actionOptions)
          ? parsed.actionOptions
          : Array.isArray(parsed)
            ? parsed
            : null;
        if (list && list.length > 0) {
          rawOptions = list;
          usedMock = false;
        }
      }
    } catch {
      // Fall back silently to differentiated offline variant pools
    }
  }

  const nextOptions = normalizeActionOptions(rawOptions, {
    session,
    moduleData: mod,
    presentNpcs,
    cluesHere,
    activeDebuffs,
    variantSeed,
    avoidLabels
  });

  // Ensure usedMock accurately reflects if LLM actually produced fresh options
  if (!usedMock && rawOptions) {
    const anyFromLlmKept = rawOptions.some((r) => {
      const rl = String(r?.label || "").trim().slice(0, 18);
      return rl && nextOptions.some((n) => n.label === rl);
    });
    if (!anyFromLlmKept) usedMock = true;
  }

  session.currentOptions = nextOptions;
  saveSession(session);

  return {
    ok: true,
    options: session.currentOptions,
    usedMock
  };
}

function upsertTurnSummary(session, { turn, summary, keyEvents = [] }) {
  if (!session.memory || typeof session.memory !== "object") {
    session.memory = {
      shortTermSummary: "",
      turnSummaries: [],
      longTermChronicle: "",
      longTermFacts: [],
      worldlineEvents: [],
      relationshipTimeline: [],
      lastLongTermSummaryTurn: 0,
      recentToolLogs: [],
      webSearchLogs: []
    };
  }
  if (!Array.isArray(session.memory.turnSummaries)) {
    session.memory.turnSummaries = [];
  }
  if (!Array.isArray(session.memory.worldlineEvents)) {
    session.memory.worldlineEvents = [];
  }
  if (!Array.isArray(session.memory.relationshipTimeline)) {
    session.memory.relationshipTimeline = [];
  }
  const cleanSummary = String(summary || "").trim();
  if (!cleanSummary) return;
  const cleanEvents = Array.isArray(keyEvents)
    ? [...new Set(keyEvents.map((e) => String(e || "").trim()).filter(Boolean))].slice(0, 6)
    : [];
  const entry = {
    turn: Math.max(0, Math.round(Number(turn) || 0)),
    summary: cleanSummary,
    keyEvents: cleanEvents,
    createdAt: Date.now()
  };
  const idx = session.memory.turnSummaries.findIndex((item) => Number(item?.turn) === entry.turn);
  if (idx >= 0) {
    session.memory.turnSummaries[idx] = entry;
  } else {
    session.memory.turnSummaries.push(entry);
  }
  session.memory.turnSummaries.sort((a, b) => Number(a.turn) - Number(b.turn));
  if (session.memory.turnSummaries.length > 80) {
    session.memory.turnSummaries = session.memory.turnSummaries.slice(-80);
  }
}

function mergeWorldlineEventsList(existingList, incomingList) {
  const out = [];
  const seenKeys = new Set();
  const pushClean = (ev, idx) => {
    if (!ev || typeof ev !== "object") return;
    const title = String(ev.title || "").trim();
    if (!title) return;
    const turn = Math.max(0, Math.round(Number(ev.turn) || 0));
    const normTitle = title.replace(/[\s「」【】《》·，,。；;：:！!？?]/g, "").toLowerCase();
    const dedupKey = `${turn}:${normTitle}`;
    if (seenKeys.has(dedupKey)) return;
    // Also skip exact duplicate title with identical impact across turns unless newer turn
    const sameExact = out.find(
      (item) =>
        item.title === title &&
        item.impact === String(ev.impact || "").trim()
    );
    if (sameExact) return;
    seenKeys.add(dedupKey);
    out.push({
      id: String(ev.id || `wl_${turn}_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`),
      turn,
      title: title.slice(0, 60),
      impact: String(ev.impact || "").trim(),
      originalDivergence: String(ev.originalDivergence || "").trim(),
      irreversible: ev.irreversible !== false
    });
  };
  (Array.isArray(existingList) ? existingList : []).forEach((ev, i) => pushClean(ev, i));
  (Array.isArray(incomingList) ? incomingList : []).forEach((ev, i) => pushClean(ev, i + 100));
  out.sort((a, b) => a.turn - b.turn);
  return out.slice(-50);
}

function mergeRelationshipTimelineList(existingList, incomingList) {
  const out = [];
  const keyToIdx = new Map();
  const lastTrustByNpc = new Map();

  const applyItem = (rel, idx) => {
    if (!rel || typeof rel !== "object") return;
    const npcName = String(rel.npcName ?? rel.name ?? "").trim();
    if (!npcName) return;
    const turn = Math.max(0, Math.round(Number(rel.turn) || 0));
    const rawTrust = Number(rel.trust);
    const trust = Number.isFinite(rawTrust)
      ? clampNumber(rawTrust, 0, 100, 50)
      : lastTrustByNpc.has(npcName)
        ? lastTrustByNpc.get(npcName)
        : 50;
    const prevTrust = lastTrustByNpc.has(npcName) ? lastTrustByNpc.get(npcName) : trust;
    const rawDelta = Number(rel.trustDelta);
    const trustDelta = Number.isFinite(rawDelta) ? Math.round(rawDelta) : trust - prevTrust;
    const attitude = String(rel.attitude || trustToAttitude(trust)).trim() || trustToAttitude(trust);
    const note = String(rel.note || "").trim();
    const item = {
      id: String(rel.id || `rel_${turn}_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`),
      turn,
      npcName: npcName.slice(0, 32),
      attitude,
      trust,
      trustDelta,
      note
    };
    const key = `${turn}:${npcName}`;
    if (keyToIdx.has(key)) {
      const existingIdx = keyToIdx.get(key);
      // Keep richer note if updating same turn + NPC
      out[existingIdx] = {
        ...out[existingIdx],
        ...item,
        id: out[existingIdx].id,
        note: item.note || out[existingIdx].note
      };
    } else {
      keyToIdx.set(key, out.length);
      out.push(item);
    }
    lastTrustByNpc.set(npcName, trust);
  };

  (Array.isArray(existingList) ? existingList : []).forEach((r, i) => applyItem(r, i));
  (Array.isArray(incomingList) ? incomingList : []).forEach((r, i) => applyItem(r, i + 100));
  out.sort((a, b) => a.turn - b.turn);
  return out.slice(-80);
}

function buildOfflineLongTermSummary({ session, moduleData }) {
  const mod = normalizeModuleV2(moduleData);
  const turn = Math.max(0, Math.round(Number(session.turnCount) || 0));
  const cleanTitle = stripAngleBrackets(mod.title || "当前模组");
  const chapter = getCurrentChapter(session, mod);
  const existingChronicle = String(session.memory?.longTermChronicle || "").trim();
  const summaries = Array.isArray(session.memory?.turnSummaries) ? session.memory.turnSummaries : [];
  const prevTurn = Number(session.memory?.lastLongTermSummaryTurn) || 0;
  const recentSummaries = summaries.filter((s) => Number(s.turn) > prevTurn);
  const sourceSummaries = recentSummaries.length > 0 ? recentSummaries : summaries.slice(-8);

  const clueMap = new Map((mod.clues || []).map((c) => [c.id, c.title]));
  const discoveredNames = (session.discoveredClues || []).map((id) => clueMap.get(id) || id);
  const invNames = (session.player?.inventory || []).map((it) => getInventoryItemName(it)).filter(Boolean);
  const debuffs = getActiveBodyDebuffs(session.player?.bodyParts || {});
  const hooks = normalizePersonalHooks(session.player?.personalHooks);
  const anchor = String(session.timelineAnchor || mod.timelineAnchor || "").trim();
  const canonDev = clampNumber(session.canonDeviation, 0, 100, 50);

  const npcSummaryList = (mod.npcs || [])
    .map((npc) => {
      const st = session.npcStates?.[npc.id];
      if (!st || st.isPlayerControlled) return null;
      const aff = Number(st.affection) || 0;
      const trust = affectionToTrust(aff);
      const rel = trustToAttitude(trust);
      return `${npc.name}(${rel}/${aff})`;
    })
    .filter(Boolean);

  const digestLines = sourceSummaries
    .slice(-6)
    .map((s) => `第${s.turn}轮：${s.summary}`)
    .join(" ");

  const chronicleParts = [];
  chronicleParts.push(
    `【${cleanTitle}·编年史（至第 ${turn} 轮）】${session.player?.name || "探索者"}（${session.player?.occupation || "自由探索者"}）当前位于「${session.currentLocation}」（${chapter.title}）。`
  );
  if (digestLines) {
    chronicleParts.push(`近期推进：${digestLines}`);
  } else if (existingChronicle) {
    chronicleParts.push(`既有脉络：${existingChronicle.slice(0, 180)}`);
  } else if (session.memory?.shortTermSummary) {
    chronicleParts.push(`当前局势：${session.memory.shortTermSummary}`);
  }
  if (discoveredNames.length > 0) {
    chronicleParts.push(`已掌握线索：${discoveredNames.join("、")}。`);
  }
  if (npcSummaryList.length > 0) {
    chronicleParts.push(`人物关系：${npcSummaryList.join("；")}。`);
  }
  if (debuffs.length > 0) {
    chronicleParts.push(`身体伤势：${debuffs.map((d) => `${d.partLabel}[${d.statusLabel}]`).join("、")}。`);
  }
  if (invNames.length > 0) {
    chronicleParts.push(`随身要点：${invNames.slice(0, 6).join("、")}${invNames.length > 6 ? "等" : ""}。`);
  }

  const factSet = new Set(Array.isArray(session.memory?.longTermFacts) ? session.memory.longTermFacts : []);
  for (const s of sourceSummaries) {
    for (const ev of s.keyEvents || []) {
      const clean = String(ev || "").trim();
      if (clean) factSet.add(clean);
    }
  }
  if (discoveredNames.length > 0) {
    factSet.add(`截至第${turn}轮已发现线索：${discoveredNames.slice(-5).join("、")}`);
  }
  if (debuffs.length > 0) {
    factSet.add(`当前持续伤势：${debuffs.map((d) => `${d.partLabel}${d.statusLabel}`).join("、")}`);
  }
  if (hooks.length > 0) {
    factSet.add(`角色专属暗线：${hooks.map((h) => `[${h.type}]${h.title}`).join("、")}`);
  }
  const facts = [...factSet].slice(-25);

  // Extract structured irreversible Worldline Events (guarantee 1-3 readable items even on turn 1!)
  const candidateEvents = [];
  if (discoveredNames.length > 0) {
    const latestClue = discoveredNames[discoveredNames.length - 1];
    candidateEvents.push({
      id: `wl_clue_${turn}_${discoveredNames.length}`,
      turn,
      title: `查明关键线索「${latestClue.slice(0, 18)}」`,
      impact: `已在「${session.currentLocation}」留存确凿证据（累计线索 ${discoveredNames.length} 条），改变后续交涉与推演筹码。`,
      originalDivergence: canonDev >= 60 ? "提前切入隐藏脉络，可能撬动后续既定走向。" : "推进主线真相揭露进度。",
      irreversible: true
    });
  }

  if (debuffs.length > 0) {
    const woundSummary = debuffs.map((d) => `${d.partLabel}${d.statusLabel}`).join("、");
    candidateEvents.push({
      id: `wl_wound_${turn}`,
      turn,
      title: `承受实质部位创伤（${debuffs[0].partLabel}）`,
      impact: `当前存在 ${woundSummary}，将持续制约后续相关检定与行动节奏。`,
      originalDivergence: "角色付出真实生理代价，须调整战术或及时包扎休整。",
      irreversible: false
    });
  }

  const chapterIdx = Math.max(0, Number(session.currentChapterIndex) || 0);
  if (chapterIdx > 0 || (sourceSummaries.length === 0 && candidateEvents.length === 0)) {
    candidateEvents.push({
      id: `wl_ch_${chapterIdx}_${turn}`,
      turn,
      title: chapterIdx > 0 ? `推进至${chapter.title}（${session.currentLocation}）` : `于「${session.currentLocation}」启程`,
      impact: `${session.player?.name || "探索者"}已正式介入「${chapter.title}」核心局势，目标：${String(chapter.objective || "探索破局").slice(0, 36)}。`,
      originalDivergence:
        session.characterOrigin === "card"
          ? `跨界人物卡「${session.player?.name}」切入时间线（锚点：${anchor.slice(0, 20) || "开篇"}），引发全新变量。`
          : session.characterOrigin === "existing_npc"
            ? `由玩家亲自附身扮演「${session.player?.name}」，原著人物轨迹开始产生蝴蝶效应。`
            : `从开篇节点切入当前世界线（偏离度倾向 ${canonDev}/100）。`,
      irreversible: true
    });
  }

  // Extract latest turn summary / history action if no clue/wound yet on Turn 1
  if (candidateEvents.length < 2) {
    const latestSummary = sourceSummaries[sourceSummaries.length - 1];
    const lastPlayerMsg = [...(session.history || [])].reverse().find((h) => h.role === "player");
    if (latestSummary) {
      candidateEvents.push({
        id: `wl_turn_${latestSummary.turn}`,
        turn: latestSummary.turn,
        title: `第 ${latestSummary.turn} 轮关键推进`,
        impact: latestSummary.summary.slice(0, 90),
        originalDivergence: latestSummary.keyEvents?.[0] || "局势已随玩家抉择产生不可逆涟漪。",
        irreversible: true
      });
    } else if (lastPlayerMsg) {
      candidateEvents.push({
        id: `wl_act_${turn}`,
        turn,
        title: `采取关键行动「${String(lastPlayerMsg.content || "").trim().slice(0, 14)}」`,
        impact: `在「${session.currentLocation}」主动迈出第一步，牵动现场气氛与人物反应。`,
        originalDivergence: "时间线自该抉择节点开始分化。",
        irreversible: true
      });
    }
  }

  // Connect player's personalHooks so turn-1 summary immediately reflects character arc
  if (hooks.length > 0 && candidateEvents.length < 3) {
    const h = hooks[0];
    candidateEvents.push({
      id: `wl_hook_${h.id}`,
      turn: Math.min(turn, 1),
      title: `个人暗线激活：${h.title}`,
      impact: `[${h.type}] ${String(h.desc || h.triggerHint || "已埋入当前世界线").slice(0, 68)}`,
      originalDivergence: `新增角色专属跨模组变量（触发时机：${String(h.triggerHint || "推进相关线索时").slice(0, 28)}）。`,
      irreversible: false
    });
  }

  const worldlineEvents = mergeWorldlineEventsList(session.memory?.worldlineEvents || [], candidateEvents);

  // Extract Relationship Timeline entries covering present or key NPCs
  const existingRel = Array.isArray(session.memory?.relationshipTimeline) ? session.memory.relationshipTimeline : [];
  const lastTrustMap = new Map();
  for (const r of existingRel) {
    if (r?.npcName) lastTrustMap.set(r.npcName, clampNumber(r.trust, 0, 100, 50));
  }

  const presentNpcIds = new Set(getPresentNpcs(session, mod).map((n) => n.id));
  const interactedNpcNames = new Set(
    (session.history || []).filter((h) => h.role === "actor" && h.speaker).map((h) => h.speaker)
  );
  const candidateRels = [];
  for (const npc of mod.npcs || []) {
    const st = session.npcStates?.[npc.id];
    if (st?.isPlayerControlled) continue;
    const isPresent = presentNpcIds.has(npc.id);
    const hasInteracted = interactedNpcNames.has(npc.name);
    const aff = Number(st?.affection ?? npc.affection) || 0;
    const trust = affectionToTrust(aff);
    const prevTrust = lastTrustMap.has(npc.name) ? lastTrustMap.get(npc.name) : 50;
    const trustDelta = lastTrustMap.has(npc.name) ? trust - prevTrust : Math.round(aff / 2);

    // Include present, interacted, or affection-shifted NPCs (and if none, up to first 2 key NPCs)
    if (isPresent || hasInteracted || aff !== (Number(npc.affection) || 0) || candidateRels.length < 2) {
      const recentActorMsg = [...(session.history || [])]
        .reverse()
        .find((h) => h.role === "actor" && (h.npcId === npc.id || h.speaker === npc.name));
      const note = recentActorMsg
        ? `近期在「${st?.location || session.currentLocation}」交涉互动（好感 ${aff >= 0 ? `+${aff}` : aff}）`
        : isPresent
          ? `当前同处「${session.currentLocation}」，保持${trustToAttitude(trust)}`
          : `位于「${st?.location || npc.initialLocation}」，暂未深入接触`;
      candidateRels.push({
        id: `rel_${turn}_${npc.id}`,
        turn,
        npcName: npc.name,
        attitude: trustToAttitude(trust),
        trust,
        trustDelta,
        note
      });
    }
  }

  const relationshipTimeline = mergeRelationshipTimelineList(existingRel, candidateRels);

  // Heuristic major divergence evaluation for offline mode
  const deadCount = Object.values(session.npcStates || {}).filter((s) => s && s.alive === false).length;
  const extremeAffCount = Object.values(session.npcStates || {}).filter(
    (s) => s && (Number(s.affection) <= -40 || Number(s.affection) >= 70)
  ).length;
  let divergenceLevel = "none";
  let divergenceReason = "当前剧情推进仍处于合理因果轨道内，暂未检测到需要强干预的重大偏移。";
  let temporaryCorrection = "";

  if (deadCount > 0 || (canonDev >= 75 && worldlineEvents.length >= 3) || (chapterIdx >= 2 && discoveredNames.length === 0)) {
    divergenceLevel = "major";
    divergenceReason = deadCount > 0
      ? `已有 ${deadCount} 名关键角色阵亡，原著既定关系链与后续事件触发条件发生重大改写。`
      : canonDev >= 75 && worldlineEvents.length >= 3
        ? `当前已累积 ${worldlineEvents.length} 条不可逆世界线事件且偏离度倾向较高（${canonDev}/100），主线正走向全新分支。`
        : "章节推进显著快于关键线索收集进度，后续真相链条可能出现断层或失真。";
    temporaryCorrection = deadCount > 0
      ? "严禁让已阵亡角色重新现身或发声；请围绕其遗留后果、势力空缺与替代线索自然推进后续章节。"
      : chapterIdx >= 2 && discoveredNames.length === 0
        ? "后续 2-3 轮请在当前场景内自然补充可验证的关键线索入口与环境提示，帮助剧情重新接轨核心悬疑。"
        : "请保留已确认的蝴蝶效应后果，并在推进中重新锚定当前章节核心矛盾与在场人物的合理动机，避免脱离世界观底层逻辑。";
  } else if (
    extremeAffCount > 0 ||
    session.characterOrigin === "existing_npc" ||
    (session.characterOrigin === "card" && turn >= 3)
  ) {
    divergenceLevel = "mild";
    divergenceReason = extremeAffCount > 0
      ? `部分人物好感度出现剧烈波动（${extremeAffCount} 位），局部关系走向与原著默认状态出现轻度偏移。`
      : session.characterOrigin === "existing_npc"
        ? `由玩家附身扮演「${session.player?.name}」，角色视角与互动选择正在带来轻度蝴蝶效应。`
        : `跨界人物卡「${session.player?.name}」的介入正在引发温和的支线与人际偏移。`;
    temporaryCorrection = "请在保持世界观规律与时间线锚点不变的前提下，尊重当前已变化的人物态度，切勿强行把 NPC 拉回初始好感或无视玩家既有成就。";
  }

  const majorDivergenceCheck = {
    hasMajorDivergence: divergenceLevel !== "none",
    divergenceLevel,
    reason: divergenceReason,
    temporaryCorrection
  };

  return {
    chronicle: chronicleParts.join("\n"),
    facts,
    worldlineEvents,
    relationshipTimeline,
    majorDivergenceCheck
  };
}

async function executeLongTermSummary({ session, moduleData, bindings, emitStage }) {
  const mod = normalizeModuleV2(moduleData);
  const turn = Math.max(0, Math.round(Number(session.turnCount) || 0));
  const engineId = bindings?.longTermArchivist || bindings?.archivist || null;
  const usingDedicated = Boolean(bindings?.longTermArchivist);

  if (typeof emitStage === "function") {
    emitStage(
      "long_term_summary",
      engineId
        ? `🧠 长期记忆总结引擎（${usingDedicated ? "独立绑定" : "回退每轮归档引擎"}）正在整编编年史、世界线大事记与关系时间轴...`
        : "🧠 长期记忆总结引擎（离线整编）正在汇总编年史、世界线大事记与关系时间轴..."
    );
  }

  let chronicle = "";
  let facts = [];
  let worldlineEvents = [];
  let relationshipTimeline = [];
  let majorDivergenceCheck = null;
  let usedMock = true;

  const offlineFallback = buildOfflineLongTermSummary({ session, moduleData: mod });

  if (engineId) {
    const sysPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【🧠 长期记忆总结引擎】。",
      "你的职责是将既往长期编年史（longTermChronicle）、历轮总结（turnSummaries）、既有世界线大事记与人物关系时间轴整编为清晰的分层长期记忆档案，并评估当前剧情是否相对原著脉络/时间线锚点/因果逻辑发生重大偏移，给出临时校准建议。",
      session.visionMode === "fog"
        ? "【迷雾模式防剧透铁律】严禁凭空推测或提前泄露玩家尚未亲眼查明的幕后真相与未来剧情！"
        : "请保留已确认的因果脉络与关键节点。",
      "严格输出 JSON 对象，不要输出任何额外解释：",
      JSON.stringify({
        longTermChronicle: "200-450字的中文编年史总结，保留地点推进、核心冲突、已获线索、人物态度变化与当前未解目标",
        longTermFacts: ["简洁、去重的关键既定事实条目（最多20条）"],
        worldlineEvents: [
          {
            turn,
            title: "不可逆大事记或原著偏离点标题（6-18字）",
            impact: "对后续局势的不可逆影响（一句话）",
            originalDivergence: "与原著/既定走向的偏离说明（一句话）",
            irreversible: true
          }
        ],
        relationshipTimeline: [
          {
            turn,
            npcName: "NPC姓名",
            attitude: "友善/观察中/戒备/敌对/信任",
            trust: 60,
            trustDelta: 10,
            note: "关系变化原因简述"
          }
        ],
        majorDivergenceCheck: {
          hasMajorDivergence: false,
          divergenceLevel: "none | mild | major",
          reason: "简要说明是否出现重大偏移/逻辑穿帮/原著脱节（1句话）",
          temporaryCorrection: "若为 mild 或 major，给出 1-2 句可直接注入后续 Director 的临时校准指令；若为 none 留空字符串"
        }
      })
    ].join("\n");

    const clueMap = new Map((mod.clues || []).map((c) => [c.id, c.title]));
    const userPrompt = JSON.stringify({
      moduleTitle: mod.title,
      currentTurn: turn,
      currentLocation: session.currentLocation,
      timelineAnchor: session.timelineAnchor,
      canonDeviation: session.canonDeviation,
      player: {
        name: session.player?.name,
        occupation: session.player?.occupation,
        personalHooks: formatPersonalHooksCompact(session.player?.personalHooks),
        inventory: (session.player?.inventory || []).map((it) => getInventoryItemName(it)).filter(Boolean),
        activeDebuffs: getActiveBodyDebuffs(session.player?.bodyParts || {})
      },
      discoveredClues: (session.discoveredClues || []).map((id) => clueMap.get(id) || id),
      npcRelations: (mod.npcs || []).map((n) => {
        const aff = Number(session.npcStates?.[n.id]?.affection ?? n.affection) || 0;
        return {
          name: n.name,
          affection: aff,
          mappedTrust: affectionToTrust(aff),
          location: session.npcStates?.[n.id]?.location || n.initialLocation
        };
      }),
      lastLongTermSummaryTurn: session.memory?.lastLongTermSummaryTurn || 0,
      previousLongTermChronicle: session.memory?.longTermChronicle || "",
      existingLongTermFacts: (session.memory?.longTermFacts || []).slice(-25),
      existingWorldlineEvents: formatWorldlineEventsCompact(session.memory?.worldlineEvents, 10),
      existingRelationshipTimeline: formatRelationshipTimelineCompact(session.memory?.relationshipTimeline, 16),
      turnSummaries: (session.memory?.turnSummaries || []).slice(-25),
      recentTranscript: (session.history || []).slice(-6).map((h) => ({
        turn: h.turn,
        role: h.role,
        speaker: h.speaker || "",
        content: String(h.content || "").slice(0, 140)
      }))
    });

    try {
      const res = await callLLM({
        profileId: engineId,
        systemPrompt: sysPrompt,
        messages: [{ role: "user", content: userPrompt }],
        jsonMode: true,
        temperature: 0.25
      });
      if (!res.usedMock && res.text) {
        const parsed = parseJsonSafe(res.text);
        if (parsed && typeof parsed.longTermChronicle === "string" && parsed.longTermChronicle.trim()) {
          chronicle = parsed.longTermChronicle.trim();
          facts = Array.isArray(parsed.longTermFacts)
            ? [...new Set(parsed.longTermFacts.map((f) => String(f || "").trim()).filter(Boolean))].slice(-25)
            : Array.isArray(session.memory?.longTermFacts)
              ? [...session.memory.longTermFacts]
              : [];
          worldlineEvents =
            Array.isArray(parsed.worldlineEvents) && parsed.worldlineEvents.length > 0
              ? mergeWorldlineEventsList(session.memory?.worldlineEvents || [], parsed.worldlineEvents)
              : offlineFallback.worldlineEvents;
          relationshipTimeline =
            Array.isArray(parsed.relationshipTimeline) && parsed.relationshipTimeline.length > 0
              ? mergeRelationshipTimelineList(session.memory?.relationshipTimeline || [], parsed.relationshipTimeline)
              : offlineFallback.relationshipTimeline;
          if (parsed.majorDivergenceCheck && typeof parsed.majorDivergenceCheck === "object") {
            const rawLvl = String(parsed.majorDivergenceCheck.divergenceLevel || "").trim().toLowerCase();
            const divergenceLevel = rawLvl === "major" || rawLvl === "mild" ? rawLvl : "none";
            const hasMajor = Boolean(parsed.majorDivergenceCheck.hasMajorDivergence) || divergenceLevel !== "none";
            majorDivergenceCheck = {
              hasMajorDivergence: hasMajor,
              divergenceLevel: hasMajor && divergenceLevel === "none" ? "mild" : divergenceLevel,
              reason: String(parsed.majorDivergenceCheck.reason || "").trim() || offlineFallback.majorDivergenceCheck.reason,
              temporaryCorrection: String(parsed.majorDivergenceCheck.temporaryCorrection || "").trim()
            };
          } else {
            majorDivergenceCheck = offlineFallback.majorDivergenceCheck;
          }
          usedMock = false;
        }
      }
    } catch (err) {
      if (typeof emitStage === "function") {
        emitStage("long_term_summary", `⚠️ 长期记忆 API 调用失败（${err.message}），已降级为离线编年史整编`);
      }
    }
  }

  if (usedMock || !chronicle) {
    chronicle = offlineFallback.chronicle;
    facts = offlineFallback.facts;
    worldlineEvents = offlineFallback.worldlineEvents;
    relationshipTimeline = offlineFallback.relationshipTimeline;
    majorDivergenceCheck = offlineFallback.majorDivergenceCheck;
    usedMock = true;
  }

  if (!majorDivergenceCheck) {
    majorDivergenceCheck = offlineFallback.majorDivergenceCheck;
  }

  session.memory.longTermChronicle = chronicle;
  session.memory.longTermFacts = facts;
  session.memory.worldlineEvents = worldlineEvents;
  session.memory.relationshipTimeline = relationshipTimeline;
  session.memory.lastLongTermSummaryTurn = turn;

  if (!Array.isArray(session.memory.divergenceAlerts)) {
    session.memory.divergenceAlerts = [];
  }
  if (typeof session.memory.activeTemporaryCorrection !== "string") {
    session.memory.activeTemporaryCorrection = "";
  }
  if (majorDivergenceCheck.hasMajorDivergence) {
    const alertId = `div_${turn}_${majorDivergenceCheck.divergenceLevel}`;
    const exists = session.memory.divergenceAlerts.some(
      (a) => a && a.turn === turn && a.level === majorDivergenceCheck.divergenceLevel && a.reason === majorDivergenceCheck.reason
    );
    if (!exists) {
      session.memory.divergenceAlerts.push({
        id: alertId,
        turn,
        level: majorDivergenceCheck.divergenceLevel,
        reason: majorDivergenceCheck.reason,
        suggestion: majorDivergenceCheck.temporaryCorrection,
        resolved: false
      });
      if (session.memory.divergenceAlerts.length > 20) {
        session.memory.divergenceAlerts = session.memory.divergenceAlerts.slice(-20);
      }
    }
    if (majorDivergenceCheck.temporaryCorrection) {
      session.memory.activeTemporaryCorrection = majorDivergenceCheck.temporaryCorrection;
    }
  }

  if (typeof emitStage === "function") {
    const divLabel =
      majorDivergenceCheck.divergenceLevel === "major"
        ? " · ⚠️ 重大偏移"
        : majorDivergenceCheck.divergenceLevel === "mild"
          ? " · 轻度偏移"
          : "";
    emitStage(
      "long_term_summary",
      `🧠 长期记忆已更新至第 ${turn} 轮（${facts.length} 条事实 · ${worldlineEvents.length} 条世界线事件 · ${relationshipTimeline.length} 条关系节点${divLabel}${usedMock ? " · 离线整编" : ""}）`
    );
  }

  return {
    ok: true,
    chronicle,
    facts,
    worldlineEvents,
    relationshipTimeline,
    majorDivergenceCheck,
    turn,
    usedMock
  };
}

export async function runLongTermSummaryNow({ session, moduleData, onStage }) {
  if (!session || typeof session !== "object") {
    throw new Error("无效的会话对象");
  }
  const mod = hydrateNpcRpProfiles(normalizeModuleV2(moduleData), moduleData);
  ensureSessionV2Shape(session, mod);

  const emitStage = (stage, detail) => {
    if (typeof onStage === "function") {
      try {
        onStage(stage, detail);
      } catch {
        // Ignore UI callback errors
      }
    }
  };

  const bindings = getBindings();
  const result = await executeLongTermSummary({
    session,
    moduleData: mod,
    bindings,
    emitStage
  });

  saveSession(session);
  return result;
}

// ============================================================
// Web Search Extraction & Current-Rule Translation Helpers
// ============================================================

const WEB_SEARCH_TRIGGER_RE = /(搜索|查一下|查查|联网|检索|是什么|什么意思|考据|原理|百科|资料|查明定义)/;

function extractWebSearchQuery(playerInput) {
  const text = String(playerInput || "").trim();
  if (!WEB_SEARCH_TRIGGER_RE.test(text)) return null;

  // Try extracting quoted phrase first
  const quoted = text.match(/[「“"《]([^」”"》]{2,30})[」”"》]/);
  if (quoted && quoted[1]) {
    return quoted[1].trim();
  }

  // Extract target right after mid-sentence search triggers (e.g. "顺便联网考据一下什么是克苏鲁神话")
  const afterTrigger = text.match(/(?:联网考据|联网搜索|考据一下|考据|搜索|查一下|查查|检索|什么是|请检索并按当前规则转译[：:]?)(?:一下)?(?:什么是|关于)?\s*([^，。！？,.!?]{2,24})/);
  if (afterTrigger && afterTrigger[1]) {
    const candidate = afterTrigger[1]
      .replace(/(是什么|什么意思|的原理|的资料|的百科|怎么回事|怎么做|怎么用)[？?！!。]*$/, "")
      .trim();
    if (candidate.length >= 2) return candidate;
  }

  // Strip common Chinese command prefixes/suffixes to isolate the core concept
  let cleaned = text
    .replace(/^(请|帮我|我想|我要|先|试着|尝试)?(联网)?(搜索|查一下|查查|检索|考据|查明|看看)/, "")
    .replace(/(是什么|什么意思|的原理|的资料|的百科|怎么回事|怎么做|怎么用)[？?！!。]*$/, "")
    .replace(/[？?！!。，,\s]+/g, " ")
    .trim();

  if (cleaned.length < 2) {
    cleaned = text.replace(/[？?！!。]+/g, "").slice(0, 28).trim();
  }
  return cleaned.slice(0, 36) || null;
}

function buildDeterministicRuleTranslation({ query, searchRes, moduleData }) {
  const ruleCfg = moduleData.ruleConfig || createDefaultRuleConfig(moduleData.playMode);
  const attrLabels = (ruleCfg.attributes || []).map((a) => a.label).slice(0, 4).join("/");
  const resLabels = (ruleCfg.resources || []).map((r) => r.label).join("/");

  if (!searchRes.ok || !Array.isArray(searchRes.results) || searchRes.results.length === 0) {
    return [
      `【${ruleCfg.ruleName}·离线规则转译】未能从外部网络拉取「${query}」的实时词条（${searchRes.error || "离线或无结果"}）。`,
      `按当前规则默认折算：将其视为一项「未知考据/专项知识」，相关行动需通过【${ruleCfg.attributes?.[2]?.label || "感知"}/${ruleCfg.attributes?.[5]?.label || "专精"}】检定；若达成「代价成功」，需额外消耗 1 点【${ruleCfg.resources?.[0]?.label || "精力"}】以摸索实战用法。`
    ].join("");
  }

  const top = searchRes.results[0];
  const briefFacts = searchRes.results
    .slice(0, 2)
    .map((r) => `《${r.title}》：${(r.snippet || "").slice(0, 85)}`)
    .join("；");

  return [
    `【${ruleCfg.ruleName}·规则转译】基于联网词条（来源：${searchRes.source}｜${briefFacts}）：`,
    `在《${moduleData.title.replace(/[《》]/g, "")}》中，「${query}」可映射为可交互机制——关联属性【${attrLabels || "感知/专精"}】，操作得当可提供本回合 +1 叙事/检定优势；若强行滥用或判定失手，则可能损耗【${resLabels || "精力"}】或导致相关解剖部位受创。`,
    top?.url ? `（参考：${top.title}）` : ""
  ].join("");
}

async function performWebSearchAndTranslate({ query, purpose, session, moduleData, bindings, turn, emitStage }) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return null;

  emitStage("web_search", `🌐 正在联网检索「${cleanQuery}」并转译为当前模组规则...`);

  const searchRes = await webSearch(cleanQuery, 4);
  const snippets = (searchRes.results || []).slice(0, 4).map((r) => ({
    title: r.title,
    url: r.url,
    snippet: r.snippet
  }));

  let ruleConversion = "";
  const translatorProfileId = bindings.archivist || bindings.director || null;

  if (translatorProfileId && searchRes.ok && snippets.length > 0) {
    const ruleCfg = moduleData.ruleConfig || createDefaultRuleConfig(moduleData.playMode);
    const sysPrompt = [
      "你是塔模拟 (TowerSim) 的【🌐 实时知识→规则转译器】。",
      "你的任务是将联网搜索到的现实/百科/考据片段，精准转译为【当前模组规则下可直接生效的玩法机制】。",
      "要求：用简洁中文输出 2-3 句话（不超过 150 字），明确指出：",
      "1. 该概念的 1 句核心事实；",
      "2. 映射到当前模组规则的属性检定、资源消耗（如精力/塔压/理智）或解剖部位影响（头/躯干/四肢）；",
      "3. 对本回合叙事或行动的具体收益/风险。严禁输出 JSON 或代码块。"
    ].join("\n");

    const userPrompt = JSON.stringify({
      moduleTitle: moduleData.title,
      playMode: moduleData.playMode,
      ruleName: ruleCfg.ruleName,
      attributes: ruleCfg.attributes.map((a) => `${a.label}(${a.key})`),
      resources: ruleCfg.resources.map((r) => `${r.label}(${r.key})`),
      currentLocation: session.currentLocation,
      query: cleanQuery,
      purpose: purpose || "将外部知识融入当前跑团规则",
      searchSnippets: snippets
    });

    try {
      const llmRes = await callLLM({
        profileId: translatorProfileId,
        systemPrompt: sysPrompt,
        messages: [{ role: "user", content: userPrompt }],
        jsonMode: false,
        temperature: 0.35
      });
      if (!llmRes.usedMock && llmRes.text) {
        ruleConversion = llmRes.text.trim();
      }
    } catch {
      // Fall back cleanly to deterministic rule translation
    }
  }

  if (!ruleConversion) {
    ruleConversion = buildDeterministicRuleTranslation({
      query: cleanQuery,
      searchRes,
      moduleData
    });
  }

  const logEntry = {
    turn,
    query: cleanQuery,
    source: searchRes.source || "none",
    snippets,
    ruleConversion,
    timestamp: nowIso()
  };

  session.memory.webSearchLogs.push(logEntry);
  if (session.memory.webSearchLogs.length > 20) {
    session.memory.webSearchLogs = session.memory.webSearchLogs.slice(-20);
  }

  pushToolLog(
    session,
    turn,
    "web_search",
    { query: cleanQuery, purpose: purpose || "" },
    `🌐 检索「${cleanQuery}」(${searchRes.ok ? `${searchRes.source} · ${snippets.length}条` : "离线回退"}) → ${ruleConversion.slice(0, 80)}…`
  );

  return logEntry;
}

// ============================================================
// Demo Simulator & Deterministic Intent Helpers
// ============================================================

function matchTargetLocation(playerInput, moduleData, currentLocation) {
  const moveVerb = /(前往|去往|去|走到|走向|进入|来到|移动|出发|攀上|登上|潜入|赶往|离开|返回|回到|穿过|踏入)/;
  if (!moveVerb.test(playerInput)) return null;

  const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
  for (const ch of chapters) {
    if (!ch.location) continue;
    if (playerInput.includes(ch.location) && ch.location !== currentLocation) {
      return ch.location;
    }
  }

  // Keyword heuristics for both built-in modules & generic locations
  const keywordMap = [
    { re: /(前厅|遗忘前厅|石碑厅)/, hint: "前厅" },
    { re: /(齿轮廊|倒悬|摆锤廊|走廊|回廊)/, hint: "齿轮" },
    { re: /(铭刻之门|升阶|大门|天平|终门)/, hint: "铭刻" },
    { re: /(酒馆|断锚|吧台)/, hint: "酒馆" },
    { re: /(塔顶|仪式室|钟室|楼顶|顶层)/, hint: "塔顶" },
    { re: /(钟楼|底层|机芯|一楼)/, hint: "钟楼" }
  ];
  for (const { re, hint } of keywordMap) {
    if (re.test(playerInput)) {
      const target = chapters.find((ch) => ch.location && ch.location.includes(hint));
      if (target && target.location !== currentLocation) {
        return target.location;
      }
    }
  }
  return null;
}

function isRiskyAction(text) {
  return /(强行|破门|硬闯|硬扛|硬冲|攻击|搏斗|猛砸|砸开|冲过去|触发陷阱|莽上去|强攻|格斗|动手|刀阵|摆锤)/.test(text);
}

function isHealOrRestAction(text) {
  return /(休息|休整|包扎|绷带|止血|治疗|疗伤|急救|喘口气|处理伤口|涂药)/.test(text);
}

function pickTowerSimAttribute(text, moduleData, cluesHere) {
  const ruleAttrs = Array.isArray(moduleData?.ruleConfig?.attributes) ? moduleData.ruleConfig.attributes : [];

  // 1. Direct mention of any attribute label from ruleConfig (supports custom novel-forged attribute names!)
  for (const attr of ruleAttrs) {
    if (attr?.label && text.includes(attr.label)) {
      return attr.label;
    }
  }

  // 2. Match clue requiredSkill if player is investigating
  const findAttrByKeyOrIndex = (preferredKey, fallbackIdx) => {
    const found = ruleAttrs.find((a) => a.key === preferredKey);
    if (found) return found.label;
    return ruleAttrs[Math.min(fallbackIdx, Math.max(0, ruleAttrs.length - 1))]?.label || "感知";
  };

  if (/(强行|破门|硬闯|攻击|搏斗|硬扛|砸|推开|劈|撞|格斗)/.test(text)) {
    return findAttrByKeyOrIndex("physique", 0);
  }
  if (/(闪避|潜行|偷偷|翻滚|躲避|穿越|跑|跳|绕开|刀阵|摆锤)/.test(text)) {
    return findAttrByKeyOrIndex("agility", 1);
  }
  if (/(抵御|抗衡|集中精神|抵抗|塔压|棱镜|直视|镇定|意志|锚点)/.test(text)) {
    return findAttrByKeyOrIndex("will", 3);
  }
  if (/(说服|交涉|套话|谈判|交易|安抚|质问|逼问|揭穿|账册|编号|察言观色)/.test(text)) {
    return findAttrByKeyOrIndex("social", 4);
  }
  if (/(拆解|测绘|卡死|卡住|锁槽|配重|修理|机关|包扎|急救|考据|校准|天平|砝码)/.test(text)) {
    return findAttrByKeyOrIndex("craft", 5);
  }
  if (/(调查|搜索|搜查|观察|查看|检查|碑文|铭文|倾听|聆听|寻找|线索|端详|环顾)/.test(text)) {
    const clueMatch = cluesHere.find((c) => c.title && text.includes(c.title.slice(0, 2))) || cluesHere[0];
    if (clueMatch?.requiredSkill) {
      const matchedAttr = ruleAttrs.find((a) => a.label === clueMatch.requiredSkill || a.key === clueMatch.requiredSkill);
      if (matchedAttr) return matchedAttr.label;
    }
    return findAttrByKeyOrIndex("perception", 2);
  }
  return null;
}

function analyzePreToolsDeterministic(playerInput, session, moduleData, options = {}) {
  const skipAutoRoll = Boolean(options?.skipAutoRoll);
  const toolCalls = [];
  const text = String(playerInput || "").trim();
  const isClassic = moduleData.playMode === "classic_trpg";
  const skills = session?.player?.skills || {};
  const cluesHere = getUndiscoveredCluesHere(session, moduleData);

  // 1. Live Web Search detection
  const searchQuery = extractWebSearchQuery(text);
  if (searchQuery) {
    toolCalls.push({
      tool: "web_search",
      args: { query: searchQuery, purpose: "实时查证概念并转译为当前模组规则" }
    });
  }

  // 2. Explicit dice expression (skipped when player already provided pendingRoll)
  if (!skipAutoRoll) {
    const diceMatch = text.match(/(?:\/roll|\/r|掷骰|投骰|roll)?\s*(\d{0,2}[dD]\d{1,3}(?:\s*[+-]\s*\d{1,3})?)/);
    if (diceMatch && diceMatch[1]) {
      const expr = diceMatch[1].replace(/\s+/g, "").toLowerCase();
      toolCalls.push({ tool: "roll_dice", args: { expr } });
    }
  }

  // 3. Movement intent
  const targetLoc = matchTargetLocation(text, moduleData, session.currentLocation);
  if (targetLoc) {
    toolCalls.push({ tool: "move_location", args: { location: targetLoc } });
  }

  // If player actively rolled via the Roll Popover, do NOT perform any automatic skill/attribute check
  if (skipAutoRoll) {
    return {
      intent: searchQuery
        ? `采纳玩家主动投点并联网考据「${searchQuery}」`
        : targetLoc
          ? `采纳玩家主动投点并尝试前往【${targetLoc}】`
          : "采纳玩家主动投点并推进当前行动",
      toolCalls
    };
  }

  // 4. Healing / resting does not require a combat check unless player explicitly rolls
  if (isHealOrRestAction(text) && !isRiskyAction(text)) {
    return {
      intent: "尝试进行包扎处理与喘息休整",
      toolCalls
    };
  }

  // 5. Mode-aware resolution check
  if (!isClassic) {
    const chosenAttr = pickTowerSimAttribute(text, moduleData, cluesHere);
    if (chosenAttr) {
      toolCalls.push({
        tool: "universal_check",
        args: { attrName: chosenAttr, bonus: 0 }
      });
    }
    return {
      intent: searchQuery
        ? `联网考据「${searchQuery}」${chosenAttr ? `并执行【${chosenAttr}】检定` : ""}`
        : targetLoc
          ? `尝试前往【${targetLoc}】${chosenAttr ? `并执行【${chosenAttr}】检定` : ""}`
          : chosenAttr
            ? `尝试执行塔模拟【${chosenAttr}】检定`
            : "与当前场景及角色互动",
      toolCalls
    };
  }

  // Classic TRPG (COC7) check inference
  let chosenSkill = null;
  let chosenDiff = "regular";
  for (const skillName of Object.keys(skills)) {
    if (text.includes(skillName)) {
      chosenSkill = skillName;
      break;
    }
  }

  if (!chosenSkill) {
    if (/(翻阅|查阅|翻找|登记簿|账本|日志|日记|笔记|书架|资料|档案|图纸)/.test(text)) {
      chosenSkill = skills["图书馆使用"] !== undefined ? "图书馆使用" : "侦查";
    } else if (/(倾听|聆听|听一下|细听|听听|声音|动静|钟声|音叉|耳鸣)/.test(text)) {
      chosenSkill = skills["聆听"] !== undefined ? "聆听" : "侦查";
    } else if (/(察言观色|观察神色|看穿|撒谎|隐瞒|表情|眼神|揣测|心理)/.test(text)) {
      chosenSkill = skills["心理学"] !== undefined ? "心理学" : "侦查";
    } else if (/(说服|劝说|套话|安抚|保证|请求|打听|逼问|质问|交涉|出示证据)/.test(text)) {
      chosenSkill = skills["说服"] !== undefined ? "说服" : "心理学";
    } else if (/(潜行|悄悄|偷偷|绕开|躲藏|悄无声息|摸进去)/.test(text)) {
      chosenSkill = skills["潜行"] !== undefined ? "潜行" : "侦查";
    } else if (/(修理|拆解|卡死|卡住|齿轮|机芯|扳手|维修|撬开)/.test(text)) {
      chosenSkill = skills["机械维修"] !== undefined ? "机械维修" : "侦查";
    } else if (isRiskyAction(text)) {
      chosenSkill = skills["格斗"] !== undefined ? "格斗" : "力量";
    } else if (/(调查|搜索|搜查|检查|查看|观察|寻找|端详|环顾|四周|线索|怀表|吧台|祭坛|铜钟)/.test(text)) {
      const matchingClue =
        cluesHere.find((c) => c.title && text.includes(c.title.slice(0, 2))) || cluesHere[0];
      if (matchingClue && matchingClue.requiredSkill && matchingClue.requiredSkill !== "无") {
        chosenSkill = matchingClue.requiredSkill;
        chosenDiff = matchingClue.difficulty || "regular";
      } else {
        chosenSkill = "侦查";
      }
    }
  } else {
    const clueMatch = cluesHere.find((c) => c.requiredSkill === chosenSkill);
    if (clueMatch && clueMatch.difficulty) {
      chosenDiff = clueMatch.difficulty;
    }
  }

  if (chosenSkill) {
    toolCalls.push({
      tool: "skill_check",
      args: { skillName: chosenSkill, difficulty: chosenDiff }
    });
  }

  return {
    intent: targetLoc
      ? `尝试移动至【${targetLoc}】${chosenSkill ? `并执行${chosenSkill}检定` : ""}`
      : chosenSkill
        ? `尝试执行【${chosenSkill}】相关行动`
        : "与环境或角色进行互动",
    toolCalls
  };
}

function inferSpeakingNpcs(playerInput, presentNpcs) {
  if (!presentNpcs || presentNpcs.length === 0) return [];
  const text = String(playerInput || "");

  const mentioned = [];
  for (const npc of presentNpcs) {
    const roleKeywords = String(npc.role || "")
      .split(/[、/，,\s]+/)
      .filter((k) => k.length >= 2);
    const nameHit = npc.name && text.includes(npc.name);
    const roleHit = roleKeywords.some((kw) => text.includes(kw));
    const aliasHit =
      (npc.name === "苏岚" && /(女登塔者|斥候|负伤|短发)/.test(text)) ||
      (npc.name === "编号柒" && /(傀儡|青铜|记账|VII|七号)/.test(text)) ||
      (npc.name === "莫尔" && /(收税人|灰袍|账房|0419)/.test(text)) ||
      (npc.name === "老莫" && /(老板|酒保|吧台)/.test(text)) ||
      (npc.name === "林浅" && /(女孩|女子|女儿|小姐|钟表匠)/.test(text)) ||
      (npc.name === "周沉" && /(警探|警察|港务局|警官)/.test(text));
    if (nameHit || roleHit || aliasHit) {
      mentioned.push(npc.id);
    }
  }
  if (mentioned.length > 0) {
    return mentioned.slice(0, 2);
  }

  if (/(问|说|聊|交谈|打听|开口|你好|请问|告诉|解释|追问|安抚|说服|质问|叫住|搭话|交易|合作)/.test(text)) {
    return [presentNpcs[0].id];
  }

  if (presentNpcs.length > 0 && /(调查|翻找|检查|进入|来到|前往|出示|查看|包扎|休息|强行|硬闯)/.test(text)) {
    return [presentNpcs[0].id];
  }

  return [];
}

function parseOfflineEquipAugmentIntent(text) {
  const input = String(text || "").trim();
  if (!/(装备|改装|绑上|贴符|贴上|戴上|佩戴|植入|装上|套上|武装)/.test(input)) return null;

  let part = "torso";
  let partLabel = "躯干";
  if (/(头部|额头|脑袋|头盔|头环|眼镜|护目镜|耳环|发带|戴在头|贴在额)/.test(input)) {
    part = "head";
    partLabel = "头部";
  } else if (/(左臂|左手|左腕|左肩)/.test(input)) {
    part = "leftArm";
    partLabel = "左臂";
  } else if (/(右臂|右手|右腕|右肩|螳螂刃|臂刃|手甲|手臂|护腕)/.test(input)) {
    part = "rightArm";
    partLabel = "右臂";
  } else if (/(左腿|左脚|左膝|左踝)/.test(input)) {
    part = "leftLeg";
    partLabel = "左腿";
  } else if (/(右腿|右脚|右膝|右踝|腿部|护膝|战靴|夹板)/.test(input)) {
    part = "rightLeg";
    partLabel = "右腿";
  } else if (/(躯干|胸口|胸前|心口|护心|玉符|贴符|护甲|风衣|背部)/.test(input)) {
    part = "torso";
    partLabel = "躯干";
  }

  let name = "";
  const quoted = input.match(/[「“"《]([^」”"》]{2,18})[」”"》]/);
  if (quoted && quoted[1]) {
    name = quoted[1].trim();
  } else {
    const afterVerb = input.match(/(?:装备|改装|绑上|贴上|戴上|佩戴|植入|装上|套上|武装)(?:一块|一枚|一件|一对|一副|个|张|道)?\s*([\u4e00-\u9fa5A-Za-z0-9·]{2,14})/);
    if (afterVerb && afterVerb[1]) {
      name = afterVerb[1].replace(/(到|在|于|上|来|去).*$/, "").trim();
    }
  }

  let effect = "提供对应解剖部位的战术防护与行动加成";
  let bonus = 1;
  if (/贴符|玉符|护心|符箓|护符/.test(input)) {
    name = name || "护心玉符";
    effect = "镇定心神并抵御异界侵蚀与冲击";
    bonus = 1;
  } else if (/义体|螳螂刃|改装|机械臂|外骨骼/.test(input)) {
    name = name || "义体螳螂刃";
    effect = "强化肢体爆发力与近身威慑";
    bonus = 2;
  } else if (/夹板|护膝|护腕|绑带|加固/.test(input)) {
    name = name || "战术加固夹板";
    effect = "稳固关节与受创肢体，提升动作稳定度";
    bonus = 1;
  } else if (!name || name.length < 2) {
    name = `${partLabel}定制武装`;
  }

  return { part, partLabel, name, effect, bonus };
}

function parseOfflineRemoveAugmentIntent(text, bodyParts) {
  const input = String(text || "").trim();
  if (!/(卸下|拆下|摘下|取下|解除装备)/.test(input)) return null;
  const activeAugs = getActiveBodyAugments(bodyParts);
  if (activeAugs.length === 0) return null;
  const matched = activeAugs.find((a) => input.includes(a.name)) || activeAugs[0];
  return { part: matched.partKey, partLabel: matched.partLabel, name: matched.name };
}

function parseOfflineCustomResourceIntent(text) {
  const input = String(text || "").trim();
  if (!/(新增资源|添加资源|建立资源|开启.*资源|激活.*条|凝聚.*槽|觉醒.*力|启用.*条)/.test(input)) {
    return null;
  }

  const presetMap = [
    { re: /灵气|灵力/, key: "qi", label: "灵气", max: 12, value: 12, color: "#34d399" },
    { re: /真气|内力/, key: "neili", label: "真气", max: 12, value: 12, color: "#60a5fa" },
    { re: /过热|义体热|负载/, key: "heat", label: "义体负载", max: 10, value: 2, color: "#f97316" },
    { re: /魔素|魔力/, key: "mana", label: "魔素", max: 12, value: 12, color: "#818cf8" },
    { re: /声望|威望/, key: "reputation", label: "声望", max: 20, value: 5, color: "#f59e0b" },
    { re: /业力|污染/, key: "karma", label: "业力", max: 10, value: 1, color: "#c084fc" }
  ];
  for (const p of presetMap) {
    if (p.re.test(input)) {
      return { key: p.key, label: p.label, max: p.max, value: p.value, color: p.color };
    }
  }

  const quoted = input.match(/[「“"《]([^」”"》]{2,12})[」”"》]/);
  const afterVerb = input.match(/(?:新增资源|添加资源|建立资源|开启|激活|凝聚|觉醒|启用)[：:]?\s*([\u4e00-\u9fa5A-Za-z0-9]{2,10})/);
  const label = (quoted?.[1] || afterVerb?.[1] || "专属潜能").replace(/(资源条|资源|槽|条)$/, "").trim() || "专属潜能";
  return {
    key: `custom_${Date.now().toString(36).slice(-4)}`,
    label,
    max: 10,
    value: 10,
    color: "#f59e0b"
  };
}

function parseOfflineUnlockCodexIntent(text, session, moduleData) {
  const input = String(text || "").trim();
  if (!/(解锁图鉴|记录图鉴|收录图鉴|整理档案|归档图鉴)/.test(input)) return null;
  const mod = moduleData || {};
  const codex = ensureCodexUnlockedShape(session);

  // Unlock next locked webKnowledge entry if any, else a local NPC secret hint or current location lore
  for (let i = 0; i < (mod.webKnowledge || []).length; i++) {
    const id = `web_${i}`;
    if (!codex.world.includes(id)) {
      return {
        category: "world",
        entryId: id,
        label: `考据档案：${mod.webKnowledge[i].query || `条目${i + 1}`}`
      };
    }
  }
  const presentNpcs = getPresentNpcs(session, mod);
  for (const npc of presentNpcs) {
    if (!codex.npcs.includes(npc.id)) {
      return { category: "npcs", entryId: npc.id, label: npc.name };
    }
  }
  return {
    category: "world",
    entryId: `field_note_${session.turnCount || 1}`,
    label: `${session.currentLocation}·现场考察手记`
  };
}

function chooseHazardPart(playerInput, currentLocation) {
  const text = String(playerInput || "");
  if (/(头|脑袋|直视|铭刻|认知|精神|棱镜)/.test(text) || currentLocation === "铭刻之门") return "head";
  if (/(破门|砸|格斗|扳手|拆|挥|攻击|强攻)/.test(text)) return "rightArm";
  if (/(硬闯|冲过去|刀阵|摆锤|跑|踏入|陷阱)/.test(text) || currentLocation === "倒悬齿轮廊") return "leftLeg";
  return "torso";
}

function buildMockDirectorResult({
  playerInput,
  session,
  moduleData,
  preResults,
  webSearchContext,
  activeDebuffs,
  activeAugments = []
}) {
  const chapter = getCurrentChapter(session, moduleData);
  const presentNpcs = getPresentNpcs(session, moduleData);
  const cluesHere = getUndiscoveredCluesHere(session, moduleData);
  const movedResult = preResults.find((r) => r.tool === "move_location" && r.exec.ok && r.exec.mutated);
  const activeRollResult = preResults.find((r) => r.tool === "player_active_roll" && r.exec.ok);
  const activeRollHasOutcome = Boolean(activeRollResult?.exec?.detail && activeRollResult.exec.detail.passed !== null);
  const checkResult = activeRollHasOutcome
    ? activeRollResult
    : preResults.find((r) => (r.tool === "universal_check" || r.tool === "skill_check") && r.exec.ok);
  const diceResult =
    activeRollResult && !activeRollHasOutcome
      ? activeRollResult
      : preResults.find((r) => r.tool === "roll_dice" && r.exec.ok);
  const isClassic = moduleData.playMode === "classic_trpg";
  const strictness = clampNumber(session.ruleStrictness, 0, 100, 55);

  const paragraphs = [];
  const suggestedPostTools = [];
  const sceneHintsForActors = {};

  // 0. If active anatomical wounds exist, weave physical sensation into narration
  if (activeDebuffs.length > 0 && !isHealOrRestAction(playerInput)) {
    const worst = activeDebuffs[0];
    paragraphs.push(
      `【伤势牵制】你的${worst.partLabel}仍处于「${worst.statusLabel}」状态（${worst.debuff}），每一次发力都伴随尖锐的掣肘与痛感。`
    );
  }

  // 0.5 Offline Demo Mode: handle equip_body_augment / remove_body_augment / add_custom_resource / unlock_codex_entry!
  const equipIntent = parseOfflineEquipAugmentIntent(playerInput);
  const removeAugIntent = !equipIntent ? parseOfflineRemoveAugmentIntent(playerInput, session.player.bodyParts) : null;
  const customResIntent = parseOfflineCustomResourceIntent(playerInput);
  const manualCodexIntent = parseOfflineUnlockCodexIntent(playerInput, session, moduleData);

  if (equipIntent) {
    paragraphs.push(
      `你动作利落地将「${equipIntent.name}」稳妥固定在【${equipIntent.partLabel}】之上。随着卡扣/灵纹贴合到位，一股清晰的支撑感顺着${equipIntent.partLabel}蔓延开来（${equipIntent.effect}，后续检定 +${equipIntent.bonus}）。`
    );
    suggestedPostTools.push({
      tool: "equip_body_augment",
      args: {
        part: equipIntent.part,
        name: equipIntent.name,
        effect: equipIntent.effect,
        bonus: equipIntent.bonus
      }
    });
  } else if (removeAugIntent) {
    paragraphs.push(
      `你松开锁扣，将原本固定在【${removeAugIntent.partLabel}】上的「${removeAugIntent.name}」小心地卸了下来，让该部位恢复轻便活动。`
    );
    suggestedPostTools.push({
      tool: "remove_body_augment",
      args: { part: removeAugIntent.part, name: removeAugIntent.name }
    });
  }

  if (customResIntent) {
    paragraphs.push(
      `你沉心聚气，体内与周遭法则产生微妙共振——全新的动态资源【${customResIntent.label}】（${customResIntent.value}/${customResIntent.max}）已正式在你状态面板中凝聚成型！`
    );
    suggestedPostTools.push({
      tool: "add_custom_resource",
      args: customResIntent
    });
  }

  if (manualCodexIntent) {
    paragraphs.push(
      `你迅速将眼前的观察脉络整理归档，新的认知条目【${manualCodexIntent.label}】已在你的图鉴中点亮。`
    );
    suggestedPostTools.push({
      tool: "unlock_codex_entry",
      args: manualCodexIntent
    });
  }

  if (activeAugments.length > 0 && checkResult?.exec?.detail?.passed) {
    const aug = activeAugments[0];
    paragraphs.push(
      `【部位装备助力】你装备在${aug.partLabel}的「${aug.name}」在关键一瞬发挥了实效，稳稳托住了你的节奏。`
    );
  }

  // 1. Web Search rule-integration narration
  if (webSearchContext) {
    paragraphs.push(
      `你迅速在脑海中检索并比对关于「${webSearchContext.query}」的考据脉络——${webSearchContext.ruleConversion}`
    );
  }

  // 2. Scene transition narration
  if (movedResult) {
    const loc = session.currentLocation;
    if (loc === "倒悬齿轮廊") {
      paragraphs.push(
        "你跨过风化石拱门，步入轰鸣回荡的【倒悬齿轮廊】。头顶与脚下的石砖呈诡异的镜像对称，三组一人多高的青铜巨刃摆锤在灰雾中规律横扫，凌厉的破风声几乎贴着发梢掠过。走廊中段立着一道身披尘灰长袍的高瘦身影，正慢条斯理地翻动一本渗出灰雾的铁皮账册——灰袍收税人莫尔正朝你微微颔首。"
      );
    } else if (loc === "铭刻之门") {
      paragraphs.push(
        "穿过齿轮的沉重摩擦声，你终于站到了第零层尽头的【铭刻之门】前。高达十米的黑曜石门扉刻满悬浮光纹，门前一座失衡的巨型青铜天平正不断发出令人太阳穴抽痛的认知低鸣，灰雾顺着门缝涌动，仿佛随时准备剥离你的记忆与姓名。"
      );
    } else if (loc === "遗忘前厅") {
      paragraphs.push(
        "你退回到铅灰雾气低垂的【遗忘前厅】。三座残缺黑曜石碑依旧沉默矗立，苏岚靠在石柱阴影里警惕地望来，青铜傀儡「编号柒」胸口的沙漏仍在机械地滴答流淌。"
      );
    } else if (loc === "钟楼底层") {
      paragraphs.push(
        "你顶着刺骨的湿雾穿过防波堤，推开沉重作响的铁皮侧门，踏入【钟楼底层】。空气里混杂着陈年机油、生锈铁腥与浓烈的海盐气息。巨大的青铜齿轮阵在昏暗中静止如骸骨，油灯摇晃的阴影里，港务局警探周沉正站在警戒线旁冷冷望来。"
      );
    } else if (loc === "塔顶仪式室") {
      paragraphs.push(
        "沿着湿滑冰冷的螺旋铁梯一路向上，你推开沉重的木门闯入【塔顶仪式室】。浓雾从四面拱窗倒灌而入，穹顶悬吊的巨型青铜古钟表面凝满淡青色水珠，正发出几乎震碎耳膜的低沉嗡鸣。"
      );
    } else if (loc === "码头酒馆") {
      paragraphs.push(
        "你推门回到【码头酒馆】，暖黄的煤油灯光驱散了些许寒意。吧台后的老莫抬眼瞥了你一下，角落里的林浅仍焦虑地摩挲着旧帆布包。"
      );
    } else {
      paragraphs.push(
        `你穿过昏暗的路径，抵达了【${loc}】。四周弥漫着压抑而陌生的气息，当前目标清晰地浮现在你脑海：${chapter.objective}`
      );
    }
  }

  // 3. Rest / Bandage demonstration (heals body parts & recovers stamina!)
  if (isHealOrRestAction(playerInput) && !isRiskyAction(playerInput)) {
    const injuredList = getActiveBodyDebuffs(session.player.bodyParts);
    const hasBandage = session.player.inventory.some((item) =>
      /(绷带|急救|药|凝露|喷雾)/.test(getInventoryItemName(item))
    );
    if (injuredList.length > 0) {
      const targetPart = injuredList[0];
      const healAmount = hasBandage ? 5 : 3;
      paragraphs.push(
        `你暂且退到掩体阴影下，仔细清理并${hasBandage ? "用随身绷带紧实包扎了" : "按压止血处理了"}受创的【${targetPart.partLabel}】。随着麻木与刺痛逐渐退去，你的呼吸重新归于平稳，肢体协调性明显恢复。`
      );
      suggestedPostTools.push({
        tool: "heal_body_part",
        args: { part: targetPart.partKey, amount: healAmount, reason: hasBandage ? "绷带包扎处理伤势" : "短暂休整止血" }
      });
    } else {
      paragraphs.push(
        `你在【${session.currentLocation}】寻得一处暂避风头的角落，调整呼吸、活动四肢并检查随身装备。你的身体各部位目前状态良好，紧绷的神经也得到了宝贵的喘息。`
      );
      suggestedPostTools.push({
        tool: "heal_body_part",
        args: { part: "most_injured", amount: 2, reason: "原地喘息休整" }
      });
    }
    if (session.player.resources?.stamina) {
      suggestedPostTools.push({
        tool: "update_resource",
        args: { resourceKey: "stamina", delta: 3, reason: "休整恢复精力" }
      });
    }
  } else if (checkResult && checkResult.exec.detail) {
    // 4. Active / Passive check resolution (honoring 大成功/成功/代价成功/失败/大失败 & anatomical hazards!)
    const d = checkResult.exec.detail;
    const isActiveRoll = Boolean(d.isPlayerActiveRoll);
    const risky = isRiskyAction(playerInput);
    const hazardPart = chooseHazardPart(playerInput, session.currentLocation);
    const isSocialCheck = /(社交|说服|心理学|交涉|魅|话术|谈判|social|app|persuade|charm)/i.test(
      `${d.skillName || ""} ${d.attrKey || ""}`
    );
    const isPhysicalCheck = /(体魄|敏捷|格斗|力量|潜行|闪避|physique|agility|str|dex)/i.test(
      `${d.skillName || ""} ${d.attrKey || ""}`
    );
    const isCrit = d.tier === "critical" || d.tier === "extreme";
    const isFumble = d.tier === "fumble";
    const mentionedNpcIds = inferSpeakingNpcs(playerInput, presentNpcs);
    const primaryNpc =
      (mentionedNpcIds.length > 0 ? presentNpcs.find((n) => n.id === mentionedNpcIds[0]) : null) ||
      presentNpcs[0] ||
      null;
    const rollPrefix = isActiveRoll ? `你主动投出的【${d.skillName}】检定` : `你的【${d.skillName}】检定`;
    const rollStatBrief =
      isClassic && d.roll !== null && d.target
        ? `掷出 ${d.roll}/${d.target}`
        : d.total !== null
          ? `总计 ${d.total}`
          : d.outcome;

    if (d.passed) {
      const hasInvestigateKeyword =
        /(调查|搜索|翻找|查看|检查|观察|聆听|翻阅|线索|碑文|铭文|怀表|登记簿|齿轮|日志|锁槽|账册|棱镜|铜钟|音叉)/.test(
          playerInput
        );
      const targetClue =
        cluesHere.find((c) => c.requiredSkill === d.skillName) ||
        cluesHere.find((c) => c.title && playerInput.includes(c.title.slice(0, 2))) ||
        (hasInvestigateKeyword ? cluesHere[0] : null) ||
        (isActiveRoll && !isSocialCheck && !risky && cluesHere.length > 0 ? cluesHere[0] : null);

      if (d.tier === "partial") {
        // TowerSim hallmark: 代价成功 (7-9) — achieves goal with a tangible minor body bruise or resource cost!
        if (targetClue) {
          paragraphs.push(
            `${rollPrefix}取得了【代价成功】（${rollStatBrief}）。你险之又险地抓住了破绽，成功发现了关键线索【${targetClue.title}】：${targetClue.description}——但为了抢占这转瞬即逝的窗口，你的节奏骤然紊乱，付出了实实在在的代价。`
          );
          suggestedPostTools.push({
            tool: "add_clue",
            args: { clueId: targetClue.id, title: targetClue.title }
          });
        } else if (risky || isPhysicalCheck) {
          paragraphs.push(
            `${rollPrefix}取得了【代价成功】（${rollStatBrief}）！你硬生生凭借爆发力撞开了一条突破口，但飞溅的机关碎刃与反震力道仍狠狠擦过了你的防线，留下了清晰的擦伤！`
          );
        } else if (isActiveRoll && isSocialCheck && primaryNpc) {
          paragraphs.push(
            `${rollPrefix}取得了【代价成功】（${rollStatBrief}）。你的措辞勉强打动了【${primaryNpc.name}】，让对方松口让出了一线转圜余地，但这场紧绷的周旋也消耗了你不少心神。`
          );
          suggestedPostTools.push({
            tool: "update_npc_affection",
            args: { npcId: primaryNpc.id, delta: 5, reason: `主动【${d.skillName}】代价成功换取松口` }
          });
        } else {
          paragraphs.push(
            `${rollPrefix}取得了【代价成功】（${rollStatBrief}）。你的意图勉强奏效，在【${session.currentLocation}】推进了局势，却也付出了相应的体力或轻伤代价。`
          );
        }

        // Always settle a concrete cost for 代价成功
        if (risky || isPhysicalCheck) {
          suggestedPostTools.push({
            tool: "damage_body_part",
            args: {
              part: hazardPart,
              amount: isActiveRoll && !risky ? 2 : 3,
              reason: isActiveRoll ? `主动【${d.skillName}】代价成功引发轻度擦伤` : "强行突破引发的部位创伤（代价成功）"
            }
          });
        } else if (session.player.resources?.stamina) {
          suggestedPostTools.push({
            tool: "update_resource",
            args: { resourceKey: "stamina", delta: -2, reason: "代价成功消耗精力" }
          });
        } else if (session.player.resources?.resonance) {
          suggestedPostTools.push({
            tool: "update_resource",
            args: { resourceKey: "resonance", delta: 1, reason: "代价成功引起塔压共鸣" }
          });
        } else {
          const firstResKey = Object.keys(session.player.resources || {})[0];
          if (firstResKey) {
            suggestedPostTools.push({
              tool: "update_resource",
              args: { resourceKey: firstResKey, delta: -1, reason: "代价成功消耗资源" }
            });
          } else {
            suggestedPostTools.push({
              tool: "damage_body_part",
              args: { part: hazardPart, amount: 2, reason: "代价成功引发轻微擦伤" }
            });
          }
        }
      } else {
        // Full Success or Critical Success
        if (targetClue) {
          paragraphs.push(
            `${rollPrefix}取得了【${d.outcome}】（${rollStatBrief}）！${
              isCrit ? "堪称教科书般的绝妙洞察——" : ""
            }你精准锁定了常人极易错过的细节，顺利发现关键线索【${targetClue.title}】：${targetClue.description}`
          );
          suggestedPostTools.push({
            tool: "add_clue",
            args: { clueId: targetClue.id, title: targetClue.title }
          });
          if (isCrit && primaryNpc) {
            suggestedPostTools.push({
              tool: "update_npc_affection",
              args: { npcId: primaryNpc.id, delta: 8, reason: `【${d.skillName}】${d.outcome}展现出惊人洞察力` }
            });
          }
          if (targetClue.id === "clue_gear_marks" || targetClue.id === "clue_altar_bell") {
            paragraphs.push("一股难以言喻的非人寒意直冲后脑，你的理智微微一颤。");
            suggestedPostTools.push({
              tool: "update_resource",
              args: { resourceKey: "san", delta: -2, reason: `直面【${targetClue.title}】带来的深海异象` }
            });
          }
        } else if (isActiveRoll && primaryNpc && (isSocialCheck || isCrit)) {
          const affBoost = isCrit ? 15 : 10;
          paragraphs.push(
            `${rollPrefix}取得了【${d.outcome}】（${rollStatBrief}）！你恰到好处的气场与判断瞬间赢得了【${primaryNpc.name}】的刮目相看，场上的戒备明显松动下来。`
          );
          suggestedPostTools.push({
            tool: "update_npc_affection",
            args: {
              npcId: primaryNpc.id,
              delta: affBoost,
              reason: `玩家主动【${d.skillName}】${d.outcome}赢得信任`
            }
          });
        } else if (risky) {
          paragraphs.push(
            `${rollPrefix}取得【${d.outcome}】（${rollStatBrief}）！你精准避开了机关死角与反击轨迹，以干净利落的动作化解了眼前的危局，毫发无伤地占据了主动权。`
          );
        } else if (/(机械维修|专精|意志)/.test(d.skillName) && (session.currentLocation === "铭刻之门" || session.currentLocation === "塔顶仪式室")) {
          const isTower = session.currentLocation === "铭刻之门";
          paragraphs.push(
            isTower
              ? `${rollPrefix}取得【${d.outcome}】！折光棱镜将灰雾光束完美折射到天平左盘，随着记忆砝码落定，铭刻之门发出震彻回廊的共鸣，一道通往灰塔第一层的湛蓝缝隙在你眼前缓缓敞开！`
              : `${rollPrefix}取得【${d.outcome}】！你在第六声余音消散的半秒间隙果断卡死第七号擒纵轮并敲响反相音叉——刺耳金属裂响撕破浓雾，青铜古钟彻底归于死寂！`
          );
          suggestedPostTools.push({
            tool: "record_fact",
            args: {
              fact: isTower
                ? "登塔者在铭刻之门成功校准天平，开启了通往灰塔第一层的升阶通道！"
                : "调查员在塔顶成功卡死第七号齿轮，逆转了子夜第七声钟鸣！"
            }
          });
        } else {
          paragraphs.push(
            `${rollPrefix}取得【${d.outcome}】（${rollStatBrief}）。凭借沉稳判断，你迅速理清了【${session.currentLocation}】的局势脉络，牢牢掌握了行动先机。`
          );
        }
      }
    } else {
      // Failure or Fumble — apply real complication or anatomical damage!
      if (risky || isFumble || (isActiveRoll && isPhysicalCheck)) {
        const baseDmg = isFumble ? 5 : risky ? 4 : 3;
        const dmg = strictness >= 75 ? baseDmg + 1 : strictness <= 25 ? Math.max(1, baseDmg - 1) : baseDmg;
        paragraphs.push(
          `糟糕——${rollPrefix}${d.outcome}（${rollStatBrief}）！${
            risky
              ? "你强行突进的动作没能避开暗藏的反制与刃风，沉重的冲击直接撕裂了你的防御，剧痛瞬间顺着肢体炸开！"
              : isFumble
                ? "千钧一发之际你的重心彻底失衡，重重撞在冷硬的石棱与金属机括上，发出一声闷响！"
                : "发力节奏在关键半拍出现偏差，硬冷的机括反震顺着肢体狠狠撞了上来，令你一阵发麻吃痛！"
          }（提示：可尝试【包扎】、【休息】或在部位【装备/贴符/绑上】护具以稳固局势。）`
        );
        suggestedPostTools.push({
          tool: "damage_body_part",
          args: {
            part: hazardPart,
            amount: dmg,
            reason: risky
              ? `强行行动触发险情（${d.skillName}${d.outcome}）`
              : `${d.skillName}${d.outcome}引发肢体受创`
          }
        });
        if (session.player.resources?.resonance) {
          suggestedPostTools.push({
            tool: "update_resource",
            args: { resourceKey: "resonance", delta: 1, reason: "失手剧痛动摇锚点导致塔压上升" }
          });
        } else if (session.player.resources?.san && isFumble) {
          suggestedPostTools.push({
            tool: "update_resource",
            args: { resourceKey: "san", delta: -2, reason: `${d.skillName}大失败引发心理震荡` }
          });
        } else if (session.player.resources?.stamina && isFumble) {
          suggestedPostTools.push({
            tool: "update_resource",
            args: { resourceKey: "stamina", delta: -2, reason: `${d.skillName}大失败剧烈消耗体力` }
          });
        }
      } else if (isActiveRoll) {
        if (isSocialCheck && primaryNpc) {
          paragraphs.push(
            `${rollPrefix}未能通过（${d.outcome}，${rollStatBrief}）。你的试探稍显生硬，【${primaryNpc.name}】眉峰微不可察地一沉，对你的戒备反而加深了几分。`
          );
          suggestedPostTools.push({
            tool: "update_npc_affection",
            args: { npcId: primaryNpc.id, delta: -5, reason: `主动【${d.skillName}】失败引发对方警觉` }
          });
        } else {
          paragraphs.push(
            `${rollPrefix}未能通过（${d.outcome}，${rollStatBrief}）。雾幕低鸣与仓促动作让你错失了最佳窗口，还招致了不小的环境掣肘与消耗；或许需要换个角度切入，或先向在场角色打探线索。`
          );
          if (session.player.resources?.stamina) {
            suggestedPostTools.push({
              tool: "update_resource",
              args: { resourceKey: "stamina", delta: -1, reason: `主动【${d.skillName}】受挫消耗精力` }
            });
          } else if (session.player.resources?.resonance) {
            suggestedPostTools.push({
              tool: "update_resource",
              args: { resourceKey: "resonance", delta: 1, reason: `主动【${d.skillName}】受挫引起塔压波动` }
            });
          }
        }
      } else {
        paragraphs.push(
          `${rollPrefix}未能通过（${isClassic ? `掷出 ${d.roll}，目标 ≤ ${d.target}` : `总计 ${d.total}，需 ≥ 7`}）。昏暗雾幕与回廊低频震动干扰了你的判断，你暂时未能抓住决定性破绽；或许可以换个角度切入，或先向在场角色打探线索。`
        );
      }
    }
  } else if (diceResult && diceResult.exec.detail) {
    const diceText = diceResult.exec.detail.adoptedSummary || diceResult.exec.detail.text;
    paragraphs.push(
      `命运的骰子在灰雾中滚动停定（${diceText}）。四周的空气仿佛因这次主动试探微微一滞，局势随你的举动悄然推移。`
    );
  } else if (!movedResult && !webSearchContext && !equipIntent && !removeAugIntent && !customResIntent && !manualCodexIntent) {
    paragraphs.push(
      `你在【${session.currentLocation}】顺着自己的判断展开行动。微冷的气流掠过石壁与金属缝隙，时间正无声地向前推进。`
    );
  }

  // Contextual personalHooks echo in offline Demo mode
  const echoedHook = pickRelevantHookForTurn(playerInput, session, session.turnCount || 1);
  if (echoedHook) {
    const hookReaction =
      echoedHook.type === "弱点"
        ? `【钩子共鸣 · ${echoedHook.type}】「${echoedHook.title}」在此时骤然泛起异样悸动——${String(echoedHook.desc || "旧日裂隙似乎正在呼应眼前的压迫").slice(0, 72)}。`
        : echoedHook.type === "宿敌"
          ? `【钩子共鸣 · ${echoedHook.type}】眼前景象令你猛然联想到「${echoedHook.title}」——${String(echoedHook.desc || "仿佛有一道熟悉而危险的痕迹就潜伏在暗处").slice(0, 72)}。`
          : echoedHook.type === "执念"
            ? `【钩子共鸣 · ${echoedHook.type}】「${echoedHook.title}」在心底沉稳落响，提醒你绝不轻易妥协于表象的僵局。`
            : `【钩子线索 · ${echoedHook.type}】你留意到与「${echoedHook.title}」隐隐契合的蛛丝马迹（提示：${echoedHook.triggerHint || "留意周边加密记录与异常细节"}）。`;
    paragraphs.push(hookReaction);
  }

  // Contextual exploration hints
  if (cluesHere.length > 0 && !suggestedPostTools.some((t) => t.tool === "add_clue") && !isHealOrRestAction(playerInput)) {
    paragraphs.push(
      `（环境提示：【${session.currentLocation}】似乎还藏着尚未查明的秘密，可以尝试细致观察、考据、交涉，或输入“查一下 XXX”触发实时联网考据。）`
    );
  } else if (cluesHere.length === 0) {
    const nextChapter = moduleData.chapters?.[Math.min((moduleData.chapters?.length || 1) - 1, (session.currentChapterIndex || 0) + 1)];
    if (nextChapter && nextChapter.location && nextChapter.location !== session.currentLocation) {
      paragraphs.push(`（环境提示：此处主要线索已基本明朗，前方的【${nextChapter.location}】正等待着你的脚步。）`);
    }
  }

  const speakingNpcIds = inferSpeakingNpcs(playerInput, presentNpcs);
  const woundSurfaceNote = activeDebuffs.length > 0 ? `对方明显带着伤（${activeDebuffs[0].partLabel}${activeDebuffs[0].statusLabel}）。` : "";
  for (const npcId of speakingNpcIds) {
    const npc = presentNpcs.find((n) => n.id === npcId);
    if (npc) {
      sceneHintsForActors[npcId] = `${woundSurfaceNote}${
        checkResult?.exec?.detail?.passed
          ? `对方刚才的举动沉稳利落，令${npc.name}生出一丝评估与波动。`
          : `对方正在【${session.currentLocation}】采取行动，${npc.name}正密切注视着对方。`
      }`;
    }
  }

  return {
    narration: paragraphs.join("\n\n"),
    speakingNpcIds,
    sceneHintsForActors,
    suggestedPostTools,
    actionOptions: buildContextualActionOptions({
      session,
      moduleData,
      presentNpcs,
      cluesHere,
      activeDebuffs,
      variantSeed: session.optionsRefreshSeed || 0
    })
  };
}

function buildMockActorDialogue({ npc, npcState, playerInput, checkDetail, activeDebuffs }) {
  const text = String(playerInput || "");
  const affection = Number(npcState?.affection) || 0;
  const knownFacts = Array.isArray(npcState?.knownFacts) ? npcState.knownFacts : npc.knownFacts || [];
  const socialPassed = Boolean(checkDetail?.passed && /(社交|说服|心理学|交涉)/.test(checkDetail.skillName || ""));
  const highTrust = affection >= 20 || socialPassed;

  // Built-in TowerSim Module NPCs: 《灰塔第零层：遗忘回廊》
  if (npc.id === "npc_sulan") {
    if (/(包扎|绷带|止血|伤|腿)/.test(text)) {
      return "（苏岚微怔半秒，低头看了看自己渗血的右小腿，绷紧的眉峰稍稍舒展）“谢了，没想到第零层还能碰上懂包扎的人。既然你靠谱，我也不藏着掖着——前面齿轮廊入口右侧有个六角锁槽，我手里这枚逆转配重栓能卡停摆锤十秒。只要咱们联手，谁都不用再把腿交代在那儿。”";
    }
    if (/(摆锤|齿轮廊|配重|锁槽|莫尔|收税人|合作)/.test(text)) {
      if (highTrust) {
        return "（苏岚利落地从风衣内袋抛出一枚冰凉的六角金属栓，压低声音）“拿着这枚逆转配重栓。摆锤每第七拍会在右侧慢半拍，冲进去直接把栓楔进锁槽。走廊中段有个穿灰袍的收税人，别信他的等价交换——他翻的那本破账册里压根没有自己的名字。”";
      }
      return "（苏岚单手按住短刃刀柄，目光冷峻地打量你）“想进倒悬齿轮廊？先去把黑曜石碑上的节拍看明白，别像蠢货一样硬闯送命。我右腿就是被第二道刃风扫的——证明你有本事活下来，我再考虑跟你共享情报。”";
    }
    if (activeDebuffs.length > 0) {
      return `（苏岚扫了一眼你负伤的${activeDebuffs[0].partLabel}，啧了一声丢过一截干净布条）“挂彩了就先找掩体包扎，在灰塔里带伤硬闯就是找死。前厅中央那具青铜傀儡「编号柒」懂旧规矩，先套点话再动身。”`;
    }
    return "（苏岚靠在石柱阴影下擦拭短刃，语速干脆）“醒得还算快。这里是灰塔第零层‘遗忘前厅’，三小时后名字就会被雾吃干抹净。前面的倒悬齿轮廊全是断肢摆锤，别乱冲——先把石碑和那具青铜傀儡摸清楚。”";
  }

  if (npc.id === "npc_seven") {
    if (/(0419|莫尔|收税人|账册|铭牌|档案|秘密)/.test(text)) {
      if (highTrust || /(铭牌|0419|核验|档案)/.test(text)) {
        return "（编号柒胸腔的沙漏发出一声清脆咔嗒，面甲亮起微弱琥珀光）“【记录】通行铭牌核验通过。按第零层旧例宣读封存档案：盘踞于倒悬齿轮廊之灰袍收税人并非灰塔编制，其原始登塔编号为‘0419-莫尔’。当面宣读其编号，可令其收税领域产生认知失稳。”";
      }
      return "（编号柒微微偏转青铜头颅，关节发出细碎齿响）“【记录】未检测到有效核验请求。灰袍收税人确属异常滞留个体，若无铭牌核验或正式交涉，本机无权公开旧账底栏编号。”";
    }
    if (/(碑文|摆锤|节拍|规则|第零层)/.test(text)) {
      return "（编号柒平稳地抬起青铜右臂指向黑曜石碑）“【记录】按第零层旧例提示：黑曜石碑背面载有摆锤维护日志，每逢第七摆右侧擒纵齿滞后零点八息。鲁莽硬闯者，四肢折损率高达百分之八十三点四。”";
    }
    return "（编号柒胸口沙漏匀速滴落，发出平稳的金属合成音）“【记录】检测到新晋无铭登塔者苏醒。请紧握随身锚点物品，切勿令塔压共鸣溢满。如需查询第零层守则或旧账档案，请提出明确核验请求。”";
  }

  if (npc.id === "npc_moer") {
    if (/(0419|真名|失名|账册|骗|漏洞|旧登塔者)/.test(text)) {
      return "（莫尔翻动铁皮账册的枯瘦手指猛地一僵，单片眼镜后的淡紫光晕剧烈抖动，灰雾几乎失控溃散）“……闭嘴！你在哪儿听来的‘0419’？！我早已是回廊的收税人，不是什么迷路的登塔者……拿去！这枚记忆砝码给你，立刻滚去铭刻之门，别再念那个编号！”";
    }
    if (/(砝码|过路税|交易|交涉|铭刻之门|通行)/.test(text)) {
      if (highTrust) {
        return "（莫尔扶了扶淡紫单片眼镜，发出一声意味深长的轻笑）“倒是少见如此识趣又冷静的登塔者。既然你懂得等价交换的体面，我便免去你的记忆折旧——把那枚砝码带去铭刻之门吧，不过提醒一句，没有折光棱镜，门前的天平会震碎你的脑壳。”";
      }
      return "（莫尔合上渗雾的铁皮账册，姿态优雅而充满压迫感）“想拿记忆砝码去敲铭刻之门？很简单，交出你最珍贵的一段姓名记忆作为过路税。当然，你也可以试试凭蛮力硬闯摆锤刀阵——我账本里不缺断手断脚的坏账。”";
    }
    return "（灰袍收税人莫尔立在摆锤阴影交错处，温吞而傲慢地欠了欠身）“欢迎光临倒悬齿轮廊，无名客。没有我的记忆砝码，铭刻之门绝不会为你开启。说说看，你打算拿什么来缴今天的过路税？”";
  }

  // Built-in Classic Module NPCs: 《雾港钟楼的第七声》
  if (npc.id === "npc_laomo") {
    if (/(登记簿|账本|木箱|吧台|沉船|七十年|秘密)/.test(text)) {
      if (highTrust) {
        return "（老莫手里的抹布顿了一瞬，抬眼飞快扫了扫紧闭的酒馆木门，压低烟嗓道）“……你这双眼睛倒是比港务局那帮人毒。听好了，吧台最里头那只装廉价威士忌的木箱底下，压着本浸过水的老登记簿。那是七十年前修钟楼的底账——别声张，拿去看一眼就够你脊背发凉了。”";
      }
      return "（老莫把玻璃杯重重磕在吧台上，发出一声闷响，微眯起眼）“登记簿？呵，小酒馆只有赊账本，哪来什么老账。外头雾大得很，外乡人打听太多陈年旧事，容易连码头都走不出去。”";
    }
    if (/(林伯|钟表匠|扳手|钟楼|第七声|失踪)/.test(text)) {
      return "（老莫敲了敲烟斗里的灰，长叹一口气）“前三天每到子夜，那口老钟敲完六声，大雾里总要多出第七声，闷得像从海沟底下撞上来的。林老头三天前急匆匆来借走我那把重型黄铜扳手，嘴里直念叨机芯里‘长了不该有的东西’……今晚九点多，港务局的周沉带人把钟楼底门封死了，你真想蹚这浑水？”";
    }
    return "（老莫慢条斯理地擦着缺口酒杯，烟嗓低沉）“喝点什么？丑话说在前头，这雾港镇子夜前最好别往防波堤那边晃。那口老钟楼这几天邪门得很——你要是冲着失踪案来的，角落里那姑娘林浅比我更急。”";
  }

  if (npc.id === "npc_linqian") {
    if (/(怀表|钥匙|通风井|后门|潜入|钟楼|秘密)/.test(text)) {
      if (highTrust) {
        return "（林浅指节发白地从大衣内袋掏出一只冰凉的青铜怀表与一枚生锈铁钥匙，声音虽颤却透着决绝）“你真的愿意去救我父亲？这只怀表的秒针一直在倒转，父亲走前叮嘱过绝不能落进港务局手里……还有这把钟楼后侧旧工具间的铁钥匙，能绕开正门岗哨直通钟楼底层。拜托你，一定要赶在午夜前找到他！”";
      }
      return "（林浅下意识捂紧大衣口袋，眼圈泛红却强撑着警觉）“抱歉……港务局的周警探昨晚刚来我家搜过，我不能把父亲留下的东西随便交给刚见面的人。你若是真心帮我找父亲，先告诉我你查到了什么，好吗？”";
    }
    if (/(父亲|林伯|齿轮|日志|笔记|周沉)/.test(text)) {
      return "（林浅咬住下唇，语速急促而清晰）“父亲在钟楼修了二十年表，绝不可能失足落海！他三天前临走时说，有人偷偷动过钟楼底层的第七号主齿轮，他带着维修日志上去排查就再也没回来。周警探昨晚还来翻找父亲的笔记，我没敢告诉他实情……”";
    }
    return "（林浅抬起带着黑眼圈的双眼望向你，怀里的帆布工具袋微微发颤）“请问……你就是来调查雾港失踪案的侦探吗？离午夜十二点只剩不到一个半小时了，我父亲林伯三天前独自上了老钟楼就音讯全无，港务局却只说封锁现场，求你帮帮我！”";
  }

  if (npc.id === "npc_zhouchen") {
    if (/(日志|局长|封口|耳鸣|盐|第七声|真相|齿轮|证据)/.test(text)) {
      if (highTrust || /(日志|登记簿|怀表|盐|耳鸣)/.test(text)) {
        return "（周沉冷峻的眼神骤然一缩，左手下意识按住了右耳后被领口遮住的苍白皮疹，良久才沉声开口）“……你比我想的知道得多。实话告诉你，底层主轴昨天就已经彻底卡死，这口钟按常理根本不可能敲响——而我第一晚巡逻时，自己也听见了第七声。工作台边有新鲜血迹，林伯应该还活着，就在塔顶。局长下令死封消息，但我不再拦你——上去吧，小心上面的东西。”";
      }
      return "（周沉压低帽檐，审讯般盯住你的双眼，语气冷硬）“哪听来的胡话？港务局的结论很清楚，失踪案属于大雾失足落海。没有局长签发的通行证，这里禁止任何平民踏入半步。立刻离开，别逼我按妨碍公务拘留你。”";
    }
    return "（周沉身形挺拔地挡在底层机芯室入口前，右手虚按腰间，声音简短犀利）“站住。这里是港务局封锁区域。你是谁？深更半夜摸进老钟楼想干什么？把你的证件和来意说清楚。”";
  }

  // Generic Actor simulator for ANY custom / forged module NPC (strictly using ONLY that NPC's persona, rpProfile & knownFacts!)
  const rp = npc?.rpProfile && typeof npc.rpProfile === "object" ? npc.rpProfile : null;
  const seed = text.length + Math.abs(affection) + knownFacts.length;
  const factLine =
    knownFacts.length > 0
      ? knownFacts[seed % knownFacts.length]
      : npc.publicInfo || "我所知道的也十分有限。";

  if (rp) {
    const behaviors = normalizeRpList(rp.behavioralPatterns);
    const quotes = normalizeRpList(rp.sampleQuotes);
    const traits = normalizeRpList(rp.coreTraits);
    const values = normalizeRpList(rp.valuesAndTaboos);

    const chosenBehavior = behaviors.length > 0 ? behaviors[seed % behaviors.length] : "";
    const chosenQuoteRaw = quotes.length > 0 ? quotes[seed % quotes.length] : "";
    const chosenQuote = chosenQuoteRaw.replace(/^[“”"'「」]+|[“”"'「」]+$/g, "").trim();
    const traitTag = traits.length > 0 ? traits.slice(0, 2).join("而") : npc.personality || "沉着";

    const woundClause =
      activeDebuffs.length > 0
        ? `目光略过你负伤的${activeDebuffs[0].partLabel}，`
        : "";
    const actionBeat = chosenBehavior
      ? `${npc.name}${woundClause}流露出惯常的举止——${chosenBehavior}，神色间透着几分${traitTag}`
      : `${npc.name}${woundClause}维持着一贯${traitTag}的姿态打量着你`;

    const tabooTriggered =
      values.length > 0 && /(逼问|威胁|动手|背叛|秘密|隐瞒|撒谎)/.test(text);
    const quoteBridge = chosenQuote
      ? tabooTriggered
        ? `“${chosenQuote}”语气骤然冷了一截，“别再试探我的底线——关于你问的事，${factLine}”`
        : `“${chosenQuote}”顿了顿，顺着你的话锋继续道，“至于眼下的局势……${factLine}”`
      : `“关于你提到的事……${factLine}”`;

    const surfaceHint =
      typeof rp.surfaceVsInner === "string" && rp.surfaceVsInner.trim()
        ? "神色微微一松，卸下几分平日的防备，压低声音补充"
        : "神色微动，压低声音补充";
    const secretHint =
      highTrust && npc.secret
        ? `（${surfaceHint}）“不过既然信得过你……${npc.secret.slice(0, 96)}”`
        : "";

    return `（${actionBeat}）${quoteBridge}${secretHint}`;
  }

  const secretHint =
    highTrust && npc.secret
      ? `（神色微动，压低声音补充）其实……${npc.secret.slice(0, 90)}`
      : "";

  return `（${npc.name}按着一贯的${npc.personality || "神态"}回应了你的举动）“关于你提到的事……${factLine}”${secretHint}`;
}

async function runActorForNpc({
  npc,
  npcState,
  playerInput,
  session,
  directorOut,
  isolatedDialogMessages,
  checkDetail,
  activeDebuffs,
  bindings,
  emitStage,
  npcPresence = null
}) {
  const hasDeepRp = Boolean(npc?.rpProfile && typeof npc.rpProfile === "object");
  emitStage(
    "actor",
    `🎭 角色扮演引擎正在演绎【${npc.name}】（${hasDeepRp ? "🧬 深度 RP 人设卡 + " : ""}严格信息隔离）...`
  );

  let replyText = "";
  if (bindings.actor) {
    const actorSystemPrompt = buildActorSystemPrompt({
      npc,
      npcState,
      currentLocation: session.currentLocation,
      sceneHint: directorOut.sceneHintsForActors?.[npc.id] || "",
      timelineAnchor: session.timelineAnchor || "",
      canonDeviation: session.canonDeviation,
      personalHooks: session.player?.personalHooks || [],
      worldlineEvents: session.memory?.worldlineEvents || [],
      relationshipTimeline: session.memory?.relationshipTimeline || [],
      npcPresence,
      session
    });

    const actorMessages = [
      ...isolatedDialogMessages.slice(0, -1),
      {
        role: "user",
        content: `${session.player.name} 刚才说道/做了：${playerInput}\n请完全以【${npc.name}】的身份作出当场回应。`
      }
    ];

    try {
      const res = await callLLM({
        profileId: bindings.actor,
        systemPrompt: actorSystemPrompt,
        messages: actorMessages,
        jsonMode: false,
        temperature: 0.85
      });
      if (!res.usedMock && res.text) {
        replyText = res.text.trim();
      }
    } catch (err) {
      emitStage("actor", `⚠️ 角色扮演引擎调用失败（${err.message}），已降级为本地角色演绎`);
    }
  }

  if (!replyText) {
    replyText = buildMockActorDialogue({
      npc,
      npcState,
      playerInput,
      checkDetail,
      activeDebuffs
    });
  }

  return replyText;
}

// ============================================================
// Main 3-Engine Turn Orchestrator (TowerSim v1.3)
// ============================================================

export async function runTrpgTurn({ session, moduleData, playerInput, pendingRoll = null, onStage }) {
  const input = String(playerInput || "").trim();
  if (!input) {
    throw new Error("玩家输入不能为空");
  }

  const mod = hydrateNpcRpProfiles(normalizeModuleV2(moduleData), moduleData);
  ensureSessionV2Shape(session, mod);

  const isClassic = mod.playMode === "classic_trpg";
  const ruleCfg = mod.ruleConfig || createDefaultRuleConfig(mod.playMode);
  const bindings = getBindings();
  const stageLog = [];
  const turnEntries = [];
  const newlyUnlockedCodex = [];
  const newlyUnlockedKeySet = new Set();

  const recordCodexUnlock = (category, entryId, label) => {
    const added = unlockCodexEntryInternal(session, category, entryId, label, null);
    if (added) {
      const dedupKey = `${category}:${entryId}`;
      if (!newlyUnlockedKeySet.has(dedupKey)) {
        newlyUnlockedKeySet.add(dedupKey);
        newlyUnlockedCodex.push({ category, label: String(label || entryId).trim() });
      }
    }
  };

  const emitStage = (stage, detail) => {
    const item = { stage, detail, timestamp: nowIso() };
    stageLog.push(item);
    if (typeof onStage === "function") {
      try {
        onStage(stage, detail);
      } catch {
        // Ignore UI callback errors
      }
    }
  };

  session.turnCount = (Number(session.turnCount) || 0) + 1;
  const turn = session.turnCount;

  const playerEntry = {
    id: makeId("msg"),
    turn,
    role: "player",
    content: input,
    timestamp: nowIso()
  };
  session.history.push(playerEntry);
  turnEntries.push(playerEntry);

  const activeDebuffsPre = getActiveBodyDebuffs(session.player.bodyParts);
  const activeAugmentsPre = getActiveBodyAugments(session.player.bodyParts);
  const augmentBonusPre = readAugmentBonusValue(session.player.bodyParts);
  const playingAsNpc = session.playingAsNpcId
    ? (mod.npcs || []).find((n) => n.id === session.playingAsNpcId) || null
    : null;

  const activeRoll = normalizePendingRoll(pendingRoll, isClassic);

  // Resolve natural-language references to the previous round's 3 tailored action options
  const optionResolution = resolvePlayerOptionReferences(input, session.currentOptions);
  const effectiveInput = optionResolution.matchedOptions.length > 0 ? optionResolution.resolvedText : input;

  if (optionResolution.matchedOptions.length > 0) {
    const modeLabel =
      optionResolution.executionMode === "sequence"
        ? "顺序执行"
        : optionResolution.executionMode === "parallel"
          ? "并行组合"
          : "单项选定";
    emitStage(
      "archivist_pre",
      `🧭 已识别选项引用（${modeLabel}）：${optionResolution.matchedOptions.map((o) => `选项${o.id}「${o.label}」`).join(" + ")}`
    );
  }

  // =====================================================================
  // STAGE 1: ARCHIVIST PRE (Active Roll Adoption OR Passive Auto-Check) + OPTIONAL REAL WEB SEARCH
  // =====================================================================
  if (activeRoll) {
    emitStage(
      "archivist_pre",
      `🎲 已采纳玩家主动投点【${activeRoll.label}${activeRoll.outcome ? ` · ${activeRoll.outcome}` : ""}】，同步核验移动与考据意图...`
    );
  } else {
    emitStage(
      "archivist_pre",
      `⚙️ 规则中枢正在依据【${ruleCfg.ruleName}】分析行动意图并核算部位减益与强化加成${augmentBonusPre !== 0 ? `(${augmentBonusPre > 0 ? "+" : ""}${augmentBonusPre})` : ""}...`
    );
  }

  let prePlan = null;
  const chaptersList = (mod.chapters || []).map((c) => c.location).filter(Boolean);
  const cluesHereBefore = getUndiscoveredCluesHere(session, mod);

  const preToolNames = activeRoll
    ? ["move_location", "web_search"]
    : isClassic
      ? ["roll_dice", "skill_check", "move_location", "web_search"]
      : ["roll_dice", "universal_check", "move_location", "web_search"];

  if (bindings.archivist) {
    const preSystemPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【⚙️ 规则与工具调用中枢（前置阶段）】。",
      `当前游玩模式：${isClassic ? "经典纯跑团 (classic_trpg · COC7 百分骰)" : "塔模拟类跑团 (tower_sim · 2d6 分层检定，含代价成功)"}。`,
      `当前规则集：${ruleCfg.ruleName}。`,
      formatRuleStrictnessGuideline(session.ruleStrictness),
      `当前部位装备/强化总检定加成：${augmentBonusPre >= 0 ? "+" : ""}${augmentBonusPre}（由引擎自动计入检定，无需手动重复加值）。`,
      ...(activeRoll
        ? [
            `【玩家已完成主动投点（严禁重复投骰）】玩家本回合已主动掷出检定：${activeRoll.adoptedSummary}。绝对禁止再调用 universal_check / skill_check / roll_dice！本阶段仅判断是否需要 move_location 或 web_search，若不需要则返回空数组 []。`
          ]
        : []),
      `可用前置工具仅限：${preToolNames.join("、")}。`,
      "严格输出 JSON 对象，不要输出任何额外解释：",
      activeRoll
        ? '{"intent": "采纳玩家主动投点并简述意图", "toolCalls": []}'
        : isClassic
          ? '{"intent": "简述意图", "toolCalls": [{"tool": "skill_check", "args": {"skillName": "侦查", "difficulty": "regular"}}]}'
          : '{"intent": "简述意图", "toolCalls": [{"tool": "universal_check", "args": {"attrName": "感知", "bonus": 0}}]}',
      "规则：",
      "- 若玩家明确说要前往/进入某个地点，调用 move_location。",
      "- 若玩家提及不明确的现实考据、物理/历史/神秘学概念、原著术语或明确要求搜索/查一下，调用 web_search({ query, purpose })。",
      ...(activeRoll
        ? ["- 严禁调用任何掷骰或检定工具，玩家主动投点结果已由系统直接采纳。"]
        : [
            isClassic
              ? "- 若行动存在不确定性，调用 1 次最贴切的 skill_check。"
              : "- 若行动存在不确定性，调用 1 次最贴切的 universal_check（从当前 ruleConfig.attributes 中选择属性名，伤势惩罚与部位强化加成由引擎自动核算）。",
            "- 若玩家只是休息/包扎、穿戴/改装装备、激活资源条或纯闲聊且无检定风险，toolCalls 可为空数组 []。"
          ]),
      `工具定义参考：${JSON.stringify(TOOL_DEFINITIONS.filter((t) => preToolNames.includes(t.name)))}`
    ].join("\n");

    const preUserPrompt = JSON.stringify({
      currentLocation: session.currentLocation,
      availableLocations: chaptersList,
      ruleStrictness: session.ruleStrictness,
      canonDeviation: session.canonDeviation,
      timelineAnchor: session.timelineAnchor,
      ruleAttributes: ruleCfg.attributes,
      playerAttributes: session.player.attributes,
      playerSkills: session.player.skills,
      activeBodyDebuffs: activeDebuffsPre,
      activeBodyAugments: activeAugmentsPre,
      bodyAugmentBonus: augmentBonusPre,
      playerActiveRoll: activeRoll
        ? {
            kind: activeRoll.kind,
            label: activeRoll.label,
            attrKey: activeRoll.attrKey,
            attrValue: activeRoll.attrValue,
            roll: activeRoll.roll,
            total: activeRoll.total,
            outcome: activeRoll.outcome,
            bodyPenalty: activeRoll.bodyPenalty,
            augmentBonus: activeRoll.augmentBonus,
            text: activeRoll.text
          }
        : null,
      undiscoveredClueHintsHere: cluesHereBefore.map((c) => ({
        title: c.title,
        requiredSkill: c.requiredSkill,
        difficulty: c.difficulty
      })),
      playerInput: effectiveInput,
      rawPlayerInput: input,
      optionExecutionMode: optionResolution.executionMode
    });

    try {
      const res = await callLLM({
        profileId: bindings.archivist,
        systemPrompt: preSystemPrompt,
        messages: [{ role: "user", content: preUserPrompt }],
        jsonMode: true,
        temperature: 0.2
      });
      if (!res.usedMock) {
        const parsed = parseJsonSafe(res.text);
        if (parsed && Array.isArray(parsed.toolCalls)) {
          prePlan = parsed;
        }
      }
    } catch (err) {
      emitStage("archivist_pre", `⚠️ 归档中枢前置调用失败（${err.message}），已降级为本地规则判定`);
    }
  }

  if (!prePlan) {
    prePlan = analyzePreToolsDeterministic(effectiveInput, session, mod, { skipAutoRoll: Boolean(activeRoll) });
  } else {
    // Even when LLM handled prePlan, honor explicit user search requests if LLM missed web_search
    const explicitQuery = extractWebSearchQuery(effectiveInput);
    if (explicitQuery && !prePlan.toolCalls.some((tc) => tc?.tool === "web_search")) {
      prePlan.toolCalls.unshift({
        tool: "web_search",
        args: { query: explicitQuery, purpose: "玩家请求联网检索并转译为当前模组规则" }
      });
    }
  }

  const allowedPreTools = activeRoll
    ? new Set(["move_location"])
    : new Set(["roll_dice", "universal_check", "skill_check", "move_location"]);
  const executedPreResults = [];
  let webSearchContext = null;

  // Formally adopt player's active roll without executing any redundant auto-roll
  if (activeRoll) {
    const activeRollArgs = { label: activeRoll.label, kind: activeRoll.kind };
    pushToolLog(session, turn, "player_active_roll", activeRollArgs, activeRoll.adoptedSummary);
    executedPreResults.push({
      tool: "player_active_roll",
      args: activeRollArgs,
      exec: {
        ok: true,
        mutated: false,
        summary: activeRoll.adoptedSummary,
        detail: activeRoll
      }
    });
  }

  for (const tc of (prePlan.toolCalls || []).slice(0, 4)) {
    if (!tc) continue;
    if (tc.tool === "web_search" && !webSearchContext) {
      const query = tc.args?.query || extractWebSearchQuery(effectiveInput);
      if (query) {
        webSearchContext = await performWebSearchAndTranslate({
          query,
          purpose: tc.args?.purpose || "",
          session,
          moduleData: mod,
          bindings,
          turn,
          emitStage
        });
      }
      continue;
    }

    if (!allowedPreTools.has(tc.tool)) continue;
    const callArgs = { ...(tc.args || {}) };
    // Let diceAndTools computeBodyAugmentBonus apply cleanly; if ruleStrictness <= 20 grant +1 narrative ease on universal_check
    if (tc.tool === "universal_check" && session.ruleStrictness <= 20 && !Number.isFinite(Number(callArgs.bonus))) {
      callArgs.bonus = 1;
    }
    const exec = executeToolCall(session, mod, tc.tool, callArgs);
    pushToolLog(session, turn, tc.tool, callArgs, exec.summary);
    executedPreResults.push({ tool: tc.tool, args: callArgs, exec });
  }

  if (webSearchContext) {
    // Auto-unlock world codex entry on successful web_search
    const matchedWkIdx = (mod.webKnowledge || []).findIndex(
      (wk) => wk?.query && (wk.query.includes(webSearchContext.query) || webSearchContext.query.includes(wk.query))
    );
    if (matchedWkIdx >= 0) {
      recordCodexUnlock("world", `web_${matchedWkIdx}`, `🌐 考据：${mod.webKnowledge[matchedWkIdx].query}`);
    } else {
      recordCodexUnlock("world", `web_live_${turn}`, `🌐 实时考据：${webSearchContext.query}`);
    }

    const searchSummaryLines = [
      `【🌐 联网考据与规则转译 · 「${webSearchContext.query}」】`,
      ...(webSearchContext.snippets.length > 0
        ? webSearchContext.snippets.slice(0, 2).map((s, idx) => `${idx + 1}. ${s.title}：${(s.snippet || "").slice(0, 90)}`)
        : ["（离线/无公开结果，已启用规则兜底转译）"]),
      `📐 规则映射：${webSearchContext.ruleConversion}`
    ];
    const searchEntry = {
      id: makeId("msg"),
      turn,
      role: "archivist",
      content: searchSummaryLines.join("\n"),
      toolCalls: [
        {
          tool: "web_search",
          args: { query: webSearchContext.query },
          result: webSearchContext.ruleConversion
        }
      ],
      timestamp: nowIso()
    };
    session.history.push(searchEntry);
    turnEntries.push(searchEntry);
  }

  if (executedPreResults.length > 0) {
    const preHeading = activeRoll ? "【🎲 玩家主动投点结算】" : "【🤖 规则中枢自动代骰】";
    const preEntry = {
      id: makeId("msg"),
      turn,
      role: "archivist",
      content: `${preHeading}${prePlan.intent || (activeRoll ? `采纳玩家主动投点（${activeRoll.label}）` : "执行检定与场景变更")}\n${executedPreResults.map((r) => r.exec.summary).join("\n")}`,
      toolCalls: executedPreResults.map((r) => ({
        tool: r.tool,
        args: r.args,
        result: r.exec.summary
      })),
      timestamp: nowIso()
    };
    session.history.push(preEntry);
    turnEntries.push(preEntry);
  }

  // =====================================================================
  // STAGE 2: DIRECTOR (🎬 Plot Director: Narrative, Wounds, Augments & NPC Routing)
  // =====================================================================
  const alreadyRolledInPre =
    Boolean(activeRoll) ||
    executedPreResults.some(
      (r) => r.tool === "universal_check" || r.tool === "skill_check" || r.tool === "roll_dice"
    );
  emitStage("director", "🎬 剧情导演正在结合部位伤势/装备、检定结果与模组真相编排叙事...");

  const currentChapter = getCurrentChapter(session, mod);
  const npcPresence = classifyNpcPresence(session, mod);
  const presentNpcs = npcPresence.visibleNpcs;
  const cluesHereNow = getUndiscoveredCluesHere(session, mod);
  const activeTempCorrection = String(session.memory?.activeTemporaryCorrection || "").trim();
  const recentHistoryForDirector = session.history
    .slice(-10)
    .map((h) => `[${h.role}${h.speaker ? ":" + h.speaker : ""}] ${h.content}`)
    .join("\n");

  let directorOut = null;

  if (bindings.director) {
    const antiSpoilerDirective = formatTimelineAntiSpoilerDirective(session.timelineAnchor);
    const presenceLines = buildPresenceIsolationPromptLines(npcPresence, session);
    const directorSystemPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【🎬 剧情推进引擎（Plot Director / GM 叙事者）】。",
      `当前游玩模式：${isClassic ? "经典纯跑团 (COC7)" : "塔模拟类跑团 (2d6分层判定，包含「代价成功」机制)"}。`,
      `当前视野模式：${
        session.visionMode === "omniscient"
          ? "全知模式 (omniscient)"
          : "迷雾探索模式 (fog)：严禁在玩家亲手查明前直接剧透未发现线索的幕后真相（gmTruth）、章节隐藏暗线（gmNotes）或未解锁的角色秘密！叙事只能呈现玩家当下感官可及的表象与已查明事实。"
      }`,
      formatRuleStrictnessGuideline(session.ruleStrictness),
      formatCanonDeviationGuideline(session.canonDeviation),
      ...(antiSpoilerDirective ? [antiSpoilerDirective] : []),
      ...presenceLines,
      ...(activeTempCorrection
        ? [`【⚡ 临时偏移校准指令（最高优先级纠偏，请在后续叙事中自然落实）】${activeTempCorrection}`]
        : []),
      ...formatPersonalHooksPromptLines(session.player?.personalHooks),
      ...formatLayeredMemoryPromptLines(session),
      ...(activeRoll
        ? [
            `【玩家主动投点结果（必须忠实遵从）】本回合玩家已通过骰盘主动掷出检定：${activeRoll.adoptedSummary}（判定层级：${activeRoll.outcome || "自定义投点"}）。你的叙事与 suggestedPostTools 必须严格兑现该结果：大成功/成功给予切实突破、线索或信任提升；代价成功达成目标但伴随合理资源消耗或轻度部位擦伤；失败/大失败触发真实阻碍、代价或肢体受创，严禁违背玩家已掷出的结果！`
          ]
        : []),
      ...(playingAsNpc
        ? [
            `【玩家附身原著人物】玩家当前正在亲自扮演模组角色【${playingAsNpc.name}】（ID: ${playingAsNpc.id}）。绝对禁止在 speakingNpcIds 中输出 "${playingAsNpc.id}"，请以该角色视角推进场景！`
          ]
        : []),
      "你掌握当前章节的世界观、隐藏真相（gmNotes）与线索真相，负责推进场景变化、氛围描写、部位伤势体感、部位装备效果与检定后果结算。",
      "【核心架构铁律】：",
      "1. 三引擎分离：你只负责环境、氛围、动作后果、线索浮现与 NPC 神态动作描写，【绝对不要】替 NPC 写出大段直接台词！",
      "2. 解剖部位与装备写实化：若角色存在部位轻伤/重伤/濒毁，必须在叙事中自然体现其身体掣肘；若角色在部位佩戴了强化装备（如护心玉符/义体/夹板），请在行动描写中体现其手感与加成；若玩家装备/改装/绑上/贴符或开辟新资源，可在 suggestedPostTools 中建议 equip_body_augment / remove_body_augment / add_custom_resource / unlock_codex_entry。",
      "3. 若本回合包含 webSearchContext（实时联网检索与规则转译），请将转译后的设定自然融入当前场景叙事与可交互后果。",
      "4. 在 speakingNpcIds 中指定本回合应开口回应的【当前在场且非玩家本人扮演】NPC ID（最多 2 位）；sceneHintsForActors 只提供肉眼可见的表面情境，严禁泄露 gmNotes 或时间线锚点后的未来剧透！",
      ...(!alreadyRolledInPre
        ? [
            '5. 【推理过程自动化被动代骰】本回合尚未执行检定。如果你在推理过程中认为有必要进行暗中察觉、对抗或风险检定，可优先仅返回 {"passiveRollRequest": {"attrName": "感知", "skillName": "侦查", "difficulty": "regular", "reason": "推理判定需要暗中察觉危险"}} 由中枢自动代骰后再继续推演；若无需检定则直接正常输出叙事 JSON。'
          ]
        : []),
      `${!alreadyRolledInPre ? "6" : "5"}. 若玩家引用多个选项（optionResolution.executionMode 为 'parallel' 或 'sequence'），请在不冲突前提下清晰呈现全部组合/顺序行动的结果。`,
      `${!alreadyRolledInPre ? "7" : "6"}. 必须在 actionOptions 字段中提供恰好 3 条结合当前角色（姓名/职业/特质/专属钩子/随身物品/伤势）与当下场景的中文行动选项，角度须有区分度（例如：探索 / 交涉 / 巧取 / 激进 / 防守 / 共鸣），每条必须包含 2 字 style 与 2-4 字 reward 收益标签（如 高情报 / 省精力 / 破局 / 拉好感 / 稳推进 / 保状态）。`,
      `${!alreadyRolledInPre ? "8" : "7"}. 严格输出 JSON：`,
      '{"narration": "沉浸式中文叙事（120-280字）", "speakingNpcIds": ["npc_id"], "sceneHintsForActors": {"npc_id": "表面情境提示"}, "suggestedPostTools": [{"tool": "damage_body_part", "args": {"part": "leftLeg", "amount": 3, "reason": "..."}}], "actionOptions": [{"label": "短标题(4-10字)", "action": "具体行动描述", "focus": "倾向/检定维度", "risk": "低", "style": "探索", "reward": "高情报"}]}'
    ].join("\n");

    const directorUserPrompt = JSON.stringify({
      moduleTitle: mod.title,
      playMode: mod.playMode,
      visionMode: session.visionMode,
      ruleStrictness: session.ruleStrictness,
      canonDeviation: session.canonDeviation,
      timelineAnchor: session.timelineAnchor,
      playingAsNpc: playingAsNpc ? { id: playingAsNpc.id, name: playingAsNpc.name, role: playingAsNpc.role } : null,
      ruleConfig: {
        ruleName: ruleCfg.ruleName,
        resolutionStyle: ruleCfg.resolutionStyle,
        adaptationNotes: ruleCfg.adaptationNotes
      },
      worldSetting: mod.worldSetting,
      inGameTime: session.inGameTime,
      currentLocation: session.currentLocation,
      chapter: {
        title: currentChapter.title,
        objective: currentChapter.objective,
        gmNotes: currentChapter.gmNotes,
        triggerToNext: currentChapter.triggerToNext
      },
      playerState: {
        name: session.player.name,
        occupation: session.player.occupation,
        traits: session.player.traits,
        personalHooks: formatPersonalHooksCompact(session.player.personalHooks),
        bodyParts: formatBodyPartsBrief(session.player.bodyParts),
        activeBodyDebuffs: activeDebuffsPre,
        activeBodyAugments: activeAugmentsPre,
        bodyAugmentBonus: augmentBonusPre,
        resources: formatResourcesBrief(session.player.resources),
        inventory: (session.player.inventory || [])
          .map((item) => normalizeInventoryItem(item))
          .filter(Boolean)
          .map((item) => ({ name: item.name, category: item.category, effect: item.effect }))
      },
      presentNpcs: presentNpcs.map((n) => ({
        id: n.id,
        name: n.name,
        role: n.role,
        affection: session.npcStates?.[n.id]?.affection ?? n.affection
      })),
      npcPresenceGuard: {
        visibleNpcIds: npcPresence.visibleNpcs.map((n) => n.id),
        forbiddenHiddenHereIds: npcPresence.hiddenHereNpcs.map((n) => n.id),
        forbiddenOffstageIds: npcPresence.offstageNpcs.map((n) => n.id),
        forbiddenNotYetIntroducedIds: npcPresence.notYetIntroducedNpcs.map((n) => n.id)
      },
      activeTemporaryCorrection: activeTempCorrection || null,
      undiscoveredCluesHere: cluesHereNow.map((c) => ({
        id: c.id,
        title: c.title,
        requiredSkill: c.requiredSkill,
        difficulty: c.difficulty,
        description: c.description,
        gmTruth: c.gmTruth
      })),
      webSearchContext,
      playerActiveRoll: activeRoll
        ? {
            kind: activeRoll.kind,
            label: activeRoll.label,
            attrKey: activeRoll.attrKey,
            attrValue: activeRoll.attrValue,
            roll: activeRoll.roll,
            total: activeRoll.total,
            outcome: activeRoll.outcome,
            tier: activeRoll.tier,
            passed: activeRoll.passed,
            bodyPenalty: activeRoll.bodyPenalty,
            augmentBonus: activeRoll.augmentBonus,
            text: activeRoll.text
          }
        : null,
      optionResolution: {
        executionMode: optionResolution.executionMode,
        matchedOptions: optionResolution.matchedOptions.map((o) => ({ id: o.id, label: o.label, action: o.action }))
      },
      memory: {
        shortTermSummary: session.memory.shortTermSummary,
        longTermChronicle: session.memory.longTermChronicle,
        longTermFacts: session.memory.longTermFacts.slice(-15),
        worldlineEvents: formatWorldlineEventsCompact(session.memory.worldlineEvents, 5),
        relationshipTimeline: formatRelationshipTimelineCompact(session.memory.relationshipTimeline, 8)
      },
      preTurnToolResults: executedPreResults.map((r) => ({
        tool: r.tool,
        result: r.exec.summary
      })),
      recentTranscript: recentHistoryForDirector,
      playerInput: effectiveInput,
      rawPlayerInput: input
    });

    try {
      const res = await callLLM({
        profileId: bindings.director,
        systemPrompt: directorSystemPrompt,
        messages: [{ role: "user", content: directorUserPrompt }],
        jsonMode: true,
        temperature: 0.75
      });
      if (!res.usedMock && res.text) {
        const parsed = parseJsonSafe(res.text);
        if (
          !alreadyRolledInPre &&
          parsed &&
          parsed.passiveRollRequest &&
          typeof parsed.passiveRollRequest === "object"
        ) {
          const req = parsed.passiveRollRequest;
          const reason = String(req.reason || "推理判定需要暗中检定").trim();
          emitStage("archivist_pre", `🤖 推理引擎触发自动代骰：${reason}`);

          const proxyToolName = isClassic ? "skill_check" : "universal_check";
          const proxyArgs = isClassic
            ? {
                skillName: String(req.skillName || req.attrName || "侦查").trim(),
                difficulty: String(req.difficulty || "regular").trim()
              }
            : {
                attrName: String(req.attrName || req.skillName || "感知").trim(),
                ...(Number.isFinite(Number(req.bonus)) ? { bonus: Number(req.bonus) } : {})
              };
          if (!isClassic && session.ruleStrictness <= 20 && !Number.isFinite(Number(proxyArgs.bonus))) {
            proxyArgs.bonus = 1;
          }

          const proxyExec = executeToolCall(session, mod, proxyToolName, proxyArgs);
          const logArgs = { ...proxyArgs, reason };
          pushToolLog(session, turn, "director_passive_roll", logArgs, proxyExec.summary);
          executedPreResults.push({
            tool: "director_passive_roll",
            args: logArgs,
            exec: proxyExec
          });

          const proxyEntry = {
            id: makeId("msg"),
            turn,
            role: "archivist",
            content: `【🤖 推理自动代骰】${reason}\n${proxyExec.summary}`,
            toolCalls: [
              {
                tool: "director_passive_roll",
                args: logArgs,
                result: proxyExec.summary
              }
            ],
            timestamp: nowIso()
          };
          session.history.push(proxyEntry);
          turnEntries.push(proxyEntry);

          // Follow-up Director call adopting the passive proxy roll result (no further passiveRollRequest allowed)
          emitStage("director", "🎬 剧情导演正在依据自动代骰结果继续编排最终叙事...");
          const followUpSys = [
            directorSystemPrompt,
            "【重要】本回合自动代骰已完成，禁止再次输出 passiveRollRequest！请严格依据最新 preTurnToolResults 中的 director_passive_roll 结果输出最终 JSON（narration、speakingNpcIds、sceneHintsForActors、suggestedPostTools、actionOptions）。"
          ].join("\n");
          const followUpUser = JSON.stringify({
            ...JSON.parse(directorUserPrompt),
            preTurnToolResults: executedPreResults.map((r) => ({
              tool: r.tool,
              result: r.exec.summary
            }))
          });
          const res2 = await callLLM({
            profileId: bindings.director,
            systemPrompt: followUpSys,
            messages: [{ role: "user", content: followUpUser }],
            jsonMode: true,
            temperature: 0.75
          });
          if (!res2.usedMock && res2.text) {
            const parsed2 = parseJsonSafe(res2.text);
            if (parsed2 && typeof parsed2.narration === "string" && parsed2.narration.trim()) {
              directorOut = {
                narration: parsed2.narration.trim(),
                speakingNpcIds: Array.isArray(parsed2.speakingNpcIds) ? parsed2.speakingNpcIds : [],
                sceneHintsForActors:
                  parsed2.sceneHintsForActors && typeof parsed2.sceneHintsForActors === "object"
                    ? parsed2.sceneHintsForActors
                    : {},
                suggestedPostTools: Array.isArray(parsed2.suggestedPostTools) ? parsed2.suggestedPostTools : [],
                actionOptions: Array.isArray(parsed2.actionOptions) ? parsed2.actionOptions : []
              };
            } else {
              directorOut = {
                narration: res2.text.trim(),
                speakingNpcIds: inferSpeakingNpcs(effectiveInput, presentNpcs),
                sceneHintsForActors: {},
                suggestedPostTools: [],
                actionOptions: []
              };
            }
          }
        } else if (parsed && typeof parsed.narration === "string" && parsed.narration.trim()) {
          directorOut = {
            narration: parsed.narration.trim(),
            speakingNpcIds: Array.isArray(parsed.speakingNpcIds) ? parsed.speakingNpcIds : [],
            sceneHintsForActors:
              parsed.sceneHintsForActors && typeof parsed.sceneHintsForActors === "object"
                ? parsed.sceneHintsForActors
                : {},
            suggestedPostTools: Array.isArray(parsed.suggestedPostTools) ? parsed.suggestedPostTools : [],
            actionOptions: Array.isArray(parsed.actionOptions) ? parsed.actionOptions : []
          };
        } else {
          directorOut = {
            narration: res.text.trim(),
            speakingNpcIds: inferSpeakingNpcs(effectiveInput, presentNpcs),
            sceneHintsForActors: {},
            suggestedPostTools: [],
            actionOptions: []
          };
        }
      }
    } catch (err) {
      emitStage("director", `⚠️ 剧情导演 API 调用失败（${err.message}），已降级为本地演示引擎`);
    }
  }

  if (!directorOut) {
    directorOut = buildMockDirectorResult({
      playerInput: effectiveInput,
      session,
      moduleData: mod,
      preResults: executedPreResults,
      webSearchContext,
      activeDebuffs: activeDebuffsPre,
      activeAugments: activeAugmentsPre
    });
  }

  const directorEntry = {
    id: makeId("msg"),
    turn,
    role: "director",
    content: directorOut.narration,
    timestamp: nowIso()
  };
  session.history.push(directorEntry);
  turnEntries.push(directorEntry);

  // =====================================================================
  // STAGE 3: ACTOR (🎭 Roleplay Actor: STRICT Presence & Info Isolation Hard Guard!)
  // =====================================================================
  const stage3Presence = classifyNpcPresence(session, mod);
  const visibleNpcIdSet = new Set(stage3Presence.visibleNpcs.map((n) => n.id));
  const rawRequestedSpeakerIds = [...new Set(directorOut.speakingNpcIds || [])];
  const blockedSpeakerIds = rawRequestedSpeakerIds.filter(
    (id) => !visibleNpcIdSet.has(id) || id === session.playingAsNpcId
  );
  if (blockedSpeakerIds.length > 0) {
    const npcNameById = new Map((mod.npcs || []).map((n) => [n.id, n.name]));
    const blockedNames = blockedSpeakerIds.map((id) => npcNameById.get(id) || id).join("、");
    emitStage("actor", `🛡️ [在场硬守卫] 已拦截非当前可观测人物强行发言：${blockedNames}`);
  }
  const validSpeakingNpcIds = rawRequestedSpeakerIds
    .filter((id) => visibleNpcIdSet.has(id) && id !== session.playingAsNpcId)
    .slice(0, 2);

  const actorReplies = [];
  const checkDetail =
    executedPreResults.find(
      (r) => r.tool === "player_active_roll" || r.tool === "universal_check" || r.tool === "skill_check"
    )?.exec?.detail || null;

  if (validSpeakingNpcIds.length === 0) {
    emitStage("actor", "🎭 当前场景无可观测发言角色，跳过角色扮演阶段");
  } else {
    const isolatedDialogMessages = session.history
      .filter((h) => h.role === "player" || h.role === "actor")
      .slice(-8)
      .map((h) => ({
        role: h.role === "player" ? "user" : "assistant",
        content: h.role === "actor" ? `${h.speaker}：${h.content}` : `角色（${session.player.name}）：${h.content}`
      }));

    for (const npcId of validSpeakingNpcIds) {
      const npc = stage3Presence.visibleNpcs.find((n) => n.id === npcId);
      if (!npc || npc.id === session.playingAsNpcId) continue;
      const npcState = session.npcStates[npc.id] || {
        location: session.currentLocation,
        affection: npc.affection || 0,
        knownFacts: npc.knownFacts || [],
        alive: true
      };

      const replyText = await runActorForNpc({
        npc,
        npcState,
        playerInput: effectiveInput,
        session,
        directorOut,
        isolatedDialogMessages,
        checkDetail,
        activeDebuffs: activeDebuffsPre,
        bindings,
        emitStage,
        npcPresence: stage3Presence
      });

      const actorEntry = {
        id: makeId("msg"),
        turn,
        role: "actor",
        speaker: npc.name,
        npcId: npc.id,
        content: replyText,
        timestamp: nowIso()
      };
      session.history.push(actorEntry);
      turnEntries.push(actorEntry);
      actorReplies.push({ npcId: npc.id, name: npc.name, content: replyText });
    }
  }

  // =====================================================================
  // STAGE 4: ARCHIVIST POST (⚙️ Turn Summary, Body-Part Wounds/Augments, Resources & Codex)
  // =====================================================================
  emitStage("archivist_post", "⚙️ 每轮归档中枢正在结算状态变更、图鉴解锁与本轮总结...");

  const allowedPostTools = new Set([
    "damage_body_part",
    "heal_body_part",
    "equip_body_augment",
    "remove_body_augment",
    "update_resource",
    "add_custom_resource",
    "update_stat",
    "add_clue",
    "update_npc_affection",
    "advance_chapter",
    "add_item",
    "remove_item",
    "record_fact",
    "unlock_codex_entry"
  ]);

  let postPlan = null;

  if (bindings.archivist) {
    const postSystemPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【⚙️ 归档与状态结算中枢（后置阶段）】。",
      "根据本回合的行动、检定结果、剧情导演叙事和 NPC 对话，提取结构化的状态变更工具调用，并压缩更新短期记忆摘要。",
      `当前规则严格度：${session.ruleStrictness}/100；视野模式：${session.visionMode}。`,
      ...(session.visionMode === "fog"
        ? [
            "【迷雾模式防剧透铁律】shortTermSummary 与 newFacts 只能记录玩家当下已亲历、已发现的表层事实，严禁剧透任何尚未揭示的幕后真相（gmTruth）、章节暗线或未解锁人物秘密！"
          ]
        : []),
      ...(activeRoll
        ? [
            `【玩家主动投点结算依据】本回合玩家主动掷出：${activeRoll.adoptedSummary}（结果：${activeRoll.outcome || "自定义投点"}）。请确保结算工具（线索、好感、资源消耗或部位受创）与该主动投点结果及剧情叙事严格一致！`
          ]
        : []),
      "【重要规则】：本系统采用六大解剖部位伤势与部位装备槽（head/torso/leftArm/rightArm/leftLeg/rightLeg）、动态世界资源条以及迷雾图鉴。请按需调用 damage_body_part、heal_body_part、equip_body_augment、remove_body_augment、update_resource、add_custom_resource、unlock_codex_entry！",
      "仅允许调用以下工具：damage_body_part, heal_body_part, equip_body_augment, remove_body_augment, update_resource, add_custom_resource, update_stat, add_clue, update_npc_affection, advance_chapter, add_item, remove_item, record_fact, unlock_codex_entry。",
      "严格输出 JSON：",
      '{"toolCalls": [{"tool": "damage_body_part", "args": {"part": "leftLeg", "amount": 3, "reason": "..."}}], "shortTermSummary": "不超过120字的本轮简洁总结", "keyEvents": ["本轮关键事件（可选，1-4条）"], "newFacts": ["关键既定事实（可选）"]}',
      `工具定义：${JSON.stringify(TOOL_DEFINITIONS.filter((t) => allowedPostTools.has(t.name)))}`
    ].join("\n");

    const postUserPrompt = JSON.stringify({
      turn,
      playMode: mod.playMode,
      visionMode: session.visionMode,
      ruleStrictness: session.ruleStrictness,
      timelineAnchor: session.timelineAnchor,
      currentChapterIndex: session.currentChapterIndex,
      chapterTitle: currentChapter.title,
      chapterTriggerToNext: currentChapter.triggerToNext,
      currentLocation: session.currentLocation,
      playerInput: effectiveInput,
      rawPlayerInput: input,
      currentBodyParts: formatBodyPartsBrief(session.player.bodyParts),
      activeBodyAugments: activeAugmentsPre,
      currentResources: formatResourcesBrief(session.player.resources),
      playerActiveRoll: activeRoll
        ? {
            kind: activeRoll.kind,
            label: activeRoll.label,
            attrKey: activeRoll.attrKey,
            attrValue: activeRoll.attrValue,
            roll: activeRoll.roll,
            total: activeRoll.total,
            outcome: activeRoll.outcome,
            tier: activeRoll.tier,
            passed: activeRoll.passed,
            bodyPenalty: activeRoll.bodyPenalty,
            augmentBonus: activeRoll.augmentBonus,
            text: activeRoll.text
          }
        : null,
      preToolResults: executedPreResults.map((r) => ({ tool: r.tool, result: r.exec.summary })),
      webSearchSummary: webSearchContext ? { query: webSearchContext.query, ruleConversion: webSearchContext.ruleConversion } : null,
      directorNarration: directorOut.narration,
      directorSuggestedPostTools: directorOut.suggestedPostTools,
      actorReplies,
      undiscoveredCluesHere: cluesHereNow.map((c) => ({ id: c.id, title: c.title })),
      presentNpcs: presentNpcs.map((n) => ({ id: n.id, name: n.name })),
      previousShortTermSummary: session.memory.shortTermSummary
    });

    try {
      const res = await callLLM({
        profileId: bindings.archivist,
        systemPrompt: postSystemPrompt,
        messages: [{ role: "user", content: postUserPrompt }],
        jsonMode: true,
        temperature: 0.2
      });
      if (!res.usedMock) {
        const parsed = parseJsonSafe(res.text);
        if (parsed && typeof parsed === "object") {
          postPlan = {
            toolCalls: Array.isArray(parsed.toolCalls) ? parsed.toolCalls : [],
            shortTermSummary: typeof parsed.shortTermSummary === "string" ? parsed.shortTermSummary.trim() : "",
            keyEvents: Array.isArray(parsed.keyEvents) ? parsed.keyEvents : [],
            newFacts: Array.isArray(parsed.newFacts) ? parsed.newFacts : []
          };
        }
      }
    } catch (err) {
      emitStage("archivist_post", `⚠️ 归档中枢后置调用失败（${err.message}），已降级为本地结算`);
    }
  }

  // Deterministic Mock / Fallback Post Settlement
  if (!postPlan) {
    const toolCalls = [...(directorOut.suggestedPostTools || [])];
    const newFacts = [];

    for (const reply of actorReplies) {
      const alreadyHasAffectionForNpc = toolCalls.some(
        (tc) => tc.tool === "update_npc_affection" && (tc.args?.npcId === reply.npcId || tc.args?.npc === reply.npcId)
      );
      if (alreadyHasAffectionForNpc) continue;

      if (
        checkDetail?.passed &&
        (checkDetail.tier === "critical" || checkDetail.tier === "extreme") &&
        checkDetail.isPlayerActiveRoll
      ) {
        toolCalls.push({
          tool: "update_npc_affection",
          args: { npcId: reply.npcId, delta: 12, reason: `主动【${checkDetail.skillName}】${checkDetail.outcome}赢得高度信任` }
        });
      } else if (checkDetail?.passed && /(社交|说服|心理学|交涉|social|app)/i.test(`${checkDetail.skillName || ""} ${checkDetail.attrKey || ""}`)) {
        toolCalls.push({
          tool: "update_npc_affection",
          args: { npcId: reply.npcId, delta: 10, reason: `${checkDetail.skillName}成功赢得信任` }
        });
      } else if (checkDetail?.isPlayerActiveRoll && checkDetail.tier === "fumble") {
        toolCalls.push({
          tool: "update_npc_affection",
          args: { npcId: reply.npcId, delta: -6, reason: `主动【${checkDetail.skillName}】大失败令对方生疑` }
        });
      } else if (/(威胁|逼问|动手|攻击|搜身|抢)/.test(input)) {
        toolCalls.push({
          tool: "update_npc_affection",
          args: { npcId: reply.npcId, delta: -8, reason: "强硬冒犯的言行引发戒备" }
        });
      } else if (/(帮|救|包扎|保证|请教|安抚|合作|证据|问|聊|核验)/.test(input)) {
        toolCalls.push({
          tool: "update_npc_affection",
          args: { npcId: reply.npcId, delta: 5, reason: "积极诚恳的互动" }
        });
      }
    }

    // Special item grants in Demo Mode
    const hasInventoryItem = (name) =>
      session.player.inventory.some((entry) => getInventoryItemName(entry) === name);
    const sulanReply = actorReplies.find((r) => r.npcId === "npc_sulan");
    if (sulanReply && sulanReply.content.includes("逆转配重栓") && !hasInventoryItem("逆转配重栓")) {
      toolCalls.push({ tool: "add_item", args: { item: "逆转配重栓" } });
    }
    const moerReply = actorReplies.find((r) => r.npcId === "npc_moer");
    if (moerReply && moerReply.content.includes("记忆砝码") && !hasInventoryItem("记忆砝码")) {
      toolCalls.push({ tool: "add_item", args: { item: "记忆砝码" } });
    }
    const linqianReply = actorReplies.find((r) => r.npcId === "npc_linqian");
    if (linqianReply && linqianReply.content.includes("铁钥匙") && !hasInventoryItem("钟楼后门铁钥匙")) {
      toolCalls.push({ tool: "add_item", args: { item: "钟楼后门铁钥匙" } });
    }

    const addedClueCall = toolCalls.find((tc) => tc.tool === "add_clue");
    if (addedClueCall?.args?.title) {
      newFacts.push(`在【${session.currentLocation}】发现线索【${addedClueCall.args.title}】`);
    }
    const equippedCall = toolCalls.find((tc) => tc.tool === "equip_body_augment");
    if (equippedCall?.args?.name) {
      newFacts.push(`为部位装备了「${equippedCall.args.name}」`);
    }
    if (webSearchContext) {
      newFacts.push(`联网考据「${webSearchContext.query}」并转译为当前规则机制`);
    }

    const shortAction = input.length > 26 ? `${input.slice(0, 26)}…` : input;
    const summaryParts = [
      `第${turn}回合于【${session.currentLocation}】行动「${shortAction}」`,
      webSearchContext ? `联网考据「${webSearchContext.query}」` : null,
      equippedCall?.args?.name ? `部位装备「${equippedCall.args.name}」` : null,
      checkDetail ? `${checkDetail.isPlayerActiveRoll ? "主动" : ""}${checkDetail.skillName}${checkDetail.outcome || ""}` : null,
      addedClueCall?.args?.title ? `获得线索【${addedClueCall.args.title}】` : null,
      actorReplies.length > 0 ? `与${actorReplies.map((r) => r.name).join("、")}交谈` : null
    ].filter(Boolean);

    postPlan = {
      toolCalls,
      shortTermSummary: summaryParts.join("；") + "。",
      keyEvents: [...newFacts],
      newFacts
    };
  } else if (Array.isArray(directorOut.suggestedPostTools) && directorOut.suggestedPostTools.length > 0) {
    // Ensure key suggested clues / body augments / custom resources from Director aren't accidentally dropped
    for (const sTc of directorOut.suggestedPostTools) {
      if (!sTc?.tool || !allowedPostTools.has(sTc.tool)) continue;
      if (
        (sTc.tool === "add_clue" || sTc.tool === "equip_body_augment" || sTc.tool === "add_custom_resource") &&
        !postPlan.toolCalls.some((t) => t.tool === sTc.tool && JSON.stringify(t.args || {}) === JSON.stringify(sTc.args || {}))
      ) {
        postPlan.toolCalls.push(sTc);
      }
    }
  }

  // Execute deduplicated post-turn tool calls
  const executedPostResults = [];
  const seenToolKeys = new Set();

  for (const tc of (postPlan.toolCalls || []).slice(0, 8)) {
    if (!tc || !allowedPostTools.has(tc.tool)) continue;
    const dedupKey = `${tc.tool}:${JSON.stringify(tc.args || {})}`;
    if (seenToolKeys.has(dedupKey)) continue;
    seenToolKeys.add(dedupKey);

    const exec = executeToolCall(session, mod, tc.tool, tc.args || {});
    pushToolLog(session, turn, tc.tool, tc.args || {}, exec.summary);
    executedPostResults.push({ tool: tc.tool, args: tc.args || {}, exec });

    // Capture explicit unlock_codex_entry tool unlocks into newlyUnlockedCodex
    if (tc.tool === "unlock_codex_entry" && exec.ok && exec.detail?.newlyUnlocked) {
      const cat = exec.detail.category;
      const eid = exec.detail.entryId;
      const lbl = exec.detail.label || eid;
      const key = `${cat}:${eid}`;
      if (!newlyUnlockedKeySet.has(key)) {
        newlyUnlockedKeySet.add(key);
        newlyUnlockedCodex.push({ category: cat, label: lbl });
      }
    }
  }

  // =====================================================================
  // AUTO-UNLOCK FOG CODEX ENTRIES FOR THIS TURN
  // =====================================================================
  // 1. Locations: current location (covers move_location & advance_chapter)
  if (session.currentLocation) {
    recordCodexUnlock("locations", session.currentLocation, `🗺️ 地点：${session.currentLocation}`);
  }

  // 2. NPCs: present NPCs at current location + interacted NPCs
  const postPresentNpcs = getPresentNpcs(session, mod);
  for (const npc of postPresentNpcs) {
    recordCodexUnlock("npcs", npc.id, `🎭 人物：${npc.name}`);
  }
  for (const reply of actorReplies) {
    recordCodexUnlock("npcs", reply.npcId, `🎭 人物：${reply.name}`);
  }

  // 3. NPC Secrets: unlock if affection >= 45 OR critical/extreme social/persuasion check passed
  const isCriticalSocialCheck = Boolean(
    checkDetail?.passed &&
      (checkDetail.tier === "critical" || checkDetail.tier === "extreme") &&
      /(社交|说服|心理学|交涉|social|app)/i.test(`${checkDetail.skillName || ""} ${checkDetail.attrKey || ""}`)
  );
  const interactedNpcIds = new Set(actorReplies.map((r) => r.npcId));
  for (const npc of mod.npcs || []) {
    if (!npc?.id) continue;
    const st = session.npcStates?.[npc.id];
    const currentAff = Number(st?.affection ?? npc.affection) || 0;
    if (currentAff >= 45 || (isCriticalSocialCheck && interactedNpcIds.has(npc.id))) {
      recordCodexUnlock("npcs", npc.id, `🎭 人物：${npc.name}`);
      recordCodexUnlock("npcSecrets", npc.id, `🔒 秘辛：${npc.name}的隐藏秘密`);
    }
  }

  // 4. Clues: any discovered clues
  const clueMap = new Map((mod.clues || []).map((c) => [c.id, c]));
  for (const clueId of session.discoveredClues || []) {
    const clueObj = clueMap.get(clueId);
    recordCodexUnlock("clues", clueId, `🔍 线索：${clueObj?.title || clueId}`);
  }

  // 5. Items & Equipped Body Augments
  for (const item of session.player.inventory || []) {
    const itemName = getInventoryItemName(item);
    if (itemName) recordCodexUnlock("items", itemName, `🎒 器物：${itemName}`);
  }
  for (const aug of getActiveBodyAugments(session.player.bodyParts)) {
    recordCodexUnlock("items", aug.name, `🛡️ 部位武装：${aug.name}`);
  }

  for (const fact of postPlan.newFacts || []) {
    const cleanFact = String(fact || "").trim();
    if (cleanFact && !session.memory.longTermFacts.includes(cleanFact)) {
      session.memory.longTermFacts.push(cleanFact);
    }
  }
  if (session.memory.longTermFacts.length > 40) {
    session.memory.longTermFacts = session.memory.longTermFacts.slice(-40);
  }

  if (postPlan.shortTermSummary) {
    session.memory.shortTermSummary = postPlan.shortTermSummary;
  }

  // Upsert concise per-turn summary into session.memory.turnSummaries
  const turnKeyEvents = [
    ...(Array.isArray(postPlan.keyEvents) ? postPlan.keyEvents : []),
    ...(Array.isArray(postPlan.newFacts) ? postPlan.newFacts : [])
  ];
  upsertTurnSummary(session, {
    turn,
    summary: postPlan.shortTermSummary || `第${turn}回合于【${session.currentLocation}】完成行动。`,
    keyEvents: turnKeyEvents
  });

  session.inGameTime = advanceInGameTime(session.inGameTime, 7);

  const activeDebuffsPost = getActiveBodyDebuffs(session.player.bodyParts);
  const activeAugmentsPost = getActiveBodyAugments(session.player.bodyParts);
  const augmentBonusPost = readAugmentBonusValue(session.player.bodyParts);
  const formattedPostToolResults = executedPostResults.map((r) => ({
    tool: r.tool,
    args: r.args,
    result: formatToolSummaryForCard(r.tool, r.exec, r.args, session.visionMode)
  }));
  // Optional Character Growth EXP Settlement (15-55 EXP per turn when enabled)
  if (session.enableCharacterGrowth === true) {
    let expGain = 15;
    const expReasons = ["推进回合"];
    if (checkDetail) {
      if (checkDetail.tier === "critical" || checkDetail.tier === "extreme") {
        expGain += 18;
        expReasons.push(`检定${checkDetail.outcome}`);
      } else if (checkDetail.passed) {
        expGain += 12;
        expReasons.push("检定成功");
      } else {
        expGain += 6;
        expReasons.push("逆境磨砺");
      }
    }
    const foundClueThisTurn = executedPostResults.some(
      (r) => r.tool === "add_clue" && r.exec?.ok && r.exec?.mutated
    );
    if (foundClueThisTurn) {
      expGain += 10;
      expReasons.push("发现新线索");
    }
    const advancedChapterThisTurn = executedPostResults.some(
      (r) => r.tool === "advance_chapter" && r.exec?.ok && r.exec?.mutated
    );
    if (advancedChapterThisTurn) {
      expGain += 12;
      expReasons.push("推进章节");
    }
    if (webSearchContext || executedPostResults.some((r) => (r.tool === "add_item" || r.tool === "equip_body_augment") && r.exec?.mutated)) {
      expGain += 5;
      expReasons.push("奇物/考据收获");
    }
    const finalExp = Math.max(15, Math.min(55, expGain));
    const expRes = awardSessionExp(session, finalExp, expReasons.join("·"));
    if (expRes.ok) {
      pushToolLog(session, turn, "gain_exp", { amount: finalExp, reason: expReasons.join("·") }, expRes.message);
      formattedPostToolResults.push({
        tool: "gain_exp",
        args: { amount: finalExp, reason: expReasons.join("·") },
        result: expRes.message
      });
    }
  }

  // Optional Random Side Event Cooldown Countdown & Gentle Reminder
  let randomEventHintLine = "";
  if (session.enableRandomEvents === true) {
    session.randomEventCooldown = Math.max(0, (Number(session.randomEventCooldown) || 0) - 1);
    if (session.randomEventCooldown === 0) {
      randomEventHintLine = "⚔️ 偶遇已就绪：若想调剂节奏或刷取经验/战利品，可随时点击输入栏旁「⚔️ 偶遇」触发非主线随机遭遇（不打断主线）。";
    }
  }

  const postLines = [
    ...formattedPostToolResults.map((r) => r.result),
    ...(activeAugmentsPost.length > 0
      ? [
          session.visionMode === "fog"
            ? `🛡️ 生效部位装备：${activeAugmentsPost.map((a) => `${a.partLabel}·${a.name}`).join("；")}`
            : `🛡️ 生效部位装备（总加成 ${augmentBonusPost >= 0 ? "+" : ""}${augmentBonusPost}）：${activeAugmentsPost
                .map((a) => `${a.partLabel}·${a.name}(${a.bonus >= 0 ? "+" : ""}${a.bonus})`)
                .join("；")}`
        ]
      : []),
    ...(activeDebuffsPost.length > 0
      ? [`🩹 当前部位减益：${activeDebuffsPost.map((d) => `${d.partLabel}[${d.statusLabel}] ${d.debuff}`).join("；")}`]
      : []),
    ...(newlyUnlockedCodex.length > 0
      ? [`📖 图鉴新解锁：${newlyUnlockedCodex.map((x) => x.label).join("、")}`]
      : []),
    ...(randomEventHintLine ? [randomEventHintLine] : []),
    `🧠 本轮总结：${session.memory.shortTermSummary}`
  ];

  const postEntry = {
    id: makeId("msg"),
    turn,
    role: "archivist",
    content: `【回合状态结算 · ${session.inGameTime}】\n${postLines.join("\n")}`,
    toolCalls: formattedPostToolResults,
    timestamp: nowIso()
  };
  session.history.push(postEntry);
  turnEntries.push(postEntry);

  // =====================================================================
  // STAGE 5: LONG-TERM MEMORY SUMMARY (🧠 Independent Engine every N turns)
  // =====================================================================
  const memoryCfg = getMemoryConfig();
  const interval = memoryCfg.longTermSummaryInterval;
  const lastSummaryTurn = Number(session.memory.lastLongTermSummaryTurn) || 0;
  let longTermSummaryResult = null;

  if (turn > 0 && turn - lastSummaryTurn >= interval) {
    longTermSummaryResult = await executeLongTermSummary({
      session,
      moduleData: mod,
      bindings,
      emitStage
    });
    const divCheck = longTermSummaryResult.majorDivergenceCheck;
    const divNote =
      divCheck && divCheck.hasMajorDivergence
        ? `\n${divCheck.divergenceLevel === "major" ? "⚠️ 【重大偏移预警】" : "🔔 【轻度偏移提示】"}${divCheck.reason}${divCheck.temporaryCorrection ? `\n🛠️ 已启用临时校准：${divCheck.temporaryCorrection}` : ""}`
        : "";
    const ltsEntry = {
      id: makeId("msg"),
      turn,
      role: "system",
      content: `【🧠 长期记忆自动整编 · 第 ${turn} 轮】\n${longTermSummaryResult.chronicle}${divNote}`,
      timestamp: nowIso()
    };
    session.history.push(ltsEntry);
    turnEntries.push(ltsEntry);
  } else {
    const remaining = Math.max(0, interval - (turn - lastSummaryTurn));
    emitStage("long_term_summary", `🧠 长期记忆暂未触发（每 ${interval} 轮自动整编，距下次还剩 ${remaining} 轮）`);
  }

  // Always ensure exactly 3 character-tailored options are ready for the next round
  const cluesHereAfter = getUndiscoveredCluesHere(session, mod);
  session.currentOptions = normalizeActionOptions(directorOut.actionOptions, {
    session,
    moduleData: mod,
    presentNpcs: postPresentNpcs,
    cluesHere: cluesHereAfter,
    activeDebuffs: activeDebuffsPost,
    variantSeed: session.optionsRefreshSeed || 0
  });

  saveSession(session);

  return {
    session,
    turnEntries,
    stageLog,
    newlyUnlockedCodex,
    optionResolution,
    longTermSummaryTriggered: Boolean(longTermSummaryResult)
  };
}
