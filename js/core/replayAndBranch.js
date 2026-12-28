/**
 * 塔模拟 · TowerSim Studio
 * Replay, Turn Snapshots, Rollback & Timeline Branching Engine
 *
 * Zero-dependency ES module. Compatible with both TowerSim v2.0 (bodyParts,
 * dynamic resources, webSearchLogs) and legacy v1.0 GameSession / TrpgModule schemas.
 */

const MAX_SNAPSHOTS = 30;

const STANDARD_BODY_PARTS = [
  { key: "head", label: "头部", defaultMaxHp: 10 },
  { key: "torso", label: "躯干", defaultMaxHp: 16 },
  { key: "leftArm", label: "左臂", defaultMaxHp: 10 },
  { key: "rightArm", label: "右臂", defaultMaxHp: 10 },
  { key: "leftLeg", label: "左腿", defaultMaxHp: 12 },
  { key: "rightLeg", label: "右腿", defaultMaxHp: 12 }
];

const BODY_STATUS_META = {
  healthy: { label: "完好", icon: "🟢", color: "#38d9c0" },
  bruised: { label: "轻伤", icon: "🟡", color: "#f5b963" },
  injured: { label: "重伤", icon: "🟠", color: "#fb923c" },
  crippled: { label: "濒毁", icon: "🔴", color: "#f43f5e" }
};

const PLAY_MODE_LABELS = {
  tower_sim: "塔模拟 · 类跑团通用规则",
  classic_trpg: "经典纯跑团 (TRPG)"
};

// ============================================================================
// Internal Utilities
// ============================================================================

function deepClone(value) {
  if (value === null || value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

function nowIso() {
  return new Date().toISOString();
}

function makeBranchId() {
  return `sess_branch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeMarkdownInline(value) {
  return String(value ?? "").replace(/\r?\n/g, " ").trim();
}

function formatDateTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return String(iso);
  }
}

function formatTimeShort(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "";
  }
}

function sanitizeFilename(filename) {
  const cleaned = String(filename || "towersim_replay.txt")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "_")
    .replace(/\s+/g, "_");
  return cleaned || "towersim_replay.txt";
}

function cloneMemoryWithoutSnapshots(memory) {
  const src = memory && typeof memory === "object" ? memory : {};
  const cloned = deepClone(src);
  if (cloned && typeof cloned === "object" && "snapshots" in cloned) {
    delete cloned.snapshots;
  }
  const base = {
    ...cloned,
    shortTermSummary: typeof cloned.shortTermSummary === "string" ? cloned.shortTermSummary : "",
    longTermFacts: Array.isArray(cloned.longTermFacts) ? cloned.longTermFacts : [],
    recentToolLogs: Array.isArray(cloned.recentToolLogs) ? cloned.recentToolLogs : []
  };
  if ("webSearchLogs" in cloned) {
    base.webSearchLogs = Array.isArray(cloned.webSearchLogs) ? cloned.webSearchLogs : [];
  }
  return base;
}

function computeBodyPartView(part, fallbackMeta) {
  const maxHp = Math.max(1, Math.round(Number(part?.maxHp) || fallbackMeta?.defaultMaxHp || 10));
  const rawHp = Number.isFinite(Number(part?.hp)) ? Math.round(Number(part.hp)) : maxHp;
  const hp = Math.max(0, Math.min(maxHp, rawHp));
  const ratio = hp / maxHp;

  let status = part?.status;
  if (!status || !BODY_STATUS_META[status]) {
    if (hp <= 0) status = "crippled";
    else if (ratio >= 0.75) status = "healthy";
    else if (ratio >= 0.4) status = "bruised";
    else status = "injured";
  }

  const meta = BODY_STATUS_META[status] || BODY_STATUS_META.healthy;
  const debuffs = Array.isArray(part?.debuffs)
    ? part.debuffs.filter((d) => typeof d === "string" && d.trim())
    : [];

  return {
    key: part?.key || fallbackMeta?.key || "part",
    label: part?.label || fallbackMeta?.label || part?.key || "部位",
    hp,
    maxHp,
    pct: Math.min(100, Math.max(0, Math.round(ratio * 100))),
    status,
    statusLabel: meta.label,
    statusIcon: meta.icon,
    statusColor: meta.color,
    debuffs
  };
}

function extractBodyPartsList(player) {
  const bodyParts = player?.bodyParts;
  if (!bodyParts || typeof bodyParts !== "object") return [];

  const list = [];
  const seen = new Set();

  for (const std of STANDARD_BODY_PARTS) {
    if (bodyParts[std.key] && typeof bodyParts[std.key] === "object") {
      list.push(computeBodyPartView(bodyParts[std.key], std));
      seen.add(std.key);
    }
  }

  for (const [key, val] of Object.entries(bodyParts)) {
    if (seen.has(key) || !val || typeof val !== "object") continue;
    list.push(computeBodyPartView(val, { key, label: val.label || key, defaultMaxHp: 10 }));
  }

  return list;
}

function extractResourcesList(player, moduleData) {
  const result = [];
  const ruleResources = Array.isArray(moduleData?.ruleConfig?.resources) ? moduleData.ruleConfig.resources : [];
  const ruleResMap = new Map(ruleResources.map((r) => [r.key, r]));

  if (player?.resources && typeof player.resources === "object" && Object.keys(player.resources).length > 0) {
    for (const [key, raw] of Object.entries(player.resources)) {
      const cfg = ruleResMap.get(key) || {};
      if (raw && typeof raw === "object") {
        const max = Math.max(1, Number(raw.max) || Number(cfg.max) || 100);
        const value = Number.isFinite(Number(raw.value)) ? Number(raw.value) : Number(cfg.defaultValue) || 0;
        result.push({
          key,
          label: raw.label || cfg.label || key,
          value,
          max,
          pct: Math.min(100, Math.max(0, Math.round((value / max) * 100))),
          color: raw.color || cfg.color || "#38bdf8"
        });
      } else if (Number.isFinite(Number(raw))) {
        const max = Math.max(1, Number(cfg.max) || 100);
        const value = Number(raw);
        result.push({
          key,
          label: cfg.label || key,
          value,
          max,
          pct: Math.min(100, Math.max(0, Math.round((value / max) * 100))),
          color: cfg.color || "#38bdf8"
        });
      }
    }
    return result;
  }

  // Legacy v1 fallback
  if (Number.isFinite(Number(player?.hp)) && !player?.bodyParts) {
    const max = Math.max(1, Number(player.maxHp) || Number(player.hp) || 12);
    result.push({
      key: "hp",
      label: "生命 (HP)",
      value: Number(player.hp),
      max,
      pct: Math.min(100, Math.max(0, Math.round((Number(player.hp) / max) * 100))),
      color: "#ef5b6c"
    });
  }
  if (Number.isFinite(Number(player?.san))) {
    const max = Math.max(1, Number(player.maxSan) || 99);
    result.push({
      key: "san",
      label: "理智 (SAN)",
      value: Number(player.san),
      max,
      pct: Math.min(100, Math.max(0, Math.round((Number(player.san) / max) * 100))),
      color: "#957bf7"
    });
  }
  if (Number.isFinite(Number(player?.mp))) {
    const max = Math.max(1, Number(player.maxMp) || Number(player.mp) || 12);
    result.push({
      key: "mp",
      label: "魔力 (MP)",
      value: Number(player.mp),
      max,
      pct: Math.min(100, Math.max(0, Math.round((Number(player.mp) / max) * 100))),
      color: "#3db8f5"
    });
  }
  return result;
}

function extractAttributesList(player, moduleData) {
  const attrs = player?.attributes && typeof player.attributes === "object" ? player.attributes : {};
  const ruleAttrs = Array.isArray(moduleData?.ruleConfig?.attributes) ? moduleData.ruleConfig.attributes : [];
  const labelMap = new Map(ruleAttrs.map((a) => [a.key, a.label || a.key]));
  const legacyLabels = {
    STR: "力量 STR",
    DEX: "敏捷 DEX",
    INT: "智力 INT",
    POW: "意志 POW",
    APP: "外貌 APP",
    EDU: "教育 EDU",
    physique: "体魄",
    agility: "敏捷",
    perception: "感知",
    will: "意志",
    social: "社交",
    craft: "专精"
  };

  return Object.entries(attrs).map(([key, value]) => ({
    key,
    label: labelMap.get(key) || legacyLabels[key] || key,
    value
  }));
}

function resolveDiscoveredClues(session, moduleData) {
  const discoveredIds = Array.isArray(session?.discoveredClues) ? session.discoveredClues : [];
  const moduleClues = Array.isArray(moduleData?.clues) ? moduleData.clues : [];
  const byId = new Map(moduleClues.map((c) => [c.id, c]));

  return discoveredIds.map((id) => {
    const found = byId.get(id);
    if (found) {
      return {
        id: found.id,
        title: found.title || id,
        location: found.location || "",
        description: found.description || ""
      };
    }
    return {
      id,
      title: String(id),
      location: "",
      description: "（已记录线索）"
    };
  });
}

function resolveNpcsSnapshot(session, moduleData) {
  const npcs = Array.isArray(moduleData?.npcs) ? moduleData.npcs : [];
  const states = session?.npcStates && typeof session.npcStates === "object" ? session.npcStates : {};
  const list = [];
  const seen = new Set();

  for (const npc of npcs) {
    const st = states[npc.id] || {};
    list.push({
      id: npc.id,
      name: npc.name || npc.id,
      role: npc.role || "登场角色",
      location: st.location || npc.initialLocation || "未知地点",
      affection: Number.isFinite(Number(st.affection))
        ? Number(st.affection)
        : Number.isFinite(Number(npc.affection))
          ? Number(npc.affection)
          : 0,
      alive: st.alive !== false
    });
    seen.add(npc.id);
  }

  for (const [npcId, st] of Object.entries(states)) {
    if (seen.has(npcId) || !st || typeof st !== "object") continue;
    list.push({
      id: npcId,
      name: st.name || npcId,
      role: st.role || "角色",
      location: st.location || "未知地点",
      affection: Number.isFinite(Number(st.affection)) ? Number(st.affection) : 0,
      alive: st.alive !== false
    });
  }

  return list;
}

function normalizeWebSearchLog(log) {
  if (!log || typeof log !== "object") return null;
  const snippets = [];
  if (Array.isArray(log.snippets)) {
    for (const item of log.snippets) {
      if (typeof item === "string" && item.trim()) {
        snippets.push({ title: "", url: "", snippet: item.trim() });
      } else if (item && typeof item === "object") {
        snippets.push({
          title: String(item.title || "").trim(),
          url: String(item.url || "").trim(),
          snippet: String(item.snippet || item.summary || item.text || "").trim()
        });
      }
    }
  } else if (typeof log.snippets === "string" && log.snippets.trim()) {
    snippets.push({ title: "", url: "", snippet: log.snippets.trim() });
  }

  return {
    turn: Number.isFinite(Number(log.turn)) ? Number(log.turn) : null,
    query: String(log.query || "").trim(),
    snippets,
    ruleConversion: String(log.ruleConversion || log.ruleMapping || log.summary || "").trim(),
    timestamp: log.timestamp || ""
  };
}

function groupHistoryByTurn(session) {
  const history = Array.isArray(session?.history) ? session.history : [];
  const webLogs = (Array.isArray(session?.memory?.webSearchLogs) ? session.memory.webSearchLogs : [])
    .map(normalizeWebSearchLog)
    .filter(Boolean);

  const webByTurn = new Map();
  for (const wl of webLogs) {
    const t = wl.turn !== null ? wl.turn : 0;
    if (!webByTurn.has(t)) webByTurn.set(t, []);
    webByTurn.get(t).push(wl);
  }

  const groupsMap = new Map();
  for (const entry of history) {
    if (!entry || typeof entry !== "object") continue;
    const t = Number.isFinite(Number(entry.turn)) ? Number(entry.turn) : 0;
    if (!groupsMap.has(t)) {
      groupsMap.set(t, { turn: t, entries: [], webLogs: [] });
    }
    groupsMap.get(t).entries.push(entry);
  }

  for (const [t, logs] of webByTurn.entries()) {
    if (!groupsMap.has(t)) {
      groupsMap.set(t, { turn: t, entries: [], webLogs: [] });
    }
    groupsMap.get(t).webLogs.push(...logs);
  }

  return [...groupsMap.values()].sort((a, b) => a.turn - b.turn);
}

function isDiceOrCheckTool(toolName) {
  return ["roll_dice", "universal_check", "skill_check"].includes(String(toolName || ""));
}

function resolveReplayContext(session, moduleData) {
  const mod = moduleData && typeof moduleData === "object" ? moduleData : {};
  const sess = session && typeof session === "object" ? session : {};
  const player = sess.player && typeof sess.player === "object" ? sess.player : {};
  const chapters = Array.isArray(mod.chapters) ? mod.chapters : [];
  const chIdx = Math.max(0, Math.min(Math.max(0, chapters.length - 1), Number(sess.currentChapterIndex) || 0));
  const currentChapter = chapters[chIdx] || null;

  const playMode = mod.playMode || (player.bodyParts ? "tower_sim" : "classic_trpg");
  const ruleName = mod.ruleConfig?.ruleName || mod.ruleSystem || (playMode === "tower_sim" ? "塔模拟·泛用叙事规则" : "COC7");

  const bodyParts = extractBodyPartsList(player);
  const activeDebuffs = bodyParts.flatMap((bp) =>
    bp.debuffs.map((d) => ({
      partKey: bp.key,
      partLabel: bp.label,
      status: bp.status,
      statusLabel: bp.statusLabel,
      statusColor: bp.statusColor,
      debuff: d
    }))
  );
  const resources = extractResourcesList(player, mod);
  const attributes = extractAttributesList(player, mod);
  const traits = Array.isArray(player.traits) ? player.traits.filter(Boolean) : [];
  const skills = player.skills && typeof player.skills === "object" ? Object.entries(player.skills) : [];
  const inventory = Array.isArray(player.inventory) ? player.inventory.filter(Boolean) : [];
  const discoveredClues = resolveDiscoveredClues(sess, mod);
  const totalCluesCount = Array.isArray(mod.clues) ? mod.clues.length : discoveredClues.length;
  const npcs = resolveNpcsSnapshot(sess, mod);
  const longTermFacts = Array.isArray(sess.memory?.longTermFacts) ? sess.memory.longTermFacts.filter(Boolean) : [];
  const webSearchLogs = (Array.isArray(sess.memory?.webSearchLogs) ? sess.memory.webSearchLogs : [])
    .map(normalizeWebSearchLog)
    .filter(Boolean);
  const turnGroups = groupHistoryByTurn(sess);

  return {
    title: mod.title || sess.moduleTitle || "未命名冒险",
    branchLabel: sess.branchLabel || "",
    playMode,
    playModeLabel: PLAY_MODE_LABELS[playMode] || playMode,
    ruleName,
    genre: mod.genre || "",
    summary: mod.summary || "",
    turnCount: Number(sess.turnCount) || 0,
    currentChapterTitle: currentChapter?.title || `第 ${chIdx + 1} 章`,
    currentLocation: sess.currentLocation || currentChapter?.location || "未知地点",
    inGameTime: sess.inGameTime || "未知时间",
    exportedAt: formatDateTime(nowIso()),
    playerName: player.name || "调查员",
    playerOccupation: player.occupation || "探索者",
    traits,
    bodyParts,
    activeDebuffs,
    resources,
    attributes,
    skills,
    inventory,
    discoveredClues,
    totalCluesCount,
    npcs,
    shortTermSummary: sess.memory?.shortTermSummary || "",
    longTermFacts,
    webSearchLogs,
    turnGroups
  };
}

// ============================================================================
// 1. captureTurnSnapshot(session)
// ============================================================================

/**
 * Deep-clones essential mutable state of a GameSession and appends/updates it
 * in `session.snapshots` (deduplicated by `turnCount`, capped at last 30 turns).
 *
 * @param {object} session
 * @returns {object|null} The captured snapshot object
 */
export function captureTurnSnapshot(session) {
  if (!session || typeof session !== "object") {
    return null;
  }

  const turnCount = Number.isFinite(Number(session.turnCount)) ? Math.max(0, Math.round(Number(session.turnCount))) : 0;
  const historyLength = Array.isArray(session.history) ? session.history.length : 0;

  const snapshot = {
    turnCount,
    currentChapterIndex: Number.isFinite(Number(session.currentChapterIndex)) ? Number(session.currentChapterIndex) : 0,
    currentLocation: String(session.currentLocation || ""),
    inGameTime: String(session.inGameTime || ""),
    player: deepClone(session.player || {}),
    discoveredClues: deepClone(Array.isArray(session.discoveredClues) ? session.discoveredClues : []),
    npcStates: deepClone(session.npcStates && typeof session.npcStates === "object" ? session.npcStates : {}),
    memory: cloneMemoryWithoutSnapshots(session.memory),
    historyLength,
    capturedAt: nowIso()
  };

  if (!Array.isArray(session.snapshots)) {
    session.snapshots = [];
  }

  // Deduplicate by turnCount (replace existing snapshot for the same turn)
  const existingIdx = session.snapshots.findIndex(
    (s) => s && typeof s === "object" && Number(s.turnCount) === turnCount
  );
  if (existingIdx >= 0) {
    session.snapshots[existingIdx] = snapshot;
  } else {
    session.snapshots.push(snapshot);
  }

  // Keep ordered chronologically by turnCount and cap to the last 30 turns
  session.snapshots.sort((a, b) => Number(a.turnCount) - Number(b.turnCount));
  if (session.snapshots.length > MAX_SNAPSHOTS) {
    session.snapshots = session.snapshots.slice(-MAX_SNAPSHOTS);
  }

  return snapshot;
}

// ============================================================================
// 2. rollbackSessionToTurn(session, targetTurn)
// ============================================================================

/**
 * Restores `session` cleanly to the saved snapshot at `targetTurn`,
 * trimming `history` and `snapshots` after `targetTurn`.
 *
 * @param {object} session
 * @param {number} targetTurn
 * @returns {{ ok: boolean, session: object, message: string }}
 */
export function rollbackSessionToTurn(session, targetTurn) {
  if (!session || typeof session !== "object") {
    return {
      ok: false,
      session,
      message: "无法回溯：当前存档对象无效。"
    };
  }

  const target = Number(targetTurn);
  if (!Number.isFinite(target) || target < 0) {
    return {
      ok: false,
      session,
      message: `无法回溯：目标回合数「${targetTurn}」无效。`
    };
  }

  const normalizedTarget = Math.round(target);
  const snapshots = Array.isArray(session.snapshots) ? session.snapshots : [];
  const snap = snapshots.find(
    (s) => s && typeof s === "object" && Number(s.turnCount) === normalizedTarget
  );

  if (!snap) {
    const available = snapshots
      .map((s) => Number(s?.turnCount))
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    const hint = available.length > 0 ? `当前可用快照回合：${available.join(", ")}` : "当前存档尚无任何回合快照";
    return {
      ok: false,
      session,
      message: `未找到第 ${normalizedTarget} 回合的快照。${hint}。`
    };
  }

  // Restore all mutable fields from fresh deep clones so the stored snapshot stays immutable
  session.turnCount = Number(snap.turnCount) || 0;
  session.currentChapterIndex = Number(snap.currentChapterIndex) || 0;
  session.currentLocation = String(snap.currentLocation || "");
  session.inGameTime = String(snap.inGameTime || "");
  session.player = deepClone(snap.player || {});
  session.discoveredClues = deepClone(Array.isArray(snap.discoveredClues) ? snap.discoveredClues : []);
  session.npcStates = deepClone(snap.npcStates && typeof snap.npcStates === "object" ? snap.npcStates : {});
  session.memory = cloneMemoryWithoutSnapshots(snap.memory);

  // Trim history precisely to the snapshot boundary
  if (Array.isArray(session.history)) {
    let trimmed = session.history;
    if (Number.isFinite(Number(snap.historyLength)) && Number(snap.historyLength) >= 0) {
      trimmed = trimmed.slice(0, Math.round(Number(snap.historyLength)));
    }
    // Defensive guard against any residual entries beyond targetTurn
    trimmed = trimmed.filter((entry) => {
      if (!entry || typeof entry !== "object") return false;
      if (!Number.isFinite(Number(entry.turn))) return true;
      return Number(entry.turn) <= normalizedTarget;
    });
    session.history = trimmed;
  } else {
    session.history = [];
  }

  // Trim snapshots strictly after targetTurn
  session.snapshots = snapshots
    .filter((s) => s && typeof s === "object" && Number(s.turnCount) <= normalizedTarget)
    .sort((a, b) => Number(a.turnCount) - Number(b.turnCount));

  return {
    ok: true,
    session,
    message: `已回溯至第 ${normalizedTarget} 回合（【${session.currentLocation || "未知地点"}】 · ${session.inGameTime || ""}）。`
  };
}

// ============================================================================
// 3. createBranchSession(session, branchLabel)
// ============================================================================

/**
 * Clones `session` into a brand-new GameSession with a fresh `sess_branch_...` ID
 * and `branchLabel` metadata so players can explore an alternate timeline
 * without overwriting or mutating the original save.
 *
 * @param {object} session
 * @param {string} [branchLabel]
 * @returns {object} New branched GameSession
 */
export function createBranchSession(session, branchLabel = "") {
  if (!session || typeof session !== "object") {
    throw new Error("createBranchSession requires a valid session object");
  }

  const cloned = deepClone(session);
  const currentTurn = Number.isFinite(Number(cloned.turnCount)) ? Number(cloned.turnCount) : 0;
  const cleanLabel = String(branchLabel || "").trim() || `分支时间线 · 第 ${currentTurn} 回合`;
  const createdAt = nowIso();

  cloned.id = makeBranchId();
  cloned.branchLabel = cleanLabel;
  cloned.branchedFromSessionId = session.id || null;
  cloned.branchedFromTurn = currentTurn;
  cloned.branchedAt = createdAt;
  cloned.createdAt = createdAt;

  // Ensure snapshots array exists on the branch and captures the branch point if missing
  if (!Array.isArray(cloned.snapshots)) {
    cloned.snapshots = [];
  }
  const hasCurrentTurnSnap = cloned.snapshots.some(
    (s) => s && typeof s === "object" && Number(s.turnCount) === currentTurn
  );
  if (!hasCurrentTurnSnap) {
    captureTurnSnapshot(cloned);
  }

  return cloned;
}

// ============================================================================
// 4. exportReplayMarkdown(session, moduleData)
// ============================================================================

/**
 * Generates a richly formatted Chinese Markdown battle & story replay.
 *
 * @param {object} session
 * @param {object} [moduleData]
 * @returns {string}
 */
export function exportReplayMarkdown(session, moduleData) {
  const ctx = resolveReplayContext(session, moduleData);
  const lines = [];

  lines.push(`# 塔模拟战报 · ${ctx.title}`);
  lines.push("");

  // Session overview metadata
  const metaRows = [
    `- **玩法模式**：${ctx.playModeLabel}`,
    `- **规则体系**：${ctx.ruleName}`,
    ctx.genre ? `- **题材标签**：${ctx.genre}` : null,
    ctx.branchLabel ? `- **时间线分支**：${ctx.branchLabel}` : null,
    `- **最终章节 / 地点**：${ctx.currentChapterTitle} · 【${ctx.currentLocation}】`,
    `- **游戏内时间**：${ctx.inGameTime}`,
    `- **总计回合数**：${ctx.turnCount} 回合`,
    `- **战报导出时间**：${ctx.exportedAt}`
  ].filter(Boolean);
  lines.push(...metaRows);
  lines.push("");

  if (ctx.summary) {
    lines.push(`> ${escapeMarkdownInline(ctx.summary)}`);
    lines.push("");
  }

  // Investigator Final Status
  lines.push(`## 角色最终状态 · ${ctx.playerName}（${ctx.playerOccupation}）`);
  lines.push("");

  if (ctx.traits.length > 0) {
    lines.push(`**角色特质**：${ctx.traits.map((t) => `\`${t}\``).join(" · ")}`);
    lines.push("");
  }

  // Body parts table (TowerSim v2.0 6-zone anatomical system)
  if (ctx.bodyParts.length > 0) {
    lines.push("### 解剖部位伤势与减益 (Debuffs)");
    lines.push("");
    lines.push("| 部位 | 耐久 (HP) | 状态 | 生效减益 |");
    lines.push("| :--- | :---: | :---: | :--- |");
    for (const bp of ctx.bodyParts) {
      const debuffText = bp.debuffs.length > 0 ? bp.debuffs.join("；") : "无";
      lines.push(`| **${bp.label}** | ${bp.hp} / ${bp.maxHp} (${bp.pct}%) | ${bp.statusIcon} ${bp.statusLabel} | ${escapeMarkdownInline(debuffText)} |`);
    }
    lines.push("");

    if (ctx.activeDebuffs.length > 0) {
      lines.push(`> **当前生效伤势减益（${ctx.activeDebuffs.length} 项）**：${ctx.activeDebuffs.map((d) => `【${d.partLabel}·${d.statusLabel}】${d.debuff}`).join("；")}`);
      lines.push("");
    } else {
      lines.push("> **伤势评估**：全身各部位完好，无激活伤势减益。");
      lines.push("");
    }
  }

  // World Resources
  if (ctx.resources.length > 0) {
    lines.push("### 世界动态资源");
    lines.push("");
    for (const res of ctx.resources) {
      lines.push(`- **${res.label}**：\`${res.value} / ${res.max}\` (${res.pct}%)`);
    }
    lines.push("");
  }

  // Attributes & Inventory
  if (ctx.attributes.length > 0) {
    lines.push(`**核心属性**：${ctx.attributes.map((a) => `${a.label} \`${a.value}\``).join(" · ")}`);
    lines.push("");
  }
  if (ctx.skills.length > 0) {
    const topSkills = [...ctx.skills]
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 12)
      .map(([k, v]) => `${k} \`${v}\``)
      .join(" · ");
    lines.push(`**主要技能**：${topSkills}`);
    lines.push("");
  }
  lines.push(`**随身行囊**：${ctx.inventory.length > 0 ? ctx.inventory.map((i) => `「${i}」`).join("、") : "（空）"}`);
  lines.push("");

  // Discovered Clues
  lines.push(`## 已发现线索板（${ctx.discoveredClues.length} / ${ctx.totalCluesCount}）`);
  lines.push("");
  if (ctx.discoveredClues.length > 0) {
    for (const clue of ctx.discoveredClues) {
      const locTag = clue.location ? ` *（${clue.location}）*` : "";
      lines.push(`- **🔎 ${clue.title}**${locTag}：${escapeMarkdownInline(clue.description)}`);
    }
  } else {
    lines.push("- *本局尚未记录已发现的关键线索。*");
  }
  lines.push("");

  // NPC Snapshot
  if (ctx.npcs.length > 0) {
    lines.push("## 登场角色关系快照");
    lines.push("");
    lines.push("| 角色 | 身份 | 所在位置 | 好感度 | 状态 |");
    lines.push("| :--- | :--- | :--- | :---: | :---: |");
    for (const npc of ctx.npcs) {
      const affStr = npc.affection > 0 ? `+${npc.affection}` : `${npc.affection}`;
      lines.push(`| **${npc.name}** | ${escapeMarkdownInline(npc.role)} | ${escapeMarkdownInline(npc.location)} | \`${affStr}\` | ${npc.alive ? "存活" : "阵亡"} |`);
    }
    lines.push("");
  }

  // Long-Term Facts
  if (ctx.longTermFacts.length > 0) {
    lines.push("## 关键既定事实（长期记忆）");
    lines.push("");
    for (const fact of ctx.longTermFacts) {
      lines.push(`- ${escapeMarkdownInline(fact)}`);
    }
    lines.push("");
  }

  // Global Web Search Rule Conversion Summary
  if (ctx.webSearchLogs.length > 0) {
    lines.push(`## 🌐 联网考据与规则转译总览（${ctx.webSearchLogs.length} 次）`);
    lines.push("");
    for (const wl of ctx.webSearchLogs) {
      const turnTag = wl.turn !== null ? `[第 ${wl.turn} 回合] ` : "";
      lines.push(`### ${turnTag}检索：\`${wl.query || "未知关键词"}\``);
      if (wl.ruleConversion) {
        lines.push(`- **规则转译**：${escapeMarkdownInline(wl.ruleConversion)}`);
      }
      if (wl.snippets.length > 0) {
        for (const s of wl.snippets.slice(0, 4)) {
          const titlePart = s.title ? `**${escapeMarkdownInline(s.title)}** — ` : "";
          const urlPart = s.url ? ` ([来源](${s.url}))` : "";
          lines.push(`- ${titlePart}${escapeMarkdownInline(s.snippet)}${urlPart}`);
        }
      }
      lines.push("");
    }
  }

  // Turn-by-Turn Story & Engine Chronicle
  lines.push("## 完整冒险实录（三引擎推演全记录）");
  lines.push("");

  if (ctx.turnGroups.length === 0) {
    lines.push("*暂无回合记录。*");
    lines.push("");
  } else {
    for (const group of ctx.turnGroups) {
      const heading = group.turn === 0 ? "### 序章 · 冒险启程" : `### 第 ${group.turn} 回合`;
      lines.push(heading);
      lines.push("");

      for (const entry of group.entries) {
        const role = entry.role || "system";
        const timeStr = formatTimeShort(entry.timestamp);
        const timeSuffix = timeStr ? ` *(${timeStr})*` : "";
        const content = String(entry.content || "").trim();

        if (role === "player") {
          lines.push(`#### 🎲 玩家行动（${ctx.playerName}）${timeSuffix}`);
          lines.push("");
          lines.push(`> ${content.replace(/\r?\n/g, "\n> ")}`);
          lines.push("");
        } else if (role === "director") {
          lines.push(`#### 🎬 剧情推进引擎 (Director)${timeSuffix}`);
          lines.push("");
          lines.push(content);
          lines.push("");
        } else if (role === "actor") {
          const speaker = entry.speaker ? ` · ${entry.speaker}` : "";
          lines.push(`#### 🎭 角色扮演引擎 (Actor${speaker})${timeSuffix}`);
          lines.push("");
          lines.push(`> ${content.replace(/\r?\n/g, "\n> ")}`);
          lines.push("");
        } else if (role === "archivist") {
          lines.push(`#### ⚙️ 规则与归档中枢 (Archivist)${timeSuffix}`);
          lines.push("");
          if (content) {
            lines.push(content);
            lines.push("");
          }
          if (Array.isArray(entry.toolCalls) && entry.toolCalls.length > 0) {
            lines.push("**掷骰 / 工具结算明细：**");
            for (const tc of entry.toolCalls) {
              const icon = tc.tool === "web_search" ? "🌐" : isDiceOrCheckTool(tc.tool) ? "🎲" : "🔧";
              const resText = escapeMarkdownInline(tc.result || "");
              lines.push(`- ${icon} \`${tc.tool || "tool"}\`：${resText}`);
            }
            lines.push("");
          }
        } else if (role === "web_search") {
          lines.push(`#### 🌐 联网考据与规则转译${timeSuffix}`);
          lines.push("");
          lines.push(content);
          lines.push("");
        } else {
          lines.push(`#### 📜 系统记录${timeSuffix}`);
          lines.push("");
          lines.push(content);
          lines.push("");
        }
      }

      // Attach per-turn webSearchLogs if present for this turn
      if (group.webLogs.length > 0) {
        for (const wl of group.webLogs) {
          lines.push(`> 🌐 **本回合联网考据** \`${wl.query || "检索"}\``);
          if (wl.ruleConversion) {
            lines.push(`> **规则转译**：${escapeMarkdownInline(wl.ruleConversion)}`);
          }
          for (const s of wl.snippets.slice(0, 3)) {
            const titlePart = s.title ? `**${escapeMarkdownInline(s.title)}**：` : "";
            lines.push(`> - ${titlePart}${escapeMarkdownInline(s.snippet)}`);
          }
          lines.push("");
        }
      }

      lines.push("---");
      lines.push("");
    }
  }

  lines.push("*由 **塔模拟 · TowerSim Studio** 自动生成战报*");
  return lines.join("\n");
}

// ============================================================================
// 5. exportReplayHtml(session, moduleData)
// ============================================================================

function renderHtmlBodyPartsSection(ctx) {
  if (ctx.bodyParts.length === 0) return "";

  const cards = ctx.bodyParts
    .map((bp) => {
      const debuffHtml =
        bp.debuffs.length > 0
          ? `<div class="bp-debuffs">${bp.debuffs.map((d) => `<span class="debuff-pill">⚠ ${escapeHtml(d)}</span>`).join("")}</div>`
          : `<div class="bp-ok">状态稳定 · 无减益</div>`;
      return `
        <div class="bp-card status-${escapeHtml(bp.status)}">
          <div class="bp-top">
            <span class="bp-name">${escapeHtml(bp.label)}</span>
            <span class="bp-badge status-${escapeHtml(bp.status)}">${escapeHtml(bp.statusLabel)}</span>
          </div>
          <div class="bp-hp-row">
            <span class="mono">${bp.hp} / ${bp.maxHp}</span>
            <span class="mono muted">${bp.pct}%</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${bp.pct}%;background:${escapeHtml(bp.statusColor)};"></div>
          </div>
          ${debuffHtml}
        </div>
      `;
    })
    .join("");

  const debuffBanner =
    ctx.activeDebuffs.length > 0
      ? `<div class="debuff-summary-banner">
          <strong>⚠ 生效伤势减益（${ctx.activeDebuffs.length} 项）：</strong>
          ${ctx.activeDebuffs
            .map(
              (d) =>
                `<span class="debuff-chip">【${escapeHtml(d.partLabel)}·${escapeHtml(d.statusLabel)}】${escapeHtml(d.debuff)}</span>`
            )
            .join("")}
        </div>`
      : "";

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>🫀 解剖部位伤势与减益状态</h2>
        <span class="panel-meta">六部位独立耐久系统</span>
      </div>
      <div class="bp-grid">${cards}</div>
      ${debuffBanner}
    </section>
  `;
}

function renderHtmlCharacterSection(ctx) {
  const resourcesHtml =
    ctx.resources.length > 0
      ? `<div class="res-list">${ctx.resources
          .map(
            (r) => `
            <div class="res-item">
              <div class="res-head">
                <span>${escapeHtml(r.label)}</span>
                <span class="mono">${r.value} / ${r.max}</span>
              </div>
              <div class="bar-track">
                <div class="bar-fill" style="width:${r.pct}%;background:${escapeHtml(r.color)};"></div>
              </div>
            </div>
          `
          )
          .join("")}</div>`
      : `<p class="muted">暂无动态资源记录</p>`;

  const attrsHtml =
    ctx.attributes.length > 0
      ? `<div class="attr-grid">${ctx.attributes
          .map(
            (a) => `
            <div class="attr-cell">
              <span class="attr-k">${escapeHtml(a.label)}</span>
              <span class="attr-v mono">${escapeHtml(a.value)}</span>
            </div>
          `
          )
          .join("")}</div>`
      : "";

  const traitsHtml =
    ctx.traits.length > 0
      ? `<div class="chip-row">${ctx.traits.map((t) => `<span class="trait-chip">✦ ${escapeHtml(t)}</span>`).join("")}</div>`
      : "";

  const invHtml =
    ctx.inventory.length > 0
      ? `<div class="chip-row">${ctx.inventory.map((i) => `<span class="item-chip">🎒 ${escapeHtml(i)}</span>`).join("")}</div>`
      : `<span class="muted">随身行囊为空</span>`;

  const skillsHtml =
    ctx.skills.length > 0
      ? `<div class="sub-block">
          <div class="sub-title">主要技能</div>
          <div class="chip-row">${[...ctx.skills]
            .sort((a, b) => Number(b[1]) - Number(a[1]))
            .slice(0, 14)
            .map(([k, v]) => `<span class="skill-chip">${escapeHtml(k)} <strong class="mono">${escapeHtml(v)}</strong></span>`)
            .join("")}</div>
        </div>`
      : "";

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>🧭 角色档案 · ${escapeHtml(ctx.playerName)}</h2>
        <span class="panel-meta">${escapeHtml(ctx.playerOccupation)}</span>
      </div>
      ${traitsHtml}
      <div class="two-col">
        <div>
          <div class="sub-title">世界动态资源</div>
          ${resourcesHtml}
        </div>
        <div>
          <div class="sub-title">核心属性</div>
          ${attrsHtml || `<p class="muted">暂无属性数据</p>`}
        </div>
      </div>
      ${skillsHtml}
      <div class="sub-block">
        <div class="sub-title">随身行囊</div>
        ${invHtml}
      </div>
    </section>
  `;
}

function renderHtmlCluesAndNpcsSection(ctx) {
  const cluesHtml =
    ctx.discoveredClues.length > 0
      ? `<div class="clue-grid">${ctx.discoveredClues
          .map(
            (c) => `
            <div class="clue-card">
              <div class="clue-title">🔎 ${escapeHtml(c.title)}${c.location ? `<span class="clue-loc">${escapeHtml(c.location)}</span>` : ""}</div>
              <div class="clue-desc">${escapeHtml(c.description)}</div>
            </div>
          `
          )
          .join("")}</div>`
      : `<p class="muted">本局尚未发现关键线索。</p>`;

  const npcsHtml =
    ctx.npcs.length > 0
      ? `<div class="npc-grid">${ctx.npcs
          .map((npc) => {
            const pct = Math.max(0, Math.min(100, Math.round(((npc.affection + 100) / 200) * 100)));
            const affStr = npc.affection > 0 ? `+${npc.affection}` : `${npc.affection}`;
            return `
              <div class="npc-card">
                <div class="npc-top">
                  <div>
                    <div class="npc-name">${escapeHtml(npc.name)} ${!npc.alive ? `<span class="badge-danger">阵亡</span>` : ""}</div>
                    <div class="npc-role">${escapeHtml(npc.role)}</div>
                  </div>
                  <span class="npc-loc">📍 ${escapeHtml(npc.location)}</span>
                </div>
                <div class="npc-aff">
                  <span>好感</span>
                  <div class="bar-track" style="flex:1;"><div class="bar-fill" style="width:${pct}%;background:${npc.affection < 0 ? "#f43f5e" : "#e879a8"};"></div></div>
                  <span class="mono">${escapeHtml(affStr)}</span>
                </div>
              </div>
            `;
          })
          .join("")}</div>`
      : `<p class="muted">暂无登场角色记录。</p>`;

  const factsHtml =
    ctx.longTermFacts.length > 0
      ? `<div class="sub-block">
          <div class="sub-title">🧠 长期记忆既定事实</div>
          <ul class="facts-list">${ctx.longTermFacts.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
        </div>`
      : "";

  return `
    <section class="panel">
      <div class="panel-head">
        <h2>🔎 线索板与人物关系</h2>
        <span class="panel-meta">线索 ${ctx.discoveredClues.length} / ${ctx.totalCluesCount} · 角色 ${ctx.npcs.length} 位</span>
      </div>
      <div class="sub-title">已发现线索</div>
      ${cluesHtml}
      <div class="sub-block">
        <div class="sub-title">登场角色快照</div>
        ${npcsHtml}
      </div>
      ${factsHtml}
    </section>
  `;
}

function renderHtmlWebLogCard(wl) {
  const snippetsHtml =
    wl.snippets.length > 0
      ? `<ul class="web-snippets">${wl.snippets
          .slice(0, 4)
          .map((s) => {
            const title = s.title ? `<strong>${escapeHtml(s.title)}</strong>：` : "";
            const link = s.url && /^https?:\/\//i.test(s.url)
              ? ` <a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">[来源]</a>`
              : "";
            return `<li>${title}${escapeHtml(s.snippet)}${link}</li>`;
          })
          .join("")}</ul>`
      : "";

  return `
    <div class="web-card" data-filter-group="rules">
      <div class="web-head">
        <span class="badge badge-web">🌐 联网考据与规则转译</span>
        <span class="web-query mono">${escapeHtml(wl.query || "实时检索")}</span>
      </div>
      ${wl.ruleConversion ? `<div class="web-conversion"><strong>规则转译：</strong>${escapeHtml(wl.ruleConversion)}</div>` : ""}
      ${snippetsHtml}
    </div>
  `;
}

function renderHtmlStoryEntry(entry, ctx) {
  const role = entry.role || "system";
  const timeStr = formatTimeShort(entry.timestamp);
  let badgeHtml = `<span class="badge badge-gold">📜 系统旁白</span>`;
  let filterGroup = "story";

  if (role === "director") {
    badgeHtml = `<span class="badge badge-director">🎬 剧情推进引擎 · Director</span>`;
    filterGroup = "story";
  } else if (role === "actor") {
    badgeHtml = `<span class="badge badge-actor">🎭 角色扮演引擎 · Actor</span>`;
    if (entry.speaker) {
      badgeHtml += `<span class="speaker-chip">${escapeHtml(entry.speaker)}</span>`;
    }
    filterGroup = "story";
  } else if (role === "archivist") {
    badgeHtml = `<span class="badge badge-archivist">⚙️ 规则与归档中枢 · Archivist</span>`;
    filterGroup = "rules";
  } else if (role === "player") {
    badgeHtml = `<span class="badge badge-player">🎲 玩家行动 · ${escapeHtml(ctx.playerName)}</span>`;
    filterGroup = "story";
  } else if (role === "web_search") {
    badgeHtml = `<span class="badge badge-web">🌐 联网考据 · Web Search</span>`;
    filterGroup = "rules";
  }

  let toolCallsHtml = "";
  if (Array.isArray(entry.toolCalls) && entry.toolCalls.length > 0) {
    const items = entry.toolCalls
      .map((tc) => {
        const isWeb = tc.tool === "web_search";
        const isDice = isDiceOrCheckTool(tc.tool);
        const icon = isWeb ? "🌐" : isDice ? "🎲" : "🔧";
        const pillCls = isWeb ? "tool-pill-web" : isDice ? "tool-pill-dice" : "tool-pill-std";
        const argsStr =
          typeof tc.args === "string" ? tc.args : JSON.stringify(tc.args ?? {}, null, 2);
        return `
          <details class="tool-item">
            <summary>
              <span class="tool-summary-left">
                <span>${icon}</span>
                <span class="tool-pill ${pillCls} mono">${escapeHtml(tc.tool || "tool")}</span>
                <span class="tool-res">${escapeHtml(tc.result || "")}</span>
              </span>
              <span class="muted" style="font-size:11px;flex-shrink:0;">参数 ▾</span>
            </summary>
            <div class="tool-body">
              <pre class="mono">${escapeHtml(argsStr)}</pre>
            </div>
          </details>
        `;
      })
      .join("");
    toolCallsHtml = `<div class="tool-list">${items}</div>`;
  }

  const contentHtml = escapeHtml(entry.content || "").replace(/\r?\n/g, "<br>");

  return `
    <article class="entry role-${escapeHtml(role)}" data-filter-group="${filterGroup}">
      <div class="entry-head">
        <div class="entry-badges">${badgeHtml}</div>
        ${timeStr ? `<span class="entry-time mono">${escapeHtml(timeStr)}</span>` : ""}
      </div>
      <div class="entry-body">${contentHtml}</div>
      ${toolCallsHtml}
    </article>
  `;
}

/**
 * Generates a completely self-contained, single-file dark-themed HTML replay page
 * matching TowerSim's obsidian/gold/rose/teal aesthetic.
 *
 * @param {object} session
 * @param {object} [moduleData]
 * @returns {string} Full HTML document string
 */
export function exportReplayHtml(session, moduleData) {
  const ctx = resolveReplayContext(session, moduleData);

  const chronicleHtml =
    ctx.turnGroups.length > 0
      ? ctx.turnGroups
          .map((group) => {
            const label = group.turn === 0 ? "序章 · 冒险启程" : `第 ${group.turn} 回合`;
            const entriesHtml = group.entries.map((e) => renderHtmlStoryEntry(e, ctx)).join("\n");
            const webHtml = group.webLogs.map((wl) => renderHtmlWebLogCard(wl)).join("\n");
            return `
              <div class="turn-block" id="turn-${group.turn}">
                <div class="turn-divider">
                  <span class="turn-pill">${escapeHtml(label)}</span>
                </div>
                ${entriesHtml}
                ${webHtml}
              </div>
            `;
          })
          .join("\n")
      : `<div class="panel"><p class="muted">本局尚无冒险日志记录。</p></div>`;

  const globalWebHtml =
    ctx.webSearchLogs.length > 0
      ? `<section class="panel">
          <div class="panel-head">
            <h2>🌐 本局联网考据与规则转译汇总</h2>
            <span class="panel-meta">共 ${ctx.webSearchLogs.length} 条记录</span>
          </div>
          <div class="web-stack">${ctx.webSearchLogs.map((wl) => renderHtmlWebLogCard(wl)).join("")}</div>
        </section>`
      : "";

  const docTitle = `塔模拟战报 · ${ctx.title}`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    :root {
      --bg-void: #090b12;
      --bg-base: #0f111a;
      --bg-surface: #141724;
      --bg-card: #181c2b;
      --bg-elevated: #1e2336;
      --border-subtle: rgba(214, 181, 118, 0.16);
      --border-gold: rgba(214, 181, 118, 0.42);
      --text-primary: #eceef5;
      --text-secondary: #a8b1ca;
      --text-muted: #737d9a;
      --text-gold: #f0cfa0;
      --director: #f5b963;
      --director-soft: rgba(245, 185, 99, 0.11);
      --director-border: rgba(245, 185, 99, 0.36);
      --actor: #e879a8;
      --actor-soft: rgba(232, 121, 168, 0.11);
      --actor-border: rgba(232, 121, 168, 0.36);
      --archivist: #38d9c0;
      --archivist-soft: rgba(56, 217, 192, 0.10);
      --archivist-border: rgba(56, 217, 192, 0.36);
      --player: #6c8cff;
      --player-soft: rgba(108, 140, 255, 0.12);
      --player-border: rgba(108, 140, 255, 0.40);
      --web-cyan: #38bdf8;
      --web-soft: rgba(56, 189, 248, 0.11);
      --web-border: rgba(99, 160, 248, 0.40);
      --healthy: #38d9c0;
      --bruised: #f5b963;
      --injured: #fb923c;
      --crippled: #f43f5e;
      --font-sans: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Segoe UI", system-ui, -apple-system, sans-serif;
      --font-serif: "Songti SC", "Noto Serif SC", "STSong", Georgia, serif;
      --font-mono: "Cascadia Code", "JetBrains Mono", Consolas, "Courier New", monospace;
    }

    *, *::before, *::after { box-sizing: border-box; }

    html, body {
      margin: 0;
      padding: 0;
      background-color: var(--bg-base);
      color: var(--text-primary);
      font-family: var(--font-sans);
      font-size: 14.5px;
      line-height: 1.7;
      -webkit-font-smoothing: antialiased;
    }

    body {
      background-image:
        radial-gradient(ellipse 65% 38% at 14% -4%, rgba(245, 185, 99, 0.09), transparent 60%),
        radial-gradient(ellipse 55% 38% at 88% 0%, rgba(56, 189, 248, 0.08), transparent 55%),
        radial-gradient(ellipse 45% 35% at 50% 100%, rgba(232, 121, 168, 0.06), transparent 60%);
      background-attachment: fixed;
    }

    a { color: var(--web-cyan); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .mono { font-family: var(--font-mono); }
    .muted { color: var(--text-muted); }

    .container {
      max-width: 980px;
      margin: 0 auto;
      padding: 28px 20px 64px;
    }

    /* Hero Banner */
    .hero {
      position: relative;
      padding: 28px 28px 24px;
      border-radius: 16px;
      background: linear-gradient(145deg, rgba(24, 28, 43, 0.96), rgba(15, 17, 26, 0.96));
      border: 1px solid var(--border-gold);
      box-shadow: 0 12px 38px rgba(0, 0, 0, 0.45);
      margin-bottom: 22px;
      overflow: hidden;
    }

    .hero::before {
      content: "";
      position: absolute;
      inset: 0 0 auto 0;
      height: 3px;
      background: linear-gradient(90deg, var(--director), var(--actor), var(--archivist), var(--web-cyan));
    }

    .brand-kicker {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 11.5px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--text-gold);
      background: rgba(245, 185, 99, 0.1);
      border: 1px solid rgba(245, 185, 99, 0.3);
      border-radius: 999px;
      padding: 3px 12px;
      margin-bottom: 12px;
    }

    .hero h1 {
      margin: 0 0 8px;
      font-family: var(--font-serif);
      font-size: 28px;
      font-weight: 700;
      letter-spacing: 0.03em;
      color: var(--text-gold);
      line-height: 1.3;
    }

    .branch-banner {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin: 2px 0 10px;
      padding: 4px 11px;
      border-radius: 999px;
      font-size: 12px;
      color: #d8b4fe;
      background: rgba(183, 139, 250, 0.14);
      border: 1px solid rgba(183, 139, 250, 0.36);
    }

    .hero-summary {
      margin: 0 0 18px;
      color: var(--text-secondary);
      font-size: 14px;
    }

    .stat-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 10px;
    }

    .stat-tile {
      background: rgba(10, 12, 20, 0.6);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      padding: 10px 12px;
    }

    .stat-label {
      font-size: 11px;
      color: var(--text-muted);
      letter-spacing: 0.04em;
    }

    .stat-value {
      font-size: 13.5px;
      font-weight: 600;
      color: var(--text-primary);
      margin-top: 2px;
      word-break: break-word;
    }

    /* Panels */
    .panel {
      background: rgba(20, 23, 36, 0.92);
      border: 1px solid var(--border-subtle);
      border-radius: 14px;
      padding: 20px 22px;
      margin-bottom: 18px;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);
    }

    .panel-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      border-bottom: 1px solid var(--border-subtle);
      padding-bottom: 10px;
      margin-bottom: 16px;
    }

    .panel-head h2 {
      margin: 0;
      font-size: 16.5px;
      color: var(--text-gold);
      font-weight: 700;
    }

    .panel-meta {
      font-size: 12px;
      color: var(--text-muted);
    }

    .sub-block { margin-top: 16px; }
    .sub-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
      letter-spacing: 0.05em;
      text-transform: uppercase;
      margin-bottom: 8px;
    }

    .two-col {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 18px;
      margin-top: 10px;
    }

    /* Progress Bars */
    .bar-track {
      width: 100%;
      height: 7px;
      background: rgba(255, 255, 255, 0.07);
      border-radius: 999px;
      overflow: hidden;
    }

    .bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.2s ease;
    }

    /* 6-Part Body Status Grid */
    .bp-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }

    .bp-card {
      background: var(--bg-card);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      padding: 12px 14px;
    }

    .bp-card.status-healthy { border-color: rgba(56, 217, 192, 0.28); }
    .bp-card.status-bruised { border-color: rgba(245, 185, 99, 0.42); }
    .bp-card.status-injured { border-color: rgba(251, 146, 60, 0.50); }
    .bp-card.status-crippled { border-color: rgba(244, 63, 94, 0.62); background: rgba(244, 63, 94, 0.08); }

    .bp-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
    }

    .bp-name { font-weight: 700; font-size: 14px; }

    .bp-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 1px 8px;
      border-radius: 999px;
    }
    .bp-badge.status-healthy { background: rgba(56, 217, 192, 0.14); color: var(--healthy); }
    .bp-badge.status-bruised { background: rgba(245, 185, 99, 0.16); color: var(--bruised); }
    .bp-badge.status-injured { background: rgba(251, 146, 60, 0.18); color: var(--injured); }
    .bp-badge.status-crippled { background: rgba(244, 63, 94, 0.22); color: var(--crippled); }

    .bp-hp-row {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      margin-bottom: 5px;
      color: var(--text-secondary);
    }

    .bp-ok {
      margin-top: 8px;
      font-size: 11.5px;
      color: var(--text-muted);
    }

    .bp-debuffs {
      margin-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .debuff-pill {
      font-size: 11.5px;
      color: #fda4af;
      background: rgba(244, 63, 94, 0.13);
      border: 1px solid rgba(244, 63, 94, 0.3);
      border-radius: 6px;
      padding: 3px 7px;
      line-height: 1.4;
    }

    .debuff-summary-banner {
      margin-top: 14px;
      padding: 10px 14px;
      border-radius: 10px;
      background: rgba(244, 63, 94, 0.09);
      border: 1px solid rgba(244, 63, 94, 0.32);
      font-size: 12.5px;
      color: #fecdd3;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }

    .debuff-chip {
      background: rgba(15, 17, 26, 0.65);
      border: 1px solid rgba(244, 63, 94, 0.32);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 12px;
    }

    /* Resources, Attributes & Chips */
    .res-list { display: flex; flex-direction: column; gap: 10px; }
    .res-head { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }

    .attr-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
      gap: 8px;
    }

    .attr-cell {
      background: var(--bg-card);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 7px 10px;
      display: flex;
      flex-direction: column;
      align-items: center;
    }

    .attr-k { font-size: 11px; color: var(--text-muted); }
    .attr-v { font-size: 16px; font-weight: 700; color: var(--text-gold); }

    .chip-row { display: flex; flex-wrap: wrap; gap: 7px; }
    .trait-chip {
      font-size: 12px;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(245, 185, 99, 0.12);
      border: 1px solid rgba(245, 185, 99, 0.34);
      color: var(--text-gold);
    }
    .item-chip {
      font-size: 12px;
      padding: 3px 10px;
      border-radius: 8px;
      background: var(--bg-elevated);
      border: 1px solid var(--border-subtle);
      color: var(--text-primary);
    }
    .skill-chip {
      font-size: 12px;
      padding: 3px 9px;
      border-radius: 8px;
      background: rgba(56, 217, 192, 0.08);
      border: 1px solid rgba(56, 217, 192, 0.25);
      color: var(--text-secondary);
    }

    /* Clues & NPCs */
    .clue-grid, .npc-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
      gap: 10px;
    }

    .clue-card, .npc-card {
      background: var(--bg-card);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      padding: 11px 13px;
    }

    .clue-title {
      font-weight: 700;
      color: var(--text-gold);
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .clue-loc {
      font-size: 11px;
      font-weight: 500;
      color: var(--text-muted);
      background: rgba(255, 255, 255, 0.05);
      padding: 1px 7px;
      border-radius: 999px;
    }

    .clue-desc { font-size: 13px; color: var(--text-secondary); }

    .npc-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 8px; }
    .npc-name { font-weight: 700; font-size: 14px; color: var(--text-primary); }
    .npc-role { font-size: 12px; color: var(--text-muted); }
    .npc-loc { font-size: 11.5px; color: var(--text-secondary); white-space: nowrap; }
    .npc-aff { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-secondary); }
    .badge-danger {
      font-size: 11px;
      background: rgba(244, 63, 94, 0.22);
      color: #fda4af;
      padding: 1px 6px;
      border-radius: 4px;
      margin-left: 4px;
    }

    .facts-list {
      margin: 0;
      padding-left: 20px;
      color: var(--text-secondary);
      font-size: 13.5px;
    }
    .facts-list li { margin-bottom: 4px; }

    /* Chronicle Toolbar */
    .chronicle-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      margin: 26px 0 14px;
    }

    .chronicle-header h2 {
      margin: 0;
      font-size: 19px;
      font-family: var(--font-serif);
      color: var(--text-gold);
    }

    .filter-bar {
      display: inline-flex;
      gap: 6px;
      background: var(--bg-surface);
      padding: 4px;
      border-radius: 999px;
      border: 1px solid var(--border-subtle);
    }

    .filter-btn {
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary);
      font-family: inherit;
      font-size: 12px;
      padding: 5px 12px;
      border-radius: 999px;
      cursor: pointer;
      transition: all 0.16s ease;
    }

    .filter-btn:hover { color: var(--text-primary); }
    .filter-btn.active {
      background: rgba(245, 185, 99, 0.16);
      border-color: var(--director-border);
      color: var(--text-gold);
      font-weight: 600;
    }

    /* Turn Blocks & Story Entries */
    .turn-block { margin-bottom: 24px; }

    .turn-divider {
      display: flex;
      align-items: center;
      gap: 12px;
      margin: 18px 0 12px;
    }

    .turn-divider::before, .turn-divider::after {
      content: "";
      flex: 1;
      height: 1px;
      background: linear-gradient(90deg, transparent, var(--border-gold), transparent);
    }

    .turn-pill {
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.08em;
      color: var(--text-gold);
      background: var(--bg-card);
      border: 1px solid var(--border-gold);
      padding: 3px 14px;
      border-radius: 999px;
    }

    .entry {
      border-radius: 12px;
      padding: 14px 16px;
      margin-bottom: 11px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-card);
      transition: opacity 0.18s ease;
    }

    .entry.hidden, .web-card.hidden { display: none; }

    .entry.role-director {
      background: linear-gradient(180deg, rgba(245, 185, 99, 0.08), rgba(24, 28, 43, 0.94));
      border-color: var(--director-border);
      border-left: 3.5px solid var(--director);
    }

    .entry.role-actor {
      background: linear-gradient(180deg, rgba(232, 121, 168, 0.08), rgba(24, 28, 43, 0.94));
      border-color: var(--actor-border);
      border-left: 3.5px solid var(--actor);
    }

    .entry.role-archivist {
      background: linear-gradient(180deg, rgba(56, 217, 192, 0.07), rgba(18, 22, 34, 0.94));
      border-color: var(--archivist-border);
      border-left: 3.5px solid var(--archivist);
      font-size: 13.5px;
    }

    .entry.role-player {
      background: linear-gradient(180deg, rgba(108, 140, 255, 0.11), rgba(22, 26, 42, 0.95));
      border-color: var(--player-border);
      border-left: 3.5px solid var(--player);
    }

    .entry.role-web_search {
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.09), rgba(18, 22, 34, 0.95));
      border-color: var(--web-border);
      border-left: 3.5px solid var(--web-cyan);
    }

    .entry-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
      flex-wrap: wrap;
    }

    .entry-badges { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .entry-time { font-size: 11.5px; color: var(--text-muted); }

    .badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: 11.5px;
      font-weight: 700;
      padding: 2px 9px;
      border-radius: 999px;
      border: 1px solid transparent;
    }

    .badge-director { background: var(--director-soft); color: var(--director); border-color: var(--director-border); }
    .badge-actor { background: var(--actor-soft); color: var(--actor); border-color: var(--actor-border); }
    .badge-archivist { background: var(--archivist-soft); color: var(--archivist); border-color: var(--archivist-border); }
    .badge-player { background: var(--player-soft); color: #9db4ff; border-color: var(--player-border); }
    .badge-web { background: var(--web-soft); color: var(--web-cyan); border-color: var(--web-border); }
    .badge-gold { background: rgba(245, 185, 99, 0.12); color: var(--text-gold); border-color: var(--border-gold); }

    .speaker-chip {
      font-size: 12px;
      font-weight: 700;
      color: #fbcfe8;
      background: rgba(232, 121, 168, 0.22);
      padding: 2px 9px;
      border-radius: 6px;
    }

    .entry-body {
      color: var(--text-primary);
      word-break: break-word;
    }

    .entry.role-director .entry-body {
      font-family: var(--font-serif);
      font-size: 15.2px;
      line-height: 1.82;
    }

    /* Tool Calls & Dice */
    .tool-list {
      margin-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .tool-item {
      background: rgba(10, 12, 20, 0.65);
      border: 1px solid rgba(56, 217, 192, 0.22);
      border-radius: 8px;
      padding: 6px 10px;
    }

    .tool-item summary {
      cursor: pointer;
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
    }

    .tool-item summary::-webkit-details-marker { display: none; }

    .tool-summary-left {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }

    .tool-pill {
      font-size: 11px;
      padding: 1px 7px;
      border-radius: 5px;
      font-weight: 600;
    }
    .tool-pill-std { background: rgba(56, 217, 192, 0.15); color: var(--archivist); }
    .tool-pill-dice { background: rgba(245, 185, 99, 0.18); color: var(--director); }
    .tool-pill-web { background: rgba(56, 189, 248, 0.18); color: var(--web-cyan); }

    .tool-res { color: var(--text-primary); }

    .tool-body {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed rgba(255, 255, 255, 0.1);
    }

    .tool-body pre {
      margin: 0;
      font-size: 11.5px;
      color: var(--text-secondary);
      white-space: pre-wrap;
      word-break: break-all;
    }

    /* Web Search Cards */
    .web-stack { display: flex; flex-direction: column; gap: 10px; }

    .web-card {
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.08), rgba(16, 20, 32, 0.94));
      border: 1px solid var(--web-border);
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 10px;
    }

    .web-head {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 6px;
    }

    .web-query {
      font-size: 12.5px;
      color: #bae6fd;
      background: rgba(56, 189, 248, 0.14);
      padding: 2px 8px;
      border-radius: 6px;
    }

    .web-conversion {
      font-size: 13px;
      color: var(--text-primary);
      margin-bottom: 6px;
    }

    .web-snippets {
      margin: 0;
      padding-left: 18px;
      font-size: 12.5px;
      color: var(--text-secondary);
    }
    .web-snippets li { margin-bottom: 3px; }

    /* Footer */
    .replay-footer {
      text-align: center;
      margin-top: 40px;
      padding-top: 18px;
      border-top: 1px solid var(--border-subtle);
      font-size: 12px;
      color: var(--text-muted);
    }

    @media (max-width: 640px) {
      .container { padding: 16px 12px 48px; }
      .hero { padding: 20px 16px; }
      .hero h1 { font-size: 22px; }
      .panel { padding: 16px; }
    }

    @media print {
      body { background: #0f111a !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .filter-bar { display: none !important; }
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="hero">
      <div class="brand-kicker">🏰 塔模拟 · TowerSim Studio 战报实录</div>
      <h1>${escapeHtml(ctx.title)}</h1>
      ${ctx.branchLabel ? `<div class="branch-banner">🌿 时间线分支：${escapeHtml(ctx.branchLabel)}</div>` : ""}
      ${ctx.summary ? `<p class="hero-summary">${escapeHtml(ctx.summary)}</p>` : ""}
      <div class="stat-strip">
        <div class="stat-tile">
          <div class="stat-label">玩法与规则</div>
          <div class="stat-value">${escapeHtml(ctx.playModeLabel)} · ${escapeHtml(ctx.ruleName)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">最终章节 / 地点</div>
          <div class="stat-value">${escapeHtml(ctx.currentChapterTitle)} · ${escapeHtml(ctx.currentLocation)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">游戏内时间</div>
          <div class="stat-value">${escapeHtml(ctx.inGameTime)}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">总回合 / 导出时间</div>
          <div class="stat-value">第 ${ctx.turnCount} 回合 · ${escapeHtml(ctx.exportedAt)}</div>
        </div>
      </div>
    </header>

    ${renderHtmlBodyPartsSection(ctx)}
    ${renderHtmlCharacterSection(ctx)}
    ${renderHtmlCluesAndNpcsSection(ctx)}
    ${globalWebHtml}

    <div class="chronicle-header">
      <h2>📜 完整冒险实录（三引擎推演全记录）</h2>
      <div class="filter-bar" role="group" aria-label="日志筛选">
        <button type="button" class="filter-btn active" data-mode="all">全部记录</button>
        <button type="button" class="filter-btn" data-mode="story">纯剧情与对话</button>
        <button type="button" class="filter-btn" data-mode="rules">仅看规则与掷骰</button>
      </div>
    </div>

    <section class="chronicle" id="chronicle-root">
      ${chronicleHtml}
    </section>

    <footer class="replay-footer">
      由 <strong>塔模拟 · TowerSim Studio</strong> 单文件离线战报引擎生成 · 可直接离线双击阅读或分享给好友
    </footer>
  </main>

  <script>
    (function () {
      var btns = document.querySelectorAll(".filter-btn");
      var entries = document.querySelectorAll("#chronicle-root [data-filter-group]");
      btns.forEach(function (btn) {
        btn.addEventListener("click", function () {
          var mode = btn.getAttribute("data-mode") || "all";
          btns.forEach(function (b) { b.classList.toggle("active", b === btn); });
          entries.forEach(function (el) {
            var grp = el.getAttribute("data-filter-group") || "story";
            var show = mode === "all" || mode === grp;
            el.classList.toggle("hidden", !show);
          });
        });
      });
    })();
  </script>
</body>
</html>`;
}

// ============================================================================
// 6. triggerFileDownload(filename, content, mimeType)
// ============================================================================

/**
 * Clean browser Blob download helper.
 *
 * @param {string} filename
 * @param {string|BlobPart} content
 * @param {string} [mimeType="text/plain;charset=utf-8"]
 * @returns {{ ok: boolean, filename: string, size?: number, error?: string }}
 */
export function triggerFileDownload(filename, content, mimeType = "text/plain;charset=utf-8") {
  const safeName = sanitizeFilename(filename);

  if (typeof document === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return {
      ok: false,
      filename: safeName,
      error: "当前运行环境不支持浏览器文件下载。"
    };
  }

  try {
    const payload = content === null || content === undefined ? "" : content;
    const blob = new Blob([payload], { type: mimeType || "text/plain;charset=utf-8" });
    const objectUrl = URL.createObjectURL(blob);

    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = safeName;
    anchor.style.display = "none";

    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore cleanup errors
      }
    }, 1500);

    return {
      ok: true,
      filename: safeName,
      size: blob.size
    };
  } catch (err) {
    return {
      ok: false,
      filename: safeName,
      error: err?.message || "触发文件下载失败"
    };
  }
}
