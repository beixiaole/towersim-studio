// js/ui/modulesView.js
// 🗼 塔模拟 · 模组库 Workspace + .towersim Importer/Exporter + Full Drawer Editor (v2.0)
// Strictly adheres to docs/CONTRACT.md (zero external dependencies, ES Module)

import {
  getModules,
  getModuleById,
  upsertModule,
  deleteModule,
  getBindings,
  createDefaultRuleConfig,
  exportTowerSimPackage,
  importTowerSimPackage,
  stripAngleBrackets
} from '../core/storage.js';
import {
  validateAndNormalizeModule,
  detectAdaptiveRuleConfig,
  RULE_SYSTEM_META
} from '../core/moduleForge.js';
import { verifySingleNpcOnline } from '../core/characterExtractor.js';
import * as sampleData from '../data/sampleModule.js';

let _container = null;
let _bus = null;

const BODY_PART_ORDER = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

const state = {
  filterMode: 'ALL', // 'ALL' | 'TOWER_SIM' | 'CLASSIC' | 'COC7' | 'DND5E' | 'INFINITE'
  searchQuery: '',
  lastImported: null, // { id, title, playMode, ruleName, warning }
  editingModule: null,
  isNewModule: false,
  editorTab: 'basic', // 'basic' | 'rules' | 'player' | 'chapters' | 'npcs' | 'clues' | 'json'
  rawJsonText: '',
  verifyingNpcIndices: new Set()
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getBuiltinSamples() {
  const list = [];
  if (sampleData.SAMPLE_MODULE) list.push(sampleData.SAMPLE_MODULE);
  if (sampleData.CLASSIC_SAMPLE_MODULE) list.push(sampleData.CLASSIC_SAMPLE_MODULE);
  return list;
}

function getSourceMeta(sourceType) {
  switch (sourceType) {
    case 'builtin':
      return { label: '🏛️ 内置官方', cls: 'tag-builtin' };
    case 'novel_forge':
      return { label: '⚡ 工坊铸造', cls: 'tag-forge' };
    default:
      return { label: '✍️ 自定义', cls: 'tag-custom' };
  }
}

function getPlayModeBadgeMeta(mod) {
  const isClassic = mod?.playMode === 'classic_trpg' ||
    (!mod?.playMode && ['COC7', 'DND5E', 'FREE', 'INFINITE'].includes(mod?.ruleSystem));
  if (isClassic) {
    return { label: '🎲 纯跑团', cls: 'mode-classic', isClassic: true };
  }
  return { label: '🗼 类跑团', cls: 'mode-towersim', isClassic: false };
}

function getRuleLabel(mod) {
  if (mod?.ruleConfig?.ruleName) return mod.ruleConfig.ruleName;
  const meta = RULE_SYSTEM_META[mod?.ruleSystem];
  return meta ? meta.shortLabel : (mod?.ruleSystem || '塔模拟通用规则');
}

function syncRuleConfigToPlayerTemplate(mod) {
  if (!mod || !mod.ruleConfig || !mod.playerTemplate) return;
  const isTower = mod.playMode !== 'classic_trpg';
  const nextAttrs = {};
  for (const attr of mod.ruleConfig.attributes || []) {
    nextAttrs[attr.key] = Number(attr.defaultValue) || (isTower ? 6 : 55);
  }
  mod.playerTemplate.attributes = nextAttrs;

  const nextRes = {};
  for (const res of mod.ruleConfig.resources || []) {
    const max = Math.max(1, Number(res.max) || 10);
    const val = Math.max(0, Math.min(max, Number(res.defaultValue) ?? max));
    nextRes[res.key] = {
      key: res.key,
      label: res.label,
      value: val,
      max,
      color: res.color || '#10b981'
    };
  }
  mod.playerTemplate.resources = nextRes;
}

function injectModulesStyles() {
  if (document.getElementById('modules-view-styles')) return;
  const style = document.createElement('style');
  style.id = 'modules-view-styles';
  style.textContent = `
    .mods-wrap {
      display: flex;
      flex-direction: column;
      gap: 15px;
      color: var(--text-primary, #e8ecf4);
      padding: 4px 2px 24px;
    }
    .mods-topbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      background: var(--bg-card, #181c2b);
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      border-radius: 14px;
    }
    .mods-topbar h2 {
      margin: 0;
      font-size: 1.25rem;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      font-family: var(--font-serif, serif);
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .mods-topbar-sub {
      margin: 4px 0 0;
      font-size: 0.84rem;
      color: var(--text-muted, #94a3b8);
    }
    .mods-top-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }

    /* Drag & Drop Import Zone */
    .mods-dropzone {
      border: 1.5px dashed rgba(214, 181, 118, 0.35);
      border-radius: 12px;
      padding: 12px 16px;
      background: rgba(214, 181, 118, 0.04);
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      transition: all 0.2s;
      cursor: pointer;
    }
    .mods-dropzone:hover, .mods-dropzone.drag-over {
      border-color: #f0cfa0;
      background: rgba(214, 181, 118, 0.12);
      box-shadow: 0 0 0 2px rgba(214, 181, 118, 0.2);
    }
    .mods-dropzone-text {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 0.84rem;
      color: #cbd5e1;
    }
    .mods-imported-banner {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 16px;
      border-radius: 12px;
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(16, 185, 129, 0.4);
      color: #a7f3d0;
      font-size: 0.85rem;
    }

    .mods-filter-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .mods-filter-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .mods-pill {
      padding: 6px 12px;
      border-radius: 999px;
      border: 1px solid var(--border-color, #2a354d);
      background: var(--bg-card, #141925);
      color: var(--text-muted, #94a3b8);
      font-size: 0.79rem;
      font-weight: 600;
      cursor: pointer;
    }
    .mods-pill.active {
      background: rgba(124, 92, 255, 0.2);
      border-color: var(--accent, #7c5cff);
      color: #ede9fe;
    }
    .mods-search {
      min-width: 220px;
      max-width: 300px;
      background: var(--bg-input, #0d111a);
      border: 1px solid var(--border-color, #2a354d);
      border-radius: 9px;
      color: var(--text-primary, #e8ecf4);
      padding: 7px 12px;
      font-size: 0.85rem;
      outline: none;
    }
    .mods-search:focus {
      border-color: var(--accent, #7c5cff);
    }

    /* Module Cards Grid */
    .mods-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
      gap: 16px;
    }
    .mod-card {
      background: var(--bg-card, #181c2b);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      border-radius: 14px;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      transition: transform 0.18s, border-color 0.2s, box-shadow 0.2s;
    }
    .mod-card:hover {
      border-color: var(--border-gold, rgba(214, 181, 118, 0.45));
      box-shadow: 0 10px 26px rgba(0, 0, 0, 0.28);
      transform: translateY(-2px);
    }
    .mod-card-badges {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .mod-card-badges-left {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
    }
    .mod-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 0.73rem;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
    }
    .mode-towersim {
      background: rgba(214, 181, 118, 0.18);
      color: #f0cfa0;
      border: 1px solid rgba(214, 181, 118, 0.45);
    }
    .mode-classic {
      background: rgba(16, 185, 129, 0.15);
      color: #6ee7b7;
      border: 1px solid rgba(16, 185, 129, 0.35);
    }
    .rule-name-badge {
      background: rgba(124, 92, 255, 0.14);
      color: #ddd6fe;
      border: 1px solid rgba(124, 92, 255, 0.32);
      font-weight: 600;
      max-width: 190px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tag-builtin { background: rgba(245, 158, 11, 0.14); color: #fcd34d; }
    .tag-forge { background: rgba(56, 189, 248, 0.16); color: #7dd3fc; }
    .tag-custom { background: rgba(148, 163, 184, 0.16); color: #cbd5e1; }

    .mod-card-title {
      margin: 0;
      font-size: 1.06rem;
      font-weight: 700;
      line-height: 1.35;
      color: var(--text-primary, #f1f5f9);
    }
    .mod-card-genre {
      font-size: 0.77rem;
      color: var(--text-muted, #94a3b8);
    }
    .mod-card-summary {
      font-size: 0.83rem;
      line-height: 1.55;
      color: #cbd5e1;
      display: -webkit-box;
      -webkit-line-clamp: 3;
      -webkit-box-orient: vertical;
      overflow: hidden;
      min-height: 3.8em;
    }
    .mod-card-stats {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 0.75rem;
      color: var(--text-muted, #94a3b8);
    }
    .mod-stat-pill {
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      padding: 3px 7px;
      border-radius: 7px;
    }
    .mod-card-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      margin-top: auto;
      padding-top: 10px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
    }

    /* Buttons */
    .mods-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      padding: 7px 11px;
      border-radius: 8px;
      font-size: 0.81rem;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--border-color, #2a354d);
      background: rgba(255, 255, 255, 0.04);
      color: var(--text-primary, #e8ecf4);
      transition: all 0.16s;
    }
    .mods-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(124, 92, 255, 0.55);
    }
    .mods-btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .mods-btn-primary {
      background: linear-gradient(135deg, #7c5cff, #5b3df5);
      border-color: transparent;
      color: #fff;
    }
    .mods-btn-gold {
      background: linear-gradient(135deg, #d6b576, #b88c42);
      border-color: transparent;
      color: #141724;
    }
    .mods-btn-play {
      background: linear-gradient(135deg, #10b981, #059669);
      border-color: transparent;
      color: #fff;
      flex: 1 1 auto;
    }
    .mods-btn-play:hover { filter: brightness(1.08); }
    .mods-btn-danger {
      color: #fca5a5;
      border-color: rgba(239, 68, 68, 0.35);
      background: rgba(239, 68, 68, 0.08);
    }
    .mods-btn-danger:hover {
      background: rgba(239, 68, 68, 0.2);
      border-color: rgba(239, 68, 68, 0.6);
    }
    .mods-btn-sm {
      padding: 5px 9px;
      font-size: 0.76rem;
    }

    /* Drawer Editor */
    .mods-drawer-backdrop {
      position: fixed;
      inset: 0;
      z-index: 900;
      background: rgba(5, 8, 15, 0.74);
      backdrop-filter: blur(4px);
      display: flex;
      justify-content: flex-end;
    }
    .mods-drawer {
      width: min(880px, 96vw);
      height: 100vh;
      background: var(--bg-surface, #141724);
      border-left: 1px solid var(--border-gold, rgba(214, 181, 118, 0.42));
      display: flex;
      flex-direction: column;
      box-shadow: -16px 0 42px rgba(0, 0, 0, 0.55);
    }
    .mods-drawer-header {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border-color, #252f44);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .mods-drawer-header h3 {
      margin: 0;
      font-size: 1.08rem;
      font-weight: 700;
    }
    .mods-drawer-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      padding: 10px 20px;
      background: rgba(0, 0, 0, 0.18);
      border-bottom: 1px solid var(--border-color, #252f44);
    }
    .mods-drawer-tab {
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-muted, #94a3b8);
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .mods-drawer-tab.active {
      background: rgba(124, 92, 255, 0.2);
      border-color: rgba(124, 92, 255, 0.5);
      color: #ede9fe;
    }
    .mods-drawer-body {
      flex: 1;
      overflow-y: auto;
      padding: 18px 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .mods-drawer-footer {
      padding: 14px 20px;
      border-top: 1px solid var(--border-color, #252f44);
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 9px;
      background: rgba(0, 0, 0, 0.16);
    }
    .mods-field label {
      display: block;
      font-size: 0.76rem;
      font-weight: 600;
      color: var(--text-muted, #94a3b8);
      margin-bottom: 4px;
    }
    .mods-input, .mods-select, .mods-textarea {
      width: 100%;
      box-sizing: border-box;
      background: var(--bg-input, #0b0f18);
      border: 1px solid var(--border-color, #2a354d);
      border-radius: 8px;
      color: var(--text-primary, #e8ecf4);
      padding: 8px 11px;
      font-size: 0.85rem;
      font-family: inherit;
      outline: none;
    }
    .mods-input:focus, .mods-select:focus, .mods-textarea:focus {
      border-color: var(--accent, #7c5cff);
    }
    .mods-textarea { resize: vertical; line-height: 1.55; }
    .mods-grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .mods-grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 10px;
    }
    .mods-rule-row {
      display: grid;
      grid-template-columns: 110px 1fr 78px 34px;
      gap: 7px;
      align-items: center;
    }
    .mods-res-row {
      display: grid;
      grid-template-columns: 110px 78px 78px 50px 34px;
      gap: 7px;
      align-items: center;
    }
    @media (max-width: 640px) {
      .mods-grid-2, .mods-grid-3, .mods-rule-row, .mods-res-row { grid-template-columns: 1fr; }
    }
    .mods-subcard {
      background: var(--bg-card, #141925);
      border: 1px solid var(--border-color, #252f44);
      border-radius: 11px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .mods-subcard-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .mods-secret-box {
      background: rgba(239, 68, 68, 0.08);
      border: 1px solid rgba(239, 68, 68, 0.3);
      border-radius: 8px;
      padding: 9px 11px;
    }
    .mods-secret-box label {
      display: block;
      font-size: 0.76rem;
      font-weight: 700;
      color: #fca5a5;
      margin-bottom: 4px;
    }
    .mods-facts-box {
      background: rgba(56, 189, 248, 0.08);
      border: 1px solid rgba(56, 189, 248, 0.28);
      border-radius: 8px;
      padding: 9px 11px;
    }
    .mods-facts-box label {
      display: block;
      font-size: 0.76rem;
      font-weight: 700;
      color: #7dd3fc;
      margin-bottom: 4px;
    }

    /* Deep RP Persona Card inside NPC editor */
    .mods-rp-box {
      background: rgba(124, 92, 255, 0.06);
      border: 1px solid rgba(124, 92, 255, 0.28);
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .mods-rp-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(124, 92, 255, 0.2);
      font-size: 0.82rem;
      font-weight: 700;
      color: #ddd6fe;
    }
    .mods-rp-sub {
      font-size: 0.72rem;
      font-weight: 500;
      color: var(--text-muted, #94a3b8);
    }

    /* Collapsible Behavior Ledger Viewer */
    .mods-ledger-details {
      background: rgba(214, 181, 118, 0.05);
      border: 1px solid rgba(214, 181, 118, 0.26);
      border-radius: 10px;
      padding: 9px 12px;
    }
    .mods-ledger-details > summary {
      cursor: pointer;
      list-style: none;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      font-size: 0.8rem;
      font-weight: 700;
      color: #f0cfa0;
      user-select: none;
    }
    .mods-ledger-details > summary::-webkit-details-marker {
      display: none;
    }
    .mods-ledger-body {
      margin-top: 10px;
      padding-top: 9px;
      border-top: 1px solid rgba(214, 181, 118, 0.16);
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 0.78rem;
      color: #cbd5e1;
      line-height: 1.5;
    }
    .mods-ledger-sec-title {
      font-size: 0.74rem;
      font-weight: 700;
      color: #e2c58f;
      margin-bottom: 4px;
    }
    .mods-ledger-list {
      margin: 0;
      padding-left: 16px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .mods-seg-tag {
      display: inline-block;
      font-size: 0.69rem;
      font-weight: 700;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(214, 181, 118, 0.16);
      color: #f0cfa0;
      margin-right: 5px;
    }
    .mods-ledger-quote {
      padding: 5px 9px;
      border-left: 2px solid rgba(214, 181, 118, 0.55);
      background: rgba(0, 0, 0, 0.18);
      border-radius: 0 6px 6px 0;
      font-style: italic;
      color: #e2e8f0;
    }

    /* Online Canon Verification & Comparison Box */
    .mods-verify-box {
      background: rgba(56, 189, 248, 0.06);
      border: 1px solid rgba(56, 189, 248, 0.3);
      border-radius: 10px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .mods-verify-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 7px;
      border-bottom: 1px solid rgba(56, 189, 248, 0.2);
    }
    .mods-verify-title {
      font-size: 0.82rem;
      font-weight: 700;
      color: #bae6fd;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .mods-verify-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }
    .mods-vbadge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      font-size: 0.7rem;
      font-weight: 700;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid transparent;
    }
    .mods-vbadge.is-verified {
      background: rgba(16, 185, 129, 0.16);
      border-color: rgba(16, 185, 129, 0.42);
      color: #6ee7b7;
    }
    .mods-vbadge.is-applied {
      background: rgba(214, 181, 118, 0.2);
      border-color: rgba(214, 181, 118, 0.5);
      color: #fde68a;
    }
    .mods-vbadge.is-warn {
      background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.42);
      color: #fcd34d;
    }
    .mods-vbadge.is-muted {
      background: rgba(148, 163, 184, 0.14);
      border-color: rgba(148, 163, 184, 0.28);
      color: #cbd5e1;
    }
    .mods-vbadge.is-score-high {
      background: rgba(16, 185, 129, 0.16);
      border-color: rgba(16, 185, 129, 0.4);
      color: #6ee7b7;
    }
    .mods-vbadge.is-score-mid {
      background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.4);
      color: #fcd34d;
    }
    .mods-vbadge.is-score-low {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(239, 68, 68, 0.42);
      color: #fca5a5;
    }
    .mods-btn-verify {
      background: rgba(56, 189, 248, 0.15);
      border-color: rgba(56, 189, 248, 0.48);
      color: #bae6fd;
    }
    .mods-btn-verify:hover:not(:disabled) {
      background: rgba(56, 189, 248, 0.26);
      border-color: #7dd3fc;
    }
    .mods-btn-apply {
      background: linear-gradient(135deg, #10b981, #0ea5e9);
      border-color: transparent;
      color: #ffffff;
    }
    .mods-btn-apply:hover:not(:disabled) {
      filter: brightness(1.08);
    }
    .mods-verify-body {
      display: flex;
      flex-direction: column;
      gap: 7px;
      font-size: 0.79rem;
      line-height: 1.5;
      color: #cbd5e1;
    }
    .mods-verify-summary {
      padding: 8px 10px;
      border-radius: 8px;
      background: rgba(11, 15, 24, 0.6);
      border: 1px solid rgba(56, 189, 248, 0.18);
      color: #e2e8f0;
    }
    .mods-verify-sources {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .mods-verify-source-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 6px;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.25);
      color: #7dd3fc;
      font-size: 0.73rem;
      text-decoration: none;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .mods-verify-source-link:hover {
      background: rgba(56, 189, 248, 0.22);
      text-decoration: underline;
    }
    .mods-verify-diff-list {
      margin: 0;
      padding-left: 16px;
      color: #fde68a;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .mods-verify-suggest-box {
      padding: 7px 10px;
      border-radius: 8px;
      background: rgba(16, 185, 129, 0.08);
      border: 1px solid rgba(16, 185, 129, 0.26);
      color: #a7f3d0;
    }
    .mods-npc-head-badges {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
      margin-left: 6px;
    }
    .mods-spoiler-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.71rem;
      font-weight: 600;
      background: rgba(245, 158, 11, 0.13);
      border: 1px solid rgba(245, 158, 11, 0.38);
      color: #fde68a;
    }
    .mods-spoiler-details {
      padding: 6px 10px;
      border-radius: 8px;
      background: rgba(245, 158, 11, 0.08);
      border: 1px solid rgba(245, 158, 11, 0.28);
    }
    .mods-spoiler-details summary {
      cursor: pointer;
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 0.74rem;
      color: #fde68a;
      user-select: none;
    }
    .mods-spoiler-details summary::-webkit-details-marker {
      display: none;
    }
    .mods-empty {
      text-align: center;
      padding: 48px 20px;
      color: var(--text-muted, #94a3b8);
      border: 1px dashed var(--border-color, #2a354d);
      border-radius: 14px;
    }
  `;
  document.head.appendChild(style);
}

function createBlankCustomModule() {
  return validateAndNormalizeModule({
    id: `mod_custom_${Date.now().toString(36)}`,
    title: '未命名塔模拟剧本',
    playMode: 'tower_sim',
    ruleSystem: 'TOWERSIM',
    ruleConfig: typeof createDefaultRuleConfig === 'function' ? createDefaultRuleConfig('tower_sim') : undefined,
    genre: '类跑团原创冒险',
    summary: '请在此编写剧本简介，吸引探索者踏入你亲手编织的世界。',
    worldSetting: '请描述世界观背景、主要舞台与隐藏的异常现象。',
    openingNarration: '暮色降临，你收到了一封来自未知委托人的密信，一段命运之旅就此展开……',
    sourceType: 'custom',
    createdAt: new Date().toISOString()
  });
}

function exportModuleAsTowerSim(mod) {
  const normalized = preserveNpcExtensions(mod, validateAndNormalizeModule(mod));
  const { filename, content } = exportTowerSimPackage(normalized);
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  _bus?.notify?.(`已导出模组包「${filename}」！`, 'success');
}

function splitCommaList(str) {
  return String(str || '')
    .split(/[,，、;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitLineList(str) {
  return String(str || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeSuggestedList(val, splitCommas = false) {
  if (Array.isArray(val)) {
    return val.map((s) => String(s || '').trim()).filter(Boolean);
  }
  if (typeof val === 'string' && val.trim()) {
    return splitCommas ? splitCommaList(val) : splitLineList(val);
  }
  return [];
}

function ensureNpcRpProfile(npc) {
  if (!npc || typeof npc !== 'object') return null;
  if (!npc.rpProfile || typeof npc.rpProfile !== 'object' || Array.isArray(npc.rpProfile)) {
    npc.rpProfile = {
      coreTraits: npc.personality
        ? String(npc.personality).split(/[，,、；;。\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 4)
        : [],
      surfaceVsInner: '',
      speechPattern: npc.speechStyle || '',
      sampleQuotes: [],
      behavioralPatterns: [],
      valuesAndTaboos: [],
      rpDirectives: []
    };
    return npc.rpProfile;
  }

  const rp = npc.rpProfile;
  if (!Array.isArray(rp.coreTraits)) {
    rp.coreTraits = typeof rp.coreTraits === 'string' ? splitCommaList(rp.coreTraits) : [];
  }
  if (typeof rp.surfaceVsInner !== 'string') {
    if (rp.surfaceVsInner && typeof rp.surfaceVsInner === 'object') {
      const s = rp.surfaceVsInner.surface ? `表：${rp.surfaceVsInner.surface}` : '';
      const i = rp.surfaceVsInner.inner ? `里：${rp.surfaceVsInner.inner}` : '';
      rp.surfaceVsInner = [s, i].filter(Boolean).join(' ｜ ');
    } else {
      rp.surfaceVsInner = '';
    }
  }
  if (typeof rp.speechPattern !== 'string') {
    if (rp.speechPattern && typeof rp.speechPattern === 'object') {
      rp.speechPattern = Object.values(rp.speechPattern)
        .map((v) => (Array.isArray(v) ? v.join('、') : String(v || '').trim()))
        .filter(Boolean)
        .join('；');
    } else {
      rp.speechPattern = rp.speechPattern ? String(rp.speechPattern) : (npc.speechStyle || '');
    }
  }
  if (!Array.isArray(rp.sampleQuotes)) {
    rp.sampleQuotes = typeof rp.sampleQuotes === 'string' ? splitLineList(rp.sampleQuotes) : [];
  }
  if (!Array.isArray(rp.behavioralPatterns)) {
    rp.behavioralPatterns = typeof rp.behavioralPatterns === 'string' ? splitLineList(rp.behavioralPatterns) : [];
  }
  if (!Array.isArray(rp.valuesAndTaboos)) {
    if (typeof rp.valuesAndTaboos === 'string') {
      rp.valuesAndTaboos = splitLineList(rp.valuesAndTaboos);
    } else if (rp.valuesAndTaboos && typeof rp.valuesAndTaboos === 'object') {
      const vals = normalizeSuggestedList(rp.valuesAndTaboos.values);
      const tabs = normalizeSuggestedList(rp.valuesAndTaboos.taboos);
      rp.valuesAndTaboos = [
        ...vals.map((v) => (v.startsWith('信条') || v.startsWith('价值') ? v : `信条：${v}`)),
        ...tabs.map((t) => (t.startsWith('禁忌') || t.startsWith('底线') ? t : `禁忌：${t}`))
      ];
    } else {
      rp.valuesAndTaboos = [];
    }
  }
  if (!Array.isArray(rp.rpDirectives)) {
    rp.rpDirectives = typeof rp.rpDirectives === 'string' ? splitLineList(rp.rpDirectives) : [];
  }
  return rp;
}

function preserveNpcExtensions(sourceMod, normalizedMod) {
  if (!sourceMod || !normalizedMod || !Array.isArray(sourceMod.npcs) || !Array.isArray(normalizedMod.npcs)) {
    return normalizedMod;
  }
  normalizedMod.npcs.forEach((normNpc, idx) => {
    const srcNpc = sourceMod.npcs.find((s) => s && normNpc && s.id === normNpc.id) || sourceMod.npcs[idx];
    if (!srcNpc || typeof srcNpc !== 'object') return;
    if (srcNpc.rpProfile && typeof srcNpc.rpProfile === 'object' && !normNpc.rpProfile) {
      normNpc.rpProfile = deepClone(srcNpc.rpProfile);
    }
    if (srcNpc.behaviorLedger && typeof srcNpc.behaviorLedger === 'object' && !normNpc.behaviorLedger) {
      normNpc.behaviorLedger = deepClone(srcNpc.behaviorLedger);
    }
    if (srcNpc.webVerification && typeof srcNpc.webVerification === 'object' && !normNpc.webVerification) {
      normNpc.webVerification = deepClone(srcNpc.webVerification);
    }
  });
  return normalizedMod;
}

function hasSuggestedPatch(wv) {
  if (!wv || typeof wv !== 'object' || !wv.suggestedPatch || typeof wv.suggestedPatch !== 'object') {
    return false;
  }
  const p = wv.suggestedPatch;
  const traits = normalizeSuggestedList(p.coreTraitsAdd, true);
  const pubText = Array.isArray(p.publicInfoAppend)
    ? p.publicInfoAppend.map((s) => String(s || '').trim()).filter(Boolean).join('；')
    : String(p.publicInfoAppend || '').trim();
  const dirs = normalizeSuggestedList(p.rpDirectivesAppend, false);
  return traits.length > 0 || pubText.length > 0 || dirs.length > 0;
}

function getVerificationStatusMeta(wv) {
  if (!wv || typeof wv !== 'object') {
    return { label: '未核验', cls: 'is-muted' };
  }
  const st = String(wv.status || '').toLowerCase();
  if (st === 'applied') return { label: '✨ 已采纳参考建议', cls: 'is-applied' };
  if (st === 'verified' || st === 'matched' || (wv.matched === true && !st)) {
    return { label: '✅ 联网核验匹配', cls: 'is-verified' };
  }
  if (st === 'mismatch' || st === 'needs_review' || st === 'partial' || st === 'diff') {
    return { label: '⚠️ 存在差异待审阅', cls: 'is-warn' };
  }
  if (st === 'offline' || st === 'error') {
    return { label: '⚠️ 离线/检索受限', cls: 'is-warn' };
  }
  if (st === 'not_found' || st === 'unmatched' || wv.matched === false) {
    return { label: '🔎 未命中外部条目', cls: 'is-muted' };
  }
  return { label: `已核验 (${wv.status})`, cls: 'is-verified' };
}

function formatLedgerEntry(entry, kind) {
  if (typeof entry === 'string') {
    return { segLabel: '', text: entry.trim() };
  }
  if (entry && typeof entry === 'object') {
    const segIdx = entry.segmentIndex ?? entry.segment ?? entry.chunkIndex;
    const segLabel = Number.isFinite(Number(segIdx))
      ? `第 ${Number(segIdx) + 1} 段`
      : (segIdx ? String(segIdx) : '');
    const text = kind === 'quote'
      ? String(entry.quote ?? entry.line ?? entry.text ?? entry.content ?? '').trim()
      : String(entry.action ?? entry.summary ?? entry.behavior ?? entry.event ?? entry.description ?? entry.text ?? '').trim();
    return { segLabel, text };
  }
  return { segLabel: '', text: '' };
}

function renderNpcBehaviorLedgerHtml(ledger) {
  if (!ledger || typeof ledger !== 'object') return '';
  const actions = (Array.isArray(ledger.actions) ? ledger.actions : [])
    .map((e) => formatLedgerEntry(e, 'action'))
    .filter((e) => e.text);
  const quotes = (Array.isArray(ledger.quotes) ? ledger.quotes : [])
    .map((e) => formatLedgerEntry(e, 'quote'))
    .filter((e) => e.text);
  const emotions = (Array.isArray(ledger.emotions) ? ledger.emotions : [])
    .map((e) => (typeof e === 'string' ? e.trim() : String(e?.emotion ?? e?.text ?? '').trim()))
    .filter(Boolean);
  const segIndices = Array.isArray(ledger.segmentIndices)
    ? ledger.segmentIndices.map((n) => Number(n)).filter((n) => Number.isFinite(n))
    : [];
  const appearances = Number.isFinite(Number(ledger.appearances))
    ? Number(ledger.appearances)
    : Math.max(segIndices.length, actions.length > 0 || quotes.length > 0 ? 1 : 0);

  return `
    <details class="mods-ledger-details">
      <summary>
        <span>📚 原著行为账本（只读归档 · 出场 ${appearances} 次 · ${actions.length} 条行为 · ${quotes.length} 句原著台词）</span>
        <span style="font-size:0.72rem;color:var(--text-muted,#94a3b8);">点击展开 / 收起 ▾</span>
      </summary>
      <div class="mods-ledger-body">
        ${segIndices.length > 0 ? `
          <div>
            <span class="mods-ledger-sec-title">覆盖原文段落：</span>
            ${segIndices.map((s) => `<span class="mods-seg-tag">#${s + 1}</span>`).join('')}
          </div>
        ` : ''}
        ${actions.length > 0 ? `
          <div>
            <div class="mods-ledger-sec-title">🧭 分段关键行为记录（${actions.length}）</div>
            <ul class="mods-ledger-list">
              ${actions.map((a) => `
                <li>${a.segLabel ? `<span class="mods-seg-tag">${escapeHtml(a.segLabel)}</span>` : ''}${escapeHtml(a.text)}</li>
              `).join('')}
            </ul>
          </div>
        ` : ''}
        ${quotes.length > 0 ? `
          <div>
            <div class="mods-ledger-sec-title">💬 原著典型台词摘录（${quotes.length}）</div>
            <div style="display:flex;flex-direction:column;gap:5px;">
              ${quotes.map((q) => `
                <div class="mods-ledger-quote">${q.segLabel ? `<span class="mods-seg-tag">${escapeHtml(q.segLabel)}</span>` : ''}“${escapeHtml(q.text)}”</div>
              `).join('')}
            </div>
          </div>
        ` : ''}
        ${emotions.length > 0 ? `
          <div>
            <span class="mods-ledger-sec-title">🎭 情绪与状态轨迹：</span>
            <span>${escapeHtml(emotions.join(' → '))}</span>
          </div>
        ` : ''}
        ${actions.length === 0 && quotes.length === 0 && emotions.length === 0 ? `
          <div style="color:var(--text-muted,#94a3b8);">暂无分段行动与台词摘录明细。</div>
        ` : ''}
      </div>
    </details>
  `;
}

function renderNpcWebVerificationHtml(npc, idx) {
  const wv = npc.webVerification && typeof npc.webVerification === 'object' ? npc.webVerification : null;
  const isVerifying = state.verifyingNpcIndices.has(idx);
  const statusMeta = getVerificationStatusMeta(wv);
  const hasScore = wv && typeof wv.accuracyScore === 'number' && Number.isFinite(wv.accuracyScore);
  const scoreCls = hasScore
    ? (wv.accuracyScore >= 80 ? 'is-score-high' : wv.accuracyScore >= 50 ? 'is-score-mid' : 'is-score-low')
    : '';
  const canApplyPatch = Boolean(wv && hasSuggestedPatch(wv) && wv.status !== 'applied');

  const sources = Array.isArray(wv?.sources) ? wv.sources : [];
  const differences = Array.isArray(wv?.differences)
    ? wv.differences.map((d) => String(d || '').trim()).filter(Boolean)
    : [];
  const spoilerWarnings = Array.isArray(wv?.spoilerWarnings)
    ? wv.spoilerWarnings.map((w) => String(w || '').trim()).filter(Boolean)
    : [];
  const suggestedEditsList = normalizeSuggestedList(wv?.suggestedEdits, false);
  const patch = wv?.suggestedPatch && typeof wv.suggestedPatch === 'object' ? wv.suggestedPatch : null;
  const patchTraits = patch ? normalizeSuggestedList(patch.coreTraitsAdd, true) : [];
  const patchPub = patch
    ? (Array.isArray(patch.publicInfoAppend)
        ? patch.publicInfoAppend.map((s) => String(s || '').trim()).filter(Boolean).join('；')
        : String(patch.publicInfoAppend || '').trim())
    : '';
  const patchDirs = patch ? normalizeSuggestedList(patch.rpDirectivesAppend, false) : [];

  return `
    <div class="mods-verify-box">
      <div class="mods-verify-head">
        <div class="mods-verify-title">
          <span>🌐 联网角色核验与参考对比</span>
          <span class="mods-vbadge ${statusMeta.cls}">${escapeHtml(statusMeta.label)}</span>
          ${hasScore ? `<span class="mods-vbadge ${scoreCls}">契合度 ${wv.accuracyScore}%</span>` : ''}
          ${spoilerWarnings.length > 0 ? `<span class="mods-spoiler-pill">🛡️ 已自动隔离 ${spoilerWarnings.length} 条未来时间线剧透</span>` : ''}
        </div>
        <div class="mods-verify-actions">
          <button
            type="button"
            class="mods-btn mods-btn-sm mods-btn-verify"
            data-drawer-action="verify-npc-online"
            data-idx="${idx}"
            ${isVerifying ? 'disabled' : ''}
          >
            ${isVerifying ? '⏳ 正在联网核验...' : '🔍 联网核验此角色'}
          </button>
          ${canApplyPatch ? `
            <button
              type="button"
              class="mods-btn mods-btn-sm mods-btn-apply"
              data-drawer-action="apply-npc-patch"
              data-idx="${idx}"
              ${isVerifying ? 'disabled' : ''}
            >
              ✨ 一键采纳参考建议
            </button>
          ` : ''}
        </div>
      </div>

      ${wv ? `
        <div class="mods-verify-body">
          ${spoilerWarnings.length > 0 ? `
            <details class="mods-spoiler-details">
              <summary>
                <span>🛡️ 已自动隔离 ${spoilerWarnings.length} 条未来时间线剧透（未写入角色人设卡）</span>
                <span style="font-size:0.7rem;opacity:0.8;">展开查看 ▾</span>
              </summary>
              <ul class="mods-verify-diff-list" style="margin-top:6px;">
                ${spoilerWarnings.map((sw) => `<li>${escapeHtml(sw)}</li>`).join('')}
              </ul>
            </details>
          ` : ''}
          ${wv.query ? `
            <div style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">
              🔎 检索词：<code>${escapeHtml(wv.query)}</code>
            </div>
          ` : ''}

          ${wv.onlineSummary ? `
            <div class="mods-verify-summary">
              <div style="font-size:0.72rem;font-weight:700;color:#7dd3fc;margin-bottom:3px;">📖 联网原著设定摘要</div>
              <div>${escapeHtml(wv.onlineSummary)}</div>
            </div>
          ` : ''}

          ${sources.length > 0 ? `
            <div>
              <div style="font-size:0.72rem;font-weight:700;color:#94a3b8;margin-bottom:4px;">🔗 参考来源（${sources.length}）</div>
              <div class="mods-verify-sources">
                ${sources.map((src) => {
                  const title = typeof src === 'string' ? src : (src?.title || src?.url || '参考链接');
                  const url = typeof src === 'string' ? (/^https?:\/\//i.test(src) ? src : '') : (src?.url || '');
                  if (url && /^https?:\/\//i.test(url)) {
                    return `<a class="mods-verify-source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(title)}">↗ ${escapeHtml(title)}</a>`;
                  }
                  return `<span class="mods-verify-source-link" title="${escapeHtml(title)}">📄 ${escapeHtml(title)}</span>`;
                }).join('')}
              </div>
            </div>
          ` : ''}

          ${differences.length > 0 ? `
            <div>
              <div style="font-size:0.72rem;font-weight:700;color:#fcd34d;margin-bottom:3px;">⚖️ 与当前人设卡的差异点（${differences.length}）</div>
              <ul class="mods-verify-diff-list">
                ${differences.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}

          ${suggestedEditsList.length > 0 ? `
            <div class="mods-verify-suggest-box">
              <div style="font-size:0.72rem;font-weight:700;color:#6ee7b7;margin-bottom:3px;">💡 修改与校准建议</div>
              ${suggestedEditsList.map((line) => `<div>• ${escapeHtml(line)}</div>`).join('')}
            </div>
          ` : ''}

          ${canApplyPatch ? `
            <div style="font-size:0.74rem;padding:7px 10px;border-radius:8px;background:rgba(16,185,129,0.06);border:1px dashed rgba(16,185,129,0.35);color:#cbd5e1;">
              <div style="font-weight:700;color:#6ee7b7;margin-bottom:3px;">📦 点击「✨ 一键采纳参考建议」将自动合并以下增量补丁：</div>
              ${patchTraits.length > 0 ? `<div>• 补充核心特质：<strong>${escapeHtml(patchTraits.join('、'))}</strong></div>` : ''}
              ${patchPub ? `<div>• 公开信息追加：${escapeHtml(patchPub)}</div>` : ''}
              ${patchDirs.length > 0 ? `<div>• 扮演指令补充：${escapeHtml(patchDirs.join('；'))}</div>` : ''}
            </div>
          ` : ''}
        </div>
      ` : `
        <div style="font-size:0.76rem;color:var(--text-muted,#94a3b8);line-height:1.5;">
          点击右侧 <strong>「🔍 联网核验此角色」</strong>，系统将以作品《${escapeHtml(stripAngleBrackets(state.editingModule?.title || ''))}》与角色名检索外部原著百科/资料，与当前 RP 人设卡交叉比对差异并生成可一键采纳的补丁建议（将自动遵循剧情时间线锚点隔离未来剧透）。
        </div>
      `}
    </div>
  `;
}

function rerenderPreservingDrawerScroll() {
  const prevScroll = _container?.querySelector('.mods-drawer-body')?.scrollTop ?? 0;
  renderModulesView();
  const nextBody = _container?.querySelector('.mods-drawer-body');
  if (nextBody) {
    nextBody.scrollTop = prevScroll;
  }
}

async function handleVerifyNpcOnline(idx) {
  const mod = state.editingModule;
  const npc = mod?.npcs?.[idx];
  if (!mod || !npc || state.verifyingNpcIndices.has(idx)) return;

  const targetModId = mod.id;
  const targetNpcId = npc.id;
  state.verifyingNpcIndices.add(idx);
  rerenderPreservingDrawerScroll();

  try {
    const rawResult = await verifySingleNpcOnline({
      npc: deepClone(npc),
      workTitle: mod.title || '',
      timelineAnchor: mod.timelineAnchor || '',
      bindings: typeof getBindings === 'function' ? getBindings() : {}
    });

    // Unwrap { npc, webVerification, usedMock } envelope (or accept bare webVerification object)
    const verification =
      rawResult && typeof rawResult === 'object' && rawResult.webVerification && typeof rawResult.webVerification === 'object'
        ? rawResult.webVerification
        : rawResult;

    // Guard if user closed or switched editing module during async request
    if (!state.editingModule || state.editingModule.id !== targetModId) return;
    const liveNpc = state.editingModule.npcs[idx]?.id === targetNpcId
      ? state.editingModule.npcs[idx]
      : state.editingModule.npcs.find((n) => n.id === targetNpcId);

    if (liveNpc && verification && typeof verification === 'object') {
      liveNpc.webVerification = verification;
      if (verification.matched) {
        const scoreNote = typeof verification.accuracyScore === 'number' ? `（契合度 ${verification.accuracyScore}%）` : '';
        _bus?.notify?.(`已完成「${liveNpc.name}」的联网原著核验${scoreNote}！`, 'success');
      } else {
        _bus?.notify?.(`「${liveNpc.name}」联网核验已完成，未命中强匹配条目或处于离线参考模式。`, 'info');
      }
    }
  } catch (err) {
    _bus?.notify?.(`联网核验「${npc.name}」失败：${err?.message || err}`, 'error');
  } finally {
    state.verifyingNpcIndices.delete(idx);
    if (state.editingModule && state.editingModule.id === targetModId) {
      rerenderPreservingDrawerScroll();
    }
  }
}

function handleApplyNpcPatch(idx) {
  const mod = state.editingModule;
  const npc = mod?.npcs?.[idx];
  const wv = npc?.webVerification;
  if (!npc || !wv || !hasSuggestedPatch(wv) || wv.status === 'applied') return;

  const rp = ensureNpcRpProfile(npc);
  const patch = wv.suggestedPatch;
  const mergedNotes = [];

  const traitsAdd = normalizeSuggestedList(patch.coreTraitsAdd, true);
  if (traitsAdd.length > 0) {
    const existingSet = new Set(rp.coreTraits.map((t) => t.toLowerCase()));
    let addedCount = 0;
    for (const trait of traitsAdd) {
      if (!existingSet.has(trait.toLowerCase())) {
        rp.coreTraits.push(trait);
        existingSet.add(trait.toLowerCase());
        addedCount += 1;
      }
    }
    if (addedCount > 0) mergedNotes.push(`+${addedCount} 项核心特质`);
  }

  const pubAppend = Array.isArray(patch.publicInfoAppend)
    ? patch.publicInfoAppend.map((s) => String(s || '').trim()).filter(Boolean).join('；')
    : String(patch.publicInfoAppend || '').trim();
  if (pubAppend) {
    const currentPub = String(npc.publicInfo || '').trim();
    if (!currentPub.includes(pubAppend)) {
      npc.publicInfo = currentPub
        ? `${currentPub}\n【联网考据补充】${pubAppend}`
        : pubAppend;
      mergedNotes.push('已补充公开信息');
    }
  }

  const dirsAdd = normalizeSuggestedList(patch.rpDirectivesAppend, false);
  if (dirsAdd.length > 0) {
    const existingDirSet = new Set(rp.rpDirectives.map((d) => d.trim()));
    let addedDirCount = 0;
    for (const dir of dirsAdd) {
      if (!existingDirSet.has(dir)) {
        rp.rpDirectives.push(dir);
        existingDirSet.add(dir);
        addedDirCount += 1;
      }
    }
    if (addedDirCount > 0) mergedNotes.push(`+${addedDirCount} 条扮演指令`);
  }

  wv.status = 'applied';
  rerenderPreservingDrawerScroll();
  const detail = mergedNotes.length > 0 ? `（${mergedNotes.join('、')}）` : '';
  _bus?.notify?.(`已一键采纳「${npc.name}」的联网参考建议${detail}，点击「💾 保存剧本」即可永久生效！`, 'success');
}

function skillsToText(skillsObj) {
  return Object.entries(skillsObj || {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function textToSkills(text, isTowerSim) {
  const result = {};
  const maxVal = isTowerSim ? 10 : 99;
  const minVal = isTowerSim ? 1 : 5;
  const defVal = isTowerSim ? 6 : 50;
  String(text || '')
    .split('\n')
    .forEach((line) => {
      const m = line.trim().match(/^([^:：=]+)\s*[:：=]\s*(\d+)$/);
      if (m) {
        const key = m[1].trim();
        const val = Math.max(minVal, Math.min(maxVal, Number(m[2]) || defVal));
        if (key) result[key] = val;
      }
    });
  return result;
}

function renderDrawerHtml() {
  const mod = state.editingModule;
  if (!mod) return '';

  const pt = mod.playerTemplate || {};
  const rc = mod.ruleConfig || {};
  const isTowerSim = mod.playMode !== 'classic_trpg';
  let bodyHtml = '';

  if (state.editorTab === 'basic') {
    bodyHtml = `
      <div class="mods-grid-2">
        <div class="mods-field">
          <label>剧本标题</label>
          <input class="mods-input" data-edit-root="title" value="${escapeHtml(mod.title)}" />
        </div>
        <div class="mods-field">
          <label>游玩模式</label>
          <select class="mods-select" data-edit-playmode="1">
            <option value="tower_sim" ${isTowerSim ? 'selected' : ''}>🗼 类跑团 · 塔模拟通用规则</option>
            <option value="classic_trpg" ${!isClassicFlag(isTowerSim) ? '' : 'selected'}>🎲 经典纯跑团规则</option>
          </select>
        </div>
      </div>
      <div class="mods-grid-3">
        <div class="mods-field">
          <label>规则体系标签</label>
          <select class="mods-select" data-edit-root="ruleSystem">
            <option value="TOWERSIM" ${mod.ruleSystem === 'TOWERSIM' ? 'selected' : ''}>TOWERSIM（塔模拟通用）</option>
            <option value="COC7" ${mod.ruleSystem === 'COC7' ? 'selected' : ''}>COC 7版（克苏鲁调查）</option>
            <option value="DND5E" ${mod.ruleSystem === 'DND5E' ? 'selected' : ''}>DND 5e（奇幻冒险）</option>
            <option value="FREE" ${mod.ruleSystem === 'FREE' ? 'selected' : ''}>FREE（现代悬疑）</option>
            <option value="INFINITE" ${mod.ruleSystem === 'INFINITE' ? 'selected' : ''}>INFINITE（无限流）</option>
          </select>
        </div>
        <div class="mods-field">
          <label>题材风格（Genre）</label>
          <input class="mods-input" data-edit-root="genre" value="${escapeHtml(mod.genre)}" />
        </div>
        <div class="mods-field">
          <label>来源类型</label>
          <select class="mods-select" data-edit-root="sourceType">
            <option value="custom" ${mod.sourceType === 'custom' ? 'selected' : ''}>自定义剧本 (custom)</option>
            <option value="novel_forge" ${mod.sourceType === 'novel_forge' ? 'selected' : ''}>工坊铸造 (novel_forge)</option>
            <option value="builtin" ${mod.sourceType === 'builtin' ? 'selected' : ''}>内置官方 (builtin)</option>
          </select>
        </div>
      </div>
      <div class="mods-field">
        <label>⏳ 剧情时间线锚点（timelineAnchor · 防联网剧透）</label>
        <input class="mods-input" data-edit-root="timelineAnchor" value="${escapeHtml(mod.timelineAnchor || '')}" placeholder="例如：故事开篇 / 大典前夕（此时间点后的结局剧透将在联网核验与模拟中被隔离）" />
      </div>
      <div class="mods-field">
        <label>剧本简介（Summary）</label>
        <textarea class="mods-textarea" rows="3" data-edit-root="summary">${escapeHtml(mod.summary)}</textarea>
      </div>
      <div class="mods-field">
        <label>世界观设定（World Setting）</label>
        <textarea class="mods-textarea" rows="4" data-edit-root="worldSetting">${escapeHtml(mod.worldSetting)}</textarea>
      </div>
      <div class="mods-field">
        <label>开场旁白（Opening Narration）</label>
        <textarea class="mods-textarea" rows="4" data-edit-root="openingNarration">${escapeHtml(mod.openingNarration)}</textarea>
      </div>
    `;
  } else if (state.editorTab === 'rules') {
    const attrs = Array.isArray(rc.attributes) ? rc.attributes : [];
    const resources = Array.isArray(rc.resources) ? rc.resources : [];
    const bodyParts = pt.bodyParts || {};
    const webKnowledge = Array.isArray(mod.webKnowledge) ? mod.webKnowledge : [];

    bodyHtml = `
      <div class="mods-subcard">
        <div class="mods-subcard-head">
          <strong>⚙️ 规则与判定机制配置（RuleConfig）</strong>
          <button type="button" class="mods-btn mods-btn-sm" data-drawer-action="auto-adapt-rule">✨ 按当前世界观自动适配</button>
        </div>
        <div class="mods-grid-2">
          <div class="mods-field">
            <label>规则名称（展示在模组卡片与塔模拟顶栏）</label>
            <input class="mods-input" data-edit-rule="ruleName" value="${escapeHtml(rc.ruleName || '')}" />
          </div>
          <div class="mods-field">
            <label>核心判定方式（Resolution Style）</label>
            <select class="mods-select" data-edit-rule="resolutionStyle">
              <option value="2d6_tiered" ${rc.resolutionStyle === '2d6_tiered' ? 'selected' : ''}>2d6_tiered（2d6 分级判定·含代价成功）</option>
              <option value="d100_skill" ${rc.resolutionStyle === 'd100_skill' ? 'selected' : ''}>d100_skill（经典 1d100 技能百分检定）</option>
              <option value="narrative_tags" ${rc.resolutionStyle === 'narrative_tags' ? 'selected' : ''}>narrative_tags（特性标签优劣势 + 2d6）</option>
            </select>
          </div>
        </div>
        <div class="mods-field">
          <label>规则适配注释（Adaptation Notes）</label>
          <textarea class="mods-textarea" rows="2" data-edit-rule="adaptationNotes">${escapeHtml(rc.adaptationNotes || '')}</textarea>
        </div>
      </div>

      <div class="mods-subcard">
        <div class="mods-subcard-head">
          <strong>📊 可定制核心属性（${isTowerSim ? '塔模拟 1~10 档' : '经典 10~90 档'}）</strong>
          <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="add-rule-attr">➕ 新增属性</button>
        </div>
        <div style="font-size:0.74rem;color:var(--text-muted,#94a3b8);display:grid;grid-template-columns:110px 1fr 78px 34px;gap:7px;">
          <span>属性名称</span><span>机制说明</span><span>默认值</span><span></span>
        </div>
        ${attrs.map((attr, idx) => `
          <div class="mods-rule-row">
            <input class="mods-input" data-edit-rule-attr="${idx}.label" value="${escapeHtml(attr.label)}" />
            <input class="mods-input" data-edit-rule-attr="${idx}.desc" value="${escapeHtml(attr.desc)}" />
            <input type="number" min="${isTowerSim ? 1 : 10}" max="${isTowerSim ? 10 : 95}" class="mods-input" data-edit-rule-attr="${idx}.defaultValue" value="${escapeHtml(attr.defaultValue)}" />
            <button type="button" class="mods-btn mods-btn-sm mods-btn-danger" data-drawer-action="del-rule-attr" data-idx="${idx}" ${attrs.length <= 2 ? 'disabled' : ''}>✕</button>
          </div>
        `).join('')}
      </div>

      <div class="mods-subcard">
        <div class="mods-subcard-head">
          <strong>⚡ 自定义世界观资源条（如灵力/心魔、精力/理智、神经负荷/信用）</strong>
          <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="add-rule-res">➕ 添加自定义世界观条条</button>
        </div>
        ${resources.length === 0 ? `
          <div style="font-size:0.78rem;color:var(--text-muted,#94a3b8);padding:6px 0;">
            当前暂无自定义世界观资源条，点击右上角「➕ 添加自定义世界观条条」即可自由添加。
          </div>
        ` : `
          <div style="font-size:0.74rem;color:var(--text-muted,#94a3b8);display:grid;grid-template-columns:110px 78px 78px 50px 34px;gap:7px;">
            <span>条条名称</span><span>初始值</span><span>上限</span><span>颜色</span><span></span>
          </div>
          ${resources.map((res, idx) => `
            <div class="mods-res-row">
              <input class="mods-input" data-edit-rule-res="${idx}.label" value="${escapeHtml(res.label)}" placeholder="条条名" />
              <input type="number" min="0" max="999" class="mods-input" data-edit-rule-res="${idx}.defaultValue" value="${escapeHtml(res.defaultValue)}" />
              <input type="number" min="1" max="999" class="mods-input" data-edit-rule-res="${idx}.max" value="${escapeHtml(res.max)}" />
              <input type="color" class="mods-input" style="padding:2px 4px;height:35px;" data-edit-rule-res="${idx}.color" value="${escapeHtml(res.color || '#10b981')}" />
              <button type="button" class="mods-btn mods-btn-sm mods-btn-danger" data-drawer-action="del-rule-res" data-idx="${idx}" title="删除该资源条">🗑️</button>
            </div>
          `).join('')}
        `}
      </div>

      <div class="mods-subcard">
        <div class="mods-subcard-head">
          <strong>🦴 六部位解剖血量上限（BodyParts MaxHP）</strong>
          <span style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">代替传统单一血条，按受伤比例自动触发减益</span>
        </div>
        <div class="mods-grid-3">
          ${BODY_PART_ORDER.map((partKey) => {
            const part = bodyParts[partKey] || { label: partKey, maxHp: 10 };
            return `
              <div class="mods-field">
                <label>${escapeHtml(part.label)} 最大血量</label>
                <input type="number" min="4" max="200" class="mods-input" data-edit-bodypart="${partKey}" value="${escapeHtml(part.maxHp)}" />
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${webKnowledge.length > 0 ? `
        <div class="mods-subcard">
          <div class="mods-subcard-head">
            <strong>🌐 模组内置联网考据记录 (${webKnowledge.length})</strong>
          </div>
          ${webKnowledge.map((wk) => `
            <div style="font-size:0.8rem;padding:8px 10px;border-radius:8px;background:rgba(56,189,248,0.06);border:1px solid rgba(56,189,248,0.24);line-height:1.5;">
              <div style="color:#7dd3fc;font-weight:700;">🔎 ${escapeHtml(wk.query)}</div>
              <div style="color:#e2e8f0;margin-top:3px;">${escapeHtml(wk.summary)}</div>
              <div style="color:#a7f3d0;margin-top:3px;">⚙️ ${escapeHtml(wk.ruleMapping)}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  } else if (state.editorTab === 'player') {
    const attrs = Array.isArray(rc.attributes) ? rc.attributes : [];
    const resources = Object.values(pt.resources || {});

    bodyHtml = `
      <div class="mods-subcard">
        <div class="mods-subcard-head">
          <strong>🧑 主角 / 探索者默认角色模板</strong>
          <button type="button" class="mods-btn mods-btn-sm" data-drawer-action="reset-player-preset">按当前规则同步初始数值</button>
        </div>
        <div class="mods-grid-2">
          <div class="mods-field">
            <label>角色姓名</label>
            <input class="mods-input" data-edit-player="name" value="${escapeHtml(pt.name)}" />
          </div>
          <div class="mods-field">
            <label>身份 / 职业</label>
            <input class="mods-input" data-edit-player="occupation" value="${escapeHtml(pt.occupation)}" />
          </div>
        </div>
        <div class="mods-field">
          <label>初始特性标签（Traits，顿号或逗号分隔）</label>
          <input class="mods-input" data-edit-player-traits="1" value="${escapeHtml((pt.traits || []).join('、'))}" />
        </div>
        <div>
          <div style="font-size:0.76rem;font-weight:600;color:var(--text-muted,#94a3b8);margin-bottom:6px;">当前属性数值（属性名称可在「⚙️ 规则与属性配置」修改）</div>
          <div class="mods-grid-3">
            ${attrs.map((attr) => `
              <div class="mods-field">
                <label>${escapeHtml(attr.label)} (${escapeHtml(attr.key)})</label>
                <input type="number" min="${isTowerSim ? 1 : 10}" max="${isTowerSim ? 10 : 95}" class="mods-input" data-edit-attr="${escapeHtml(attr.key)}" value="${escapeHtml(pt.attributes?.[attr.key] ?? attr.defaultValue)}" />
              </div>
            `).join('')}
          </div>
        </div>
        ${resources.length > 0 ? `
          <div style="font-size:0.78rem;color:var(--text-muted,#94a3b8);">
            <strong>当前资源条：</strong>
            ${resources.map((r) => `<span style="color:${escapeHtml(r.color || '#10b981')};margin-right:10px;">● ${escapeHtml(r.label)} ${r.value}/${r.max}</span>`).join('')}
          </div>
        ` : ''}
        <div class="mods-field">
          <label>技能/专长列表（每行格式：<code>技能名: 数值</code>）</label>
          <textarea class="mods-textarea" rows="6" data-edit-player-skills="1" style="font-family:ui-monospace,Consolas,monospace;">${escapeHtml(skillsToText(pt.skills))}</textarea>
        </div>
        <div class="mods-field">
          <label>初始随身物品（每行一件）</label>
          <textarea class="mods-textarea" rows="3" data-edit-player-inventory="1">${escapeHtml((pt.inventory || []).join('\n'))}</textarea>
        </div>
      </div>
    `;
  } else if (state.editorTab === 'chapters') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:0.82rem;color:var(--text-muted,#94a3b8);">章节按顺序推进，隐藏真相笔记仅对导演引擎可见</span>
        <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="add-chapter">➕ 新增章节</button>
      </div>
      ${mod.chapters.map((ch, idx) => `
        <div class="mods-subcard">
          <div class="mods-subcard-head">
            <strong>🗺️ 第 ${idx + 1} 章（${escapeHtml(ch.id)}）</strong>
            ${mod.chapters.length > 1 ? `<button type="button" class="mods-btn mods-btn-sm mods-btn-danger" data-drawer-action="del-chapter" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>章节标题</label>
              <input class="mods-input" data-edit-chapter="${idx}.title" value="${escapeHtml(ch.title)}" />
            </div>
            <div class="mods-field">
              <label>场景地点</label>
              <input class="mods-input" data-edit-chapter="${idx}.location" value="${escapeHtml(ch.location)}" />
            </div>
          </div>
          <div class="mods-field">
            <label>章节目标（Objective）</label>
            <input class="mods-input" data-edit-chapter="${idx}.objective" value="${escapeHtml(ch.objective)}" />
          </div>
          <div class="mods-field">
            <label>进入下一章的触发条件（Trigger）</label>
            <input class="mods-input" data-edit-chapter="${idx}.triggerToNext" value="${escapeHtml(ch.triggerToNext)}" />
          </div>
          <div class="mods-secret-box">
            <label>🔒 塔灵/守密人隐藏真相（GM Notes）</label>
            <textarea class="mods-textarea" rows="2" data-edit-chapter="${idx}.gmNotes">${escapeHtml(ch.gmNotes)}</textarea>
          </div>
          <div class="mods-field">
            <label>🏁 结局分支（可选，通常填在终章，每行一个结局）</label>
            <textarea class="mods-textarea" rows="2" data-edit-chapter="${idx}.possibleEndings">${escapeHtml((ch.possibleEndings || []).join('\n'))}</textarea>
          </div>
        </div>
      `).join('')}
    `;
  } else if (state.editorTab === 'npcs') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-size:0.82rem;color:var(--text-muted,#94a3b8);">非进行时可自由精修每位 NPC 的深度 RP 人设卡、查阅原著行为账本，并执行联网原著核验与一键采纳建议</span>
        <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="add-npc">➕ 新增 NPC</button>
      </div>
      ${mod.npcs.map((npc, idx) => {
        const rp = ensureNpcRpProfile(npc);
        const wvMeta = npc.webVerification ? getVerificationStatusMeta(npc.webVerification) : null;
        const spoilerCount = Array.isArray(npc.webVerification?.spoilerWarnings) ? npc.webVerification.spoilerWarnings.filter(Boolean).length : 0;
        return `
        <div class="mods-subcard">
          <div class="mods-subcard-head">
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
              <strong>🎭 ${escapeHtml(npc.name)} · ${escapeHtml(npc.role)}</strong>
              <span class="mods-npc-head-badges">
                ${npc.behaviorLedger ? `<span class="mods-vbadge is-applied" title="含原著行为账本">📚 账本</span>` : ''}
                ${wvMeta ? `<span class="mods-vbadge ${wvMeta.cls}">${escapeHtml(wvMeta.label)}</span>` : ''}
                ${spoilerCount > 0 ? `<span class="mods-spoiler-pill">🛡️ 已自动隔离 ${spoilerCount} 条剧透</span>` : ''}
              </span>
            </div>
            ${mod.npcs.length > 1 ? `<button type="button" class="mods-btn mods-btn-sm mods-btn-danger" data-drawer-action="del-npc" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>姓名</label>
              <input class="mods-input" data-edit-npc="${idx}.name" value="${escapeHtml(npc.name)}" />
            </div>
            <div class="mods-field">
              <label>身份 / 职业</label>
              <input class="mods-input" data-edit-npc="${idx}.role" value="${escapeHtml(npc.role)}" />
            </div>
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>初始位置</label>
              <input class="mods-input" data-edit-npc="${idx}.initialLocation" value="${escapeHtml(npc.initialLocation)}" />
            </div>
            <div class="mods-field">
              <label>初始好感度（-100 ~ 100）</label>
              <input type="number" min="-100" max="100" class="mods-input" data-edit-npc="${idx}.affection" value="${escapeHtml(npc.affection)}" />
            </div>
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>外貌特征</label>
              <input class="mods-input" data-edit-npc="${idx}.appearance" value="${escapeHtml(npc.appearance)}" />
            </div>
            <div class="mods-field">
              <label>性格特征</label>
              <input class="mods-input" data-edit-npc="${idx}.personality" value="${escapeHtml(npc.personality)}" />
            </div>
          </div>
          <div class="mods-field">
            <label>说话风格 / 口癖（Speech Style）</label>
            <input class="mods-input" data-edit-npc="${idx}.speechStyle" value="${escapeHtml(npc.speechStyle)}" />
          </div>
          <div class="mods-field">
            <label>🌐 公开信息（Public Info）</label>
            <textarea class="mods-textarea" rows="2" data-edit-npc="${idx}.publicInfo">${escapeHtml(npc.publicInfo)}</textarea>
          </div>
          <div class="mods-secret-box">
            <label>🔒 隐藏秘密（Secret · 仅该 NPC 与导演知晓）</label>
            <textarea class="mods-textarea" rows="2" data-edit-npc="${idx}.secret">${escapeHtml(npc.secret)}</textarea>
          </div>
          <div class="mods-facts-box">
            <label>🛡️ 信息隔离认知边界（Known Facts · 每行一条，防止 NPC 越权剧透）</label>
            <textarea class="mods-textarea" rows="3" data-edit-npc="${idx}.knownFacts">${escapeHtml((npc.knownFacts || []).join('\n'))}</textarea>
          </div>

          <!-- Deep RP Persona Card (rpProfile) -->
          <div class="mods-rp-box">
            <div class="mods-rp-head">
              <span>🎭 深度 RP 人设卡（rpProfile · 注入角色扮演引擎）</span>
              <span class="mods-rp-sub">自由编辑，保存后即同步至模组与 .towersim 导出包</span>
            </div>
            <div class="mods-field">
              <label>核心性格特质（coreTraits · 逗号或顿号分隔）</label>
              <input class="mods-input" data-edit-npc-rp="${idx}.coreTraits" placeholder="例如：沉着克制, 护短, 疑心重, 嘴硬心软" value="${escapeHtml((rp.coreTraits || []).join('，'))}" />
            </div>
            <div class="mods-grid-2">
              <div class="mods-field">
                <label>表里反差（surfaceVsInner）</label>
                <textarea class="mods-textarea" rows="2" data-edit-npc-rp="${idx}.surfaceVsInner" placeholder="表面给外人的印象 vs 内心真实动机/脆弱点">${escapeHtml(rp.surfaceVsInner || '')}</textarea>
              </div>
              <div class="mods-field">
                <label>语言习惯与句式特征（speechPattern）</label>
                <textarea class="mods-textarea" rows="2" data-edit-npc-rp="${idx}.speechPattern" placeholder="语速、敬称、口癖、情绪波动时的措辞变化">${escapeHtml(rp.speechPattern || '')}</textarea>
              </div>
            </div>
            <div class="mods-grid-2">
              <div class="mods-field">
                <label>典型原著/示范台词（sampleQuotes · 每行一句）</label>
                <textarea class="mods-textarea" rows="3" data-edit-npc-rp="${idx}.sampleQuotes" placeholder="每行一句代表性台词，帮助 AI 拿捏角色语感">${escapeHtml((rp.sampleQuotes || []).join('\n'))}</textarea>
              </div>
              <div class="mods-field">
                <label>惯常行为模式与微动作（behavioralPatterns · 每行一条）</label>
                <textarea class="mods-textarea" rows="3" data-edit-npc-rp="${idx}.behavioralPatterns" placeholder="每行一条习惯性举动、遇险反应或社交习惯">${escapeHtml((rp.behavioralPatterns || []).join('\n'))}</textarea>
              </div>
            </div>
            <div class="mods-field">
              <label>核心价值观与绝对禁忌（valuesAndTaboos · 每行一条）</label>
              <textarea class="mods-textarea" rows="2" data-edit-npc-rp="${idx}.valuesAndTaboos" placeholder="例如：信条：绝不背叛同行者 / 禁忌：严禁提及三年前的惨案">${escapeHtml((rp.valuesAndTaboos || []).join('\n'))}</textarea>
            </div>
            <div class="mods-field">
              <label>角色扮演硬性指令（rpDirectives · 每行一条）</label>
              <textarea class="mods-textarea" rows="3" data-edit-npc-rp="${idx}.rpDirectives" placeholder="给 AI 演员的表演红线与策略指导（如不可 OOC、如何对试探做出反应）">${escapeHtml((rp.rpDirectives || []).join('\n'))}</textarea>
            </div>
          </div>

          <!-- Collapsible Behavior Ledger Viewer -->
          ${renderNpcBehaviorLedgerHtml(npc.behaviorLedger)}

          <!-- Online Canon Verification & Reference Comparison Box -->
          ${renderNpcWebVerificationHtml(npc, idx)}
        </div>
        `;
      }).join('')}
    `;
  } else if (state.editorTab === 'clues') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:0.82rem;color:var(--text-muted,#94a3b8);">配置可调查线索、所需属性/技能与检定难度</span>
        <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="add-clue">➕ 新增线索</button>
      </div>
      ${mod.clues.map((clue, idx) => `
        <div class="mods-subcard">
          <div class="mods-subcard-head">
            <strong>🔍 ${escapeHtml(clue.title)}（${escapeHtml(clue.id)}）</strong>
            ${mod.clues.length > 1 ? `<button type="button" class="mods-btn mods-btn-sm mods-btn-danger" data-drawer-action="del-clue" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>线索名称</label>
              <input class="mods-input" data-edit-clue="${idx}.title" value="${escapeHtml(clue.title)}" />
            </div>
            <div class="mods-field">
              <label>所在场景地点</label>
              <input class="mods-input" data-edit-clue="${idx}.location" value="${escapeHtml(clue.location)}" />
            </div>
          </div>
          <div class="mods-grid-2">
            <div class="mods-field">
              <label>检定属性/技能（填“无”表示自动获得）</label>
              <input class="mods-input" data-edit-clue="${idx}.requiredSkill" value="${escapeHtml(clue.requiredSkill)}" />
            </div>
            <div class="mods-field">
              <label>检定难度</label>
              <select class="mods-select" data-edit-clue="${idx}.difficulty">
                <option value="auto" ${clue.difficulty === 'auto' ? 'selected' : ''}>auto（自动）</option>
                <option value="regular" ${clue.difficulty === 'regular' ? 'selected' : ''}>regular（常规）</option>
                <option value="hard" ${clue.difficulty === 'hard' ? 'selected' : ''}>hard（困难）</option>
                <option value="extreme" ${clue.difficulty === 'extreme' ? 'selected' : ''}>extreme（极难）</option>
              </select>
            </div>
          </div>
          <div class="mods-field">
            <label>线索描述（玩家发现后看到的内容）</label>
            <textarea class="mods-textarea" rows="2" data-edit-clue="${idx}.description">${escapeHtml(clue.description)}</textarea>
          </div>
          <div class="mods-secret-box">
            <label>🔒 隐藏真相（GM Truth）</label>
            <textarea class="mods-textarea" rows="2" data-edit-clue="${idx}.gmTruth">${escapeHtml(clue.gmTruth)}</textarea>
          </div>
        </div>
      `).join('')}
    `;
  } else if (state.editorTab === 'json') {
    const jsonVal = state.rawJsonText || JSON.stringify(mod, null, 2);
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <span style="font-size:0.82rem;color:var(--text-muted,#94a3b8);">直接编辑标准 TowerSim v2.0 TrpgModule JSON 后点击应用</span>
        <button type="button" class="mods-btn mods-btn-sm mods-btn-primary" data-drawer-action="apply-json">✅ 应用 JSON 变更</button>
      </div>
      <textarea class="mods-textarea" id="mods-drawer-json" rows="24" style="font-family:ui-monospace,Consolas,monospace;font-size:0.8rem;">${escapeHtml(jsonVal)}</textarea>
    `;
  }

  return `
    <div class="mods-drawer-backdrop" id="mods-drawer-backdrop">
      <div class="mods-drawer" role="dialog" aria-modal="true">
        <div class="mods-drawer-header">
          <div>
            <h3>${state.isNewModule ? '➕ 新建自定义剧本' : `✏️ 编辑剧本：${escapeHtml(mod.title)}`}</h3>
            <div style="font-size:0.75rem;color:var(--text-muted,#94a3b8);margin-top:2px;">ID: ${escapeHtml(mod.id)} · ${isTowerSim ? '🗼 类跑团·塔模拟' : '🎲 经典纯跑团'}</div>
          </div>
          <button type="button" class="mods-btn mods-btn-sm" data-drawer-action="close">✕ 关闭</button>
        </div>

        <div class="mods-drawer-tabs">
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'basic' ? 'active' : ''}" data-drawer-tab="basic">📋 基础设定</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'rules' ? 'active' : ''}" data-drawer-tab="rules">⚙️ 规则与属性配置</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'player' ? 'active' : ''}" data-drawer-tab="player">🧑 角色模板</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'chapters' ? 'active' : ''}" data-drawer-tab="chapters">🗺️ 章节 (${mod.chapters.length})</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'npcs' ? 'active' : ''}" data-drawer-tab="npcs">🎭 NPC (${mod.npcs.length})</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'clues' ? 'active' : ''}" data-drawer-tab="clues">🔍 线索 (${mod.clues.length})</button>
          <button type="button" class="mods-drawer-tab ${state.editorTab === 'json' ? 'active' : ''}" data-drawer-tab="json">{ } JSON</button>
        </div>

        <div class="mods-drawer-body">
          ${bodyHtml}
        </div>

        <div class="mods-drawer-footer">
          <button type="button" class="mods-btn mods-btn-gold" data-drawer-action="export-towersim">📦 导出 .towersim</button>
          <button type="button" class="mods-btn" data-drawer-action="close">取消</button>
          <button type="button" class="mods-btn mods-btn-primary" data-drawer-action="save">💾 保存剧本</button>
          <button type="button" class="mods-btn mods-btn-play" style="flex:0 0 auto;" data-drawer-action="save-play">🗼 保存并立即模拟</button>
        </div>
      </div>
    </div>
  `;
}

function isClassicFlag(isTowerSim) {
  return !isTowerSim;
}

export function renderModulesView() {
  if (!_container) return;
  injectModulesStyles();

  const allModules = getModules ? getModules() : [];
  const query = state.searchQuery.trim().toLowerCase();
  const filtered = allModules.filter((m) => {
    const modeInfo = getPlayModeBadgeMeta(m);
    if (state.filterMode === 'TOWER_SIM' && modeInfo.isClassic) return false;
    if (state.filterMode === 'CLASSIC' && !modeInfo.isClassic) return false;
    if (['COC7', 'DND5E', 'INFINITE'].includes(state.filterMode) && m.ruleSystem !== state.filterMode) return false;
    if (query) {
      const hay = `${m.title} ${m.genre} ${m.summary} ${m.ruleSystem} ${m.ruleConfig?.ruleName || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const builtinSamples = getBuiltinSamples();
  const hasAllBuiltins = builtinSamples.every((s) => allModules.some((m) => m.id === s.id));

  _container.innerHTML = `
    <div class="mods-wrap">
      <div class="mods-topbar">
        <div>
          <h2>🗼 塔模拟 · 模组库 <span style="font-size:0.86rem;font-weight:500;color:var(--text-muted,#94a3b8);">(${allModules.length} 个模组)</span></h2>
          <p class="mods-topbar-sub">管理塔模拟类跑团与经典纯跑团剧本，支持无缝导入/导出 <code>.towersim</code> 模组包、自定义属性资源与六部位血量</p>
        </div>
        <div class="mods-top-actions">
          <button type="button" class="mods-btn mods-btn-primary" data-mod-action="new-blank">➕ 新建空白剧本</button>
          <label class="mods-btn mods-btn-gold" style="margin:0;">
            📦 导入 .towersim / .json
            <input type="file" id="mods-import-file" accept=".towersim,.json,application/json,text/plain" style="display:none;" />
          </label>
          <button type="button" class="mods-btn" data-mod-action="restore-sample" title="恢复或重置内置官方示例模组">
            ♻️ ${hasAllBuiltins ? '重置内置示例' : '恢复内置示例'}
          </button>
        </div>
      </div>

      <!-- Drag-and-Drop .towersim / .json Importer -->
      <div class="mods-dropzone" id="mods-dropzone" title="点击或拖拽 .towersim / .json 文件到此处导入">
        <div class="mods-dropzone-text">
          <span style="font-size:1.35rem;">📦</span>
          <div>
            <strong style="color:#f0cfa0;">将 <code>.towersim</code> 或 <code>.json</code> 模组包拖拽到此处即可一键导入</strong>
            <div style="font-size:0.76rem;color:var(--text-muted,#94a3b8);">自动执行包体校验（FNV-1a 完整性检查）与 v2.0 规则结构迁移，导入后可直接进行模拟</div>
          </div>
        </div>
        <span class="mods-btn mods-btn-sm">选择文件</span>
      </div>

      ${state.lastImported ? `
        <div class="mods-imported-banner">
          <div>
            ✅ 已成功导入模组 <strong>《${escapeHtml(stripAngleBrackets(state.lastImported.title))}》</strong>
            <span style="opacity:0.9;">（${state.lastImported.playMode === 'classic_trpg' ? '🎲 纯跑团' : '🗼 类跑团'} · ${escapeHtml(state.lastImported.ruleName)}）</span>
            ${state.lastImported.warning ? `<div style="font-size:0.77rem;color:#fde68a;margin-top:3px;">⚠️ 校验提示：${escapeHtml(state.lastImported.warning)}</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" class="mods-btn mods-btn-play" style="flex:0 0 auto;" data-mod-action="play-imported" data-id="${escapeHtml(state.lastImported.id)}">🗼 进行模拟</button>
            <button type="button" class="mods-btn mods-btn-sm" data-mod-action="dismiss-imported">关闭</button>
          </div>
        </div>
      ` : ''}

      <div class="mods-filter-bar">
        <div class="mods-filter-pills">
          ${[
            { id: 'ALL', label: `全部 (${allModules.length})` },
            { id: 'TOWER_SIM', label: '🗼 类跑团·塔模拟' },
            { id: 'CLASSIC', label: '🎲 经典纯跑团' },
            { id: 'COC7', label: 'COC 7版' },
            { id: 'DND5E', label: 'DND 5e' },
            { id: 'INFINITE', label: '无限流' }
          ].map((f) => `
            <button type="button" class="mods-pill ${state.filterMode === f.id ? 'active' : ''}" data-filter-mode="${f.id}">${f.label}</button>
          `).join('')}
        </div>
        <input
          type="search"
          class="mods-search"
          id="mods-search-input"
          placeholder="搜索剧本标题、规则名或简介..."
          value="${escapeHtml(state.searchQuery)}"
        />
      </div>

      ${filtered.length === 0 ? `
        <div class="mods-empty">
          <div style="font-size:2rem;margin-bottom:8px;">📭</div>
          <div style="font-weight:700;margin-bottom:6px;">当前筛选条件下暂无模组</div>
          <div style="font-size:0.84rem;margin-bottom:14px;">你可以拖入 <code>.towersim</code> 模组包、新建自定义剧本，或前往「塔模拟·原著转模组工坊」一键铸造！</div>
          <button type="button" class="mods-btn mods-btn-primary" data-mod-action="goto-forge">🗼 前往原著转模组工坊</button>
        </div>
      ` : `
        <div class="mods-grid">
          ${filtered.map((mod) => {
            const modeMeta = getPlayModeBadgeMeta(mod);
            const ruleLabel = getRuleLabel(mod);
            const srcMeta = getSourceMeta(mod.sourceType);
            const chapterCount = Array.isArray(mod.chapters) ? mod.chapters.length : 0;
            const npcCount = Array.isArray(mod.npcs) ? mod.npcs.length : 0;
            const clueCount = Array.isArray(mod.clues) ? mod.clues.length : 0;
            const webCount = Array.isArray(mod.webKnowledge) ? mod.webKnowledge.length : 0;

            return `
              <div class="mod-card" data-mod-id="${escapeHtml(mod.id)}">
                <div class="mod-card-badges">
                  <div class="mod-card-badges-left">
                    <span class="mod-badge ${modeMeta.cls}">${modeMeta.label}</span>
                    <span class="mod-badge rule-name-badge" title="${escapeHtml(ruleLabel)}">${escapeHtml(ruleLabel)}</span>
                  </div>
                  <span class="mod-badge ${srcMeta.cls}">${srcMeta.label}</span>
                </div>
                <div>
                  <h3 class="mod-card-title">${escapeHtml(mod.title)}</h3>
                  <div class="mod-card-genre">${escapeHtml(mod.genre || '沉浸式类跑团剧本')}</div>
                </div>
                <div class="mod-card-summary">${escapeHtml(mod.summary || '暂无简介')}</div>
                <div class="mod-card-stats">
                  <span class="mod-stat-pill">🗺️ ${chapterCount} 章节</span>
                  <span class="mod-stat-pill">🎭 ${npcCount} NPC</span>
                  <span class="mod-stat-pill">🔍 ${clueCount} 线索</span>
                  ${webCount > 0 ? `<span class="mod-stat-pill" style="color:#7dd3fc;">🌐 ${webCount} 考据</span>` : ''}
                </div>
                <div class="mod-card-actions">
                  <button type="button" class="mods-btn mods-btn-play" data-card-action="play" data-id="${escapeHtml(mod.id)}">🗼 进行模拟</button>
                  <button type="button" class="mods-btn" data-card-action="edit" data-id="${escapeHtml(mod.id)}">✏️ 编辑</button>
                  <button type="button" class="mods-btn" data-card-action="export" data-id="${escapeHtml(mod.id)}" title="导出为 .towersim 便携模组包">📦 导出</button>
                  <button type="button" class="mods-btn mods-btn-danger" data-card-action="delete" data-id="${escapeHtml(mod.id)}" title="删除模组">🗑️</button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `}

      ${renderDrawerHtml()}
    </div>
  `;

  bindModulesEvents();
}

function saveEditingModule(andPlay = false) {
  if (!state.editingModule) return;

  if (state.editorTab === 'json') {
    const jsonEl = _container?.querySelector('#mods-drawer-json');
    if (jsonEl) {
      try {
        const parsedJson = JSON.parse(jsonEl.value);
        state.editingModule = preserveNpcExtensions(parsedJson, validateAndNormalizeModule(parsedJson));
      } catch (err) {
        _bus?.notify?.(`JSON 格式错误：${err.message}`, 'error');
        return;
      }
    }
  }

  const normalized = preserveNpcExtensions(state.editingModule, validateAndNormalizeModule(state.editingModule));
  upsertModule(normalized);

  const savedId = normalized.id;
  const savedTitle = normalized.title;

  state.editingModule = null;
  state.isNewModule = false;
  state.rawJsonText = '';
  state.verifyingNpcIndices.clear();

  _bus?.notify?.(`剧本《${stripAngleBrackets(savedTitle)}》已保存到塔模拟模组库！`, 'success');
  _bus?.refreshAll?.();
  renderModulesView();

  if (andPlay) {
    if (_bus?.openLaunchWizard) {
      _bus.openLaunchWizard(savedId);
    } else {
      _bus?.startModule?.(savedId);
    }
  }
}

function handleDeleteModule(id) {
  const allModules = getModules();
  const target = getModuleById(id);
  if (!target) return;

  const primarySample = sampleData.SAMPLE_MODULE;
  const cleanTargetTitle = stripAngleBrackets(target.title);
  if (allModules.length <= 1) {
    if (primarySample && target.id !== primarySample.id) {
      const cleanSampleTitle = stripAngleBrackets(primarySample.title);
      const restore = window.confirm(
        `《${cleanTargetTitle}》是模组库中最后一个剧本。为保证系统随时可进行模拟，是否恢复内置示例《${cleanSampleTitle}》并删除当前剧本？`
      );
      if (!restore) return;
      upsertModule(validateAndNormalizeModule(deepClone(primarySample)));
      deleteModule(id);
      _bus?.notify?.(`已恢复内置示例并删除《${cleanTargetTitle}》。`, 'info');
      _bus?.refreshAll?.();
      renderModulesView();
      return;
    }
    _bus?.notify?.('模组库至少需要保留 1 个可游玩剧本，无法删除最后一个模组。', 'warn');
    return;
  }

  const ok = window.confirm(`确定要永久删除剧本《${cleanTargetTitle}》吗？此操作不可撤销。`);
  if (!ok) return;

  deleteModule(id);
  if (state.lastImported?.id === id) state.lastImported = null;
  _bus?.notify?.(`已删除剧本《${cleanTargetTitle}》`, 'info');
  _bus?.refreshAll?.();
  renderModulesView();
}

function handleImportPackageFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const rawText = String(reader.result || '');
      const result = importTowerSimPackage(rawText);
      if (!result || !result.ok || !result.module) {
        _bus?.notify?.(`导入失败：${result?.error || '无效的 .towersim / .json 模组文件'}`, 'error');
        return;
      }

      const normalized = validateAndNormalizeModule(result.module);
      const existing = getModuleById(normalized.id);
      if (existing) {
        const overwrite = window.confirm(
          `模组库中已存在同 ID 剧本《${stripAngleBrackets(existing.title)}》。\n点击「确定」覆盖原有剧本；点击「取消」将作为新副本导入。`
        );
        if (!overwrite) {
          normalized.id = `mod_imp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
          normalized.title = `${stripAngleBrackets(normalized.title)}（导入副本）`;
        }
      }

      upsertModule(normalized);
      state.lastImported = {
        id: normalized.id,
        title: normalized.title,
        playMode: normalized.playMode,
        ruleName: getRuleLabel(normalized),
        warning: result.warning || ''
      };

      if (result.warning) {
        _bus?.notify?.(`导入成功但有提示：${result.warning}`, 'warn');
      } else {
        _bus?.notify?.(`成功导入模组《${stripAngleBrackets(normalized.title)}》，点击上方按钮即可进行模拟！`, 'success');
      }
      _bus?.refreshAll?.();
      renderModulesView();
    } catch (err) {
      _bus?.notify?.(`导入失败：${err.message || err}`, 'error');
    }
  };
  reader.onerror = () => {
    _bus?.notify?.('读取文件失败，请确认文件为 UTF-8 编码的 .towersim 或 .json 文件。', 'error');
  };
  reader.readAsText(file, 'utf-8');
}

function bindModulesEvents() {
  if (!_container) return;

  // Filter pills
  _container.querySelectorAll('[data-filter-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterMode = btn.dataset.filterMode;
      renderModulesView();
    });
  });

  // Search box
  const searchEl = _container.querySelector('#mods-search-input');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const pos = searchEl.selectionStart;
      state.searchQuery = searchEl.value;
      renderModulesView();
      const refreshed = _container.querySelector('#mods-search-input');
      if (refreshed) {
        refreshed.focus();
        try { refreshed.setSelectionRange(pos, pos); } catch (_) {}
      }
    });
  }

  // Top bar & banner actions
  _container.querySelectorAll('[data-mod-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.modAction;
      if (act === 'new-blank') {
        state.editingModule = createBlankCustomModule();
        state.isNewModule = true;
        state.editorTab = 'basic';
        state.rawJsonText = '';
        renderModulesView();
      } else if (act === 'restore-sample') {
        const samples = getBuiltinSamples();
        if (samples.length === 0) {
          _bus?.notify?.('未找到内置示例模组数据。', 'error');
          return;
        }
        samples.forEach((s) => {
          upsertModule(validateAndNormalizeModule(deepClone(s)));
        });
        _bus?.notify?.(`已恢复 ${samples.length} 个内置官方示例模组！`, 'success');
        _bus?.refreshAll?.();
        renderModulesView();
      } else if (act === 'goto-forge') {
        _bus?.switchTab?.('forge');
      } else if (act === 'play-imported') {
        const id = btn.dataset.id;
        state.lastImported = null;
        if (_bus?.openLaunchWizard) {
          _bus.openLaunchWizard(id);
        } else {
          _bus?.startModule?.(id);
        }
      } else if (act === 'dismiss-imported') {
        state.lastImported = null;
        renderModulesView();
      }
    });
  });

  // File importer button
  const importInput = _container.querySelector('#mods-import-file');
  if (importInput) {
    importInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) handleImportPackageFile(file);
    });
  }

  // Drag & drop zone
  const dropzone = _container.querySelector('#mods-dropzone');
  if (dropzone) {
    dropzone.addEventListener('click', () => {
      importInput?.click();
    });
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dropzone.classList.add('drag-over');
    });
    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('drag-over');
    });
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('drag-over');
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        handleImportPackageFile(file);
      }
    });
  }

  // Module Card actions
  _container.querySelectorAll('[data-card-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.cardAction;
      const id = btn.dataset.id;
      const mod = getModuleById(id);
      if (!mod) return;

      if (act === 'play') {
        if (_bus?.openLaunchWizard) {
          _bus.openLaunchWizard(id);
        } else {
          _bus?.startModule?.(id);
        }
      } else if (act === 'edit') {
        const cloned = deepClone(mod);
        state.editingModule = preserveNpcExtensions(cloned, validateAndNormalizeModule(cloned));
        state.isNewModule = false;
        state.editorTab = 'basic';
        state.rawJsonText = '';
        state.verifyingNpcIndices.clear();
        renderModulesView();
      } else if (act === 'export') {
        exportModuleAsTowerSim(mod);
      } else if (act === 'delete') {
        handleDeleteModule(id);
      }
    });
  });

  // Drawer interactions
  if (!state.editingModule) return;

  const backdrop = _container.querySelector('#mods-drawer-backdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        state.editingModule = null;
        state.rawJsonText = '';
        state.verifyingNpcIndices.clear();
        renderModulesView();
      }
    });
  }

  _container.querySelectorAll('[data-drawer-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.drawerTab;
      if (targetTab === 'json') {
        state.rawJsonText = JSON.stringify(state.editingModule, null, 2);
      }
      state.editorTab = targetTab;
      renderModulesView();
    });
  });

  _container.querySelectorAll('[data-drawer-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.drawerAction;
      const idx = Number(btn.dataset.idx);
      const mod = state.editingModule;
      if (!mod) return;

      if (act === 'close') {
        state.editingModule = null;
        state.rawJsonText = '';
        state.verifyingNpcIndices.clear();
        renderModulesView();
      } else if (act === 'save') {
        saveEditingModule(false);
      } else if (act === 'save-play') {
        saveEditingModule(true);
      } else if (act === 'export-towersim') {
        exportModuleAsTowerSim(mod);
      } else if (act === 'auto-adapt-rule') {
        const corpus = `${mod.title} ${mod.genre} ${mod.summary} ${mod.worldSetting}`;
        const adapted = detectAdaptiveRuleConfig(corpus, mod.playMode, mod.ruleSystem);
        mod.ruleConfig = deepClone(adapted.ruleConfig);
        syncRuleConfigToPlayerTemplate(mod);
        _bus?.notify?.(`已根据当前世界观自动适配为「${mod.ruleConfig.ruleName}」`, 'info');
        renderModulesView();
      } else if (act === 'add-rule-attr' && mod.ruleConfig) {
        const n = (mod.ruleConfig.attributes?.length || 0) + 1;
        const isTower = mod.playMode !== 'classic_trpg';
        mod.ruleConfig.attributes.push({
          key: `attr_${Date.now().toString(36).slice(-4)}`,
          label: `新属性${n}`,
          desc: '自定义检定属性',
          defaultValue: isTower ? 6 : 55
        });
        syncRuleConfigToPlayerTemplate(mod);
        renderModulesView();
      } else if (act === 'del-rule-attr' && mod.ruleConfig?.attributes?.length > 2) {
        mod.ruleConfig.attributes.splice(idx, 1);
        syncRuleConfigToPlayerTemplate(mod);
        renderModulesView();
      } else if (act === 'add-rule-res' && mod.ruleConfig) {
        const n = (mod.ruleConfig.resources?.length || 0) + 1;
        mod.ruleConfig.resources.push({
          key: `res_${Date.now().toString(36).slice(-4)}`,
          label: `新资源${n}`,
          max: 10,
          defaultValue: 10,
          color: '#38bdf8'
        });
        syncRuleConfigToPlayerTemplate(mod);
        renderModulesView();
      } else if (act === 'del-rule-res' && mod.ruleConfig?.resources?.length > 0) {
        mod.ruleConfig.resources.splice(idx, 1);
        syncRuleConfigToPlayerTemplate(mod);
        renderModulesView();
      } else if (act === 'reset-player-preset') {
        syncRuleConfigToPlayerTemplate(mod);
        _bus?.notify?.('已根据当前规则配置同步角色属性与资源初始值', 'info');
        renderModulesView();
      } else if (act === 'add-chapter') {
        const n = mod.chapters.length + 1;
        mod.chapters.push({
          id: `ch_${Date.now().toString(36).slice(-4)}`,
          title: `第${n}章：新节点`,
          location: '新探索地点',
          objective: '填写本章探索目标。',
          gmNotes: '隐藏真相笔记。',
          triggerToNext: '满足条件后推进下一章。'
        });
        renderModulesView();
      } else if (act === 'del-chapter' && mod.chapters.length > 1) {
        mod.chapters.splice(idx, 1);
        renderModulesView();
      } else if (act === 'add-npc') {
        const n = mod.npcs.length + 1;
        const newNpc = {
          id: `npc_${Date.now().toString(36).slice(-4)}`,
          name: `新 NPC ${n}`,
          role: '关键人物',
          appearance: '描述外貌与衣着特征。',
          personality: '描述性格特点。',
          speechStyle: '描述说话语气与口癖。',
          publicInfo: '公开背景印象。',
          secret: '仅该 NPC 与导演知晓的秘密。',
          knownFacts: ['仅限该 NPC 知道的有限情报'],
          initialLocation: mod.chapters[0]?.location || '起始地点',
          affection: 0
        };
        ensureNpcRpProfile(newNpc);
        mod.npcs.push(newNpc);
        rerenderPreservingDrawerScroll();
      } else if (act === 'del-npc' && mod.npcs.length > 1) {
        mod.npcs.splice(idx, 1);
        state.verifyingNpcIndices.clear();
        rerenderPreservingDrawerScroll();
      } else if (act === 'verify-npc-online') {
        handleVerifyNpcOnline(idx);
      } else if (act === 'apply-npc-patch') {
        handleApplyNpcPatch(idx);
      } else if (act === 'add-clue') {
        const n = mod.clues.length + 1;
        const firstAttr = mod.ruleConfig?.attributes?.[2]?.label || mod.ruleConfig?.attributes?.[0]?.label || '洞察';
        mod.clues.push({
          id: `clue_${Date.now().toString(36).slice(-4)}`,
          title: `新线索 ${n}`,
          location: mod.chapters[0]?.location || '起始地点',
          requiredSkill: firstAttr,
          difficulty: 'regular',
          description: '线索表面内容描述。',
          gmTruth: '隐藏真相说明。'
        });
        renderModulesView();
      } else if (act === 'del-clue' && mod.clues.length > 1) {
        mod.clues.splice(idx, 1);
        renderModulesView();
      } else if (act === 'apply-json') {
        const jsonEl = _container.querySelector('#mods-drawer-json');
        if (!jsonEl) return;
        try {
          const parsedJson = JSON.parse(jsonEl.value);
          state.editingModule = preserveNpcExtensions(parsedJson, validateAndNormalizeModule(parsedJson));
          state.rawJsonText = JSON.stringify(state.editingModule, null, 2);
          _bus?.notify?.('已应用并校验 JSON 变更！', 'success');
          renderModulesView();
        } catch (err) {
          _bus?.notify?.(`JSON 格式有误：${err.message}`, 'error');
        }
      }
    });
  });

  // In-place live form bindings
  const mod = state.editingModule;
  _container.querySelectorAll('[data-edit-root]').forEach((el) => {
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      mod[el.dataset.editRoot] = el.value;
    });
  });

  const playModeEl = _container.querySelector('[data-edit-playmode]');
  if (playModeEl) {
    playModeEl.addEventListener('change', () => {
      const nextPm = playModeEl.value;
      mod.playMode = nextPm;
      if (nextPm === 'tower_sim') {
        mod.ruleSystem = 'TOWERSIM';
      } else if (mod.ruleSystem === 'TOWERSIM') {
        mod.ruleSystem = 'COC7';
      }
      if (mod.ruleConfig) {
        mod.ruleConfig.playMode = nextPm;
      }
      renderModulesView();
    });
  }

  // RuleConfig bindings
  _container.querySelectorAll('[data-edit-rule]').forEach((el) => {
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      if (!mod.ruleConfig) return;
      mod.ruleConfig[el.dataset.editRule] = el.value;
    });
  });

  _container.querySelectorAll('[data-edit-rule-attr]').forEach((el) => {
    el.addEventListener('input', () => {
      const [iStr, field] = el.dataset.editRuleAttr.split('.');
      const attr = mod.ruleConfig?.attributes?.[Number(iStr)];
      if (!attr) return;
      if (field === 'defaultValue') {
        const isTower = mod.playMode !== 'classic_trpg';
        attr.defaultValue = Math.max(isTower ? 1 : 10, Math.min(isTower ? 10 : 95, Number(el.value) || (isTower ? 6 : 55)));
      } else {
        attr[field] = el.value;
      }
      syncRuleConfigToPlayerTemplate(mod);
    });
  });

  _container.querySelectorAll('[data-edit-rule-res]').forEach((el) => {
    el.addEventListener('input', () => {
      const [iStr, field] = el.dataset.editRuleRes.split('.');
      const res = mod.ruleConfig?.resources?.[Number(iStr)];
      if (!res) return;
      if (field === 'max') {
        res.max = Math.max(1, Math.min(999, Number(el.value) || 10));
        res.defaultValue = Math.min(res.defaultValue, res.max);
      } else if (field === 'defaultValue') {
        res.defaultValue = Math.max(0, Math.min(res.max, Number(el.value) || 0));
      } else {
        res[field] = el.value;
      }
      syncRuleConfigToPlayerTemplate(mod);
    });
  });

  _container.querySelectorAll('[data-edit-bodypart]').forEach((el) => {
    el.addEventListener('input', () => {
      const partKey = el.dataset.editBodypart;
      const part = mod.playerTemplate?.bodyParts?.[partKey];
      if (!part) return;
      const v = Math.max(4, Math.min(200, Number(el.value) || 10));
      part.maxHp = v;
      part.hp = v;
    });
  });

  // Player template bindings
  _container.querySelectorAll('[data-edit-player]').forEach((el) => {
    el.addEventListener('input', () => {
      mod.playerTemplate[el.dataset.editPlayer] = el.value;
    });
  });

  const traitsEl = _container.querySelector('[data-edit-player-traits]');
  if (traitsEl) {
    traitsEl.addEventListener('input', () => {
      mod.playerTemplate.traits = traitsEl.value
        .split(/[,，、;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    });
  }

  _container.querySelectorAll('[data-edit-attr]').forEach((el) => {
    el.addEventListener('input', () => {
      const attrKey = el.dataset.editAttr;
      const isTower = mod.playMode !== 'classic_trpg';
      const val = Math.max(isTower ? 1 : 10, Math.min(isTower ? 10 : 95, Number(el.value) || (isTower ? 6 : 55)));
      mod.playerTemplate.attributes[attrKey] = val;
      const cfgAttr = mod.ruleConfig?.attributes?.find((a) => a.key === attrKey);
      if (cfgAttr) cfgAttr.defaultValue = val;
    });
  });

  const skillsEl = _container.querySelector('[data-edit-player-skills]');
  if (skillsEl) {
    skillsEl.addEventListener('input', () => {
      const parsed = textToSkills(skillsEl.value, mod.playMode !== 'classic_trpg');
      if (Object.keys(parsed).length > 0) {
        mod.playerTemplate.skills = parsed;
      }
    });
  }

  const invEl = _container.querySelector('[data-edit-player-inventory]');
  if (invEl) {
    invEl.addEventListener('input', () => {
      mod.playerTemplate.inventory = invEl.value.split('\n').map((s) => s.trim()).filter(Boolean);
    });
  }

  _container.querySelectorAll('[data-edit-chapter]').forEach((el) => {
    el.addEventListener('input', () => {
      const [iStr, field] = el.dataset.editChapter.split('.');
      const ch = mod.chapters[Number(iStr)];
      if (!ch) return;
      if (field === 'possibleEndings') {
        const arr = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
        if (arr.length > 0) ch.possibleEndings = arr;
        else delete ch.possibleEndings;
      } else {
        ch[field] = el.value;
      }
    });
  });

  _container.querySelectorAll('[data-edit-npc]').forEach((el) => {
    el.addEventListener('input', () => {
      const [iStr, field] = el.dataset.editNpc.split('.');
      const npc = mod.npcs[Number(iStr)];
      if (!npc) return;
      if (field === 'knownFacts') {
        npc.knownFacts = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
      } else if (field === 'affection') {
        npc.affection = Math.max(-100, Math.min(100, Number(el.value) || 0));
      } else {
        npc[field] = el.value;
      }
    });
  });

  _container.querySelectorAll('[data-edit-npc-rp]').forEach((el) => {
    el.addEventListener('input', () => {
      const [iStr, field] = el.dataset.editNpcRp.split('.');
      const npc = mod.npcs[Number(iStr)];
      if (!npc) return;
      const rp = ensureNpcRpProfile(npc);
      if (field === 'coreTraits') {
        rp.coreTraits = splitCommaList(el.value);
      } else if (
        field === 'sampleQuotes' ||
        field === 'behavioralPatterns' ||
        field === 'valuesAndTaboos' ||
        field === 'rpDirectives'
      ) {
        rp[field] = splitLineList(el.value);
      } else {
        rp[field] = el.value;
      }
    });
  });

  _container.querySelectorAll('[data-edit-clue]').forEach((el) => {
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      const [iStr, field] = el.dataset.editClue.split('.');
      const clue = mod.clues[Number(iStr)];
      if (!clue) return;
      clue[field] = el.value;
    });
  });

  const jsonEl = _container.querySelector('#mods-drawer-json');
  if (jsonEl) {
    jsonEl.addEventListener('input', () => {
      state.rawJsonText = jsonEl.value;
    });
  }
}

export function initModulesView(containerEl, appBus) {
  _container = containerEl;
  _bus = appBus;
  renderModulesView();
}
