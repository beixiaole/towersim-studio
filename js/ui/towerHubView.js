// js/ui/towerHubView.js
// 🗼 塔 · 模拟中枢 (Level-1 Hub View, v1.3)
// Strictly adheres to docs/CONTRACT_V13.md — zero external CDN dependencies.

import {
  getSessions,
  getModules,
  getModuleById,
  deleteSession,
  stripAngleBrackets,
  getBindings,
  getActiveSessionId
} from "../core/storage.js";

let _containerEl = null;
let _appBus = null;

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cleanModuleTitle(raw) {
  const cleaned =
    typeof stripAngleBrackets === "function"
      ? stripAngleBrackets(raw || "未命名模组")
      : String(raw || "未命名模组").replace(/^《+|》+$/g, "").trim();
  return cleaned || "未命名模组";
}

function getSessionTimestamp(session) {
  const hist = Array.isArray(session?.history) ? session.history : [];
  for (let i = hist.length - 1; i >= 0; i--) {
    const ts = Date.parse(hist[i]?.timestamp || "");
    if (Number.isFinite(ts)) return ts;
  }
  const fallback = Date.parse(session?.updatedAt || session?.createdAt || "");
  return Number.isFinite(fallback) ? fallback : 0;
}

function formatRelativeTime(ts) {
  if (!ts || !Number.isFinite(ts)) return "刚刚创建";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚活跃";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function getLatestNarrationPreview(session) {
  const hist = Array.isArray(session?.history) ? session.history : [];
  for (let i = hist.length - 1; i >= 0; i--) {
    const msg = hist[i];
    if (msg && (msg.role === "director" || msg.role === "actor" || msg.role === "player") && msg.content) {
      const text = String(msg.content).replace(/\s+/g, " ").trim();
      if (text) return text;
    }
  }
  return String(session?.memory?.shortTermSummary || "").trim();
}

function getSessionDisplayInfo(session, mod) {
  const cleanTitle = cleanModuleTitle(mod?.title || session?.moduleTitle || "未知模组");
  const simNum = Math.max(1, Math.round(Number(session?.simNumber) || 1));
  const titleLine = `《${cleanTitle}》· 第 ${simNum} 次模拟`;

  const isClassic =
    mod?.playMode === "classic_trpg" ||
    mod?.ruleConfig?.playMode === "classic_trpg" ||
    (!mod?.playMode && ["COC7", "DND5E"].includes(String(mod?.ruleSystem || "").toUpperCase()));

  const isOmniscient = session?.visionMode === "omniscient";
  const chapters = Array.isArray(mod?.chapters) ? mod.chapters : [];
  const chIdx = Math.max(0, Math.min(chapters.length - 1, Number(session?.currentChapterIndex) || 0));
  const chapterTitle = chapters[chIdx]?.title || "";
  const location = session?.currentLocation || chapters[chIdx]?.location || "起点场景";
  const turnCount = Math.max(0, Math.round(Number(session?.turnCount) || 0));

  const playerName = session?.player?.name || "无铭登塔者";
  const playerOccupation = session?.player?.occupation || "自由探索者";
  const playingAsNpc = Boolean(session?.playingAsNpcId);
  const lastTs = getSessionTimestamp(session);
  const preview = getLatestNarrationPreview(session);

  return {
    cleanTitle,
    simNum,
    titleLine,
    isClassic,
    isOmniscient,
    chapterTitle,
    location,
    turnCount,
    playerName,
    playerOccupation,
    playingAsNpc,
    lastTs,
    relativeTime: formatRelativeTime(lastTs),
    preview,
    inGameTime: session?.inGameTime || ""
  };
}

function injectTowerHubStyles() {
  if (document.getElementById("towersim-tower-hub-styles")) return;
  const style = document.createElement("style");
  style.id = "towersim-tower-hub-styles";
  style.textContent = `
    .tower-hub-shell {
      max-width: 1260px;
      margin: 0 auto;
      padding: 20px 22px 42px;
      display: flex;
      flex-direction: column;
      gap: 22px;
    }

    /* Hero Banner */
    .tower-hub-hero {
      position: relative;
      overflow: hidden;
      border-radius: 18px;
      padding: 24px 26px;
      background:
        radial-gradient(ellipse 60% 70% at 10% 0%, rgba(245, 185, 99, 0.14), transparent 62%),
        radial-gradient(ellipse 50% 65% at 92% 10%, rgba(56, 217, 192, 0.11), transparent 60%),
        radial-gradient(ellipse 40% 50% at 62% 105%, rgba(232, 121, 168, 0.08), transparent 60%),
        linear-gradient(150deg, rgba(24, 28, 43, 0.96), rgba(13, 16, 27, 0.98));
      border: 1px solid var(--border-gold, rgba(214, 181, 118, 0.44));
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.42);
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 18px;
    }

    .tower-hub-hero-left {
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-width: 680px;
      position: relative;
      z-index: 1;
    }

    .tower-hub-title-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px;
    }

    .tower-hub-title {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 25px;
      font-weight: 800;
      letter-spacing: 0.04em;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .tower-hub-subtitle {
      margin: 0;
      font-size: 13.4px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.62;
    }

    .tower-hub-stats-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 2px;
    }

    .tower-stat-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 11px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: rgba(15, 19, 32, 0.84);
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      color: var(--text-secondary, #a8b1ca);
    }

    .tower-stat-pill strong {
      color: var(--text-gold, #f0cfa0);
      font-family: var(--font-mono, monospace);
    }

    .tower-engines-strip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 10px;
      border-radius: 999px;
      background: rgba(12, 15, 26, 0.85);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.16));
      cursor: pointer;
      transition: border-color 0.16s ease, background 0.16s ease;
    }

    .tower-engines-strip:hover {
      border-color: var(--border-gold);
      background: rgba(24, 29, 46, 0.94);
    }

    .tower-engine-dot {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11.4px;
      font-weight: 600;
    }

    .tower-engine-dot i {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      display: inline-block;
    }

    .tower-engine-dot.eng-director { color: var(--director, #f5b963); }
    .tower-engine-dot.eng-actor { color: var(--actor, #e879a8); }
    .tower-engine-dot.eng-archivist { color: var(--archivist, #38d9c0); }

    .tower-hub-hero-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 10px;
      position: relative;
      z-index: 1;
    }

    .tower-cta-new {
      padding: 12px 22px;
      border-radius: 12px;
      border: 1px solid rgba(245, 185, 99, 0.72);
      background: linear-gradient(135deg, #f5b963 0%, #d8963c 100%);
      color: #161108;
      font-family: inherit;
      font-size: 14.5px;
      font-weight: 800;
      letter-spacing: 0.03em;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      box-shadow: 0 8px 24px rgba(245, 185, 99, 0.28);
      transition: transform 0.16s ease, box-shadow 0.16s ease, filter 0.16s ease;
    }

    .tower-cta-new:hover {
      transform: translateY(-1px);
      filter: brightness(1.06);
      box-shadow: 0 10px 30px rgba(245, 185, 99, 0.4);
    }

    .tower-cta-new:active {
      transform: translateY(0);
    }

    /* Section Header */
    .tower-section-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
    }

    .tower-section-title {
      margin: 0;
      font-size: 15.5px;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      display: flex;
      align-items: center;
      gap: 8px;
    }

    /* Sessions Grid */
    .tower-sessions-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
      gap: 16px;
    }

    .tower-session-card {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 16px 18px;
      border-radius: 15px;
      background:
        linear-gradient(165deg, rgba(28, 33, 52, 0.94), rgba(18, 22, 35, 0.96));
      border: 1px solid var(--border-default, rgba(214, 181, 118, 0.22));
      box-shadow: 0 8px 26px rgba(0, 0, 0, 0.32);
      transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
    }

    .tower-session-card:hover {
      transform: translateY(-2px);
      border-color: var(--border-gold, rgba(214, 181, 118, 0.54));
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    }

    .tower-session-card.is-recent-active {
      border-color: rgba(245, 185, 99, 0.56);
      background:
        radial-gradient(ellipse 80% 45% at 10% 0%, rgba(245, 185, 99, 0.1), transparent 60%),
        linear-gradient(165deg, rgba(30, 35, 56, 0.96), rgba(18, 22, 35, 0.98));
    }

    .tower-card-top {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
    }

    .tower-card-title {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 16.5px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
      line-height: 1.38;
      word-break: break-word;
    }

    .tower-card-time {
      flex-shrink: 0;
      font-size: 11.2px;
      color: var(--text-muted, #737d9a);
      white-space: nowrap;
      padding-top: 3px;
    }

    .tower-card-badges {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }

    .tower-badge-fog {
      background: rgba(56, 217, 192, 0.12);
      border: 1px solid rgba(56, 217, 192, 0.36);
      color: #6ee7d8;
    }

    .tower-badge-omni {
      background: rgba(245, 185, 99, 0.14);
      border: 1px solid rgba(245, 185, 99, 0.42);
      color: #fcd38d;
    }

    .tower-badge-npc-play {
      background: rgba(232, 121, 168, 0.14);
      border: 1px solid rgba(232, 121, 168, 0.44);
      color: #f9a8d4;
    }

    .tower-card-identity {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(11, 14, 24, 0.72);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.14));
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .tower-card-char-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 13px;
    }

    .tower-card-char-name {
      font-weight: 700;
      color: var(--text-primary, #eceef5);
    }

    .tower-card-char-occ {
      color: var(--text-secondary, #a8b1ca);
      font-size: 12px;
    }

    .tower-card-progress-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 12px;
      color: var(--text-secondary, #a8b1ca);
    }

    .tower-card-loc {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      color: #cbd5f0;
      min-width: 0;
    }

    .tower-card-turn {
      font-family: var(--font-mono, monospace);
      font-size: 11.8px;
      font-weight: 700;
      color: var(--archivist, #38d9c0);
      background: rgba(56, 217, 192, 0.1);
      border: 1px solid rgba(56, 217, 192, 0.25);
      padding: 2px 8px;
      border-radius: 999px;
      white-space: nowrap;
    }

    .tower-card-preview {
      font-size: 12.2px;
      color: var(--text-muted, #8a95b5);
      line-height: 1.54;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      min-height: 36px;
    }

    .tower-card-actions {
      margin-top: auto;
      padding-top: 8px;
      border-top: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.12));
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .tower-btn-enter {
      flex: 1;
      padding: 9px 14px;
      border-radius: 10px;
      border: 1px solid rgba(245, 185, 99, 0.54);
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.22), rgba(56, 217, 192, 0.12));
      color: var(--text-gold, #f0cfa0);
      font-family: inherit;
      font-size: 13.2px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: all 0.16s ease;
    }

    .tower-btn-enter:hover {
      background: linear-gradient(135deg, rgba(245, 185, 99, 0.34), rgba(56, 217, 192, 0.18));
      border-color: var(--director, #f5b963);
      color: #fff6e0;
    }

    .tower-btn-del {
      padding: 9px 12px;
      border-radius: 10px;
      border: 1px solid rgba(244, 63, 94, 0.28);
      background: rgba(244, 63, 94, 0.08);
      color: #fda4af;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: all 0.16s ease;
    }

    .tower-btn-del:hover {
      background: rgba(244, 63, 94, 0.2);
      border-color: rgba(244, 63, 94, 0.62);
      color: #ffe4e6;
    }

    /* Empty State Card */
    .tower-empty-card {
      padding: 44px 28px;
      border-radius: 18px;
      background:
        radial-gradient(ellipse 65% 55% at 50% 0%, rgba(245, 185, 99, 0.1), transparent 65%),
        radial-gradient(ellipse 50% 50% at 50% 100%, rgba(56, 217, 192, 0.08), transparent 65%),
        rgba(20, 24, 38, 0.88);
      border: 1px dashed rgba(214, 181, 118, 0.38);
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 14px;
    }

    .tower-empty-emblem {
      width: 68px;
      height: 68px;
      border-radius: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: linear-gradient(145deg, rgba(245, 185, 99, 0.16), rgba(56, 217, 192, 0.1));
      border: 1px solid rgba(245, 185, 99, 0.42);
      box-shadow: 0 0 28px rgba(245, 185, 99, 0.14);
    }

    .tower-empty-title {
      margin: 0;
      font-family: var(--font-serif, serif);
      font-size: 20px;
      font-weight: 800;
      color: var(--text-gold, #f0cfa0);
    }

    .tower-empty-desc {
      margin: 0;
      max-width: 520px;
      font-size: 13.4px;
      color: var(--text-secondary, #a8b1ca);
      line-height: 1.65;
    }

    .tower-empty-steps {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 8px;
      margin: 2px 0 6px;
    }

    .tower-empty-step-pill {
      padding: 5px 12px;
      border-radius: 999px;
      background: rgba(13, 16, 28, 0.82);
      border: 1px solid var(--border-subtle, rgba(214, 181, 118, 0.18));
      font-size: 12px;
      color: var(--text-secondary, #a8b1ca);
    }

    .tower-empty-actions {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-wrap: wrap;
      gap: 10px;
      margin-top: 4px;
    }

    @media (max-width: 640px) {
      .tower-hub-shell {
        padding: 14px 12px 32px;
      }
      .tower-hub-hero {
        padding: 18px 16px;
      }
      .tower-sessions-grid {
        grid-template-columns: 1fr;
      }
    }
  `;
  document.head.appendChild(style);
}

function renderEngineStatusStrip() {
  const bindings = getBindings() || {};
  const engines = [
    { key: "director", label: "导演", cls: "eng-director", active: Boolean(bindings.director) },
    { key: "actor", label: "演员", cls: "eng-actor", active: Boolean(bindings.actor) },
    { key: "archivist", label: "档案员", cls: "eng-archivist", active: Boolean(bindings.archivist) }
  ];
  const boundCount = engines.filter((e) => e.active).length;

  return `
    <button type="button" class="tower-engines-strip" data-tower-goto="settings" title="点击前往 API 与引擎配置">
      ${engines
        .map(
          (eng) => `
            <span class="tower-engine-dot ${eng.cls}">
              <i style="background:${eng.active ? "currentColor" : "rgba(148,163,184,0.45)"};box-shadow:${eng.active ? "0 0 6px currentColor" : "none"};"></i>
              ${eng.label}
            </span>
          `
        )
        .join("")}
      <span style="font-size:11px;color:var(--text-muted);margin-left:3px;">
        ${boundCount > 0 ? `${boundCount}/3 API` : "离线演示"}
      </span>
    </button>
  `;
}

function renderSessionCard(session, activeSessionId) {
  const mod = getModuleById(session.moduleId);
  const info = getSessionDisplayInfo(session, mod);
  const isActive = Boolean(activeSessionId && session.id === activeSessionId);

  const locationDisplay = info.chapterTitle && info.chapterTitle !== info.location
    ? `${info.chapterTitle} · ${info.location}`
    : info.location;

  return `
    <article class="tower-session-card ${isActive ? "is-recent-active" : ""}" data-session-card="${escapeHtml(session.id)}">
      <div class="tower-card-top">
        <h3 class="tower-card-title">${escapeHtml(info.titleLine)}</h3>
        <span class="tower-card-time">${isActive ? "✦ 最近停留 · " : ""}${escapeHtml(info.relativeTime)}</span>
      </div>

      <div class="tower-card-badges">
        <span class="badge ${info.isOmniscient ? "tower-badge-omni" : "tower-badge-fog"}">
          ${info.isOmniscient ? "👁️ 全知" : "☁️ 迷雾"}
        </span>
        <span class="badge ${info.isClassic ? "badge-mode-classic" : "badge-mode-tower"}">
          ${info.isClassic ? "🎲 纯跑团" : "🗼 类跑团"}
        </span>
        ${
          info.playingAsNpc
            ? `<span class="badge tower-badge-npc-play">⭐ 扮演原著角色</span>`
            : ""
        }
      </div>

      <div class="tower-card-identity">
        <div class="tower-card-char-row">
          <div>
            <span class="tower-card-char-name">👤 ${escapeHtml(info.playerName)}</span>
            <span class="tower-card-char-occ"> · ${escapeHtml(info.playerOccupation)}</span>
          </div>
          ${info.inGameTime ? `<span class="muted-text" style="font-size:11.2px;">🕒 ${escapeHtml(info.inGameTime)}</span>` : ""}
        </div>

        <div class="tower-card-progress-row">
          <span class="tower-card-loc" title="${escapeHtml(locationDisplay)}">
            <span>📍</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(locationDisplay)}</span>
          </span>
          <span class="tower-card-turn">第 ${info.turnCount} 回合</span>
        </div>
      </div>

      ${
        info.preview
          ? `<div class="tower-card-preview">${escapeHtml(info.preview)}</div>`
          : `<div class="tower-card-preview">等待推演启程……</div>`
      }

      <div class="tower-card-actions">
        <button type="button" class="tower-btn-enter" data-enter-session="${escapeHtml(session.id)}">
          <span>🗼 进入模拟</span>
        </button>
        <button type="button" class="tower-btn-del" data-delete-session="${escapeHtml(session.id)}" data-session-label="${escapeHtml(info.titleLine)}" title="删除此模拟存档">
          <span>🗑️ 删除</span>
        </button>
      </div>
    </article>
  `;
}

function renderEmptyState(moduleCount) {
  return `
    <div class="tower-empty-card">
      <div class="tower-empty-emblem" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="38" height="38" fill="none">
          <polygon points="20,3 35,11.5 35,28.5 20,37 5,28.5 5,11.5" stroke="#f5b963" stroke-width="1.5" fill="rgba(245,185,99,0.06)" />
          <path d="M20 8 L24 14.5 L22.8 15.2 L25.5 29.5 L27.5 31.5 L12.5 31.5 L14.5 29.5 L17.2 15.2 L16 14.5 Z" stroke="#f0cfa0" stroke-width="1.5" fill="rgba(18,22,36,0.9)" stroke-linejoin="round" />
          <polygon points="20,14 22.5,16.8 20,19.6 17.5,16.8" fill="#38d9c0" />
        </svg>
      </div>
      <h3 class="tower-empty-title">塔内尚无进行中的模拟存档</h3>
      <p class="tower-empty-desc">
        当前模组库已有 <strong>${moduleCount}</strong> 个可用世界模组。通过三步引导挑选模组、确定角色身份与认知视野，即可由导演、演员与档案员三引擎协同开启你的第一次推演。
      </p>
      <div class="tower-empty-steps">
        <span class="tower-empty-step-pill">① 选择模组</span>
        <span style="color:var(--text-muted);">→</span>
        <span class="tower-empty-step-pill">② 选择或创建角色</span>
        <span style="color:var(--text-muted);">→</span>
        <span class="tower-empty-step-pill">③ 视野与开局入塔</span>
      </div>
      <div class="tower-empty-actions">
        <button type="button" class="tower-cta-new" data-tower-new-sim="1">
          <span>➕ 开启第一次模拟</span>
        </button>
        <button type="button" class="btn btn-secondary" data-tower-goto="modules">
          <span>📦 浏览模组库</span>
        </button>
        <button type="button" class="btn btn-ghost" data-tower-goto="forge">
          <span>📚 原著铸模工坊</span>
        </button>
      </div>
    </div>
  `;
}

function sortSessionsNewestFirst(sessions, activeSessionId) {
  const list = Array.isArray(sessions) ? [...sessions] : [];
  return list.sort((a, b) => {
    if (activeSessionId) {
      if (a.id === activeSessionId && b.id !== activeSessionId) return -1;
      if (b.id === activeSessionId && a.id !== activeSessionId) return 1;
    }
    const tsDiff = getSessionTimestamp(b) - getSessionTimestamp(a);
    if (tsDiff !== 0) return tsDiff;
    return (Number(b.turnCount) || 0) - (Number(a.turnCount) || 0);
  });
}

function bindTowerHubEvents() {
  if (!_containerEl) return;

  _containerEl.querySelectorAll("[data-tower-new-sim]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (typeof _appBus?.openLaunchWizard === "function") {
        _appBus.openLaunchWizard(null);
      } else {
        _appBus?.notify?.("新建模拟向导尚未就绪", "warn");
      }
    });
  });

  _containerEl.querySelectorAll("[data-tower-goto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetTab = btn.dataset.towerGoto;
      if (targetTab) {
        _appBus?.switchTab?.(targetTab);
      }
    });
  });

  _containerEl.querySelectorAll("[data-enter-session]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sessionId = btn.dataset.enterSession;
      if (!sessionId) return;
      if (typeof _appBus?.enterSimulation === "function") {
        _appBus.enterSimulation(sessionId);
      } else if (typeof _appBus?.selectSession === "function") {
        _appBus.selectSession(sessionId);
      } else {
        _appBus?.switchTab?.("play");
      }
    });
  });

  _containerEl.querySelectorAll("[data-delete-session]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const sessionId = btn.dataset.deleteSession;
      const label = btn.dataset.sessionLabel || "该模拟存档";
      if (!sessionId) return;
      if (!window.confirm(`确定要永久删除「${label}」吗？此操作无法撤销。`)) {
        return;
      }
      deleteSession(sessionId);
      _appBus?.notify?.(`已删除模拟存档：${label}`, "info");
      renderTowerHubView();
      _appBus?.refreshAll?.();
    });
  });
}

export function renderTowerHubView() {
  if (!_containerEl) return;
  injectTowerHubStyles();

  const rawSessions = getSessions() || [];
  const modules = getModules() || [];
  const activeSessionId = getActiveSessionId();
  const sortedSessions = sortSessionsNewestFirst(rawSessions, activeSessionId);

  _containerEl.innerHTML = `
    <div class="tower-hub-shell">
      <header class="tower-hub-hero">
        <div class="tower-hub-hero-left">
          <div class="tower-hub-title-row">
            <h1 class="tower-hub-title">🗼 塔 · 模拟中枢</h1>
          </div>
          <p class="tower-hub-subtitle">
            三引擎协同推演你的每一次登塔与平行世界线——选择既有存档继续旅程，或开启一场全新的模组模拟。
          </p>
          <div class="tower-hub-stats-row">
            <span class="tower-stat-pill">🗂️ 进行中模拟 <strong>${sortedSessions.length}</strong> 局</span>
            <span class="tower-stat-pill">📦 可用模组 <strong>${modules.length}</strong> 个</span>
            ${renderEngineStatusStrip()}
          </div>
        </div>

        <div class="tower-hub-hero-actions">
          <button type="button" class="tower-cta-new" data-tower-new-sim="1">
            <span>➕ 新建模拟</span>
          </button>
        </div>
      </header>

      <section aria-label="进行中的模拟存档">
        <div class="tower-section-head" style="margin-bottom:12px;">
          <h2 class="tower-section-title">
            <span>📜 进行中的模拟存档</span>
            ${
              sortedSessions.length > 0
                ? `<span class="badge badge-gold">${sortedSessions.length} 局</span>`
                : ""
            }
          </h2>
          ${
            sortedSessions.length > 0
              ? `<span class="muted-text" style="font-size:12px;">点击任意存档的「进入模拟」即可切换至沉浸式单屏推演空间</span>`
              : ""
          }
        </div>

        ${
          sortedSessions.length > 0
            ? `<div class="tower-sessions-grid">
                ${sortedSessions.map((s) => renderSessionCard(s, activeSessionId)).join("")}
              </div>`
            : renderEmptyState(modules.length)
        }
      </section>
    </div>
  `;

  bindTowerHubEvents();
}

export function initTowerHubView(containerEl, appBus) {
  _containerEl = containerEl;
  _appBus = appBus;
  injectTowerHubStyles();
  renderTowerHubView();
}
