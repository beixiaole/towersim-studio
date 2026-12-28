// js/ui/launchWizard.js
// 🗼 塔模拟 · 3步引导新建模拟向导 Modal (v1.3)
// Step 1: Select Module -> Step 2: Select/Create Character (3-in-1) -> Step 3: Vision Mode & Parameters
// Strictly adheres to docs/CONTRACT_V13.md — zero external CDN dependencies.

import {
  getModules,
  getModuleById,
  getCharacterCards,
  upsertCharacterCard,
  deleteCharacterCard,
  adaptCharacterCardToModule,
  getInventoryItemName,
  saveSession,
  setActiveSessionId,
  stripAngleBrackets,
  loadState
} from "../core/storage.js";
import { createSessionFromModule } from "../core/trpgEngine.js";

const STEPS = [
  { id: "select_module", num: "①", shortLabel: "选模组", title: "选择模组" },
  { id: "select_character", num: "②", shortLabel: "选角色", title: "选择角色" },
  { id: "configure_vision", num: "③", shortLabel: "视野与开局", title: "视野与开局" }
];

const BODY_PART_OPTIONS = [
  { key: "", label: "不配置初始躯体挂载" },
  { key: "head", label: "头部（头饰 / 认知护具 / 义眼）" },
  { key: "torso", label: "躯干（护心符 / 护甲 / 核心插槽）" },
  { key: "leftArm", label: "左臂（盾腕 / 法器 / 辅助义臂）" },
  { key: "rightArm", label: "右臂（主武器绑定 / 义体刃 / 术印）" },
  { key: "leftLeg", label: "左腿（疾行靴 / 机械踝 / 护膝）" },
  { key: "rightLeg", label: "右腿（蹬踏外骨骼 / 战术护腿）" }
];

const STANDARD_BASE_KEYS = ["physique", "agility", "perception", "will", "social", "craft"];

let _appBus = null;
let _escHandler = null;
let _wizardState = null;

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
    return stripAngleBrackets(raw || "未命名模组") || "未命名模组";
  }
  return String(raw || "未命名模组").replace(/^《+|》+$/g, "").trim() || "未命名模组";
}

function splitChineseList(text) {
  return String(text || "")
    .split(/[,，、;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function peekNextSimNumber(moduleId) {
  try {
    const state = loadState();
    const current = Number(state?.moduleSimCounters?.[moduleId]) || 0;
    return current + 1;
  } catch {
    return 1;
  }
}

function isClassicModule(mod) {
  if (!mod) return false;
  return (
    mod.playMode === "classic_trpg" ||
    mod.ruleConfig?.playMode === "classic_trpg" ||
    (!mod.playMode && ["COC7", "DND5E"].includes(String(mod.ruleSystem || "").toUpperCase()))
  );
}

function getStrictnessLabel(val) {
  const n = Number(val) || 0;
  if (n <= 25) return "叙事爽文 · 宽松判定";
  if (n <= 45) return "偏重叙事 · 轻度约束";
  if (n <= 68) return "均衡模式 · 规则与叙事并重";
  if (n <= 85) return "偏硬核 · 严格检定与代价";
  return "硬核数值 · 严苛生死博弈";
}

function getDeviationLabel(val) {
  const n = Number(val) || 0;
  if (n <= 25) return "贴合原著 · 尊重既有脉络";
  if (n <= 45) return "轻度分岔 · 细节可变";
  if (n <= 68) return "动态推演 · 行动引发涟漪";
  if (n <= 85) return "大幅改写 · 关键命运可逆转";
  return "蝴蝶效应魔改 · 全盘重构世界线";
}

function formatModText(val, isClassic) {
  if (isClassic) return `${val}%`;
  const mod = Math.floor((Number(val) - 5) / 2);
  return mod >= 0 ? `${val} (+${mod})` : `${val} (${mod})`;
}

function buildBaseAttributesFromModuleAttrs(moduleAttrs, ruleConfig, isClassic) {
  const base = { physique: 6, agility: 6, perception: 6, will: 6, social: 6, craft: 6 };
  const cfgAttrs = Array.isArray(ruleConfig?.attributes) ? ruleConfig.attributes : [];

  const toScale10 = (rawVal) => {
    const n = Number(rawVal);
    if (!Number.isFinite(n)) return 6;
    if (isClassic || n > 12) {
      return Math.max(1, Math.min(10, Math.round(n / 10)));
    }
    return Math.max(1, Math.min(10, Math.round(n)));
  };

  cfgAttrs.forEach((a, idx) => {
    const rawVal = moduleAttrs?.[a.key] ?? a.defaultValue;
    const scaled = toScale10(rawVal);
    if (STANDARD_BASE_KEYS.includes(a.key)) {
      base[a.key] = scaled;
    } else if (idx < STANDARD_BASE_KEYS.length) {
      base[STANDARD_BASE_KEYS[idx]] = scaled;
    }
  });

  return base;
}

function buildGuidedDefaultsForModule(mod) {
  const isClassic = isClassicModule(mod);
  const tpl = mod?.playerTemplate || {};
  const ruleAttrs = Array.isArray(mod?.ruleConfig?.attributes) ? mod.ruleConfig.attributes : [];

  const guidedAttributes = {};
  for (const attr of ruleAttrs) {
    const defVal = tpl.attributes?.[attr.key] ?? attr.defaultValue ?? (isClassic ? 55 : 6);
    guidedAttributes[attr.key] = Number.isFinite(Number(defVal)) ? Number(defVal) : isClassic ? 55 : 6;
  }

  return {
    name: tpl.name || (isClassic ? "调查员" : "无铭登塔者"),
    occupation: tpl.occupation || (isClassic ? "自由调查员" : "登塔探索者"),
    background: "",
    attributes: guidedAttributes,
    traitsText: Array.isArray(tpl.traits) ? tpl.traits.join("，") : "",
    inventoryText: Array.isArray(tpl.inventory)
      ? tpl.inventory.map((it) => getInventoryItemName(it)).filter(Boolean).join("，")
      : "",
    augmentPart: "",
    augmentName: "",
    augmentEffect: "",
    augmentBonus: 1,
    saveToLibrary: true
  };
}

function applyModuleSelectionToState(st, mod) {
  if (!st || !mod) return;
  const npcs = Array.isArray(mod.npcs) ? mod.npcs : [];
  const cards = getCharacterCards() || [];

  st.moduleId = mod.id;
  st.nextSimNum = peekNextSimNumber(mod.id);
  st.selectedNpcId = npcs[0]?.id || null;
  st.guided = buildGuidedDefaultsForModule(mod);
  st.timelineAnchor = mod.timelineAnchor || "";

  if (st.characterOrigin === "existing_npc" && npcs.length === 0) {
    st.characterOrigin = cards.length > 0 ? "card" : "guided_new";
  }
}

function createInitialWizardState(preselectedMod, allModules, preselectedCardId = null) {
  const cards = getCharacterCards() || [];
  const targetMod = preselectedMod || allModules[0] || null;
  const npcs = Array.isArray(targetMod?.npcs) ? targetMod.npcs : [];
  const matchedCard = preselectedCardId ? cards.find((c) => c.id === preselectedCardId) : null;

  return {
    step: preselectedMod ? "select_character" : "select_module",
    wasPreselected: Boolean(preselectedMod),
    moduleFilter: "all", // "all" | "tower_sim" | "classic_trpg"
    moduleId: targetMod?.id || null,
    nextSimNum: targetMod ? peekNextSimNumber(targetMod.id) : 1,
    characterOrigin: matchedCard ? "card" : cards.length > 0 ? "card" : "guided_new",
    selectedCardId: matchedCard ? matchedCard.id : cards[0]?.id || null,
    selectedNpcId: npcs[0]?.id || null,
    guided: targetMod ? buildGuidedDefaultsForModule(targetMod) : buildGuidedDefaultsForModule(null),
    visionMode: "fog",
    ruleStrictness: 55,
    canonDeviation: 50,
    timelineAnchor: targetMod?.timelineAnchor || "",
    enableCharacterGrowth: false,
    enableRandomEvents: false,
    randomEventFrequency: "medium"
  };
}

function injectWizardStyles() {
  if (document.getElementById("towersim-launch-wizard-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-launch-wizard-styles";
  style.textContent = `
    #towersim-launch-wizard.lw-backdrop {
      position: fixed;
      inset: 0;
      z-index: 320;
      background: rgba(5, 7, 14, 0.84);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 18px;
      animation: lwFadeIn 0.16s ease-out;
    }

    @keyframes lwFadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }

    .lw-dialog {
      width: min(960px, 100%);
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(ellipse 70% 35% at 14% 0%, rgba(245, 185, 99, 0.09), transparent 60%),
        radial-gradient(ellipse 60% 35% at 88% 0%, rgba(56, 217, 192, 0.08), transparent 60%),
        var(--bg-card, #181c2b);
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.48));
      border-radius: 18px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }

    .lw-header {
      padding: 15px 22px 13px;
      border-bottom: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      display: flex;
      flex-direction: column;
      gap: 11px;
      background: rgba(11, 14, 24, 0.84);
      flex-shrink: 0;
    }

    .lw-header-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }

    .lw-header-title {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 18.5px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 9px;
    }

    .lw-sim-preview-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 10px;
      border-radius: 999px;
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.22), rgba(56, 217, 192, 0.14));
      border: 1px solid rgba(245, 185, 99, 0.55);
      color: #fef08a;
      font-family: var(--font-sans, sans-serif);
      font-size: 11.8px;
      font-weight: 700;
    }

    /* 3-Step Guided Stepper */
    .lw-stepper {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .lw-step-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 12px;
      border-radius: 999px;
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.18));
      background: rgba(20, 24, 38, 0.72);
      color: var(--text-muted, #737d9a);
      font-family: inherit;
      font-size: 12.2px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .lw-step-pill:disabled {
      opacity: 0.42;
      cursor: not-allowed;
    }

    .lw-step-pill:not(:disabled):hover {
      border-color: var(--border-gold);
      color: var(--text-primary);
    }

    .lw-step-pill.is-active {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.24), rgba(56, 217, 192, 0.12));
      border-color: var(--director, #f5b963);
      color: var(--text-gold, #f0cfa0);
      box-shadow: 0 0 12px rgba(245, 185, 99, 0.18);
    }

    .lw-step-pill.is-done {
      background: rgba(56, 217, 192, 0.1);
      border-color: rgba(56, 217, 192, 0.36);
      color: #7ee8d8;
    }

    .lw-step-arrow {
      color: var(--text-muted, #64708f);
      font-size: 12px;
      user-select: none;
    }

    .lw-body {
      flex: 1;
      overflow-y: auto;
      padding: 18px 22px 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .lw-context-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      padding: 10px 14px;
      border-radius: 12px;
      background: rgba(13, 17, 29, 0.84);
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.24));
    }

    .lw-context-info {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12.6px;
      color: var(--text-secondary);
    }

    .lw-section {
      display: flex;
      flex-direction: column;
      gap: 13px;
      padding: 16px 18px;
      border-radius: 14px;
      background: rgba(14, 17, 29, 0.72);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.15));
    }

    .lw-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
    }

    .lw-section-title {
      margin: 0;
      font-size: 14.8px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 7px;
    }

    /* Step 1: Module Selection Cards */
    .lw-filter-bar {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }

    .lw-filter-pill {
      padding: 4px 11px;
      border-radius: 999px;
      border: 1px solid var(--border-subtle);
      background: rgba(24, 28, 43, 0.76);
      color: var(--text-secondary);
      font-family: inherit;
      font-size: 11.8px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .lw-filter-pill:hover {
      border-color: var(--border-gold);
      color: var(--text-primary);
    }

    .lw-filter-pill.active {
      background: rgba(245, 185, 99, 0.18);
      border-color: var(--director, #f5b963);
      color: var(--text-gold);
    }

    .lw-module-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(276px, 1fr));
      gap: 12px;
    }

    .lw-module-card {
      position: relative;
      padding: 14px 15px;
      border-radius: 13px;
      background: linear-gradient(160deg, rgba(26, 31, 49, 0.92), rgba(18, 22, 36, 0.96));
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.2));
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 8px;
      transition: all 0.16s ease;
    }

    .lw-module-card:hover {
      border-color: var(--border-gold);
      transform: translateY(-1px);
    }

    .lw-module-card.selected {
      background:
        radial-gradient(ellipse 75% 45% at 10% 0%, rgba(245, 185, 99, 0.14), transparent 62%),
        linear-gradient(160deg, rgba(31, 37, 58, 0.96), rgba(19, 23, 38, 0.98));
      border-color: var(--director, #f5b963);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.4), 0 10px 24px rgba(0, 0, 0, 0.36);
    }

    .lw-module-card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
    }

    .lw-module-card-title {
      font-family: var(--font-serif, serif);
      font-size: 15.2px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      line-height: 1.35;
    }

    .lw-module-card-summary {
      font-size: 12.2px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.52;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
      min-height: 36px;
    }

    .lw-module-card-foot {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.12));
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 11.4px;
      color: var(--text-muted);
    }

    /* Origin 3-Tab Switcher */
    .lw-origin-tabs {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }

    .lw-origin-tab {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
      padding: 10px 12px;
      border-radius: 11px;
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      background: rgba(24, 28, 43, 0.72);
      color: var(--text-secondary, #a8b1ca);
      cursor: pointer;
      text-align: left;
      font-family: inherit;
      transition: all 0.16s ease;
    }

    .lw-origin-tab:hover {
      border-color: var(--border-gold);
      color: var(--text-primary);
    }

    .lw-origin-tab.active {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.17), rgba(108, 140, 255, 0.1));
      border-color: var(--director, #f5b963);
      color: var(--text-primary);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.25);
    }

    .lw-origin-tab-title {
      font-size: 13px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
    }

    .lw-origin-tab-sub {
      font-size: 11.4px;
      color: var(--text-muted, #737d9a);
      line-height: 1.35;
    }

    /* Card & NPC Picker Grids */
    .lw-picker-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 10px;
    }

    .lw-pick-card {
      position: relative;
      padding: 12px 13px;
      border-radius: 11px;
      background: rgba(24, 28, 43, 0.88);
      border: 1px solid var(--border-subtle);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: all 0.16s ease;
    }

    .lw-pick-card:hover {
      border-color: var(--border-gold);
      transform: translateY(-1px);
    }

    .lw-pick-card.selected {
      background: linear-gradient(145deg, rgba(56, 217, 192, 0.12), rgba(24, 28, 43, 0.96));
      border-color: var(--archivist, #38d9c0);
      box-shadow: 0 0 0 1px rgba(56, 217, 192, 0.35);
    }

    .lw-pick-card.selected-npc {
      background: linear-gradient(145deg, rgba(232, 121, 168, 0.13), rgba(24, 28, 43, 0.96));
      border-color: var(--actor, #e879a8);
      box-shadow: 0 0 0 1px rgba(232, 121, 168, 0.35);
    }

    .lw-pick-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
    }

    .lw-pick-name {
      font-size: 14px;
      font-weight: 700;
      color: var(--text-primary);
    }

    .lw-pick-desc {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.48;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    /* Adaptation Live Preview Box */
    .lw-adapt-preview {
      padding: 12px 14px;
      border-radius: 11px;
      background: linear-gradient(135deg, rgba(56, 217, 192, 0.08), rgba(56, 189, 248, 0.06));
      border: 1px solid rgba(56, 217, 192, 0.36);
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    .lw-adapt-attrs {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
    }

    .lw-adapt-chip {
      padding: 4px 9px;
      border-radius: 7px;
      background: rgba(12, 16, 28, 0.85);
      border: 1px solid rgba(56, 217, 192, 0.26);
      font-size: 11.8px;
      color: var(--text-primary);
      display: inline-flex;
      align-items: center;
      gap: 5px;
    }

    /* Guided Creator Sliders */
    .lw-slider-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }

    .lw-attr-slider-card {
      padding: 9px 11px;
      border-radius: 9px;
      background: rgba(20, 24, 38, 0.86);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 5px;
    }

    .lw-attr-slider-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      font-weight: 700;
    }

    .lw-range {
      width: 100%;
      accent-color: var(--director, #f5b963);
      cursor: pointer;
    }

    .lw-augment-box {
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(56, 189, 248, 0.06);
      border: 1px dashed rgba(56, 189, 248, 0.34);
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    .lw-checkbox-row {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 9px 12px;
      border-radius: 9px;
      background: rgba(245, 185, 99, 0.08);
      border: 1px solid rgba(245, 185, 99, 0.28);
      cursor: pointer;
      font-size: 12.6px;
      font-weight: 600;
      color: var(--text-gold);
      user-select: none;
    }

    .lw-checkbox-row input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--director, #f5b963);
      margin: 0;
      cursor: pointer;
    }

    /* Vision Mode Cards */
    .lw-vision-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .lw-vision-card {
      padding: 14px 16px;
      border-radius: 13px;
      background: rgba(24, 28, 43, 0.85);
      border: 1px solid var(--border-default);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 7px;
      transition: all 0.18s ease;
    }

    .lw-vision-card:hover {
      border-color: var(--border-gold);
    }

    .lw-vision-card.selected-fog {
      background: linear-gradient(145deg, rgba(108, 140, 255, 0.15), rgba(56, 217, 192, 0.1));
      border-color: var(--archivist, #38d9c0);
      box-shadow: 0 0 0 1px rgba(56, 217, 192, 0.38);
    }

    .lw-vision-card.selected-omni {
      background: linear-gradient(145deg, rgba(245, 185, 99, 0.17), rgba(183, 139, 250, 0.09));
      border-color: var(--director, #f5b963);
      box-shadow: 0 0 0 1px rgba(245, 185, 99, 0.4);
    }

    .lw-vision-title {
      font-size: 14.2px;
      font-weight: 700;
      color: var(--text-primary);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .lw-vision-desc {
      font-size: 12.2px;
      color: var(--text-secondary);
      line-height: 1.56;
    }

    /* Tuning Controls */
    .lw-tuning-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }

    .lw-tuning-card {
      padding: 11px 13px;
      border-radius: 10px;
      background: rgba(20, 24, 38, 0.84);
      border: 1px solid var(--border-subtle);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .lw-tuning-ends {
      display: flex;
      justify-content: space-between;
      font-size: 11px;
      color: var(--text-muted);
    }

    /* Footer */
    .lw-footer {
      padding: 13px 22px;
      border-top: 1px solid var(--border-subtle);
      background: rgba(11, 14, 24, 0.92);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
      flex-shrink: 0;
    }

    .lw-footer-summary {
      font-size: 12.2px;
      color: var(--text-secondary);
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
    }

    .lw-footer-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    /* Optional v1.6 Toggle Cards (Growth & Random Events) */
    .lw-optional-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
      margin-top: 2px;
    }

    .lw-optional-card {
      padding: 11px 13px;
      border-radius: 11px;
      background: rgba(20, 24, 38, 0.86);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.18));
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: border-color 0.16s ease, background 0.16s ease;
    }

    .lw-optional-card.is-enabled-growth {
      background: linear-gradient(145deg, rgba(56, 217, 192, 0.11), rgba(20, 24, 38, 0.94));
      border-color: rgba(56, 217, 192, 0.45);
    }

    .lw-optional-card.is-enabled-events {
      background: linear-gradient(145deg, rgba(245, 185, 99, 0.12), rgba(20, 24, 38, 0.94));
      border-color: rgba(245, 185, 99, 0.45);
    }

    .lw-optional-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .lw-optional-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      cursor: pointer;
      font-size: 13px;
      font-weight: 700;
      color: var(--text-primary, #f1f5f9);
      user-select: none;
    }

    .lw-optional-label input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--director, #f5b963);
      margin: 0;
      cursor: pointer;
      flex-shrink: 0;
    }

    .lw-optional-desc {
      font-size: 11.7px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.48;
      padding-left: 24px;
    }

    .lw-freq-select {
      padding: 4px 8px !important;
      font-size: 11.8px !important;
      width: auto !important;
      min-width: 82px;
      border-radius: 7px !important;
    }

    .lw-freq-select:disabled {
      opacity: 0.48;
      cursor: not-allowed;
    }

    @media (max-width: 740px) {
      .lw-origin-tabs,
      .lw-vision-grid,
      .lw-tuning-grid,
      .lw-optional-grid,
      .lw-slider-grid,
      .lw-module-grid {
        grid-template-columns: 1fr;
      }
      .lw-dialog {
        max-height: 95vh;
      }
    }
  `;
  document.head.appendChild(style);
}

function closeWizard() {
  document.getElementById("towersim-launch-wizard")?.remove();
  if (_escHandler) {
    window.removeEventListener("keydown", _escHandler);
    _escHandler = null;
  }
  _wizardState = null;
}

function getCharacterSummaryText(mod, st) {
  if (!mod || !st) return "未选择角色";
  if (st.characterOrigin === "card") {
    const c = (getCharacterCards() || []).find((x) => x.id === st.selectedCardId);
    return c ? `🅰️ 人物卡：${c.name}` : "🅰️ 待选人物卡";
  }
  if (st.characterOrigin === "existing_npc") {
    const n = (mod.npcs || []).find((x) => x.id === st.selectedNpcId);
    return n ? `🅱️ 扮演：${n.name}` : "🅱️ 待选模组人物";
  }
  return `🅲 新建：${st.guided.name.trim() || "未命名角色"}`;
}

// ============================================================
// Step 1: Select Module
// ============================================================

function renderStep1ModuleSelect(allModules, st) {
  if (allModules.length === 0) {
    return `
      <section class="lw-section">
        <div class="empty-state" style="display:flex;flex-direction:column;align-items:center;gap:12px;padding:30px 16px;">
          <div>模组库中暂无可用模组。请先前往「原著铸模工坊」铸造模组或在「模组库」导入 .towersim 模组包。</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-sm" data-lw-goto-tab="forge">📚 前往原著铸模工坊</button>
            <button type="button" class="btn btn-secondary btn-sm" data-lw-goto-tab="modules">📦 前往模组库</button>
          </div>
        </div>
      </section>
    `;
  }

  const filtered = allModules.filter((m) => {
    if (st.moduleFilter === "tower_sim") return !isClassicModule(m);
    if (st.moduleFilter === "classic_trpg") return isClassicModule(m);
    return true;
  });

  const towerCount = allModules.filter((m) => !isClassicModule(m)).length;
  const classicCount = allModules.length - towerCount;

  return `
    <section class="lw-section">
      <div class="lw-section-head">
        <div>
          <h3 class="lw-section-title">① 先选择模组</h3>
          <div class="muted-text" style="font-size:12px;margin-top:2px;">点击任意世界模组卡片选中（双击可直接进入下一步选择角色）</div>
        </div>
        <div class="lw-filter-bar" role="group" aria-label="按规则模式筛选">
          <button type="button" class="lw-filter-pill ${st.moduleFilter === "all" ? "active" : ""}" data-lw-mod-filter="all">全部 (${allModules.length})</button>
          <button type="button" class="lw-filter-pill ${st.moduleFilter === "tower_sim" ? "active" : ""}" data-lw-mod-filter="tower_sim">🗼 类跑团 (${towerCount})</button>
          <button type="button" class="lw-filter-pill ${st.moduleFilter === "classic_trpg" ? "active" : ""}" data-lw-mod-filter="classic_trpg">🎲 纯跑团 (${classicCount})</button>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="empty-state">当前筛选分类下暂无模组，请切换至「全部」。</div>`
          : `<div class="lw-module-grid">
              ${filtered
                .map((m) => {
                  const isSel = m.id === st.moduleId;
                  const classic = isClassicModule(m);
                  const cleanTitle = cleanTitleText(m.title);
                  const nextNum = peekNextSimNumber(m.id);
                  const ruleName = m.ruleConfig?.ruleName || m.ruleSystem || "塔模拟通用规则";
                  const summary = m.summary || m.worldSetting || "暂无简介";
                  return `
                    <article class="lw-module-card ${isSel ? "selected" : ""}" data-lw-module-id="${escapeHtml(m.id)}">
                      <div class="lw-module-card-head">
                        <div class="lw-module-card-title">${isSel ? "✦ " : ""}《${escapeHtml(cleanTitle)}》</div>
                        <span class="lw-sim-preview-badge" style="flex-shrink:0;">即将开启：第 ${nextNum} 次模拟</span>
                      </div>
                      <div style="display:flex;align-items:center;flex-wrap:wrap;gap:5px;">
                        <span class="badge ${classic ? "badge-mode-classic" : "badge-mode-tower"}">
                          ${classic ? "🎲 纯跑团" : "🗼 类跑团"}
                        </span>
                        <span class="badge badge-web">⚖️ ${escapeHtml(ruleName)}</span>
                      </div>
                      <div class="lw-module-card-summary">${escapeHtml(summary)}</div>
                      <div class="lw-module-card-foot">
                        <span>📖 ${(m.chapters || []).length} 幕 · 🎭 ${(m.npcs || []).length} 人物 · 🔍 ${(m.clues || []).length} 线索</span>
                        ${
                          isSel
                            ? `<span style="color:var(--director);font-weight:700;">已选中 ✓</span>`
                            : `<span>点击选择</span>`
                        }
                      </div>
                    </article>
                  `;
                })
                .join("")}
            </div>`
      }
    </section>
  `;
}

// ============================================================
// Step 2: Select Character (3-in-1)
// ============================================================

function renderCardOriginPanel(mod, st) {
  const cards = getCharacterCards() || [];
  if (cards.length === 0) {
    return `
      <div class="empty-state" style="display:flex;flex-direction:column;align-items:center;gap:10px;">
        <div>全局人物卡库暂无已保存角色。</div>
        <button type="button" class="btn btn-secondary btn-sm" data-lw-switch-origin="guided_new">
          🅲 前往引导新建人物（可同步存入人物卡库）
        </button>
      </div>
    `;
  }

  if (!cards.some((c) => c.id === st.selectedCardId)) {
    st.selectedCardId = cards[0].id;
  }

  const selectedCard = cards.find((c) => c.id === st.selectedCardId) || cards[0];
  const isClassic = isClassicModule(mod);

  let adapted = null;
  try {
    adapted = selectedCard ? adaptCharacterCardToModule(selectedCard, mod) : null;
  } catch (err) {
    console.warn("[launchWizard] adaptCharacterCardToModule failed:", err);
  }

  const ruleAttrs = Array.isArray(mod.ruleConfig?.attributes) ? mod.ruleConfig.attributes : [];
  const adaptedPlayer = adapted?.player || null;
  const adaptedResources = adaptedPlayer?.resources ? Object.values(adaptedPlayer.resources) : [];
  const adaptedAugments = [];
  if (adaptedPlayer?.bodyParts) {
    for (const part of Object.values(adaptedPlayer.bodyParts)) {
      if (Array.isArray(part?.augments)) {
        part.augments.forEach((a) => adaptedAugments.push({ partLabel: part.label || part.key, ...a }));
      }
    }
  }

  return `
    <div class="lw-picker-grid">
      ${cards
        .map((card) => {
          const isSel = card.id === st.selectedCardId;
          const traits = Array.isArray(card.traits) ? card.traits : [];
          return `
            <div class="lw-pick-card ${isSel ? "selected" : ""}" data-lw-card-id="${escapeHtml(card.id)}">
              <div class="lw-pick-head">
                <div>
                  <div class="lw-pick-name">${isSel ? "✦ " : ""}${escapeHtml(card.name || "未命名人物卡")}</div>
                  <div class="muted-text" style="font-size:11.6px;">${escapeHtml(card.occupation || "自由旅人")}</div>
                </div>
                <button type="button" class="btn btn-danger btn-xs" data-lw-del-card="${escapeHtml(card.id)}" title="删除此全局人物卡">🗑️</button>
              </div>
              ${
                traits.length > 0
                  ? `<div style="display:flex;gap:5px;flex-wrap:wrap;">
                      ${traits.slice(0, 4).map((t) => `<span class="badge badge-archivist">${escapeHtml(t)}</span>`).join("")}
                    </div>`
                  : ""
              }
              <div class="lw-pick-desc">${escapeHtml(card.background || "通用可复用人物卡，将在进入本模组时自动按世界规则转换数值。")}</div>
            </div>
          `;
        })
        .join("")}
    </div>

    ${
      adaptedPlayer
        ? `
          <div class="lw-adapt-preview">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
              <strong style="color:var(--archivist);font-size:12.6px;">
                ⚡ 实时规则适配预览 · 「${escapeHtml(selectedCard.name)}」→ ${escapeHtml(mod.ruleConfig?.ruleName || "本模组规则")}
              </strong>
              <span class="badge badge-archivist">自动映射生效</span>
            </div>
            ${
              adapted.adaptationNote
                ? `<div style="font-size:12px;color:var(--text-secondary);line-height:1.5;">${escapeHtml(adapted.adaptationNote)}</div>`
                : ""
            }
            <div>
              <div class="muted-text" style="font-size:11.5px;margin-bottom:5px;">适配后核心属性</div>
              <div class="lw-adapt-attrs">
                ${ruleAttrs
                  .map((a) => {
                    const val = adaptedPlayer.attributes?.[a.key] ?? a.defaultValue;
                    return `<span class="lw-adapt-chip"><strong>${escapeHtml(a.label)}</strong> <span class="mono" style="color:var(--archivist);">${escapeHtml(formatModText(val, isClassic))}</span></span>`;
                  })
                  .join("")}
              </div>
            </div>
            ${
              adaptedResources.length > 0
                ? `<div>
                    <div class="muted-text" style="font-size:11.5px;margin-bottom:5px;">适配后世界资源条</div>
                    <div class="lw-adapt-attrs">
                      ${adaptedResources
                        .map(
                          (r) =>
                            `<span class="lw-adapt-chip" style="border-color:${escapeHtml(r.color || "#38bdf8")}55;">
                              <span style="width:7px;height:7px;border-radius:50%;background:${escapeHtml(r.color || "#38bdf8")};display:inline-block;"></span>
                              ${escapeHtml(r.label)} <span class="mono">${r.value}/${r.max}</span>
                            </span>`
                        )
                        .join("")}
                    </div>
                  </div>`
                : ""
            }
            <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:11.8px;color:var(--text-secondary);">
              <span>特质：${(adaptedPlayer.traits || []).length > 0 ? escapeHtml(adaptedPlayer.traits.join("、")) : "无"}</span>
              <span>｜</span>
              <span>携带物品：${
                (adaptedPlayer.inventory || []).length > 0
                  ? escapeHtml(
                      adaptedPlayer.inventory
                        .slice(0, 5)
                        .map((it) => getInventoryItemName(it))
                        .filter(Boolean)
                        .join("、")
                    )
                  : "按模组初始行囊"
              }</span>
              ${
                adaptedAugments.length > 0
                  ? `<span>｜</span><span style="color:#a7f3d0;">挂载：${escapeHtml(adaptedAugments.map((a) => `${a.partLabel}·${a.name}`).join("、"))}</span>`
                  : ""
              }
            </div>
          </div>
        `
        : ""
    }
  `;
}

function renderNpcOriginPanel(mod, st) {
  const npcs = Array.isArray(mod.npcs) ? mod.npcs : [];
  if (npcs.length === 0) {
    return `
      <div class="empty-state">
        本模组未定义可扮演的现有人物，请切换至「🅰️ 通用人物卡」或「🅲 引导新建人物」。
      </div>
    `;
  }

  if (!npcs.some((n) => n.id === st.selectedNpcId)) {
    st.selectedNpcId = npcs[0].id;
  }

  const chosenNpc = npcs.find((n) => n.id === st.selectedNpcId) || npcs[0];

  return `
    <div class="lw-picker-grid">
      ${npcs
        .map((npc) => {
          const isSel = npc.id === st.selectedNpcId;
          return `
            <div class="lw-pick-card ${isSel ? "selected-npc" : ""}" data-lw-npc-id="${escapeHtml(npc.id)}">
              <div class="lw-pick-head">
                <div class="lw-pick-name">${isSel ? "⭐ " : "🎭 "}${escapeHtml(npc.name)}</div>
                <span class="badge badge-actor">${escapeHtml(npc.role || "关键人物")}</span>
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                <span class="badge">📍 ${escapeHtml(npc.initialLocation || "起始场景")}</span>
                ${npc.knownFacts?.length ? `<span class="badge">已知情报 ${npc.knownFacts.length} 条</span>` : ""}
              </div>
              ${npc.personality ? `<div class="lw-pick-desc"><strong>性格：</strong>${escapeHtml(npc.personality)}</div>` : ""}
              ${npc.speechStyle ? `<div class="muted-text" style="font-size:11.5px;">🗣️ 口吻：${escapeHtml(npc.speechStyle)}</div>` : ""}
            </div>
          `;
        })
        .join("")}
    </div>

    ${
      chosenNpc
        ? `
          <div style="padding:10px 13px;border-radius:10px;background:rgba(232,121,168,0.1);border:1px solid rgba(232,121,168,0.36);font-size:12.3px;color:#fbcfe8;line-height:1.55;">
            ⭐ 你将以 <strong>【${escapeHtml(chosenNpc.name)}】</strong>（${escapeHtml(chosenNpc.role || "关键人物")}）的身份亲历本模组，初始位置将设为「${escapeHtml(chosenNpc.initialLocation || "起始场景")}」，AI 演员引擎将自动让出该角色控制权。
            ${chosenNpc.publicInfo ? `<div style="margin-top:4px;color:var(--text-secondary);">公开身份背景：${escapeHtml(chosenNpc.publicInfo)}</div>` : ""}
          </div>
        `
        : ""
    }
  `;
}

function renderGuidedOriginPanel(mod, st) {
  const isClassic = isClassicModule(mod);
  const ruleAttrs = Array.isArray(mod.ruleConfig?.attributes) ? mod.ruleConfig.attributes : [];
  const minVal = isClassic ? 20 : 1;
  const maxVal = isClassic ? 85 : 10;
  const stepVal = isClassic ? 5 : 1;
  const g = st.guided;

  return `
    <div class="form-row">
      <div class="form-group" style="margin-bottom:0;">
        <label for="lw-g-name">角色姓名 *</label>
        <input type="text" id="lw-g-name" value="${escapeHtml(g.name)}" placeholder="输入你的角色名" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label for="lw-g-occ">职业 / 身份定位</label>
        <input type="text" id="lw-g-occ" value="${escapeHtml(g.occupation)}" placeholder="如：巡夜斥候 / 落魄书生 / 义体医生" />
      </div>
    </div>

    <div class="form-group" style="margin-bottom:0;">
      <label for="lw-g-bg">简短背景与动机（将提供给导演用于剧情呼应）</label>
      <textarea id="lw-g-bg" rows="2" placeholder="描述你的来历、执念或为何踏入此处...">${escapeHtml(g.background)}</textarea>
    </div>

    <div>
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
        <span style="font-size:12.5px;font-weight:700;color:var(--text-secondary);">
          ⚖️ 本模组属性配置（${escapeHtml(mod.ruleConfig?.ruleName || "通用规则")} · 范围 ${minVal}~${maxVal}）
        </span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-xs btn-secondary" id="lw-roll-attrs-btn">🎲 随机掷骰分配</button>
          <button type="button" class="btn btn-xs" id="lw-reset-attrs-btn">↺ 恢复默认</button>
        </div>
      </div>

      <div class="lw-slider-grid">
        ${ruleAttrs
          .map((attr) => {
            const val = Number.isFinite(Number(g.attributes[attr.key]))
              ? Number(g.attributes[attr.key])
              : Number(attr.defaultValue) || (isClassic ? 55 : 6);
            return `
              <div class="lw-attr-slider-card">
                <div class="lw-attr-slider-head">
                  <span>${escapeHtml(attr.label || attr.key)}</span>
                  <span class="mono" style="color:var(--archivist);" data-lw-attr-val="${escapeHtml(attr.key)}">
                    ${escapeHtml(formatModText(val, isClassic))}
                  </span>
                </div>
                <input
                  type="range"
                  class="lw-range"
                  min="${minVal}"
                  max="${maxVal}"
                  step="${stepVal}"
                  value="${val}"
                  data-lw-attr-slider="${escapeHtml(attr.key)}"
                />
                <div class="muted-text" style="font-size:11px;line-height:1.35;">${escapeHtml(attr.desc || "")}</div>
              </div>
            `;
          })
          .join("")}
      </div>
    </div>

    <div class="form-row">
      <div class="form-group" style="margin-bottom:0;">
        <label for="lw-g-traits">角色特质（逗号或顿号分隔）</label>
        <input type="text" id="lw-g-traits" value="${escapeHtml(g.traitsText)}" placeholder="如：敏锐直觉，冷静急救，夜视" />
      </div>
      <div class="form-group" style="margin-bottom:0;">
        <label for="lw-g-inv">初始随身物品（逗号或顿号分隔）</label>
        <input type="text" id="lw-g-inv" value="${escapeHtml(g.inventoryText)}" placeholder="如：折叠匕首，旧笔记，急救绷带" />
      </div>
    </div>

    <div class="lw-augment-box">
      <div style="font-size:12.4px;font-weight:700;color:#7dd3fc;">
        🦾 可选：配置 1 件初始躯体装备 / 义体 / 法宝挂载
      </div>
      <div class="form-row">
        <div>
          <label for="lw-g-aug-part">挂载解剖部位</label>
          <select id="lw-g-aug-part">
            ${BODY_PART_OPTIONS.map(
              (opt) => `<option value="${escapeHtml(opt.key)}" ${g.augmentPart === opt.key ? "selected" : ""}>${escapeHtml(opt.label)}</option>`
            ).join("")}
          </select>
        </div>
        <div>
          <label for="lw-g-aug-name">装备 / 挂载名称</label>
          <input type="text" id="lw-g-aug-name" value="${escapeHtml(g.augmentName)}" placeholder="如：护心玉符 / 义体螳螂刃 / 战术夹板" />
        </div>
      </div>
      <div class="form-row">
        <div>
          <label for="lw-g-aug-effect">效果简述</label>
          <input type="text" id="lw-g-aug-effect" value="${escapeHtml(g.augmentEffect)}" placeholder="如：抵御致命冲击或近战破甲" />
        </div>
        <div>
          <label for="lw-g-aug-bonus">检定加值</label>
          <select id="lw-g-aug-bonus">
            <option value="0" ${Number(g.augmentBonus) === 0 ? "selected" : ""}>+0（纯叙事特效）</option>
            <option value="1" ${Number(g.augmentBonus) === 1 ? "selected" : ""}>+1（常规增幅）</option>
            <option value="2" ${Number(g.augmentBonus) === 2 ? "selected" : ""}>+2（强力核心装备）</option>
          </select>
        </div>
      </div>
    </div>

    <label class="lw-checkbox-row" for="lw-g-save-lib">
      <input type="checkbox" id="lw-g-save-lib" ${g.saveToLibrary ? "checked" : ""} />
      <span>💾 同时保存到全局人物卡库（供以后其他模组自动适配复用）</span>
    </label>
  `;
}

function renderStep2CharacterSelect(mod, st) {
  const cleanTitle = cleanTitleText(mod.title);
  const classic = isClassicModule(mod);

  let originPanelHtml = "";
  if (st.characterOrigin === "card") {
    originPanelHtml = renderCardOriginPanel(mod, st);
  } else if (st.characterOrigin === "existing_npc") {
    originPanelHtml = renderNpcOriginPanel(mod, st);
  } else {
    originPanelHtml = renderGuidedOriginPanel(mod, st);
  }

  return `
    <div class="lw-context-bar">
      <div class="lw-context-info">
        <span>已选模组：</span>
        <strong style="color:var(--text-gold);">《${escapeHtml(cleanTitle)}》</strong>
        <span class="badge ${classic ? "badge-mode-classic" : "badge-mode-tower"}">${classic ? "🎲 纯跑团" : "🗼 类跑团"}</span>
        <span class="badge badge-web">⚖️ ${escapeHtml(mod.ruleConfig?.ruleName || mod.ruleSystem || "塔模拟通用规则")}</span>
        <span class="lw-sim-preview-badge">即将开启：第 ${st.nextSimNum} 次模拟</span>
      </div>
      <button type="button" class="btn btn-ghost btn-xs" data-lw-jump-step="select_module">
        ← 重选模组
      </button>
    </div>

    <section class="lw-section">
      <div class="lw-section-head">
        <div>
          <h3 class="lw-section-title">② 选择角色（三选一）</h3>
          <span class="muted-text" style="font-size:12px;">决定你在本次模拟中的身份与数值底座</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="lw-open-chat-builder-btn">
          💬 去对话式新建人物卡
        </button>
      </div>

      <div class="lw-origin-tabs" role="tablist">
        <button type="button" class="lw-origin-tab ${st.characterOrigin === "card" ? "active" : ""}" data-lw-origin="card" role="tab" aria-selected="${st.characterOrigin === "card"}">
          <span class="lw-origin-tab-title">🅰️ 通用人物卡（自动适配）</span>
          <span class="lw-origin-tab-sub">选用全局人物卡库，自动映射本模组属性与资源</span>
        </button>
        <button type="button" class="lw-origin-tab ${st.characterOrigin === "existing_npc" ? "active" : ""}" data-lw-origin="existing_npc" role="tab" aria-selected="${st.characterOrigin === "existing_npc"}">
          <span class="lw-origin-tab-title">🅱️ 扮演模组现有人物</span>
          <span class="lw-origin-tab-sub">直接代入模组内既有角色，以第一视角改写命运</span>
        </button>
        <button type="button" class="lw-origin-tab ${st.characterOrigin === "guided_new" ? "active" : ""}" data-lw-origin="guided_new" role="tab" aria-selected="${st.characterOrigin === "guided_new"}">
          <span class="lw-origin-tab-title">🅲 引导新建人物</span>
          <span class="lw-origin-tab-sub">按本模组规则量身捏人，并可存入人物卡库复用</span>
        </button>
      </div>

      <div id="lw-origin-panel">
        ${originPanelHtml}
      </div>
    </section>
  `;
}

// ============================================================
// Step 3: Vision Mode & Tuning Parameters
// ============================================================

function renderStep3VisionConfig(mod, st) {
  const cleanTitle = cleanTitleText(mod.title);
  const charSummary = getCharacterSummaryText(mod, st);

  return `
    <div class="lw-context-bar">
      <div class="lw-context-info">
        <span class="badge badge-gold">📦 《${escapeHtml(cleanTitle)}》· 第 ${st.nextSimNum} 次模拟</span>
        <span class="badge badge-archivist">${escapeHtml(charSummary)}</span>
      </div>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn btn-ghost btn-xs" data-lw-jump-step="select_module">重选模组</button>
        <button type="button" class="btn btn-ghost btn-xs" data-lw-jump-step="select_character">调整角色</button>
      </div>
    </div>

    <section class="lw-section">
      <div class="lw-section-head">
        <h3 class="lw-section-title">③ 认知视野模式（二选一）</h3>
        <span class="muted-text" style="font-size:12px;">决定局内数值隐藏策略与「📖 图鉴」解锁机制</span>
      </div>

      <div class="lw-vision-grid">
        <div class="lw-vision-card ${st.visionMode === "fog" ? "selected-fog" : ""}" data-lw-vision="fog" role="radio" aria-checked="${st.visionMode === "fog"}">
          <div class="lw-vision-title">
            <span>☁️ 迷雾模式（不显数值，图鉴随行为解锁）</span>
            ${st.visionMode === "fog" ? `<span class="badge badge-archivist">已选择</span>` : `<span class="badge">推荐沉浸</span>`}
          </div>
          <div class="lw-vision-desc">
            单屏界面隐藏精确生命值与资源数字，改以六部位解剖色阶与定性状态呈现；仅知晓已接触的人物、地点与线索，「📖 图鉴」随你的探索、对话与检定逐步解锁。
          </div>
        </div>

        <div class="lw-vision-card ${st.visionMode === "omniscient" ? "selected-omni" : ""}" data-lw-vision="omniscient" role="radio" aria-checked="${st.visionMode === "omniscient"}">
          <div class="lw-vision-title">
            <span>👁️ 全知模式（上帝视角，图鉴全开）</span>
            ${st.visionMode === "omniscient" ? `<span class="badge badge-director">已选择</span>` : `<span class="badge">全部公开</span>`}
          </div>
          <div class="lw-vision-desc">
            完整展示各解剖部位精确 HP 与世界资源数值，「📖 图鉴」自开局起全部解锁，可随时查阅完整世界观、人物秘密与幕后笔记（NPC 演出仍严格遵循独立信息隔离）。
          </div>
        </div>
      </div>
    </section>

    <section class="lw-section">
      <div class="lw-section-head">
        <h3 class="lw-section-title">🎛️ 模拟参数与防剧透锚点</h3>
        <span class="muted-text" style="font-size:12px;">实时注入导演、演员与档案员三引擎提示词</span>
      </div>

      <div class="lw-tuning-grid">
        <div class="lw-tuning-card">
          <div class="lw-attr-slider-head">
            <span>⚖️ 规则严格度</span>
            <span class="badge badge-archivist" id="lw-strictness-badge">${st.ruleStrictness} · ${escapeHtml(getStrictnessLabel(st.ruleStrictness))}</span>
          </div>
          <input type="range" class="lw-range" id="lw-strictness-slider" min="0" max="100" step="5" value="${st.ruleStrictness}" />
          <div class="lw-tuning-ends">
            <span>0 · 叙事爽文</span>
            <span>55 · 平衡推荐</span>
            <span>100 · 硬核数值</span>
          </div>
        </div>

        <div class="lw-tuning-card">
          <div class="lw-attr-slider-head">
            <span>🦋 原著偏离度</span>
            <span class="badge badge-forge" id="lw-deviation-badge">${st.canonDeviation} · ${escapeHtml(getDeviationLabel(st.canonDeviation))}</span>
          </div>
          <input type="range" class="lw-range" id="lw-deviation-slider" min="0" max="100" step="5" value="${st.canonDeviation}" />
          <div class="lw-tuning-ends">
            <span>0 · 贴合原著</span>
            <span>50 · 适度推演</span>
            <span>100 · 蝴蝶效应魔改</span>
          </div>
        </div>
      </div>

      <div class="form-group" style="margin-bottom:0;">
        <label for="lw-timeline-anchor">⏳ 原著时间线锚点（防剧透时间切面）</label>
        <input
          type="text"
          id="lw-timeline-anchor"
          value="${escapeHtml(st.timelineAnchor)}"
          placeholder="例如：故事开篇·大典前夜（留空则按模组默认时间点推进）"
        />
        <div class="muted-text" style="margin-top:4px;font-size:11.6px;">
          说明：锚定进入故事的精确时间切面后，AI 导演、NPC 演员与联网考据将严格隔离此时间点之后的原著结局、黑化或阵亡剧透。
        </div>
      </div>

      <div class="lw-optional-grid">
        <div class="lw-optional-card ${st.enableCharacterGrowth ? "is-enabled-growth" : ""}" id="lw-growth-card">
          <div class="lw-optional-head">
            <label class="lw-optional-label" for="wizard-growth-toggle">
              <input type="checkbox" id="wizard-growth-toggle" ${st.enableCharacterGrowth ? "checked" : ""} />
              <span>🌱 开启人物卡成长（可选）</span>
            </label>
          </div>
          <div class="lw-optional-desc">
            获得经验升级、分配属性成长点，并可随时另存为新人物卡。
          </div>
        </div>

        <div class="lw-optional-card ${st.enableRandomEvents ? "is-enabled-events" : ""}" id="lw-random-events-card">
          <div class="lw-optional-head">
            <label class="lw-optional-label" for="wizard-random-events-toggle">
              <input type="checkbox" id="wizard-random-events-toggle" ${st.enableRandomEvents ? "checked" : ""} />
              <span>⚔️ 开启非主线随机事件池（可选，防无聊）</span>
            </label>
            <select
              id="wizard-random-event-frequency"
              class="lw-freq-select"
              aria-label="随机事件频率"
              ${st.enableRandomEvents ? "" : "disabled"}
            >
              <option value="low" ${st.randomEventFrequency === "low" ? "selected" : ""}>低频</option>
              <option value="medium" ${st.randomEventFrequency === "medium" ? "selected" : ""}>中频</option>
              <option value="high" ${st.randomEventFrequency === "high" ? "selected" : ""}>高频</option>
            </select>
          </div>
          <div class="lw-optional-desc">
            可随时触发打怪、搜刮、奇遇等支线遭遇。
          </div>
        </div>
      </div>
    </section>
  `;
}

function getFooterSummaryHtml(mod, st) {
  if (!mod) {
    return `<span class="badge">请先选择一个模组</span>`;
  }
  const cleanTitle = cleanTitleText(mod.title);
  const parts = [`<span class="badge badge-gold">📦 《${escapeHtml(cleanTitle)}》</span>`];

  if (st.step !== "select_module") {
    parts.push(`<span class="badge badge-archivist">${escapeHtml(getCharacterSummaryText(mod, st))}</span>`);
  }
  if (st.step === "configure_vision") {
    const visionText = st.visionMode === "omniscient" ? "👁️ 全知模式" : "☁️ 迷雾模式";
    parts.push(
      `<span class="badge ${st.visionMode === "omniscient" ? "badge-director" : "badge-archivist"}">${visionText}</span>`
    );
    parts.push(`<span class="badge">规则 ${st.ruleStrictness}%</span>`);
    parts.push(`<span class="badge">偏离 ${st.canonDeviation}%</span>`);
    if (st.enableCharacterGrowth) {
      parts.push(`<span class="badge badge-archivist">🌱 角色成长</span>`);
    }
    if (st.enableRandomEvents) {
      const freqText = st.randomEventFrequency === "high" ? "高频" : st.randomEventFrequency === "low" ? "低频" : "中频";
      parts.push(`<span class="badge badge-director">⚔️ 偶遇·${freqText}</span>`);
    }
  }
  return parts.join("");
}

function updateFooterSummaryOnly(mod) {
  const el = document.getElementById("lw-footer-summary");
  if (el && _wizardState) {
    el.innerHTML = getFooterSummaryHtml(mod, _wizardState);
  }
}

function validateStepBeforeNext(stepId, mod, st) {
  if (stepId === "select_module") {
    if (!mod) {
      _appBus?.notify?.("请先选择一个要进入的模组", "warn");
      return false;
    }
    return true;
  }

  if (stepId === "select_character") {
    if (!mod) {
      _appBus?.notify?.("请先选择模组", "warn");
      return false;
    }
    if (st.characterOrigin === "card") {
      const cards = getCharacterCards() || [];
      if (!cards.some((c) => c.id === st.selectedCardId)) {
        _appBus?.notify?.("请先选择一张全局人物卡，或切换至「引导新建人物」", "warn");
        return false;
      }
    } else if (st.characterOrigin === "existing_npc") {
      const npcs = Array.isArray(mod.npcs) ? mod.npcs : [];
      if (!npcs.some((n) => n.id === st.selectedNpcId)) {
        _appBus?.notify?.("本模组没有可选现有人物，请切换其他角色来源", "warn");
        return false;
      }
    }
    return true;
  }

  return true;
}

function handleLaunchConfirm(mod) {
  const st = _wizardState;
  if (!st || !mod) {
    _appBus?.notify?.("请先选择一个模组", "warn");
    return;
  }

  if (!validateStepBeforeNext("select_character", mod, st)) {
    st.step = "select_character";
    renderWizardModal();
    return;
  }

  const cleanTitle = cleanTitleText(mod.title);
  const isClassic = isClassicModule(mod);

  const launchOptions = {
    visionMode: st.visionMode,
    characterOrigin: st.characterOrigin,
    ruleStrictness: Number(st.ruleStrictness) || 55,
    canonDeviation: Number(st.canonDeviation) || 50,
    timelineAnchor: String(st.timelineAnchor || "").trim(),
    enableCharacterGrowth: Boolean(st.enableCharacterGrowth),
    enableRandomEvents: Boolean(st.enableRandomEvents),
    randomEventFrequency: ["low", "medium", "high"].includes(st.randomEventFrequency)
      ? st.randomEventFrequency
      : "medium"
  };

  if (st.characterOrigin === "card") {
    const cards = getCharacterCards() || [];
    const chosen = cards.find((c) => c.id === st.selectedCardId);
    if (!chosen) {
      _appBus?.notify?.("请先选择一张全局人物卡，或切换至「引导新建人物」", "warn");
      st.step = "select_character";
      renderWizardModal();
      return;
    }
    launchOptions.characterCard = chosen;
  } else if (st.characterOrigin === "existing_npc") {
    const npcs = Array.isArray(mod.npcs) ? mod.npcs : [];
    const chosenNpc = npcs.find((n) => n.id === st.selectedNpcId);
    if (!chosenNpc) {
      _appBus?.notify?.("请先选择一位模组现有人物", "warn");
      st.step = "select_character";
      renderWizardModal();
      return;
    }
    launchOptions.existingNpcId = chosenNpc.id;
  } else {
    const g = st.guided;
    const name = String(g.name || "").trim() || mod.playerTemplate?.name || "无铭登塔者";
    const occupation = String(g.occupation || "").trim() || mod.playerTemplate?.occupation || "自由探索者";
    const background = String(g.background || "").trim();
    const traits = splitChineseList(g.traitsText);
    const inventory = splitChineseList(g.inventoryText);
    const attributes = { ...g.attributes };

    const bodyAugments = {};
    if (g.augmentPart && String(g.augmentName || "").trim()) {
      bodyAugments[g.augmentPart] = [
        {
          id: `aug_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: String(g.augmentName).trim(),
          effect: String(g.augmentEffect || "初始随身挂载装备").trim(),
          bonus: Number(g.augmentBonus) || 0
        }
      ];
    }

    launchOptions.customPlayer = {
      name,
      occupation,
      background,
      traits,
      attributes,
      inventory,
      bodyAugments
    };

    if (g.saveToLibrary) {
      try {
        const baseAttributes = buildBaseAttributesFromModuleAttrs(attributes, mod.ruleConfig, isClassic);
        upsertCharacterCard({
          name,
          occupation,
          background,
          traits,
          baseAttributes,
          inventory,
          augments: bodyAugments
        });
      } catch (err) {
        console.warn("[launchWizard] Failed to save character card:", err);
      }
    }
  }

  try {
    const session = createSessionFromModule(mod, launchOptions);
    saveSession(session);
    setActiveSessionId(session.id);

    const simNum = Number(session.simNumber) || st.nextSimNum;
    const modeLabel = st.visionMode === "omniscient" ? "全知模式" : "迷雾模式";
    closeWizard();

    _appBus?.notify?.(`已开启《${cleanTitle}》· 第 ${simNum} 次模拟（${modeLabel}）`, "success");
    if (typeof _appBus?.enterSimulation === "function") {
      _appBus.enterSimulation(session.id);
    } else {
      _appBus?.switchTab?.("play");
    }
    _appBus?.refreshAll?.();
  } catch (err) {
    console.error("[launchWizard] Failed to launch simulation:", err);
    _appBus?.notify?.(`开启模拟失败：${err?.message || "未知错误"}`, "error");
  }
}

function renderWizardModal() {
  if (!_wizardState) return;
  injectWizardStyles();

  const allModules = getModules() || [];
  const st = _wizardState;
  let mod = st.moduleId ? getModuleById(st.moduleId) : null;
  if (!mod && allModules.length > 0 && st.step !== "select_module") {
    mod = allModules[0];
    applyModuleSelectionToState(st, mod);
  }

  let backdrop = document.getElementById("towersim-launch-wizard");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "towersim-launch-wizard";
    backdrop.className = "lw-backdrop";
    document.body.appendChild(backdrop);
  }

  const currentStepIdx = STEPS.findIndex((s) => s.id === st.step);
  const cleanTitle = mod ? cleanTitleText(mod.title) : "";

  let bodyHtml = "";
  if (st.step === "select_module") {
    bodyHtml = renderStep1ModuleSelect(allModules, st);
  } else if (st.step === "select_character" && mod) {
    bodyHtml = renderStep2CharacterSelect(mod, st);
  } else if (st.step === "configure_vision" && mod) {
    bodyHtml = renderStep3VisionConfig(mod, st);
  } else {
    st.step = "select_module";
    bodyHtml = renderStep1ModuleSelect(allModules, st);
  }

  let footerButtonsHtml = "";
  if (st.step === "select_module") {
    footerButtonsHtml = `
      <button type="button" class="btn btn-ghost" id="lw-cancel-btn">取消</button>
      <button type="button" class="btn btn-primary" id="lw-next-btn" ${mod ? "" : "disabled"}>
        下一步 →
      </button>
    `;
  } else if (st.step === "select_character") {
    footerButtonsHtml = `
      <button type="button" class="btn btn-ghost" id="lw-prev-btn">← 上一步</button>
      <button type="button" class="btn btn-primary" id="lw-next-btn">
        下一步 →
      </button>
    `;
  } else {
    footerButtonsHtml = `
      <button type="button" class="btn btn-ghost" id="lw-prev-btn">← 上一步</button>
      <button type="button" class="btn btn-primary" id="lw-launch-btn">
        🗼 进入塔中 · 开始第 ${st.nextSimNum} 次模拟
      </button>
    `;
  }

  backdrop.innerHTML = `
    <div class="lw-dialog" role="dialog" aria-modal="true" aria-labelledby="lw-modal-title">
      <div class="lw-header">
        <div class="lw-header-top">
          <h2 class="lw-header-title" id="lw-modal-title">
            <span>🗼 ${mod && st.step !== "select_module" ? `新建模拟 · 《${escapeHtml(cleanTitle)}》` : "新建模拟 · 三步启程向导"}</span>
            ${
              mod
                ? `<span class="lw-sim-preview-badge">即将开启：第 ${st.nextSimNum} 次模拟</span>`
                : ""
            }
          </h2>
          <button type="button" class="btn btn-ghost btn-sm" id="lw-close-btn" aria-label="关闭向导">✕</button>
        </div>

        <nav class="lw-stepper" aria-label="新建模拟步骤">
          ${STEPS.map((stepMeta, idx) => {
            const isActive = stepMeta.id === st.step;
            const isDone = idx < currentStepIdx;
            const disabled = idx > 0 && !mod;
            return `
              ${idx > 0 ? `<span class="lw-step-arrow" aria-hidden="true">→</span>` : ""}
              <button
                type="button"
                class="lw-step-pill ${isActive ? "is-active" : ""} ${isDone ? "is-done" : ""}"
                data-lw-step-pill="${stepMeta.id}"
                ${disabled ? "disabled" : ""}
                aria-current="${isActive ? "step" : "false"}"
              >
                <span>${isDone ? "✓" : stepMeta.num}</span>
                <span>${stepMeta.shortLabel}</span>
              </button>
            `;
          }).join("")}
        </nav>
      </div>

      <div class="lw-body">
        ${bodyHtml}
      </div>

      <div class="lw-footer">
        <div class="lw-footer-summary" id="lw-footer-summary">
          ${getFooterSummaryHtml(mod, st)}
        </div>
        <div class="lw-footer-actions">
          ${footerButtonsHtml}
        </div>
      </div>
    </div>
  `;

  bindWizardEvents(backdrop, mod, allModules);
}

function bindWizardEvents(backdrop, mod, allModules) {
  const st = _wizardState;
  if (!st) return;
  const isClassic = isClassicModule(mod);

  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeWizard();
  };
  backdrop.querySelector("#lw-close-btn")?.addEventListener("click", closeWizard);
  backdrop.querySelector("#lw-cancel-btn")?.addEventListener("click", closeWizard);

  // Empty-modules shortcut links
  backdrop.querySelectorAll("[data-lw-goto-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.lwGotoTab;
      closeWizard();
      if (target) _appBus?.switchTab?.(target);
    });
  });

  // Interactive Stepper navigation
  backdrop.querySelectorAll("[data-lw-step-pill]").forEach((pill) => {
    pill.addEventListener("click", () => {
      const targetStep = pill.dataset.lwStepPill;
      if (!targetStep || targetStep === st.step) return;
      if (targetStep !== "select_module" && !mod) {
        _appBus?.notify?.("请先选择一个模组", "warn");
        return;
      }
      if (targetStep === "configure_vision" && !validateStepBeforeNext("select_character", mod, st)) {
        return;
      }
      st.step = targetStep;
      renderWizardModal();
    });
  });

  // Jump-step helper buttons (e.g. "← 重选模组", "调整角色")
  backdrop.querySelectorAll("[data-lw-jump-step]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetStep = btn.dataset.lwJumpStep;
      if (targetStep) {
        st.step = targetStep;
        renderWizardModal();
      }
    });
  });

  // Footer Prev / Next / Launch
  backdrop.querySelector("#lw-prev-btn")?.addEventListener("click", () => {
    if (st.step === "configure_vision") {
      st.step = "select_character";
      renderWizardModal();
    } else if (st.step === "select_character") {
      st.step = "select_module";
      renderWizardModal();
    }
  });

  backdrop.querySelector("#lw-next-btn")?.addEventListener("click", () => {
    if (st.step === "select_module") {
      if (!validateStepBeforeNext("select_module", mod, st)) return;
      st.step = "select_character";
      renderWizardModal();
    } else if (st.step === "select_character") {
      if (!validateStepBeforeNext("select_character", mod, st)) return;
      st.step = "configure_vision";
      renderWizardModal();
    }
  });

  backdrop.querySelector("#lw-launch-btn")?.addEventListener("click", () => {
    handleLaunchConfirm(mod);
  });

  // ---- Step 1 events: Module filter & card selection ----
  backdrop.querySelectorAll("[data-lw-mod-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const filter = btn.dataset.lwModFilter;
      if (filter && filter !== st.moduleFilter) {
        st.moduleFilter = filter;
        renderWizardModal();
      }
    });
  });

  backdrop.querySelectorAll("[data-lw-module-id]").forEach((cardEl) => {
    cardEl.addEventListener("click", () => {
      const chosenId = cardEl.dataset.lwModuleId;
      const chosenMod = allModules.find((m) => m.id === chosenId) || getModuleById(chosenId);
      if (!chosenMod) return;
      if (st.moduleId !== chosenMod.id) {
        applyModuleSelectionToState(st, chosenMod);
        renderWizardModal();
      }
    });

    cardEl.addEventListener("dblclick", () => {
      const chosenId = cardEl.dataset.lwModuleId;
      const chosenMod = allModules.find((m) => m.id === chosenId) || getModuleById(chosenId);
      if (!chosenMod) return;
      if (st.moduleId !== chosenMod.id) {
        applyModuleSelectionToState(st, chosenMod);
      }
      st.step = "select_character";
      renderWizardModal();
    });
  });

  // ---- Step 2 events: Origin tabs & character pickers ----
  backdrop.querySelector("#lw-open-chat-builder-btn")?.addEventListener("click", () => {
    closeWizard();
    _appBus?.openCharacterBuilder?.();
  });

  backdrop.querySelectorAll("[data-lw-origin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.lwOrigin;
      if (next && next !== st.characterOrigin) {
        st.characterOrigin = next;
        renderWizardModal();
      }
    });
  });

  backdrop.querySelectorAll("[data-lw-switch-origin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      st.characterOrigin = btn.dataset.lwSwitchOrigin;
      renderWizardModal();
    });
  });

  // Tab A: card pick & delete
  backdrop.querySelectorAll("[data-lw-card-id]").forEach((cardEl) => {
    cardEl.addEventListener("click", (e) => {
      if (e.target.closest("[data-lw-del-card]")) return;
      st.selectedCardId = cardEl.dataset.lwCardId;
      renderWizardModal();
    });
  });

  backdrop.querySelectorAll("[data-lw-del-card]").forEach((delBtn) => {
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = delBtn.dataset.lwDelCard;
      const cards = getCharacterCards() || [];
      const target = cards.find((c) => c.id === id);
      const label = target?.name || "该人物卡";
      if (!window.confirm(`确定要从全局人物卡库中删除「${label}」吗？`)) return;
      deleteCharacterCard(id);
      if (st.selectedCardId === id) {
        const remaining = getCharacterCards() || [];
        st.selectedCardId = remaining[0]?.id || null;
      }
      _appBus?.notify?.(`已删除全局人物卡「${label}」`, "info");
      renderWizardModal();
    });
  });

  // Tab B: NPC pick
  backdrop.querySelectorAll("[data-lw-npc-id]").forEach((npcEl) => {
    npcEl.addEventListener("click", () => {
      st.selectedNpcId = npcEl.dataset.lwNpcId;
      renderWizardModal();
    });
  });

  // Tab C: Guided creator inputs
  backdrop.querySelector("#lw-g-name")?.addEventListener("input", (e) => {
    st.guided.name = e.target.value;
    updateFooterSummaryOnly(mod);
  });
  backdrop.querySelector("#lw-g-occ")?.addEventListener("input", (e) => {
    st.guided.occupation = e.target.value;
  });
  backdrop.querySelector("#lw-g-bg")?.addEventListener("input", (e) => {
    st.guided.background = e.target.value;
  });
  backdrop.querySelector("#lw-g-traits")?.addEventListener("input", (e) => {
    st.guided.traitsText = e.target.value;
  });
  backdrop.querySelector("#lw-g-inv")?.addEventListener("input", (e) => {
    st.guided.inventoryText = e.target.value;
  });
  backdrop.querySelector("#lw-g-aug-part")?.addEventListener("change", (e) => {
    st.guided.augmentPart = e.target.value;
  });
  backdrop.querySelector("#lw-g-aug-name")?.addEventListener("input", (e) => {
    st.guided.augmentName = e.target.value;
  });
  backdrop.querySelector("#lw-g-aug-effect")?.addEventListener("input", (e) => {
    st.guided.augmentEffect = e.target.value;
  });
  backdrop.querySelector("#lw-g-aug-bonus")?.addEventListener("change", (e) => {
    st.guided.augmentBonus = Number(e.target.value) || 0;
  });
  backdrop.querySelector("#lw-g-save-lib")?.addEventListener("change", (e) => {
    st.guided.saveToLibrary = Boolean(e.target.checked);
  });

  backdrop.querySelectorAll("[data-lw-attr-slider]").forEach((slider) => {
    slider.addEventListener("input", (e) => {
      const key = slider.dataset.lwAttrSlider;
      const val = Number(e.target.value);
      st.guided.attributes[key] = val;
      const valEl = Array.from(backdrop.querySelectorAll("[data-lw-attr-val]")).find(
        (el) => el.dataset.lwAttrVal === key
      );
      if (valEl) valEl.textContent = formatModText(val, isClassic);
    });
  });

  backdrop.querySelector("#lw-roll-attrs-btn")?.addEventListener("click", () => {
    if (!mod) return;
    const ruleAttrs = Array.isArray(mod.ruleConfig?.attributes) ? mod.ruleConfig.attributes : [];
    for (const attr of ruleAttrs) {
      if (isClassic) {
        const rolled = (Math.floor(Math.random() * 11) + 6) * 5; // 30..80
        st.guided.attributes[attr.key] = rolled;
      } else {
        const rolled = Math.floor(Math.random() * 6) + 4; // 4..9
        st.guided.attributes[attr.key] = rolled;
      }
    }
    renderWizardModal();
  });

  backdrop.querySelector("#lw-reset-attrs-btn")?.addEventListener("click", () => {
    if (!mod) return;
    const ruleAttrs = Array.isArray(mod.ruleConfig?.attributes) ? mod.ruleConfig.attributes : [];
    const tplAttrs = mod.playerTemplate?.attributes || {};
    for (const attr of ruleAttrs) {
      const defVal = tplAttrs[attr.key] ?? attr.defaultValue ?? (isClassic ? 55 : 6);
      st.guided.attributes[attr.key] = Number.isFinite(Number(defVal)) ? Number(defVal) : isClassic ? 55 : 6;
    }
    renderWizardModal();
  });

  // ---- Step 3 events: Vision mode & tuning sliders ----
  backdrop.querySelectorAll("[data-lw-vision]").forEach((card) => {
    card.addEventListener("click", () => {
      const mode = card.dataset.lwVision;
      if (mode === "fog" || mode === "omniscient") {
        st.visionMode = mode;
        renderWizardModal();
      }
    });
  });

  backdrop.querySelector("#lw-strictness-slider")?.addEventListener("input", (e) => {
    st.ruleStrictness = Number(e.target.value);
    const badge = backdrop.querySelector("#lw-strictness-badge");
    if (badge) badge.textContent = `${st.ruleStrictness} · ${getStrictnessLabel(st.ruleStrictness)}`;
    updateFooterSummaryOnly(mod);
  });

  backdrop.querySelector("#lw-deviation-slider")?.addEventListener("input", (e) => {
    st.canonDeviation = Number(e.target.value);
    const badge = backdrop.querySelector("#lw-deviation-badge");
    if (badge) badge.textContent = `${st.canonDeviation} · ${getDeviationLabel(st.canonDeviation)}`;
    updateFooterSummaryOnly(mod);
  });

  backdrop.querySelector("#lw-timeline-anchor")?.addEventListener("input", (e) => {
    st.timelineAnchor = e.target.value;
  });

  backdrop.querySelector("#wizard-growth-toggle")?.addEventListener("change", (e) => {
    st.enableCharacterGrowth = Boolean(e.target.checked);
    backdrop.querySelector("#lw-growth-card")?.classList.toggle("is-enabled-growth", st.enableCharacterGrowth);
    updateFooterSummaryOnly(mod);
  });

  backdrop.querySelector("#wizard-random-events-toggle")?.addEventListener("change", (e) => {
    st.enableRandomEvents = Boolean(e.target.checked);
    backdrop.querySelector("#lw-random-events-card")?.classList.toggle("is-enabled-events", st.enableRandomEvents);
    const freqSel = backdrop.querySelector("#wizard-random-event-frequency");
    if (freqSel) freqSel.disabled = !st.enableRandomEvents;
    updateFooterSummaryOnly(mod);
  });

  backdrop.querySelector("#wizard-random-event-frequency")?.addEventListener("change", (e) => {
    const val = e.target.value;
    st.randomEventFrequency = ["low", "medium", "high"].includes(val) ? val : "medium";
    updateFooterSummaryOnly(mod);
  });
}

export function initLaunchWizard(appBus) {
  _appBus = appBus;
  injectWizardStyles();
}

export function openLaunchWizard(preselectedModuleId = null, preselectedCardId = null) {
  const allModules = getModules() || [];
  const preselectedMod = preselectedModuleId ? getModuleById(preselectedModuleId) : null;
  const allCards = getCharacterCards() || [];
  const hasValidCard = preselectedCardId ? allCards.some((c) => c.id === preselectedCardId) : false;

  if (preselectedModuleId && !preselectedMod) {
    _appBus?.notify?.("未找到指定模组，已切换至模组选择步骤", "warn");
  }
  if (preselectedCardId && !hasValidCard) {
    _appBus?.notify?.("未找到指定人物卡，已保留默认角色选项", "warn");
  }

  closeWizard();
  _wizardState = createInitialWizardState(preselectedMod, allModules, hasValidCard ? preselectedCardId : null);
  renderWizardModal();

  _escHandler = (e) => {
    if (e.key === "Escape") closeWizard();
  };
  window.addEventListener("keydown", _escHandler);
}
