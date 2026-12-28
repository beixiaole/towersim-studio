import {
  loadState,
  getModules,
  getModuleById,
  upsertModule,
  getSessions,
  getSessionById,
  saveSession,
  getActiveSessionId,
  setActiveSessionId,
  getBindings,
  getProfiles,
  importTowerSimPackage,
  normalizeModuleV2,
  stripAngleBrackets
} from "./core/storage.js";
import { createSessionFromModule } from "./core/trpgEngine.js";
import * as sampleData from "./data/sampleModule.js";
import { initTowerHubView, renderTowerHubView } from "./ui/towerHubView.js";
import { initCharactersView, renderCharactersView } from "./ui/charactersView.js";
import { initPlayView, renderPlayView, setPlaySubTab } from "./ui/playView.js";
import { initLaunchWizard, openLaunchWizard } from "./ui/launchWizard.js";
import { initForgeView, renderForgeView } from "./ui/forgeView.js";
import { initModulesView, renderModulesView } from "./ui/modulesView.js";
import { initSettingsView, renderSettingsView } from "./ui/settingsView.js";

const LEVEL1_TABS = ["tower", "characters", "forge", "modules", "settings"];
const ALL_VIEWS = ["tower", "characters", "sim", "forge", "modules", "settings"];
const VALID_SIM_SUBTABS = ["live", "codex", "console"];

let currentView = "tower";
let dragDepth = 0;
let pendingCharacterBuilder = null;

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

function updateEngineStatusPill() {
  const pill = document.getElementById("engine-status-pill");
  if (!pill) return;

  const bindings = getBindings() || {};
  const profiles = getProfiles() || [];
  const profileIds = new Set(profiles.map((p) => p.id));

  const coreKeys = ["director", "actor", "archivist", "longTermArchivist"];
  const activeCount = coreKeys.filter((k) => bindings[k] && profileIds.has(bindings[k])).length;

  pill.classList.remove("mode-live", "mode-hybrid", "mode-mock");
  const textEl = pill.querySelector(".status-text");

  if (activeCount === coreKeys.length) {
    pill.classList.add("mode-live");
    if (textEl) textEl.textContent = "引擎 4/4";
    pill.title = "塔模拟四引擎（总监/演绎/每轮总结/长期记忆）均已接入自定义 LLM API，点击调整配置";
  } else if (activeCount > 0) {
    pill.classList.add("mode-hybrid");
    if (textEl) textEl.textContent = `引擎 ${activeCount}/4`;
    pill.title = `已绑定 ${activeCount}/4 个局内核心引擎，其余将自动回退或使用 Demo 演示模式，点击配置`;
  } else {
    pill.classList.add("mode-mock");
    if (textEl) textEl.textContent = "Demo 演示";
    pill.title = "当前运行于塔模拟内置 Demo 演示模式，点击前往绑定自定义 LLM API";
  }
}

function showToast(message, type = "info") {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const icons = {
    success: "✅",
    warn: "⚠️",
    error: "❌",
    info: "🗼",
    codex: "📖"
  };
  const safeType = icons[type] ? type : "info";

  const toast = document.createElement("div");
  toast.className = `toast toast-${safeType}`;
  toast.innerHTML = `<span style="flex-shrink:0;">${icons[safeType]}</span><span></span>`;
  toast.querySelector("span:last-child").textContent = String(message ?? "");

  const dismiss = () => {
    if (toast.dataset.dismissed) return;
    toast.dataset.dismissed = "1";
    toast.classList.add("toast-out");
    setTimeout(() => toast.remove(), 220);
  };

  toast.addEventListener("click", dismiss);
  container.appendChild(toast);

  while (container.children.length > 5) {
    container.firstElementChild?.remove();
  }

  setTimeout(dismiss, safeType === "codex" ? 4800 : 3800);
}

function showImportSuccessPrompt(mod, warning) {
  document.getElementById("towersim-import-modal")?.remove();

  const playModeLabel =
    (mod.playMode || mod.ruleConfig?.playMode) === "classic_trpg"
      ? "🎲 经典规则"
      : "🗼 塔模拟";
  const ruleName = mod.ruleConfig?.ruleName || mod.ruleSystem || "塔模拟规则";

  const backdrop = document.createElement("div");
  backdrop.id = "towersim-import-modal";
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal-dialog" style="max-width:480px;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;">
        <h3 style="margin:0;color:var(--text-gold);font-size:16px;">📦 已导入塔模拟模组包</h3>
        <button type="button" class="btn btn-ghost btn-xs" data-modal-close="1">✕</button>
      </div>

      <div style="padding:12px;border-radius:10px;background:rgba(16,19,31,0.8);border:1px solid var(--border-default);margin-bottom:14px;">
        <div style="font-size:15px;font-weight:700;color:var(--text-primary);margin-bottom:6px;">
          ${escapeHtml(cleanTitle(mod.title || "未命名模组"))}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <span class="badge ${(mod.playMode || mod.ruleConfig?.playMode) === "classic_trpg" ? "badge-mode-classic" : "badge-mode-tower"}">${playModeLabel}</span>
          <span class="badge badge-web">⚖️ ${escapeHtml(ruleName)}</span>
          <span class="badge">${Array.isArray(mod.chapters) ? mod.chapters.length : 0} 章节</span>
          <span class="badge">${Array.isArray(mod.npcs) ? mod.npcs.length : 0} NPC</span>
        </div>
        <div class="muted-text" style="line-height:1.55;">
          ${escapeHtml((mod.summary || "该模组已成功保存至本地模组库。").slice(0, 140))}
        </div>
      </div>

      ${
        warning
          ? `<div style="margin-bottom:12px;padding:8px 10px;border-radius:6px;background:rgba(245,185,99,0.12);border:1px solid rgba(245,185,99,0.38);color:#fde68a;font-size:12px;">⚠️ ${escapeHtml(warning)}</div>`
          : ""
      }

      <div style="display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn btn-secondary" data-modal-modules="1">📦 查看模组库</button>
        <button type="button" class="btn btn-primary" data-modal-play="1">🗼 进行模拟</button>
      </div>
    </div>
  `;

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector("[data-modal-close]")?.addEventListener("click", close);
  backdrop.querySelector("[data-modal-modules]")?.addEventListener("click", () => {
    close();
    switchTab("modules");
    appBus.refreshAll();
  });
  backdrop.querySelector("[data-modal-play]")?.addEventListener("click", () => {
    close();
    appBus.openLaunchWizard(mod.id);
  });

  document.body.appendChild(backdrop);
}

async function handleTowerSimFileImport(file) {
  if (!file) return;
  const lowerName = String(file.name || "").toLowerCase();
  if (!lowerName.endsWith(".towersim") && !lowerName.endsWith(".json")) {
    showToast("请拖入 .towersim 便携模组包或 .json 模组文件", "warn");
    return;
  }

  try {
    const rawText = await file.text();
    const res = importTowerSimPackage(rawText);
    if (!res || !res.ok || !res.module) {
      showToast(`导入失败：${res?.error || "文件格式无法识别"}`, "error");
      return;
    }

    const saved = upsertModule(res.module);
    showToast(`已成功导入《${cleanTitle(saved.title)}》至塔模拟模组库`, "success");
    appBus.refreshAll();
    showImportSuccessPrompt(saved, res.warning);
  } catch (err) {
    console.error("[TowerSim] Import failed:", err);
    showToast(`读取模组文件失败：${err?.message || "未知错误"}`, "error");
  }
}

function setupGlobalDragAndDrop() {
  const overlay = document.getElementById("towersim-drop-overlay");
  const setOverlayActive = (active) => {
    if (!overlay) return;
    overlay.classList.toggle("active", active);
    overlay.setAttribute("aria-hidden", String(!active));
  };

  const hasFiles = (e) => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes("Files");
  };

  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    setOverlayActive(true);
  });

  window.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  });

  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setOverlayActive(false);
    }
  });

  window.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    setOverlayActive(false);

    const files = Array.from(e.dataTransfer?.files || []);
    const targetFile =
      files.find((f) => /\.(towersim|json)$/i.test(f.name || "")) || files[0];
    if (targetFile) {
      await handleTowerSimFileImport(targetFile);
    }
  });

  const quickBtn = document.getElementById("quick-import-towersim-btn");
  const fileInput = document.getElementById("global-towersim-file-input");
  if (quickBtn && fileInput) {
    quickBtn.addEventListener("click", () => {
      fileInput.value = "";
      fileInput.click();
    });
    fileInput.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (file) {
        await handleTowerSimFileImport(file);
      }
    });
  }
}

function migrateLegacySessionIfNeeded(session, mod) {
  if (!session || !mod) return session;
  let dirty = false;

  if (!session.player || typeof session.player !== "object") {
    const fresh = createSessionFromModule(mod, { visionMode: "fog", simNumber: session.simNumber || 1 });
    session.player = fresh.player;
    dirty = true;
  } else {
    if (!session.player.bodyParts || typeof session.player.bodyParts !== "object") {
      const fresh = createSessionFromModule(mod, { visionMode: "fog", simNumber: session.simNumber || 1 });
      session.player.bodyParts = fresh.player.bodyParts;
      dirty = true;
    }
    if (!session.player.resources || typeof session.player.resources !== "object") {
      const fresh = createSessionFromModule(mod, { visionMode: "fog", simNumber: session.simNumber || 1 });
      session.player.resources = fresh.player.resources;
      dirty = true;
    }
    if (!Array.isArray(session.player.traits)) {
      session.player.traits = Array.isArray(mod.playerTemplate?.traits)
        ? [...mod.playerTemplate.traits]
        : [];
      dirty = true;
    }
  }

  if (!session.memory || typeof session.memory !== "object") {
    session.memory = {
      shortTermSummary: "",
      turnSummaries: [],
      longTermChronicle: "",
      longTermFacts: [],
      lastLongTermSummaryTurn: 0,
      recentToolLogs: [],
      webSearchLogs: []
    };
    dirty = true;
  } else {
    if (!Array.isArray(session.memory.webSearchLogs)) {
      session.memory.webSearchLogs = [];
      dirty = true;
    }
    if (!Array.isArray(session.memory.turnSummaries)) {
      session.memory.turnSummaries = [];
      dirty = true;
    }
    if (typeof session.memory.longTermChronicle !== "string") {
      session.memory.longTermChronicle = "";
      dirty = true;
    }
    if (!Number.isFinite(Number(session.memory.lastLongTermSummaryTurn))) {
      session.memory.lastLongTermSummaryTurn = 0;
      dirty = true;
    }
  }
  if (!Array.isArray(session.currentOptions)) {
    session.currentOptions = [];
    dirty = true;
  }

  if (!session.visionMode) {
    session.visionMode = "fog";
    dirty = true;
  }
  if (!Number.isFinite(Number(session.simNumber)) || Number(session.simNumber) < 1) {
    session.simNumber = 1;
    dirty = true;
  }
  if (!Number.isFinite(Number(session.ruleStrictness))) {
    session.ruleStrictness = 55;
    dirty = true;
  }
  if (!Number.isFinite(Number(session.canonDeviation))) {
    session.canonDeviation = 50;
    dirty = true;
  }

  if (dirty) {
    saveSession(session);
  }
  return session;
}

function resolveValidSession(preferredSessionId = null) {
  if (preferredSessionId) {
    const direct = getSessionById(preferredSessionId);
    if (direct && getModuleById(direct.moduleId)) {
      return direct;
    }
    return null;
  }

  const activeId = getActiveSessionId();
  if (activeId) {
    const active = getSessionById(activeId);
    if (active && getModuleById(active.moduleId)) {
      return active;
    }
  }

  const all = getSessions() || [];
  return all.find((s) => s && getModuleById(s.moduleId)) || null;
}

function setVisibleView(viewId) {
  ALL_VIEWS.forEach((id) => {
    const el = document.getElementById(`view-${id}`);
    if (!el) return;
    const isActive = id === viewId;
    el.classList.toggle("active", isActive);
    el.hidden = !isActive;
  });
}

function renderActiveLevel1View(tabId) {
  try {
    if (tabId === "tower") renderTowerHubView();
    else if (tabId === "characters") renderCharactersView();
    else if (tabId === "forge") renderForgeView();
    else if (tabId === "modules") renderModulesView();
    else if (tabId === "settings") renderSettingsView();
  } catch (err) {
    console.error(`[TowerSim] Render failed for tab "${tabId}":`, err);
  }
}

/**
 * Level-2 Route: Enter a specific simulation inside `#view-sim`
 */
function enterSimulation(sessionId, subTab = "live") {
  const targetSession = sessionId
    ? resolveValidSession(sessionId)
    : resolveValidSession(null);

  if (!targetSession) {
    if (sessionId) {
      showToast("未找到指定的模拟存档或对应模组已移除", "warn");
    }
    switchTab("tower");
    return false;
  }

  const mod = getModuleById(targetSession.moduleId);
  if (!mod) {
    showToast("该模拟对应的模组已不存在", "error");
    switchTab("tower");
    return false;
  }

  migrateLegacySessionIfNeeded(targetSession, mod);
  setActiveSessionId(targetSession.id);
  currentView = "sim";

  // Keep 「🗼 塔」 subtly highlighted as the parent hub while inside Level-2 simulation
  document.querySelectorAll(".nav-tab[data-tab]").forEach((btn) => {
    const isTower = btn.dataset.tab === "tower";
    btn.classList.remove("active");
    btn.classList.toggle("in-sim", isTower);
    btn.setAttribute("aria-selected", "false");
  });

  setVisibleView("sim");

  const safeSubTab = VALID_SIM_SUBTABS.includes(subTab) ? subTab : "live";
  try {
    if (typeof setPlaySubTab === "function") {
      setPlaySubTab(safeSubTab);
    }
  } catch (err) {
    console.error("[TowerSim] setPlaySubTab failed:", err);
  }

  updateEngineStatusPill();

  try {
    renderPlayView();
  } catch (err) {
    console.error("[TowerSim] renderPlayView failed:", err);
  }

  return true;
}

/**
 * Level-1 Route: Switch between primary tabs ("tower" | "characters" | "forge" | "modules" | "settings")
 * Includes clean fallback compatibility for legacy "play" / "codex" calls.
 */
function switchTab(tabId) {
  if (tabId === "play" || tabId === "sim") {
    const sess = resolveValidSession(null);
    if (sess) {
      enterSimulation(sess.id, "live");
    } else {
      switchTab("tower");
    }
    return;
  }

  if (tabId === "codex") {
    const sess = resolveValidSession(null);
    if (sess) {
      enterSimulation(sess.id, "codex");
    } else {
      showToast("当前暂无进行中的模拟，请先在「塔」中新建或选择一条模拟存档", "info");
      switchTab("tower");
    }
    return;
  }

  if (!LEVEL1_TABS.includes(tabId)) return;

  currentView = tabId;

  document.querySelectorAll(".nav-tab[data-tab]").forEach((btn) => {
    const isActive = btn.dataset.tab === tabId;
    btn.classList.toggle("active", isActive);
    btn.classList.remove("in-sim");
    btn.setAttribute("aria-selected", String(isActive));
  });

  setVisibleView(tabId);
  updateEngineStatusPill();
  renderActiveLevel1View(tabId);
}

function ensureInitialData() {
  loadState();

  // Guarantee built-in sample modules always exist
  let modules = getModules() || [];
  const builtIns = [sampleData.SAMPLE_MODULE, sampleData.CLASSIC_SAMPLE_MODULE].filter(Boolean);
  for (const bm of builtIns) {
    if (!modules.some((m) => m.id === bm.id)) {
      const normalized = typeof normalizeModuleV2 === "function" ? normalizeModuleV2(bm) : bm;
      upsertModule(normalized);
    }
  }
  modules = getModules() || [];

  // Migrate any existing valid sessions
  const existingSessions = getSessions() || [];
  const validSessions = [];
  for (const s of existingSessions) {
    const mod = s ? getModuleById(s.moduleId) : null;
    if (mod) {
      migrateLegacySessionIfNeeded(s, mod);
      validSessions.push(s);
    }
  }

  // Seed 1 ready starter save card visible in Tower Hub on first launch for immediate play
  if (validSessions.length === 0) {
    const starterMod = getModuleById(sampleData.SAMPLE_MODULE?.id) || modules[0];
    if (starterMod) {
      const starterSession = createSessionFromModule(starterMod, {
        visionMode: "fog",
        simNumber: 1
      });
      saveSession(starterSession);
      setActiveSessionId(starterSession.id);
    }
  } else {
    const activeId = getActiveSessionId();
    if (!activeId || !validSessions.some((s) => s.id === activeId)) {
      setActiveSessionId(validSessions[0].id);
    }
  }
}

const appBus = {
  switchTab,

  enterSimulation(sessionId, subTab = "live") {
    return enterSimulation(sessionId, subTab);
  },

  openLaunchWizard(preselectedModuleId = null, preselectedCardId = null) {
    const modules = getModules() || [];
    if (modules.length === 0) {
      showToast("模组库为空，请先导入或铸造一个模组", "warn");
      switchTab("modules");
      return;
    }

    let targetId = null;
    if (preselectedModuleId) {
      if (getModuleById(preselectedModuleId)) {
        targetId = preselectedModuleId;
      } else {
        showToast("指定模组未找到，已为你打开模组选择步骤", "warn");
        targetId = null;
      }
    }

    openLaunchWizard(targetId, preselectedCardId || null);
  },

  openCharacterBuilder(card = null) {
    pendingCharacterBuilder = { active: true, card: card || null };
    switchTab("characters");

    // If charactersView didn't pull pendingCharacterBuilder synchronously during render,
    // notify it via a clean CustomEvent.
    if (pendingCharacterBuilder?.active) {
      const detail = { card: card || null };
      try {
        document.dispatchEvent(new CustomEvent("towersim:open-character-builder", { detail }));
      } catch (err) {
        console.error("[TowerSim] Failed to dispatch open-character-builder event:", err);
      }
    }
  },

  consumePendingCharacterBuilder() {
    if (!pendingCharacterBuilder?.active) return null;
    const payload = pendingCharacterBuilder;
    pendingCharacterBuilder = null;
    return payload;
  },

  startModule(moduleId, cardId = null) {
    appBus.openLaunchWizard(moduleId ?? null, cardId ?? null);
  },

  selectSession(sessionId) {
    const targetSession = getSessionById(sessionId);
    if (!targetSession) {
      showToast("未找到指定的模拟存档", "error");
      return;
    }
    const mod = getModuleById(targetSession.moduleId);
    if (!mod) {
      showToast("该模拟对应的模组已不存在", "error");
      return;
    }
    enterSimulation(targetSession.id, "live");
  },

  importTowerSimFile: handleTowerSimFileImport,

  notify(message, type = "info") {
    showToast(message, type);
  },

  refreshAll() {
    updateEngineStatusPill();
    const safeCall = (fn, name) => {
      try {
        fn();
      } catch (err) {
        console.error(`[TowerSim] refreshAll -> ${name} error:`, err);
      }
    };

    safeCall(renderTowerHubView, "renderTowerHubView");
    safeCall(renderCharactersView, "renderCharactersView");
    if (currentView === "sim") {
      safeCall(renderPlayView, "renderPlayView");
    }
    safeCall(renderForgeView, "renderForgeView");
    safeCall(renderModulesView, "renderModulesView");
    safeCall(renderSettingsView, "renderSettingsView");
  }
};

function bootstrap() {
  ensureInitialData();
  setupGlobalDragAndDrop();

  // Wire Level-1 top navigation tabs
  document.querySelectorAll(".nav-tab[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.dataset.tab);
    });
  });

  // Brand always returns to Level-1 「🗼 塔」 Hub
  const brandEl = document.getElementById("brand-home");
  if (brandEl) {
    brandEl.addEventListener("click", () => switchTab("tower"));
    brandEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        switchTab("tower");
      }
    });
  }

  // Top status pill jumps to Settings
  const statusPill = document.getElementById("engine-status-pill");
  if (statusPill) {
    statusPill.addEventListener("click", () => switchTab("settings"));
  }

  // Initialize all 5 workspace views + 3-Step Launch Wizard
  const safeInit = (fn, elId) => {
    const el = document.getElementById(elId);
    if (!el) return;
    try {
      fn(el, appBus);
    } catch (err) {
      console.error(`[TowerSim] Failed to initialize ${elId}:`, err);
    }
  };

  safeInit(initTowerHubView, "view-tower");
  safeInit(initCharactersView, "view-characters");
  safeInit(initPlayView, "view-sim");
  safeInit(initForgeView, "view-forge");
  safeInit(initModulesView, "view-modules");
  safeInit(initSettingsView, "view-settings");

  try {
    initLaunchWizard(appBus);
  } catch (err) {
    console.error("[TowerSim] Failed to initialize LaunchWizard:", err);
  }

  updateEngineStatusPill();
  // Always land on Level-1 「🗼 塔」 Hub on startup
  switchTab("tower");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
