// js/ui/forgeView.js
// 🗼 塔模拟 · 原著转模组工坊 Workspace UI (v2.0)
// Strictly adheres to docs/CONTRACT.md (zero external dependencies, ES Module)

import {
  forgeModuleFromSource,
  validateAndNormalizeModule,
  chunkText,
  getUniversalBaseRuleConfig,
  computeUniversalBaseDiff,
  RULE_SYSTEM_META
} from '../core/moduleForge.js';
import {
  splitNovelIntoSegments,
  verifySingleNpcOnline
} from '../core/characterExtractor.js';
import {
  SUPPORTED_NOVEL_ACCEPT,
  importNovelFile
} from '../core/novelImporter.js';
import {
  getBindings,
  getProfiles,
  upsertModule,
  exportTowerSimPackage,
  stripAngleBrackets
} from '../core/storage.js';

let _container = null;
let _bus = null;

const BODY_PART_ORDER = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

const EXAMPLE_XIANXIA_TEXT = `《青云剑冢：残灵异变》

深秋的冷雾漫过青云山门外院，护山大阵的灵石竟在子夜前集体黯淡了三分。外门剑修沈清河推开藏经阁禁书层沉重的青铜门时，案头那柄镇阁飞剑正发出低沉嗡鸣——而执事长老分明说过，自从十年前金丹长老叶玄闭关后，剑冢再未出现过如此剧烈的灵气倒灌。

石阶转角站着内门大师姐苏挽月。她一袭月白道袍下摆沾着焦黑灰烬，指间紧扣一枚裂纹密布的传音玉简。“你来得正好，师弟，”苏挽月压低声音，神识警惕地扫过阁楼梁柱，“叶长老昨晚在藏经阁查验《太虚筑基残卷》时，突然心魔反噬，留下一块刻着魔修血纹的宗门令牌后便直奔古剑冢残阵，至今杳无音讯。”

阴影中响起一声轻笑。散修墨云舟倚在石碑旁，掌心悬浮着一枚幽蓝丹药。“苏师姐何必隐瞒？”墨云舟眯起双眼，“古剑冢底镇压的并非什么上古妖兽，而是当年青云宗强行抽离的‘地脉剑胎’。谁若在阵法破损前强行御剑闯阵，轻则经脉断折，重则道心崩毁。”

沈清河俯身拾起地面一片泛着寒光的残破符纸，神识刚一触碰，便听见剑冢深处传来锁链崩断的脆响……`;

const EXAMPLE_CYBER_SUMMARY = `【故事大纲：霓虹零号协议】

世界观与背景：2089年的“雨港夜城”被巨型企业荒坂重工与神经财团分割控制。下城区黑市流传着一枚被称为“零号黑冰”的军用加密芯片，任何接入神经插槽试图读取它的黑客都会在三分钟内神经负荷爆表，陷入赛博精神病。

核心人物：
- 老K（中间人）：下城区黑市情报贩子，装有一只老式黄铜光学义眼，表面上高价雇佣主角找回芯片，实际上暗中与企业安保签了出卖协议。
- 白鸦（义体医生）：隐居在废弃诊所的天才义体改装师，掌握解除黑冰锁死的离线解码器，但因为三年前的实验室事故拒绝再相信任何雇佣兵。
- 陈默（企业叛逃者）：曾参与神经矩阵项目的核心工程师，带着半截损坏的数据芯片躲在企业数据中继站，知道芯片里真正封存的是一段足以颠覆财团统治的底层录像。

三幕推进：
第一幕（霓虹下城区黑市）：主角在雨夜接下老K的委托，通过义眼扫描与街头交涉追查失踪信使的行踪，发现诊所留下的加密医疗日志。
第二幕（企业数据中继站）：潜入中继站躲避巡逻无人机与黑冰防御，与白鸦或陈默周旋，拼合完整数据并识破老K的背叛。
第三幕（顶层隔离实验室）：在企业清道夫封锁大楼前杀入核心主机室，决定将真相广播全城、高价卖给财团换取巨额信用，或摧毁零号协议保全白鸦与陈默。`;

const EXAMPLE_MYSTERY_TEXT = `《鸦羽庄园的灰烬手稿》

十一月的冷雨敲打着鸦羽庄园高耸的彩绘玻璃窗，空气里弥漫着湿泥与陈旧羊皮纸的气味。林砚推开古堡大厅沉重的黑胡桃木大门时，壁炉里的余烬竟诡异地泛着淡青色火光——而庄园里所有仆人都发誓，老爵士失踪后壁炉已经整整七天没有添过柴火。

楼梯转角处站着代理管家沈知秋。她身着一袭洗得发白的深灰长裙，手里紧紧攥着一把铜质钥匙，指节因过度用力而泛白。“你来得太晚了，调查员，”沈知秋压低声音，目光警惕地扫过二楼画廊，“陆医生昨晚在档案书房里整理老爵士的遗嘱与旧航海日记，天亮时书桌只剩下半页烧焦的手稿，人却彻底消失了。”

话音未落，一道沙哑的冷笑从回廊阴影里传来。古董商周延川倚在冰冷的石柱旁，手里把玩着一枚刻满诡异星纹的银质怀表。“别听她胡说，”周延川吐出一口冷气，“当年拍卖会上失踪的‘黑曜石密匣’就锁在地下酒窖最深处。陆医生不是失踪，他是自己解开了不该触碰的家族禁忌封印。”

林砚俯身检查壁炉前的灰烬，在炭渣深处发现了一张边缘焦黑的旧照片：照片上是二十年前鸦羽庄园的晚宴合影，沈知秋年轻时的面容赫然在列，而她身旁站着的男人，袖口正别着与陆医生一模一样的乌鸦徽章。窗外雷声滚滚，地下酒窖的铁门后突然传来了缓慢而沉重的叩击声……`;

function createDefaultStages(enableWebSearch, playMode) {
  if (enableWebSearch) {
    return [
      {
        name: '🧬 分段人物行为归档',
        status: 'pending',
        detail: '长文智能分段，逐段提取并汇总所有人物的行动、原话、情绪、关系与认知边界'
      },
      {
        name: '🌐 联网考据与规则转译',
        status: 'pending',
        detail: '检索模糊设定/专有词条，并转译为当前世界规则、特性与线索'
      },
      {
        name: playMode === 'tower_sim' ? '🧬 终态 RP 人设提炼与规则适配' : '🧬 终态 RP 人设提炼与经典编排',
        status: 'pending',
        detail: '读完全文账本后提炼深度 RP 人设卡并自动联网核验，同步适配规则、章节与线索'
      },
      {
        name: '结构校验与封装',
        status: 'pending',
        detail: '校验 TowerSim v2.0 结构、RP 人设卡、行为账本与六部位血量并封装可游玩/导出模组'
      }
    ];
  }
  return [
    {
      name: '🧬 分段人物行为归档',
      status: 'pending',
      detail: '长文智能分段，逐段提取并汇总所有人物的行动、原话、情绪、关系与认知边界'
    },
    {
      name: playMode === 'tower_sim' ? '🧬 终态 RP 人设提炼与规则适配' : '🧬 终态 RP 人设提炼与经典编排',
      status: 'pending',
      detail: '读完全文账本后提炼深度 RP 人设卡（原话/行为模式/表里反差），同步适配规则与章节线索'
    },
    {
      name: '结构校验与封装',
      status: 'pending',
      detail: '校验 TowerSim v2.0 结构、RP 人设卡、行为账本与六部位血量并封装可游玩/导出模组'
    }
  ];
}

const state = {
  playMode: 'tower_sim', // 'tower_sim' (default) | 'classic_trpg'
  mode: 'novel',         // 'novel' | 'summary'
  ruleSystem: 'TOWERSIM',
  classicRuleSystem: 'COC7',
  enableWebSearch: true,
  searchKeywords: '',
  titleHint: '',
  timelineAnchor: '',
  rawText: '',
  isForging: false,
  isImporting: false,
  importedMeta: null,
  verifyingNpcIds: new Set(),
  stages: createDefaultStages(true, 'tower_sim'),
  draftModule: null,
  usedMock: false,
  fallbackReason: '',
  activePreviewTab: 'overview', // 'overview' | 'rules' | 'chapters' | 'npcs' | 'clues' | 'json'
  rawJsonText: ''
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function injectForgeStyles() {
  if (document.getElementById('forge-view-styles')) return;
  const style = document.createElement('style');
  style.id = 'forge-view-styles';
  style.textContent = `
    .forge-wrap {
      display: flex;
      flex-direction: column;
      gap: 16px;
      color: var(--text-primary, #e8ecf4);
      padding: 4px 2px 24px;
    }
    .forge-header {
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
    .forge-header h2 {
      margin: 0;
      font-size: 1.25rem;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
      font-family: var(--font-serif, serif);
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .forge-header-sub {
      margin: 4px 0 0;
      font-size: 0.85rem;
      color: var(--text-muted, #94a3b8);
    }
    .forge-engine-pill {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 0.82rem;
      font-weight: 600;
      border: 1px solid var(--border-color, #2a354d);
      background: rgba(124, 92, 255, 0.12);
      color: #c4b5fd;
    }
    .forge-engine-pill.is-mock {
      background: rgba(245, 158, 11, 0.12);
      border-color: rgba(245, 158, 11, 0.35);
      color: #fcd34d;
    }
    .forge-engine-pill button {
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: inherit;
      font-size: 0.76rem;
      padding: 2px 8px;
      border-radius: 6px;
      cursor: pointer;
    }
    .forge-engine-pill button:hover {
      background: rgba(255, 255, 255, 0.16);
    }

    /* 3/4-Stage Pipeline Bar */
    .forge-pipeline {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
      gap: 10px;
    }
    .forge-stage-card {
      padding: 12px 14px;
      border-radius: 12px;
      background: var(--bg-card, #141925);
      border: 1px solid var(--border-color, #252f44);
      transition: border-color 0.25s, box-shadow 0.25s, background 0.25s;
    }
    .forge-stage-card.status-running {
      border-color: var(--accent, #7c5cff);
      box-shadow: 0 0 0 1px rgba(124, 92, 255, 0.35), 0 8px 20px rgba(124, 92, 255, 0.14);
      background: rgba(124, 92, 255, 0.08);
    }
    .forge-stage-card.status-done {
      border-color: rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.07);
    }
    .forge-stage-card.status-error {
      border-color: rgba(239, 68, 68, 0.5);
      background: rgba(239, 68, 68, 0.08);
    }
    .forge-stage-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin-bottom: 6px;
    }
    .forge-stage-title {
      font-size: 0.84rem;
      font-weight: 700;
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .forge-stage-badge {
      font-size: 0.7rem;
      padding: 2px 7px;
      border-radius: 999px;
      font-weight: 600;
      background: rgba(148, 163, 184, 0.14);
      color: #94a3b8;
      white-space: nowrap;
    }
    .status-running .forge-stage-badge {
      background: rgba(124, 92, 255, 0.25);
      color: #ddd6fe;
    }
    .status-done .forge-stage-badge {
      background: rgba(16, 185, 129, 0.22);
      color: #6ee7b7;
    }
    .forge-stage-detail {
      font-size: 0.76rem;
      color: var(--text-muted, #94a3b8);
      line-height: 1.45;
      min-height: 2.2em;
    }

    /* Main 2-Column Workspace */
    .forge-grid {
      display: grid;
      grid-template-columns: minmax(350px, 44%) minmax(0, 56%);
      gap: 16px;
      align-items: start;
    }
    @media (max-width: 1080px) {
      .forge-grid { grid-template-columns: 1fr; }
    }
    .forge-panel {
      background: var(--bg-card, #141925);
      border: 1px solid var(--border-color, #252f44);
      border-radius: 14px;
      padding: 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .forge-section-label {
      font-size: 0.8rem;
      font-weight: 700;
      color: var(--text-muted, #94a3b8);
      letter-spacing: 0.03em;
      margin-bottom: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    /* PlayMode Selector Cards */
    .forge-playmode-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    @media (max-width: 600px) {
      .forge-playmode-grid { grid-template-columns: 1fr; }
    }
    .forge-playmode-card {
      text-align: left;
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border-color, #2a354d);
      background: var(--bg-input, #0d111a);
      color: var(--text-primary, #e8ecf4);
      cursor: pointer;
      transition: all 0.2s;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .forge-playmode-card:hover {
      border-color: rgba(214, 181, 118, 0.45);
    }
    .forge-playmode-card.active {
      border-color: rgba(214, 181, 118, 0.8);
      background: linear-gradient(135deg, rgba(214, 181, 118, 0.14), rgba(124, 92, 255, 0.12));
      box-shadow: 0 4px 16px rgba(214, 181, 118, 0.14);
    }
    .forge-playmode-title {
      font-size: 0.85rem;
      font-weight: 700;
      color: var(--text-gold, #f0cfa0);
    }
    .forge-playmode-desc {
      font-size: 0.74rem;
      color: var(--text-muted, #94a3b8);
      line-height: 1.38;
    }

    /* Web Search Box */
    .forge-websearch-box {
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid rgba(56, 189, 248, 0.3);
      background: rgba(56, 189, 248, 0.06);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .forge-websearch-toggle {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 0.84rem;
      font-weight: 600;
      color: #bae6fd;
      cursor: pointer;
      user-select: none;
    }
    .forge-websearch-toggle input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: #38bdf8;
      cursor: pointer;
    }

    .forge-mode-toggle {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
      background: var(--bg-input, #0d111a);
      padding: 4px;
      border-radius: 10px;
      border: 1px solid var(--border-color, #252f44);
    }
    .forge-mode-btn {
      padding: 8px 10px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--text-muted, #94a3b8);
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }
    .forge-mode-btn.active {
      background: var(--accent, #7c5cff);
      color: #ffffff;
      box-shadow: 0 4px 12px rgba(124, 92, 255, 0.35);
    }
    .forge-row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }
    .forge-row-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }
    @media (max-width: 600px) {
      .forge-row-2, .forge-row-3 { grid-template-columns: 1fr; }
    }
    .forge-input, .forge-select, .forge-textarea {
      width: 100%;
      box-sizing: border-box;
      background: var(--bg-input, #0d111a);
      border: 1px solid var(--border-color, #2a354d);
      border-radius: 9px;
      color: var(--text-primary, #e8ecf4);
      padding: 8px 11px;
      font-size: 0.86rem;
      font-family: inherit;
      outline: none;
      transition: border-color 0.2s;
    }
    .forge-input:focus, .forge-select:focus, .forge-textarea:focus {
      border-color: var(--accent, #7c5cff);
    }
    .forge-textarea {
      resize: vertical;
      line-height: 1.6;
    }
    .forge-quick-bar {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
    }
    .forge-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 8px 13px;
      border-radius: 9px;
      font-size: 0.83rem;
      font-weight: 600;
      cursor: pointer;
      border: 1px solid var(--border-color, #2a354d);
      background: rgba(255, 255, 255, 0.04);
      color: var(--text-primary, #e8ecf4);
      transition: all 0.18s;
    }
    .forge-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(124, 92, 255, 0.6);
    }
    .forge-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .forge-btn-primary {
      background: linear-gradient(135deg, #7c5cff, #5b3df5);
      border-color: transparent;
      color: #ffffff;
      box-shadow: 0 6px 18px rgba(124, 92, 255, 0.35);
    }
    .forge-btn-primary:hover:not(:disabled) {
      filter: brightness(1.08);
    }
    .forge-btn-gold {
      background: linear-gradient(135deg, #d6b576, #b88c42);
      border-color: transparent;
      color: #141724;
    }
    .forge-btn-gold:hover:not(:disabled) {
      filter: brightness(1.08);
    }
    .forge-btn-success {
      background: linear-gradient(135deg, #10b981, #059669);
      border-color: transparent;
      color: #ffffff;
    }
    .forge-btn-success:hover:not(:disabled) {
      filter: brightness(1.08);
    }
    .forge-btn-danger {
      color: #fca5a5;
      border-color: rgba(239, 68, 68, 0.35);
      background: rgba(239, 68, 68, 0.08);
    }
    .forge-btn-sm {
      padding: 5px 9px;
      font-size: 0.77rem;
      border-radius: 7px;
    }
    .forge-cta {
      width: 100%;
      padding: 12px 16px;
      font-size: 0.95rem;
    }

    /* Preview & Editor */
    .forge-empty {
      text-align: center;
      padding: 56px 24px;
      color: var(--text-muted, #94a3b8);
      border: 1px dashed var(--border-color, #2a354d);
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.015);
    }
    .forge-empty-icon {
      font-size: 2.5rem;
      margin-bottom: 10px;
    }
    .forge-preview-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      border-bottom: 1px solid var(--border-color, #252f44);
      padding-bottom: 10px;
    }
    .forge-tab-btn {
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-muted, #94a3b8);
      font-size: 0.81rem;
      font-weight: 600;
      cursor: pointer;
    }
    .forge-tab-btn.active {
      background: rgba(124, 92, 255, 0.18);
      border-color: rgba(124, 92, 255, 0.45);
      color: #e9d5ff;
    }
    .forge-preview-body {
      max-height: 560px;
      overflow-y: auto;
      padding-right: 4px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .forge-item-card {
      background: var(--bg-input, #0d111a);
      border: 1px solid var(--border-color, #252f44);
      border-radius: 11px;
      padding: 13px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .forge-item-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 6px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    }
    .forge-secret-box {
      background: rgba(239, 68, 68, 0.08);
      border: 1px solid rgba(239, 68, 68, 0.3);
      border-radius: 8px;
      padding: 8px 10px;
    }
    .forge-secret-box label {
      display: block;
      font-size: 0.76rem;
      font-weight: 700;
      color: #fca5a5;
      margin-bottom: 4px;
    }
    .forge-isolation-box {
      background: rgba(56, 189, 248, 0.08);
      border: 1px solid rgba(56, 189, 248, 0.28);
      border-radius: 8px;
      padding: 8px 10px;
    }
    .forge-isolation-box label {
      display: block;
      font-size: 0.76rem;
      font-weight: 700;
      color: #7dd3fc;
      margin-bottom: 4px;
    }
    .forge-field label {
      display: block;
      font-size: 0.75rem;
      color: var(--text-muted, #94a3b8);
      margin-bottom: 4px;
      font-weight: 600;
    }
    .forge-banner {
      padding: 9px 12px;
      border-radius: 9px;
      font-size: 0.81rem;
      line-height: 1.48;
      background: rgba(16, 185, 129, 0.1);
      border: 1px solid rgba(16, 185, 129, 0.35);
      color: #a7f3d0;
    }
    .forge-banner.is-mock {
      background: rgba(245, 158, 11, 0.1);
      border-color: rgba(245, 158, 11, 0.35);
      color: #fde68a;
    }
    .forge-action-footer {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 9px;
      padding-top: 12px;
      border-top: 1px solid var(--border-color, #252f44);
    }
    .forge-rule-row {
      display: grid;
      grid-template-columns: 110px 1fr 78px 34px;
      gap: 7px;
      align-items: center;
    }
    .forge-res-row {
      display: grid;
      grid-template-columns: 110px 76px 76px 52px 34px;
      gap: 7px;
      align-items: center;
    }
    .forge-bodyparts-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }
    @media (max-width: 640px) {
      .forge-rule-row, .forge-res-row, .forge-bodyparts-grid { grid-template-columns: 1fr 1fr; }
    }
    .forge-pill-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 600;
      background: rgba(214, 181, 118, 0.14);
      border: 1px solid rgba(214, 181, 118, 0.35);
      color: #f0cfa0;
    }
    .forge-web-card {
      padding: 10px 12px;
      border-radius: 9px;
      background: rgba(56, 189, 248, 0.06);
      border: 1px solid rgba(56, 189, 248, 0.28);
      font-size: 0.8rem;
      line-height: 1.5;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .forge-base-banner {
      padding: 11px 13px;
      border-radius: 10px;
      background: linear-gradient(135deg, rgba(214, 181, 118, 0.12), rgba(124, 92, 255, 0.08));
      border: 1px solid rgba(214, 181, 118, 0.42);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .forge-diff-card {
      padding: 12px 13px;
      border-radius: 11px;
      background: linear-gradient(135deg, rgba(214, 181, 118, 0.09), rgba(56, 189, 248, 0.05));
      border: 1px solid rgba(214, 181, 118, 0.38);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .forge-diff-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .forge-diff-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 9px;
      border-radius: 8px;
      font-size: 0.76rem;
      background: rgba(15, 23, 42, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.22);
      color: #cbd5e1;
    }
    .forge-diff-chip.changed {
      border-color: rgba(214, 181, 118, 0.55);
      background: rgba(214, 181, 118, 0.14);
      color: #fef3c7;
    }
    .forge-classic-toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 11px;
      border-radius: 9px;
      background: rgba(255, 255, 255, 0.025);
      border: 1px solid var(--border-color, #252f44);
      font-size: 0.8rem;
      color: var(--text-muted, #94a3b8);
    }

    /* Map-Reduce Character Ledger, Deep RP Persona & Web Verification Panels */
    .forge-npc-badges {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
    }
    .forge-mini-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 0.7rem;
      font-weight: 600;
      border: 1px solid rgba(148, 163, 184, 0.3);
      background: rgba(148, 163, 184, 0.12);
      color: #cbd5e1;
      white-space: nowrap;
    }
    .forge-mini-badge.rp {
      border-color: rgba(168, 85, 247, 0.45);
      background: rgba(168, 85, 247, 0.14);
      color: #e9d5ff;
    }
    .forge-mini-badge.ledger {
      border-color: rgba(214, 181, 118, 0.45);
      background: rgba(214, 181, 118, 0.14);
      color: #f0cfa0;
    }
    .forge-mini-badge.verify-matched {
      border-color: rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.15);
      color: #6ee7b7;
    }
    .forge-mini-badge.verify-review {
      border-color: rgba(245, 158, 11, 0.5);
      background: rgba(245, 158, 11, 0.16);
      color: #fcd34d;
    }
    .forge-mini-badge.verify-applied {
      border-color: rgba(20, 184, 166, 0.5);
      background: rgba(20, 184, 166, 0.16);
      color: #5eead4;
    }
    .forge-mini-badge.verify-none {
      border-color: rgba(56, 189, 248, 0.35);
      background: rgba(56, 189, 248, 0.1);
      color: #bae6fd;
    }
    .forge-ledger-details,
    .forge-rp-details {
      border-radius: 9px;
      padding: 8px 11px;
    }
    .forge-ledger-details {
      background: rgba(214, 181, 118, 0.06);
      border: 1px solid rgba(214, 181, 118, 0.32);
    }
    .forge-rp-details {
      background: rgba(139, 92, 246, 0.07);
      border: 1px solid rgba(139, 92, 246, 0.34);
    }
    .forge-ledger-details summary,
    .forge-rp-details summary {
      cursor: pointer;
      font-size: 0.79rem;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      user-select: none;
      list-style: none;
    }
    .forge-ledger-details summary::-webkit-details-marker,
    .forge-rp-details summary::-webkit-details-marker {
      display: none;
    }
    .forge-ledger-details summary {
      color: #f0cfa0;
    }
    .forge-rp-details summary {
      color: #ddd6fe;
    }
    .forge-details-body {
      margin-top: 9px;
      padding-top: 9px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .forge-ledger-list {
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-size: 0.77rem;
      color: #e2e8f0;
      line-height: 1.48;
    }
    .forge-ledger-item {
      display: flex;
      align-items: flex-start;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 7px;
      background: rgba(15, 23, 42, 0.55);
      border: 1px solid rgba(148, 163, 184, 0.16);
    }
    .forge-seg-tag {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 5px;
      font-size: 0.69rem;
      font-weight: 700;
      background: rgba(214, 181, 118, 0.18);
      color: #f0cfa0;
      flex-shrink: 0;
    }
    .forge-quote-item {
      padding: 6px 9px;
      border-left: 3px solid rgba(168, 85, 247, 0.7);
      background: rgba(139, 92, 246, 0.1);
      border-radius: 0 7px 7px 0;
      font-size: 0.77rem;
      color: #f3e8ff;
      font-style: italic;
      line-height: 1.48;
    }
    .forge-verify-box {
      border-radius: 9px;
      padding: 10px 11px;
      background: rgba(56, 189, 248, 0.06);
      border: 1px solid rgba(56, 189, 248, 0.3);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .forge-verify-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .forge-verify-summary {
      font-size: 0.78rem;
      color: #e2e8f0;
      line-height: 1.5;
      background: rgba(15, 23, 42, 0.5);
      padding: 7px 9px;
      border-radius: 7px;
      border: 1px solid rgba(148, 163, 184, 0.16);
    }
    .forge-verify-list {
      margin: 0;
      padding-left: 16px;
      font-size: 0.76rem;
      line-height: 1.48;
      color: #cbd5e1;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .forge-verify-sources {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .forge-source-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 6px;
      font-size: 0.72rem;
      background: rgba(56, 189, 248, 0.12);
      border: 1px solid rgba(56, 189, 248, 0.28);
      color: #7dd3fc;
      text-decoration: none;
      max-width: 240px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .forge-source-link:hover {
      background: rgba(56, 189, 248, 0.22);
      text-decoration: underline;
    }
    .forge-verify-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      align-items: center;
    }
    .forge-spoiler-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 0.72rem;
      font-weight: 600;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.36);
      color: #fde68a;
    }
    .forge-spoiler-details {
      border-radius: 8px;
      padding: 6px 9px;
      background: rgba(245, 158, 11, 0.07);
      border: 1px solid rgba(245, 158, 11, 0.28);
    }
    .forge-spoiler-details summary {
      cursor: pointer;
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 0.75rem;
      color: #fde68a;
      user-select: none;
    }
    .forge-spoiler-details summary::-webkit-details-marker {
      display: none;
    }

    /* v1.6 Multi-format Novel Dropzone & Import Summary Badge */
    .forge-dropzone {
      position: relative;
      border: 1.5px dashed rgba(148, 163, 184, 0.34);
      border-radius: 11px;
      padding: 10px;
      background: rgba(13, 17, 26, 0.45);
      display: flex;
      flex-direction: column;
      gap: 8px;
      transition: border-color 0.2s, background 0.2s, box-shadow 0.2s;
    }
    .forge-dropzone.is-dragover {
      border-color: #7c5cff;
      background: rgba(124, 92, 255, 0.12);
      box-shadow: 0 0 0 2px rgba(124, 92, 255, 0.28);
    }
    .forge-format-badge {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 5px;
      padding: 5px 9px;
      border-radius: 8px;
      font-size: 0.72rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #cbd5e1;
      background: rgba(148, 163, 184, 0.08);
      border: 1px solid rgba(148, 163, 184, 0.22);
    }
    .forge-import-summary {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      padding: 6px 10px;
      border-radius: 8px;
      font-size: 0.76rem;
      font-weight: 600;
      color: #a7f3d0;
      background: rgba(16, 185, 129, 0.1);
      border: 1px solid rgba(16, 185, 129, 0.35);
    }
    .forge-import-warnings {
      padding: 5px 9px;
      border-radius: 7px;
      font-size: 0.72rem;
      line-height: 1.45;
      color: #fde68a;
      background: rgba(245, 158, 11, 0.1);
      border: 1px solid rgba(245, 158, 11, 0.32);
    }
    .forge-mini-badge.obs-visible {
      border-color: rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.12);
      color: #6ee7b7;
    }
    .forge-mini-badge.obs-hidden {
      border-color: rgba(245, 158, 11, 0.45);
      background: rgba(245, 158, 11, 0.12);
      color: #fcd34d;
    }
    .forge-mini-badge.obs-rumor_only {
      border-color: rgba(148, 163, 184, 0.42);
      background: rgba(148, 163, 184, 0.14);
      color: #cbd5e1;
    }
  `;
  document.head.appendChild(style);
}

function getStageStatusLabel(status) {
  switch (status) {
    case 'running': return '进行中...';
    case 'done': return '已完成';
    case 'error': return '异常';
    default: return '待命';
  }
}

const STAGE_NUMS = ['①', '②', '③', '④'];

function renderPipelineHtml() {
  return `
    <div class="forge-pipeline" id="forge-pipeline-bar">
      ${state.stages.map((st, idx) => `
        <div class="forge-stage-card status-${escapeHtml(st.status)}" data-stage-idx="${idx}">
          <div class="forge-stage-top">
            <span class="forge-stage-title">
              <span>${STAGE_NUMS[idx] || `${idx + 1}.`}</span>
              <span>${escapeHtml(st.name)}</span>
            </span>
            <span class="forge-stage-badge">${getStageStatusLabel(st.status)}</span>
          </div>
          <div class="forge-stage-detail">${escapeHtml(st.detail)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

function updatePipelineDomOnly() {
  if (!_container) return;
  const bar = _container.querySelector('#forge-pipeline-bar');
  if (!bar) return;
  bar.outerHTML = renderPipelineHtml();
}

function triggerDownloadPackage(mod) {
  const normalized = validateAndNormalizeModule(mod);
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
  _bus?.notify?.(`已导出塔模拟模组包「${filename}」！`, 'success');
}

function syncRuleConfigToPlayerTemplate(mod) {
  if (!mod || !mod.ruleConfig || !mod.playerTemplate) return;
  const newAttrs = {};
  for (const attr of mod.ruleConfig.attributes || []) {
    newAttrs[attr.key] = Number(attr.defaultValue) || (mod.playMode === 'tower_sim' ? 6 : 55);
  }
  mod.playerTemplate.attributes = newAttrs;

  const newRes = {};
  for (const res of mod.ruleConfig.resources || []) {
    const max = Math.max(1, Number(res.max) || 10);
    const val = Math.max(0, Math.min(max, Number(res.defaultValue) ?? max));
    newRes[res.key] = {
      key: res.key,
      label: res.label,
      value: val,
      max,
      color: res.color || '#10b981'
    };
  }
  mod.playerTemplate.resources = newRes;
}

function ensureNpcRpProfile(npc) {
  if (!npc.rpProfile || typeof npc.rpProfile !== 'object') {
    npc.rpProfile = {
      coreTraits: [],
      surfaceVsInner: '',
      speechPattern: npc.speechStyle || '',
      sampleQuotes: [],
      behavioralPatterns: [],
      valuesAndTaboos: '',
      relationships: [],
      rpDirectives: ''
    };
  }
  return npc.rpProfile;
}

function formatRelationshipsForTextarea(relationships) {
  if (!relationships) return '';
  if (Array.isArray(relationships)) {
    return relationships
      .map((rel) => {
        if (typeof rel === 'string') return rel.trim();
        if (rel && typeof rel === 'object') {
          const target = String(rel.target || rel.name || rel.character || '').trim();
          const relation = String(rel.relation || rel.type || '').trim();
          const attitude = String(rel.attitude || rel.note || rel.description || '').trim();
          if (!target && !relation && !attitude) return '';
          return `${target || '相关人物'}${relation ? `（${relation}）` : ''}${attitude ? `：${attitude}` : ''}`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (typeof relationships === 'object') {
    return Object.entries(relationships)
      .map(([k, v]) => {
        const desc = typeof v === 'string' ? v : `${v?.relation || ''}${v?.attitude ? `：${v.attitude}` : ''}`;
        return `${k}：${desc}`;
      })
      .join('\n');
  }
  return String(relationships);
}

function parseRelationshipsFromTextarea(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^([^（(：:]+?)(?:[（(]([^）)]+)[）)])?(?:[：:]\s*(.*))?$/);
      if (m && m[1]) {
        return {
          target: m[1].trim(),
          relation: (m[2] || '').trim() || '关联人物',
          attitude: (m[3] || '').trim()
        };
      }
      return line;
    });
}

function getVerificationBadgeMeta(wv) {
  if (!wv || typeof wv !== 'object') {
    return { cls: 'verify-none', label: 'ℹ️ 待联网核验', score: null };
  }
  const status = String(wv.status || '').toLowerCase();
  const rawScore = wv.accuracyScore ?? wv.score ?? wv.confidence;
  const score = rawScore !== null && rawScore !== undefined && Number.isFinite(Number(rawScore))
    ? Math.max(0, Math.min(100, Math.round(Number(rawScore))))
    : null;

  if (status === 'applied') {
    return { cls: 'verify-applied', label: '✔ 已采纳参考', score };
  }
  if (status === 'matched' || status === 'verified' || status === 'high' || status === 'consistent') {
    return { cls: 'verify-matched', label: '✅ 高度吻合', score };
  }
  if (status === 'needs_review' || status === 'partial' || status === 'divergent' || status === 'warning' || status === 'review') {
    return { cls: 'verify-review', label: '⚠️ 建议参考微调', score };
  }
  return { cls: 'verify-none', label: 'ℹ️ 未检出公开词条', score };
}

function renderBehaviorLedgerHtml(ledger) {
  if (!ledger || typeof ledger !== 'object') {
    return `
      <details class="forge-ledger-details">
        <summary>
          <span>📚 原著行为与原话聚合账本</span>
          <span class="forge-mini-badge">暂无分段记录</span>
        </summary>
        <div class="forge-details-body" style="font-size:0.76rem;color:var(--text-muted,#94a3b8);">
          该角色未经过长文分段行为归档（如手动新增角色或极简摘要）。重新铸造原著文本后，系统会自动按段落汇总其所有行动、原话与情绪波动。
        </div>
      </details>
    `;
  }

  const segIndices = Array.isArray(ledger.segmentIndices) ? ledger.segmentIndices : [];
  const actions = Array.isArray(ledger.actions) ? ledger.actions : [];
  const quotes = Array.isArray(ledger.quotes) ? ledger.quotes : [];
  const emotions = Array.isArray(ledger.emotions) ? ledger.emotions : [];
  const appearances = Number.isFinite(Number(ledger.appearances))
    ? Number(ledger.appearances)
    : Math.max(segIndices.length, actions.length > 0 || quotes.length > 0 ? 1 : 0);

  // Detect 0-based vs 1-based segment indexing cleanly so UI always displays #1, #2...
  const getSegNum = (entry) => (entry && typeof entry === 'object' ? (entry.segment ?? entry.segmentIndex) : undefined);
  const allIndices = [
    ...segIndices,
    ...actions.map(getSegNum),
    ...quotes.map(getSegNum)
  ].filter((n) => n !== undefined && n !== null && Number.isFinite(Number(n))).map(Number);
  const isZeroBased = allIndices.includes(0);
  const fmtSeg = (rawIdx) => {
    if (rawIdx === null || rawIdx === undefined || !Number.isFinite(Number(rawIdx))) return '#?';
    const n = Number(rawIdx);
    return `#${isZeroBased ? n + 1 : n}`;
  };

  const segTagsHtml = segIndices.length > 0
    ? segIndices.map((idx) => `<span class="forge-seg-tag">${escapeHtml(fmtSeg(idx))}</span>`).join(' ')
    : '<span style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">全篇综合</span>';

  const actionsHtml = actions.length > 0
    ? actions.map((item) => {
        if (typeof item === 'string') {
          return `<div class="forge-ledger-item"><span class="forge-seg-tag">行为</span><span>${escapeHtml(item)}</span></div>`;
        }
        const seg = item.segmentLabel || fmtSeg(item.segment ?? item.segmentIndex);
        const text = item.action || item.text || item.summary || item.description || '';
        const ctx = item.context ? `（${item.context}）` : '';
        return `<div class="forge-ledger-item"><span class="forge-seg-tag">${escapeHtml(seg)}</span><span>${escapeHtml(text)}${escapeHtml(ctx)}</span></div>`;
      }).join('')
    : '<div style="font-size:0.75rem;color:var(--text-muted,#94a3b8);">暂无逐段行动记录</div>';

  const quotesHtml = quotes.length > 0
    ? quotes.map((item) => {
        if (typeof item === 'string') {
          return `<div class="forge-quote-item">“${escapeHtml(item.replace(/^[“”"'「」]+|[“”"'「」]+$/g, ''))}”</div>`;
        }
        const segRaw = item.segment ?? item.segmentIndex;
        const seg = item.segmentLabel || (segRaw !== undefined ? fmtSeg(segRaw) : '');
        const text = String(item.quote || item.text || '').replace(/^[“”"'「」]+|[“”"'「」]+$/g, '');
        return `<div class="forge-quote-item">${seg ? `<span class="forge-seg-tag" style="margin-right:6px;font-style:normal;">${escapeHtml(seg)}</span>` : ''}“${escapeHtml(text)}”</div>`;
      }).join('')
    : '<div style="font-size:0.75rem;color:var(--text-muted,#94a3b8);">暂无原著直接引语</div>';

  const emotionsText = emotions
    .map((e) => (typeof e === 'string' ? e : (e?.emotion || e?.state || e?.text || '')))
    .filter(Boolean)
    .slice(0, 12);

  return `
    <details class="forge-ledger-details">
      <summary>
        <span>📚 原著行为与原话聚合账本</span>
        <span class="forge-mini-badge ledger">登场 ${appearances} 段 · 行为 ${actions.length} 条 · 原话 ${quotes.length} 句</span>
      </summary>
      <div class="forge-details-body">
        <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:0.75rem;">
          <strong style="color:#f0cfa0;">登场分段：</strong>${segTagsHtml}
        </div>
        <div>
          <div style="font-size:0.74rem;font-weight:700;color:#f0cfa0;margin-bottom:5px;">🧭 按分段归档行为记录 (${actions.length})</div>
          <div class="forge-ledger-list">${actionsHtml}</div>
        </div>
        <div>
          <div style="font-size:0.74rem;font-weight:700;color:#ddd6fe;margin-bottom:5px;">💬 采集到的原著原话 (${quotes.length})</div>
          <div class="forge-ledger-list">${quotesHtml}</div>
        </div>
        ${emotionsText.length > 0 ? `
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:5px;font-size:0.74rem;">
            <strong style="color:#94a3b8;">情绪轨迹：</strong>
            ${emotionsText.map((em) => `<span class="forge-mini-badge">${escapeHtml(em)}</span>`).join('')}
          </div>
        ` : ''}
      </div>
    </details>
  `;
}

function renderRpProfileEditorHtml(npc, idx) {
  const hasRp = Boolean(npc.rpProfile && typeof npc.rpProfile === 'object');
  const rp = hasRp ? npc.rpProfile : {};
  const coreTraitsStr = Array.isArray(rp.coreTraits) ? rp.coreTraits.join('、') : String(rp.coreTraits || '');
  const surfaceVsInnerStr = typeof rp.surfaceVsInner === 'string'
    ? rp.surfaceVsInner
    : rp.surfaceVsInner && typeof rp.surfaceVsInner === 'object'
      ? [rp.surfaceVsInner.surface ? `表：${rp.surfaceVsInner.surface}` : '', rp.surfaceVsInner.inner ? `里：${rp.surfaceVsInner.inner}` : ''].filter(Boolean).join(' ｜ ')
      : '';
  const speechPatternStr = typeof rp.speechPattern === 'string' ? rp.speechPattern : '';
  const sampleQuotesStr = Array.isArray(rp.sampleQuotes) ? rp.sampleQuotes.join('\n') : String(rp.sampleQuotes || '');
  const behavioralPatternsStr = Array.isArray(rp.behavioralPatterns) ? rp.behavioralPatterns.join('\n') : String(rp.behavioralPatterns || '');
  const valuesAndTaboosStr = Array.isArray(rp.valuesAndTaboos) ? rp.valuesAndTaboos.join('\n') : String(rp.valuesAndTaboos || '');
  const relationshipsStr = formatRelationshipsForTextarea(rp.relationships);
  const rpDirectivesStr = Array.isArray(rp.rpDirectives) ? rp.rpDirectives.join('\n') : String(rp.rpDirectives || '');

  return `
    <details class="forge-rp-details" ${hasRp ? 'open' : ''}>
      <summary>
        <span>🎭 深度 RP 人设卡（可自由编辑，将直接驱动角色扮演引擎）</span>
        <span class="forge-mini-badge rp">${hasRp ? '🧬 已提炼终态人设' : '点击展开自定义'}</span>
      </summary>
      <div class="forge-details-body">
        <div class="forge-field">
          <label>核心人格特质（Core Traits，顿号或逗号分隔）</label>
          <input class="forge-input" data-bind-npc-rp="${idx}.coreTraits" value="${escapeHtml(coreTraitsStr)}" placeholder="如：外冷内热、谋定后动、隐忍自责" />
        </div>
        <div class="forge-field">
          <label>表里反差（Surface vs Inner · 外在伪装 vs 内在真实）</label>
          <textarea class="forge-textarea" rows="2" data-bind-npc-rp="${idx}.surfaceVsInner" placeholder="表面冷静疏离、公事公办，实则背负沉重愧疚……">${escapeHtml(surfaceVsInnerStr)}</textarea>
        </div>
        <div class="forge-field">
          <label>语言习惯与句式节奏（Speech Pattern）</label>
          <input class="forge-input" data-bind-npc-rp="${idx}.speechPattern" value="${escapeHtml(speechPatternStr)}" placeholder="如：短句为主、高频反问、遇敏感话题会先停顿冷笑" />
        </div>
        <div class="forge-field">
          <label>原著代表性原话（Sample Quotes · Few-Shot 语气锚点，每行一句）</label>
          <textarea class="forge-textarea" rows="3" data-bind-npc-rp="${idx}.sampleQuotes" placeholder="每行一条该角色最具辨识度的经典台词">${escapeHtml(sampleQuotesStr)}</textarea>
        </div>
        <div class="forge-row-2">
          <div class="forge-field">
            <label>典型行为模式（Behavioral Patterns，每行一条）</label>
            <textarea class="forge-textarea" rows="3" data-bind-npc-rp="${idx}.behavioralPatterns" placeholder="危机时的习惯动作、微表情与决策惯性">${escapeHtml(behavioralPatternsStr)}</textarea>
          </div>
          <div class="forge-field">
            <label>价值观与禁忌底线（Values & Taboos，每行一条）</label>
            <textarea class="forge-textarea" rows="3" data-bind-npc-rp="${idx}.valuesAndTaboos" placeholder="坚守的信条与绝对不能触碰的雷区">${escapeHtml(valuesAndTaboosStr)}</textarea>
          </div>
        </div>
        <div class="forge-row-2">
          <div class="forge-field">
            <label>人物关系与态度（Relationships，每行一条：对象（关系）：态度）</label>
            <textarea class="forge-textarea" rows="2" data-bind-npc-rp="${idx}.relationships" placeholder="如：苏师姐（同门）：表面合作，实则防备">${escapeHtml(relationshipsStr)}</textarea>
          </div>
          <div class="forge-field">
            <label>RP 演绎核心指令（RP Directives，每行一条）</label>
            <textarea class="forge-textarea" rows="2" data-bind-npc-rp="${idx}.rpDirectives" placeholder="给角色扮演引擎的具体演绎准则">${escapeHtml(rpDirectivesStr)}</textarea>
          </div>
        </div>
      </div>
    </details>
  `;
}

function renderWebVerificationPanelHtml(npc, idx) {
  const wv = npc.webVerification && typeof npc.webVerification === 'object' ? npc.webVerification : null;
  const meta = getVerificationBadgeMeta(wv);
  const isVerifying = state.verifyingNpcIds.has(npc.id);
  const sources = Array.isArray(wv?.sources) ? wv.sources : [];
  const differences = Array.isArray(wv?.differences) ? wv.differences.filter(Boolean) : [];
  const spoilerWarnings = Array.isArray(wv?.spoilerWarnings)
    ? wv.spoilerWarnings.map((w) => String(w || '').trim()).filter(Boolean)
    : [];
  const suggestedEditsList = Array.isArray(wv?.suggestedEdits)
    ? wv.suggestedEdits.map((s) => String(s || '').trim()).filter(Boolean)
    : typeof wv?.suggestedEdits === 'string' && wv.suggestedEdits.trim()
      ? wv.suggestedEdits.split('\n').map((s) => s.trim()).filter(Boolean)
      : [];
  const sp = wv?.suggestedPatch && typeof wv.suggestedPatch === 'object' ? wv.suggestedPatch : null;
  const hasActionablePatch = Boolean(
    sp && (
      (Array.isArray(sp.coreTraitsAdd) && sp.coreTraitsAdd.length > 0) ||
      (typeof sp.publicInfoAppend === 'string' && sp.publicInfoAppend.trim().length > 0) ||
      (typeof sp.rpDirectivesAppend === 'string' && sp.rpDirectivesAppend.trim().length > 0) ||
      (sp.rpProfile && typeof sp.rpProfile === 'object' && Object.keys(sp.rpProfile).length > 0) ||
      (typeof sp.publicInfo === 'string' && sp.publicInfo.trim().length > 0)
    )
  );
  const canApplySuggestion = Boolean(
    hasActionablePatch || (wv?.matched && suggestedEditsList.length > 0)
  );
  const onlineSummary = wv?.onlineSummary || wv?.summary || '';

  return `
    <div class="forge-verify-box">
      <div class="forge-verify-head">
        <strong style="font-size:0.79rem;color:#7dd3fc;">🌐 联网角色核验与参考对比</strong>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          <span class="forge-mini-badge ${meta.cls}">${meta.label}</span>
          ${meta.score !== null ? `<span class="forge-mini-badge" style="color:#f8fafc;">吻合度 ${meta.score}%</span>` : ''}
          ${spoilerWarnings.length > 0 ? `<span class="forge-spoiler-pill">🛡️ 已自动隔离 ${spoilerWarnings.length} 条未来时间线剧透</span>` : ''}
        </div>
      </div>

      ${spoilerWarnings.length > 0 ? `
        <details class="forge-spoiler-details">
          <summary>
            <span>🛡️ 已自动隔离 ${spoilerWarnings.length} 条未来时间线剧透（未写入角色人设卡）</span>
            <span style="font-size:0.7rem;opacity:0.8;">点击查看隔离记录 ▾</span>
          </summary>
          <ul class="forge-verify-list" style="margin-top:6px;color:#fde68a;">
            ${spoilerWarnings.map((sw) => `<li>${escapeHtml(sw)}</li>`).join('')}
          </ul>
        </details>
      ` : ''}

      ${onlineSummary ? `
        <div class="forge-verify-summary">
          <strong style="color:#bae6fd;">联网公开资料摘要：</strong>${escapeHtml(onlineSummary)}
        </div>
      ` : `
        <div style="font-size:0.76rem;color:var(--text-muted,#94a3b8);">
          ${wv
            ? '未在公开百科中检索到该角色的独立词条（常见于原创角色或冷门配角），当前完全忠实于你上传的原著文本。'
            : '尚未执行联网人设核验，可点击下方按钮实时检索该角色的公开设定参考。'}
        </div>
      `}

      ${sources.length > 0 ? `
        <div class="forge-verify-sources">
          ${sources.slice(0, 4).map((src) => {
            const title = typeof src === 'string' ? src : (src.title || src.url || '参考来源');
            const url = typeof src === 'string' ? (/^https?:\/\//i.test(src) ? src : '') : (src.url || '');
            if (url && /^https?:\/\//i.test(url)) {
              return `<a class="forge-source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(title)}">🔗 ${escapeHtml(title)}</a>`;
            }
            return `<span class="forge-mini-badge">📄 ${escapeHtml(title)}</span>`;
          }).join('')}
        </div>
      ` : ''}

      ${differences.length > 0 ? `
        <div>
          <div style="font-size:0.73rem;font-weight:700;color:#fcd34d;margin-bottom:3px;">⚖️ 与公开资料的差异点</div>
          <ul class="forge-verify-list">
            ${differences.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}

      ${suggestedEditsList.length > 0 ? `
        <div>
          <div style="font-size:0.73rem;font-weight:700;color:#6ee7b7;margin-bottom:3px;">💡 参考微调建议</div>
          <ul class="forge-verify-list">
            ${suggestedEditsList.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
          </ul>
        </div>
      ` : ''}

      <div class="forge-verify-actions">
        ${canApplySuggestion ? `
          <button
            type="button"
            class="forge-btn forge-btn-sm ${wv?.status === 'applied' ? '' : 'forge-btn-success'}"
            data-action="apply-npc-verify"
            data-idx="${idx}"
            ${isVerifying ? 'disabled' : ''}
          >
            ${wv?.status === 'applied' ? '✔ 已采纳参考（再次应用）' : '✨ 一键采纳参考建议'}
          </button>
        ` : ''}
        <button
          type="button"
          class="forge-btn forge-btn-sm"
          data-action="reverify-npc"
          data-idx="${idx}"
          ${isVerifying ? 'disabled' : ''}
        >
          ${isVerifying ? '⏳ 正在联网核验中...' : '🔍 重新联网核验'}
        </button>
      </div>
    </div>
  `;
}

function applyVerificationPatchToNpc(npc) {
  if (!npc || !npc.webVerification) return false;
  const wv = npc.webVerification;
  const patch = wv.suggestedPatch && typeof wv.suggestedPatch === 'object' ? wv.suggestedPatch : null;
  const rp = ensureNpcRpProfile(npc);

  const mergeUniqueArr = (baseArr, addArr) => {
    const base = Array.isArray(baseArr) ? baseArr : [];
    const incoming = Array.isArray(addArr)
      ? addArr
      : typeof addArr === 'string'
        ? addArr.split(/[\n;；、,，]+/).map((s) => s.trim()).filter(Boolean)
        : [];
    return [...new Set([...base, ...incoming].map((x) => String(x || '').trim()).filter(Boolean))];
  };

  const applyRpFields = (src) => {
    if (!src || typeof src !== 'object') return;
    if (src.coreTraits) rp.coreTraits = mergeUniqueArr(rp.coreTraits, src.coreTraits);
    if (typeof src.surfaceVsInner === 'string' && src.surfaceVsInner.trim()) {
      rp.surfaceVsInner = src.surfaceVsInner.trim();
    }
    if (typeof src.speechPattern === 'string' && src.speechPattern.trim()) {
      rp.speechPattern = src.speechPattern.trim();
      if (!npc.speechStyle) npc.speechStyle = rp.speechPattern;
    }
    if (src.sampleQuotes) rp.sampleQuotes = mergeUniqueArr(rp.sampleQuotes, src.sampleQuotes);
    if (src.behavioralPatterns) rp.behavioralPatterns = mergeUniqueArr(rp.behavioralPatterns, src.behavioralPatterns);
    if (src.valuesAndTaboos) {
      const vtText = Array.isArray(src.valuesAndTaboos) ? src.valuesAndTaboos.join('\n') : String(src.valuesAndTaboos);
      rp.valuesAndTaboos = appendUniqueLine(rp.valuesAndTaboos, vtText);
    }
    if (src.rpDirectives) {
      const rdText = Array.isArray(src.rpDirectives) ? src.rpDirectives.join('\n') : String(src.rpDirectives);
      rp.rpDirectives = appendUniqueLine(rp.rpDirectives, rdText);
    }
    if (Array.isArray(src.relationships) && src.relationships.length > 0) {
      rp.relationships = [...(Array.isArray(rp.relationships) ? rp.relationships : []), ...src.relationships];
    }
  };

  const appendUniqueLine = (existingVal, lineToAdd) => {
    const addition = String(lineToAdd || '').trim();
    if (!addition) return existingVal;
    if (Array.isArray(existingVal)) {
      return existingVal.includes(addition) ? existingVal : [...existingVal, addition];
    }
    const base = String(existingVal || '').trim();
    if (!base) return addition;
    if (base.includes(addition)) return base;
    return `${base}\n${addition}`;
  };

  if (patch) {
    // 1. Exact characterExtractor.js suggestedPatch schema:
    //    { coreTraitsAdd: string[], publicInfoAppend: string, rpDirectivesAppend: string }
    if (Array.isArray(patch.coreTraitsAdd) && patch.coreTraitsAdd.length > 0) {
      rp.coreTraits = mergeUniqueArr(rp.coreTraits, patch.coreTraitsAdd);
    }
    if (typeof patch.publicInfoAppend === 'string' && patch.publicInfoAppend.trim()) {
      const addInfo = patch.publicInfoAppend.trim();
      const baseInfo = String(npc.publicInfo || '').trim();
      if (!baseInfo.includes(addInfo)) {
        npc.publicInfo = baseInfo ? `${baseInfo}\n${addInfo}` : addInfo;
      }
    }
    if (typeof patch.rpDirectivesAppend === 'string' && patch.rpDirectivesAppend.trim()) {
      rp.rpDirectives = appendUniqueLine(rp.rpDirectives, patch.rpDirectivesAppend);
    }

    // 2. Also support direct/nested patch fields for extensibility
    if (typeof patch.publicInfo === 'string' && patch.publicInfo.trim()) npc.publicInfo = patch.publicInfo.trim();
    if (typeof patch.role === 'string' && patch.role.trim()) npc.role = patch.role.trim();
    if (typeof patch.appearance === 'string' && patch.appearance.trim()) npc.appearance = patch.appearance.trim();
    if (typeof patch.personality === 'string' && patch.personality.trim()) npc.personality = patch.personality.trim();
    if (typeof patch.speechStyle === 'string' && patch.speechStyle.trim()) npc.speechStyle = patch.speechStyle.trim();
    if (Array.isArray(patch.knownFacts) && patch.knownFacts.length > 0) {
      npc.knownFacts = mergeUniqueArr(npc.knownFacts, patch.knownFacts);
    }
    if (patch.rpProfile && typeof patch.rpProfile === 'object') {
      applyRpFields(patch.rpProfile);
    }
    applyRpFields(patch);
  } else {
    const editsText = Array.isArray(wv.suggestedEdits)
      ? wv.suggestedEdits.filter(Boolean).join('\n')
      : String(wv.suggestedEdits || '').trim();
    if (editsText) {
      rp.rpDirectives = appendUniqueLine(rp.rpDirectives, `【联网核验参考】${editsText}`);
    }
  }

  wv.status = 'applied';
  wv.appliedAt = new Date().toISOString();
  return true;
}

function formatCharCountCompact(count) {
  const n = Math.max(0, Number(count) || 0);
  if (n >= 10000) {
    return `${(n / 10000).toFixed(1)}万字`;
  }
  return `${n}字`;
}

function stripNovelExtension(filename = '') {
  return String(filename || '').replace(/\.(txt|md|markdown|epub|docx|html|htm|rtf|json|zip)$/i, '');
}

function getObservabilityBadgeMeta(obs) {
  switch (obs) {
    case 'hidden':
      return { cls: 'obs-hidden', label: '🕵️ 潜伏暗处' };
    case 'rumor_only':
      return { cls: 'obs-rumor_only', label: '💬 仅传闻提及' };
    default:
      return { cls: 'obs-visible', label: '👁️ 直接可见' };
  }
}

function renderImportSummaryHtml() {
  const meta = state.importedMeta;
  if (!meta) return '';
  const summaryText = `已导入 ${meta.format} · ${meta.encoding} · ${formatCharCountCompact(meta.charCount)} · ${meta.chapterCount}章`;
  const warningsHtml = Array.isArray(meta.warnings) && meta.warnings.length > 0
    ? `<div class="forge-import-warnings">⚠️ ${meta.warnings.map((w) => escapeHtml(w)).join('<br/>⚠️ ')}</div>`
    : '';
  return `
    <div class="forge-import-summary">
      <span>✅ ${escapeHtml(summaryText)}</span>
      <span style="font-size:0.72rem;font-weight:500;opacity:0.86;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(meta.filename)}">${escapeHtml(meta.filename)}</span>
    </div>
    ${warningsHtml}
  `;
}

function renderPreviewContentHtml() {
  const mod = state.draftModule;
  if (!mod) {
    return `
      <div class="forge-empty">
        <div class="forge-empty-icon">🗼</div>
        <div style="font-size:1rem;font-weight:700;color:var(--text-primary,#e8ecf4);margin-bottom:6px;">
          塔模拟 · 模组锻造炉已就绪
        </div>
        <div style="font-size:0.84rem;max-width:440px;margin:0 auto;line-height:1.65;">
          投喂任意题材的小说原著、剧情大纲或设定片段，<strong>塔模拟通用规则</strong>会自动随世界观改写六维属性与动态资源条（如修真灵力/心魔、赛博神经负荷/信用、诡秘理智/精力），并可选联网考据补全模糊设定。<br/>
          未配置 API Key 时也会启用<strong>本地离线演示引擎</strong>，一键体验并导出 <code>.towersim</code> 模组包！
        </div>
      </div>
    `;
  }

  const rc = mod.ruleConfig || {};
  const pt = mod.playerTemplate || {};
  const webList = Array.isArray(mod.webKnowledge) ? mod.webKnowledge : [];
  const isTowerSim = mod.playMode !== 'classic_trpg';

  const bannerHtml = state.usedMock
    ? `<div class="forge-banner is-mock">
         🎭 <strong>离线演示模式铸造</strong>：已按「${escapeHtml(rc.ruleName || '塔模拟通用规则')}」本地提炼角色、场景、部位血量与线索${webList.length ? `（并融合 ${webList.length} 条联网考据）` : ''}。
         ${state.fallbackReason ? `<br/><span>回退原因：${escapeHtml(state.fallbackReason)}</span>` : ''}
       </div>`
    : `<div class="forge-banner">
         ✨ <strong>塔模拟 AI 工坊铸造成功</strong>：已适配「${escapeHtml(rc.ruleName || '塔模拟通用规则')}」并完成信息隔离编排与结构校验${webList.length ? `（融合 ${webList.length} 条联网考据）` : ''}。
       </div>`;

  const tabsHtml = `
    <div class="forge-preview-tabs">
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'overview' ? 'active' : ''}" data-preview-tab="overview">📋 概览与世界观</button>
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'rules' ? 'active' : ''}" data-preview-tab="rules">⚙️ 通用规则与部位血量${webList.length ? ` · 🌐${webList.length}` : ''}</button>
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'chapters' ? 'active' : ''}" data-preview-tab="chapters">🗺️ 章节 (${mod.chapters.length})</button>
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'npcs' ? 'active' : ''}" data-preview-tab="npcs">🎭 NPC 档案与 RP 人设 (${mod.npcs.length})</button>
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'clues' ? 'active' : ''}" data-preview-tab="clues">🔍 线索 (${mod.clues.length})</button>
      <button type="button" class="forge-tab-btn ${state.activePreviewTab === 'json' ? 'active' : ''}" data-preview-tab="json">{ } JSON</button>
    </div>
  `;

  let bodyHtml = '';

  if (state.activePreviewTab === 'overview') {
    const resPills = Object.values(pt.resources || {})
      .map((r) => `<span class="forge-pill-tag" style="border-color:${escapeHtml(r.color || '#10b981')};color:${escapeHtml(r.color || '#10b981')};background:rgba(255,255,255,0.03);">${escapeHtml(r.label)} ${r.value}/${r.max}</span>`)
      .join(' ');
    const bpSummary = BODY_PART_ORDER
      .map((k) => pt.bodyParts?.[k])
      .filter(Boolean)
      .map((p) => `${p.label} ${p.maxHp}`)
      .join(' · ');

    bodyHtml = `
      <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;">
        <span class="forge-pill-tag">${isTowerSim ? '🗼 类跑团·塔模拟' : '🎲 经典纯跑团'}</span>
        <span class="forge-pill-tag">${escapeHtml(rc.ruleName || mod.ruleSystem)}</span>
        <span class="forge-pill-tag">${mod.openingSource === 'adapted_from_text' ? '📜 原文开场精修' : '✨ 智能构思开场'}</span>
        ${resPills}
      </div>
      <div class="forge-row-2">
        <div class="forge-field">
          <label>模组标题</label>
          <input class="forge-input" data-bind-root="title" value="${escapeHtml(mod.title)}" />
        </div>
        <div class="forge-field">
          <label>题材风格</label>
          <input class="forge-input" data-bind-root="genre" value="${escapeHtml(mod.genre)}" />
        </div>
      </div>
      <div class="forge-field">
        <label>⏳ 剧情时间线锚点（防联网剧透）</label>
        <input class="forge-input" data-bind-root="timelineAnchor" value="${escapeHtml(mod.timelineAnchor || '')}" placeholder="故事开篇 / 大典前夕（此后的结局剧透将被自动隔离）" />
      </div>
      <div class="forge-field">
        <label>剧本简介（Summary）</label>
        <textarea class="forge-textarea" rows="3" data-bind-root="summary">${escapeHtml(mod.summary)}</textarea>
      </div>
      <div class="forge-field">
        <label>世界观背景（World Setting）</label>
        <textarea class="forge-textarea" rows="3" data-bind-root="worldSetting">${escapeHtml(mod.worldSetting)}</textarea>
      </div>
      <div class="forge-field">
        <label>开场旁白（Opening Narration）</label>
        <textarea class="forge-textarea" rows="3" data-bind-root="openingNarration">${escapeHtml(mod.openingNarration)}</textarea>
      </div>
      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>🧑 预设探索者模板</strong>
          <span style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">🦴 六部位血量：${escapeHtml(bpSummary)}</span>
        </div>
        <div class="forge-row-2">
          <div class="forge-field">
            <label>默认姓名</label>
            <input class="forge-input" data-bind-player="name" value="${escapeHtml(pt.name)}" />
          </div>
          <div class="forge-field">
            <label>默认身份 / 职业</label>
            <input class="forge-input" data-bind-player="occupation" value="${escapeHtml(pt.occupation)}" />
          </div>
        </div>
        <div class="forge-field">
          <label>初始特性标签（Traits，逗号或顿号分隔）</label>
          <input class="forge-input" data-bind-player-traits="1" value="${escapeHtml((pt.traits || []).join('、'))}" />
        </div>
        <div style="font-size:0.78rem;color:var(--text-muted,#94a3b8);line-height:1.55;">
          <strong>当前属性：</strong>${(rc.attributes || []).map((a) => `${escapeHtml(a.label)} ${pt.attributes?.[a.key] ?? a.defaultValue}`).join(' / ')}
          <br/>
          <strong>初始随身物品：</strong>${(pt.inventory || []).map((x) => escapeHtml(x)).join('、')}
        </div>
      </div>
    `;
  } else if (state.activePreviewTab === 'rules') {
    const attrs = Array.isArray(rc.attributes) ? rc.attributes : [];
    const resources = Array.isArray(rc.resources) ? rc.resources : [];
    const bodyParts = pt.bodyParts || {};
    const baseDiff = isTowerSim ? computeUniversalBaseDiff(rc) : null;

    bodyHtml = `
      ${isTowerSim && baseDiff ? `
        <div class="forge-diff-card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong style="color:#f0cfa0;font-size:0.88rem;">🗼 通用基座 → 原著适配变更（${baseDiff.changedCount > 0 ? `已针对原著微调 ${baseDiff.changedCount} 项槽位` : '当前保持单一通用基座标准形态'}）</strong>
            <button type="button" class="forge-btn forge-btn-sm" data-action="reset-universal-base" title="一键还原为塔模拟·单一通用基座">♻️ 重置为通用基座</button>
          </div>
          <div style="font-size:0.76rem;color:#cbd5e1;line-height:1.5;">
            所有导入原著均从同一套<strong>「塔模拟·单一通用基座」</strong>出发（六维槽位 + 双资源槽 + 六部位血量 + 2d6 代价成功），以下为本次原著适配后的映射对照：
          </div>
          <div class="forge-diff-grid">
            ${baseDiff.attrDiffs.map((d) => `
              <span class="forge-diff-chip ${d.changed ? 'changed' : ''}">
                <span>${escapeHtml(d.baseLabel)}</span>
                <span style="opacity:0.65;">→</span>
                <strong>${escapeHtml(d.adaptedLabel)}</strong>
                <span style="opacity:0.75;">(${escapeHtml(d.adaptedValue)})</span>
              </span>
            `).join('')}
            ${baseDiff.resDiffs.map((r) => `
              <span class="forge-diff-chip ${r.changed ? 'changed' : ''}" style="border-color:${escapeHtml(r.color || '#38bdf8')}66;">
                <span>⚡ ${escapeHtml(r.baseLabel)}</span>
                <span style="opacity:0.65;">→</span>
                <strong style="color:${escapeHtml(r.color || '#38bdf8')};">${escapeHtml(r.adaptedLabel)}</strong>
                <span style="opacity:0.75;">(${escapeHtml(r.adaptedRange)})</span>
              </span>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>⚙️ ${isTowerSim ? '塔模拟·单一通用基座微调（RuleConfig）' : '经典纯跑团规则配置（RuleConfig）'}</strong>
          <span class="forge-pill-tag">${isTowerSim ? '🗼 单一通用基座' : '🎲 经典纯跑团'}</span>
        </div>
        <div class="forge-row-2">
          <div class="forge-field">
            <label>规则名称（可自定义命名）</label>
            <input class="forge-input" data-bind-rule="ruleName" value="${escapeHtml(rc.ruleName || '')}" />
          </div>
          <div class="forge-field">
            <label>核心判定方式（Resolution Style）</label>
            <select class="forge-select" data-bind-rule="resolutionStyle">
              <option value="2d6_tiered" ${rc.resolutionStyle === '2d6_tiered' ? 'selected' : ''}>2d6_tiered（2d6+修正 分级判定·含代价成功）</option>
              <option value="d100_skill" ${rc.resolutionStyle === 'd100_skill' ? 'selected' : ''}>d100_skill（经典 1d100 技能百分检定）</option>
              <option value="narrative_tags" ${rc.resolutionStyle === 'narrative_tags' ? 'selected' : ''}>narrative_tags（特性标签优劣势 + 2d6）</option>
            </select>
          </div>
        </div>
        <div class="forge-field">
          <label>原著概念 → 规则转译说明（Adaptation Notes）</label>
          <textarea class="forge-textarea" rows="2" data-bind-rule="adaptationNotes">${escapeHtml(rc.adaptationNotes || '')}</textarea>
        </div>
      </div>

      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>📊 核心属性定义（${isTowerSim ? '塔模拟 1~10 档' : '经典 10~90 档'}）</strong>
          <button type="button" class="forge-btn forge-btn-sm" data-action="add-rule-attr">➕ 新增属性</button>
        </div>
        <div style="font-size:0.74rem;color:var(--text-muted,#94a3b8);display:grid;grid-template-columns:110px 1fr 78px 34px;gap:7px;">
          <span>属性名称</span><span>机制说明</span><span>初始值</span><span></span>
        </div>
        ${attrs.map((attr, idx) => `
          <div class="forge-rule-row">
            <input class="forge-input" data-bind-rule-attr="${idx}.label" value="${escapeHtml(attr.label)}" placeholder="属性名" />
            <input class="forge-input" data-bind-rule-attr="${idx}.desc" value="${escapeHtml(attr.desc)}" placeholder="检定用途说明" />
            <input type="number" min="${isTowerSim ? 1 : 10}" max="${isTowerSim ? 10 : 95}" class="forge-input" data-bind-rule-attr="${idx}.defaultValue" value="${escapeHtml(attr.defaultValue)}" />
            <button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="del-rule-attr" data-idx="${idx}" title="删除属性" ${attrs.length <= 2 ? 'disabled' : ''}>✕</button>
          </div>
        `).join('')}
      </div>

      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>⚡ 自定义世界观资源条（如灵力/心魔、神经负荷/信用、精力/理智）</strong>
          <button type="button" class="forge-btn forge-btn-sm forge-btn-primary" data-action="add-rule-res">➕ 添加自定义世界观条条</button>
        </div>
        ${resources.length === 0 ? `
          <div style="font-size:0.78rem;color:var(--text-muted,#94a3b8);padding:6px 0;">
            当前暂无自定义资源条，点击右上角「➕ 添加自定义世界观条条」即可自由创建。
          </div>
        ` : `
          <div style="font-size:0.74rem;color:var(--text-muted,#94a3b8);display:grid;grid-template-columns:110px 76px 76px 52px 34px;gap:7px;">
            <span>条条名称</span><span>初始值</span><span>上限</span><span>色标</span><span></span>
          </div>
          ${resources.map((res, idx) => `
            <div class="forge-res-row">
              <input class="forge-input" data-bind-rule-res="${idx}.label" value="${escapeHtml(res.label)}" placeholder="资源名" />
              <input type="number" min="0" max="999" class="forge-input" data-bind-rule-res="${idx}.defaultValue" value="${escapeHtml(res.defaultValue)}" />
              <input type="number" min="1" max="999" class="forge-input" data-bind-rule-res="${idx}.max" value="${escapeHtml(res.max)}" />
              <input type="color" class="forge-input" style="padding:2px 4px;height:36px;" data-bind-rule-res="${idx}.color" value="${escapeHtml(res.color || '#10b981')}" />
              <button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="del-rule-res" data-idx="${idx}" title="删除该资源条">🗑️</button>
            </div>
          `).join('')}
        `}
      </div>

      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>🦴 六部位解剖血量上限（受伤自动触发部位减益）</strong>
          <span style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">轻伤 / 重伤 / 濒毁自动联动检定减值</span>
        </div>
        <div class="forge-bodyparts-grid">
          ${BODY_PART_ORDER.map((partKey) => {
            const part = bodyParts[partKey] || { label: partKey, maxHp: 10 };
            return `
              <div class="forge-field">
                <label>${escapeHtml(part.label)} 最大血量</label>
                <input type="number" min="4" max="200" class="forge-input" data-bind-bodypart="${partKey}" value="${escapeHtml(part.maxHp)}" />
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="forge-item-card">
        <div class="forge-item-head">
          <strong>🌐 联网考据与规则转译记录 (${webList.length})</strong>
          <span style="font-size:0.74rem;color:var(--text-muted,#94a3b8);">铸造期实时检索并转译的设定条目</span>
        </div>
        ${webList.length === 0 ? `
          <div style="font-size:0.8rem;color:var(--text-muted,#94a3b8);padding:6px 0;">
            本次铸造未产生外部联网考据记录（未开启联网考据、当前离线或未命中词条）。
          </div>
        ` : webList.map((wk) => `
          <div class="forge-web-card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
              <strong style="color:#7dd3fc;">🔎 词条：${escapeHtml(wk.query)}</strong>
              <span style="font-size:0.72rem;color:var(--text-muted,#94a3b8);">${escapeHtml((wk.fetchedAt || '').slice(0, 19).replace('T', ' '))}</span>
            </div>
            <div style="color:#e2e8f0;"><strong>考据摘要：</strong>${escapeHtml(wk.summary)}</div>
            <div style="color:#a7f3d0;"><strong>⚙️ 规则转译：</strong>${escapeHtml(wk.ruleMapping)}</div>
            ${wk.sources?.length ? `<div style="font-size:0.73rem;color:#94a3b8;word-break:break-all;">来源：${wk.sources.map((s) => escapeHtml(s)).join(' · ')}</div>` : ''}
          </div>
        `).join('')}
      </div>
    `;
  } else if (state.activePreviewTab === 'chapters') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:0.8rem;color:var(--text-muted,#94a3b8);">可自由调整各章场景、触发条件与隐藏真相笔记</span>
        <button type="button" class="forge-btn forge-btn-sm" data-action="add-chapter">➕ 新增章节</button>
      </div>
      ${mod.chapters.map((ch, idx) => `
        <div class="forge-item-card">
          <div class="forge-item-head">
            <strong>第 ${idx + 1} 幕 · ${escapeHtml(ch.id)}</strong>
            ${mod.chapters.length > 1 ? `<button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="del-chapter" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>章节标题</label>
              <input class="forge-input" data-bind-chapter="${idx}.title" value="${escapeHtml(ch.title)}" />
            </div>
            <div class="forge-field">
              <label>所在场景地点</label>
              <input class="forge-input" data-bind-chapter="${idx}.location" value="${escapeHtml(ch.location)}" />
            </div>
          </div>
          <div class="forge-field">
            <label>当前推进目标</label>
            <input class="forge-input" data-bind-chapter="${idx}.objective" value="${escapeHtml(ch.objective)}" />
          </div>
          <div class="forge-field">
            <label>推进至下一幕触发条件</label>
            <input class="forge-input" data-bind-chapter="${idx}.triggerToNext" value="${escapeHtml(ch.triggerToNext)}" />
          </div>
          <div class="forge-secret-box">
            <label>🔒 塔灵/守密人隐藏笔记（GM Notes · 绝不直接泄露给 NPC）</label>
            <textarea class="forge-textarea" rows="2" data-bind-chapter="${idx}.gmNotes">${escapeHtml(ch.gmNotes)}</textarea>
          </div>
          ${idx === mod.chapters.length - 1 ? `
            <div class="forge-field">
              <label>🏁 终局分支（每行一个结局）</label>
              <textarea class="forge-textarea" rows="3" data-bind-chapter="${idx}.possibleEndings">${escapeHtml((ch.possibleEndings || []).join('\n'))}</textarea>
            </div>
          ` : ''}
        </div>
      `).join('')}
    `;
  } else if (state.activePreviewTab === 'npcs') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-size:0.8rem;color:var(--text-muted,#94a3b8);">🧬 分段行为账本 → 终态深度 RP 人设卡 + 严格信息隔离（均可自由编辑并随 .towersim 导出）</span>
        <button type="button" class="forge-btn forge-btn-sm" data-action="add-npc">➕ 新增 NPC</button>
      </div>
      ${mod.npcs.map((npc, idx) => {
        const ledger = npc.behaviorLedger;
        const wvMeta = npc.webVerification ? getVerificationBadgeMeta(npc.webVerification) : null;
        const obsMeta = getObservabilityBadgeMeta(npc.observability);
        const spoilerCount = Array.isArray(npc.webVerification?.spoilerWarnings) ? npc.webVerification.spoilerWarnings.filter(Boolean).length : 0;
        const appearances = ledger
          ? (Number.isFinite(Number(ledger.appearances)) ? Number(ledger.appearances) : (ledger.segmentIndices?.length || 0))
          : 0;
        return `
        <div class="forge-item-card">
          <div class="forge-item-head" style="flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong>🎭 ${escapeHtml(npc.name)} <span style="font-weight:400;color:var(--text-muted,#94a3b8);">(${escapeHtml(npc.role)})</span></strong>
              <div class="forge-npc-badges">
                <span class="forge-mini-badge ${obsMeta.cls}">${obsMeta.label}</span>
                ${npc.firstAppearance ? `<span class="forge-mini-badge">⏳ ${escapeHtml(npc.firstAppearance)}</span>` : ''}
                ${npc.rpProfile ? '<span class="forge-mini-badge rp">🧬 深度 RP 人设</span>' : ''}
                ${ledger ? `<span class="forge-mini-badge ledger">📚 跨 ${appearances} 段归档</span>` : ''}
                ${wvMeta ? `<span class="forge-mini-badge ${wvMeta.cls}">${wvMeta.label}${wvMeta.score !== null ? ` ${wvMeta.score}%` : ''}</span>` : ''}
                ${spoilerCount > 0 ? `<span class="forge-spoiler-pill">🛡️ 已自动隔离 ${spoilerCount} 条未来时间线剧透</span>` : ''}
              </div>
            </div>
            ${mod.npcs.length > 1 ? `<button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="del-npc" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>姓名</label>
              <input class="forge-input" data-bind-npc="${idx}.name" value="${escapeHtml(npc.name)}" />
            </div>
            <div class="forge-field">
              <label>身份定位</label>
              <input class="forge-input" data-bind-npc="${idx}.role" value="${escapeHtml(npc.role)}" />
            </div>
          </div>
          <div class="forge-row-3">
            <div class="forge-field">
              <label>首次登场时间段</label>
              <input class="forge-input" data-bind-npc="${idx}.firstAppearance" value="${escapeHtml(npc.firstAppearance || '')}" placeholder="如：第1章·遗忘前厅" />
            </div>
            <div class="forge-field">
              <label>首次登场章节索引（0起算）</label>
              <input type="number" min="0" max="${Math.max(0, (mod.chapters?.length || 1) - 1)}" class="forge-input" data-bind-npc="${idx}.appearanceChapterIndex" value="${escapeHtml(npc.appearanceChapterIndex ?? 0)}" />
            </div>
            <div class="forge-field">
              <label>开局/常驻可观测性</label>
              <select class="forge-select" data-bind-npc="${idx}.observability">
                <option value="visible" ${(npc.observability || 'visible') === 'visible' ? 'selected' : ''}>visible（直接可见）</option>
                <option value="hidden" ${npc.observability === 'hidden' ? 'selected' : ''}>hidden（潜伏暗处）</option>
                <option value="rumor_only" ${npc.observability === 'rumor_only' ? 'selected' : ''}>rumor_only（仅传闻提及）</option>
              </select>
            </div>
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>初始位置</label>
              <input class="forge-input" data-bind-npc="${idx}.initialLocation" value="${escapeHtml(npc.initialLocation)}" />
            </div>
            <div class="forge-field">
              <label>初始好感度 (-100 ~ 100)</label>
              <input type="number" min="-100" max="100" class="forge-input" data-bind-npc="${idx}.affection" value="${escapeHtml(npc.affection)}" />
            </div>
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>外貌特征</label>
              <input class="forge-input" data-bind-npc="${idx}.appearance" value="${escapeHtml(npc.appearance || '')}" />
            </div>
            <div class="forge-field">
              <label>性格与说话风格</label>
              <input class="forge-input" data-bind-npc="${idx}.speechStyle" value="${escapeHtml(npc.speechStyle || '')}" />
            </div>
          </div>
          <div class="forge-field">
            <label>🌐 公开信息（Public Info）</label>
            <textarea class="forge-textarea" rows="2" data-bind-npc="${idx}.publicInfo">${escapeHtml(npc.publicInfo)}</textarea>
          </div>
          <div class="forge-secret-box">
            <label>🔒 隐藏秘密（Secret · 仅该 NPC 与塔灵/守密人知晓）</label>
            <textarea class="forge-textarea" rows="2" data-bind-npc="${idx}.secret">${escapeHtml(npc.secret)}</textarea>
          </div>
          <div class="forge-isolation-box">
            <label>🛡️ 信息隔离认知边界（Known Facts · 每行一条）</label>
            <textarea class="forge-textarea" rows="3" data-bind-npc="${idx}.knownFacts">${escapeHtml((npc.knownFacts || []).join('\n'))}</textarea>
          </div>
          ${renderBehaviorLedgerHtml(ledger)}
          ${renderRpProfileEditorHtml(npc, idx)}
          ${renderWebVerificationPanelHtml(npc, idx)}
        </div>
      `;
      }).join('')}
    `;
  } else if (state.activePreviewTab === 'clues') {
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:0.8rem;color:var(--text-muted,#94a3b8);">设置线索分布地点、对应属性/技能与检定难度</span>
        <button type="button" class="forge-btn forge-btn-sm" data-action="add-clue">➕ 新增线索</button>
      </div>
      ${mod.clues.map((clue, idx) => `
        <div class="forge-item-card">
          <div class="forge-item-head">
            <strong>🔍 ${escapeHtml(clue.title)}</strong>
            ${mod.clues.length > 1 ? `<button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="del-clue" data-idx="${idx}">删除</button>` : ''}
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>线索名称</label>
              <input class="forge-input" data-bind-clue="${idx}.title" value="${escapeHtml(clue.title)}" />
            </div>
            <div class="forge-field">
              <label>所在地点</label>
              <input class="forge-input" data-bind-clue="${idx}.location" value="${escapeHtml(clue.location)}" />
            </div>
          </div>
          <div class="forge-row-2">
            <div class="forge-field">
              <label>检定属性/技能（填“无”免检定）</label>
              <input class="forge-input" data-bind-clue="${idx}.requiredSkill" value="${escapeHtml(clue.requiredSkill)}" />
            </div>
            <div class="forge-field">
              <label>检定难度</label>
              <select class="forge-select" data-bind-clue="${idx}.difficulty">
                <option value="auto" ${clue.difficulty === 'auto' ? 'selected' : ''}>auto（自动发现）</option>
                <option value="regular" ${clue.difficulty === 'regular' ? 'selected' : ''}>regular（常规检定）</option>
                <option value="hard" ${clue.difficulty === 'hard' ? 'selected' : ''}>hard（困难检定）</option>
                <option value="extreme" ${clue.difficulty === 'extreme' ? 'selected' : ''}>extreme（极难检定）</option>
              </select>
            </div>
          </div>
          <div class="forge-field">
            <label>线索表面描述</label>
            <textarea class="forge-textarea" rows="2" data-bind-clue="${idx}.description">${escapeHtml(clue.description)}</textarea>
          </div>
          <div class="forge-secret-box">
            <label>🔒 隐藏真相（GM Truth）</label>
            <textarea class="forge-textarea" rows="2" data-bind-clue="${idx}.gmTruth">${escapeHtml(clue.gmTruth)}</textarea>
          </div>
        </div>
      `).join('')}
    `;
  } else if (state.activePreviewTab === 'json') {
    const jsonVal = state.rawJsonText || JSON.stringify(mod, null, 2);
    bodyHtml = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-size:0.8rem;color:var(--text-muted,#94a3b8);">可直接微调标准 TowerSim v2.0 TrpgModule JSON 后应用校验</span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="forge-btn forge-btn-sm" data-action="copy-json">📋 复制 JSON</button>
          <button type="button" class="forge-btn forge-btn-sm forge-btn-primary" data-action="apply-json">✅ 应用并校验 JSON</button>
        </div>
      </div>
      <textarea class="forge-textarea" id="forge-raw-json-editor" rows="20" style="font-family:ui-monospace,Consolas,monospace;font-size:0.8rem;">${escapeHtml(jsonVal)}</textarea>
    `;
  }

  return `
    ${bannerHtml}
    ${tabsHtml}
    <div class="forge-preview-body">
      ${bodyHtml}
    </div>
    <div class="forge-action-footer">
      <button type="button" class="forge-btn forge-btn-gold" data-action="export-towersim">📦 导出 .towersim 模组包</button>
      <button type="button" class="forge-btn" data-action="save-module">💾 保存到模组库</button>
      <button type="button" class="forge-btn forge-btn-success" data-action="save-and-play">🗼 保存并立即模拟</button>
    </div>
  `;
}

function getBindingStatusInfo() {
  const bindings = getBindings ? getBindings() : {};
  const profiles = getProfiles ? getProfiles() : [];
  const profile = bindings?.forge
    ? profiles.find((p) => p.id === bindings.forge && p.apiKey?.trim() && p.baseUrl?.trim())
    : null;
  return {
    hasForgeBinding: Boolean(profile),
    label: profile
      ? `🤖 工坊引擎：${profile.name} (${profile.model || 'LLM'})`
      : '🎭 离线演示模式（未绑定工坊 API）'
  };
}

function getTextStats(text) {
  const len = (text || '').trim().length;
  const estChunks = len > 0
    ? (typeof splitNovelIntoSegments === 'function'
        ? splitNovelIntoSegments(text, 2200, 16).length
        : chunkText(text, 2200, 16).length)
    : 0;
  return { len, estChunks };
}

export function renderForgeView() {
  if (!_container) return;
  injectForgeStyles();

  const { hasForgeBinding, label } = getBindingStatusInfo();
  const { len, estChunks } = getTextStats(state.rawText);

  _container.innerHTML = `
    <div class="forge-wrap">
      <div class="forge-header">
        <div>
          <h2>🗼 塔模拟 · 原著转模组工坊</h2>
          <p class="forge-header-sub">投喂任意题材小说或剧情大纲：执行 <strong>🧬 分段人物行为归档 → 终态 RP 人设提炼 + 联网人设核验</strong>，并自动改编单一通用基座（六维属性 / 动态资源 / 六部位伤势），一键导出 <code>.towersim</code></p>
        </div>
        <div class="forge-engine-pill ${hasForgeBinding ? '' : 'is-mock'}">
          <span>${escapeHtml(label)}</span>
          <button type="button" data-action="goto-settings">配置引擎</button>
        </div>
      </div>

      ${renderPipelineHtml()}

      <div class="forge-grid">
        <!-- Left Column: Source Input & Controls -->
        <div class="forge-panel">
          <div class="forge-base-banner">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
              <strong style="color:#f0cfa0;font-size:0.9rem;">🗼 塔模拟·单一通用基座（默认主引擎）</strong>
              <span class="forge-pill-tag">${state.playMode === 'tower_sim' ? '✅ 当前启用' : '已切至经典纯跑团'}</span>
            </div>
            <div style="font-size:0.77rem;color:#cbd5e1;line-height:1.5;">
              无论投喂任何题材小说/大纲，都从<strong>同一套统一通用基座</strong>出发（6大通用维度 + 6大解剖部位血量 + 双动态资源槽 + 2d6 代价成功），由 AI 根据原著与联网考据自动微调槽位名称与数值，而非切换多套割裂规则书。
            </div>
          </div>

          <div class="forge-classic-toggle-row">
            <label style="display:flex;align-items:center;gap:7px;cursor:pointer;color:#cbd5e1;font-weight:600;">
              <input type="checkbox" id="forge-classic-toggle" ${state.playMode === 'classic_trpg' ? 'checked' : ''} style="accent-color:#7c5cff;width:15px;height:15px;" />
              <span>🎲 可选切换：经典纯跑团模式（COC7 / DND5e 等）</span>
            </label>
            ${state.playMode === 'classic_trpg' ? `
              <select class="forge-select" id="forge-rule-select" style="width:auto;min-width:150px;padding:4px 8px;font-size:0.79rem;">
                <option value="COC7" ${state.classicRuleSystem === 'COC7' ? 'selected' : ''}>COC 7版（克苏鲁）</option>
                <option value="DND5E" ${state.classicRuleSystem === 'DND5E' ? 'selected' : ''}>DND 5e（奇幻）</option>
                <option value="FREE" ${state.classicRuleSystem === 'FREE' ? 'selected' : ''}>现代悬疑自由</option>
                <option value="INFINITE" ${state.classicRuleSystem === 'INFINITE' ? 'selected' : ''}>无限流副本</option>
              </select>
            ` : `<span style="font-size:0.73rem;opacity:0.8;">保持关闭即使用单一通用基座</span>`}
          </div>

          <div class="forge-row-2">
            <div>
              <div class="forge-section-label"><span>源文本形态</span></div>
              <div class="forge-mode-toggle">
                <button type="button" class="forge-mode-btn ${state.mode === 'novel' ? 'active' : ''}" data-mode="novel">📖 原著长文</button>
                <button type="button" class="forge-mode-btn ${state.mode === 'summary' ? 'active' : ''}" data-mode="summary">📝 大纲/摘要</button>
              </div>
            </div>
            <div class="forge-field">
              <label>自定义模组标题（可选）</label>
              <input class="forge-input" id="forge-title-hint" placeholder="留空由系统自动拟定" value="${escapeHtml(state.titleHint)}" />
            </div>
          </div>

          <div class="forge-field">
            <label>⏳ 剧情时间线锚点（防联网剧透）</label>
            <input
              class="forge-input"
              id="forge-timeline-anchor"
              placeholder="故事开篇 / 大典前夕（此后的结局剧透将被自动隔离）"
              value="${escapeHtml(state.timelineAnchor)}"
            />
          </div>

          <div class="forge-websearch-box">
            <label class="forge-websearch-toggle">
              <input type="checkbox" id="forge-websearch-toggle" ${state.enableWebSearch ? 'checked' : ''} />
              <span>🌐 联网检索补全模糊设定并转译为当前规则</span>
            </label>
            ${state.enableWebSearch ? `
              <input
                class="forge-input"
                id="forge-search-keywords"
                placeholder="可选：自定义考据关键词（逗号分隔，留空则自动从原著提取 IP/专有名词）"
                value="${escapeHtml(state.searchKeywords)}"
              />
            ` : `
              <div style="font-size:0.75rem;color:var(--text-muted,#94a3b8);">
                已关闭联网考据，将采用三阶段纯本地/模型切片铸造。
              </div>
            `}
          </div>

          <div class="forge-dropzone" id="forge-dropzone">
            <div class="forge-section-label" style="margin-bottom:0;">
              <span>原著 / 故事源文本（支持直接拖入文件）</span>
              <span id="forge-text-stats" style="font-weight:500;">${len} 字 · 预计 ${estChunks} 切片</span>
            </div>
            <div class="forge-quick-bar">
              <label class="forge-btn forge-btn-sm" style="margin:0;${state.isImporting ? 'opacity:0.6;pointer-events:none;' : ''}">
                ${state.isImporting ? '⏳ 正在解析...' : '📂 导入小说 / 文档'}
                <input type="file" id="forge-file-input" accept="${escapeHtml(SUPPORTED_NOVEL_ACCEPT)}" style="display:none;" ${state.isImporting ? 'disabled' : ''} />
              </label>
              <button type="button" class="forge-btn forge-btn-sm" data-action="fill-xianxia">⚔️ 示例·修真原著</button>
              <button type="button" class="forge-btn forge-btn-sm" data-action="fill-cyber">🌃 示例·赛博大纲</button>
              <button type="button" class="forge-btn forge-btn-sm" data-action="fill-mystery">🕯️ 示例·诡秘悬疑</button>
              ${state.rawText ? `<button type="button" class="forge-btn forge-btn-sm forge-btn-danger" data-action="clear-text">清空</button>` : ''}
            </div>
            <div class="forge-format-badge">
              <span>支持格式：</span>
              <strong>TXT (UTF-8/GBK防乱码) · EPUB · DOCX · MD · HTML · RTF · ZIP · JSON</strong>
            </div>
            ${renderImportSummaryHtml()}
            <textarea
              class="forge-textarea"
              id="forge-source-textarea"
              rows="11"
              placeholder="${state.mode === 'novel'
                ? '在此粘贴或拖入小说文件（TXT/EPUB/DOCX/MD/HTML/RTF/ZIP/JSON，自动识别 UTF-8/GBK 防中文乱码，长文自动切片）...'
                : '在此粘贴或拖入故事大纲、IP 简称或部分设定摘要，塔模拟将自动适配规则并可选联网考据补全细节...'}"
            >${escapeHtml(state.rawText)}</textarea>
          </div>

          <button type="button" class="forge-btn forge-btn-primary forge-cta" id="forge-start-btn" ${state.isForging ? 'disabled' : ''}>
            ${state.isForging
              ? `⏳ 正在执行 ${state.enableWebSearch ? '四' : '三'} 阶段塔模拟铸造...`
              : `⚡ 开始${state.playMode === 'tower_sim' ? '塔模拟自适应' : '经典跑团'}铸造模组`}
          </button>
        </div>

        <!-- Right Column: Structured Preview & Editor -->
        <div class="forge-panel">
          <div class="forge-section-label" style="margin-bottom:0;">
            <span>结构化模组预览与规则微调编辑器</span>
            ${state.draftModule ? `<span style="font-weight:500;">ID: ${escapeHtml(state.draftModule.id)}</span>` : ''}
          </div>
          ${renderPreviewContentHtml()}
        </div>
      </div>
    </div>
  `;

  bindForgeEvents();
}

function handleSaveDraft(andPlay = false) {
  if (!state.draftModule) return;

  if (state.activePreviewTab === 'json') {
    const jsonEl = _container?.querySelector('#forge-raw-json-editor');
    if (jsonEl) {
      try {
        const parsed = JSON.parse(jsonEl.value);
        state.draftModule = validateAndNormalizeModule(parsed);
      } catch (e) {
        _bus?.notify?.(`原始 JSON 格式有误：${e.message}`, 'error');
        return;
      }
    }
  }

  const normalized = validateAndNormalizeModule({
    ...state.draftModule,
    sourceType: 'novel_forge'
  });
  state.draftModule = normalized;
  state.rawJsonText = JSON.stringify(normalized, null, 2);

  upsertModule(normalized);
  _bus?.notify?.(`已将《${stripAngleBrackets(normalized.title)}》保存到塔模拟模组库！`, 'success');
  _bus?.refreshAll?.();

  if (andPlay) {
    if (_bus?.openLaunchWizard) {
      _bus.openLaunchWizard(normalized.id);
    } else {
      _bus?.startModule?.(normalized.id);
    }
  }
}

async function handleStartForge() {
  if (state.isForging) return;
  const text = (state.rawText || '').trim();
  if (text.length < 20) {
    _bus?.notify?.('请先输入至少 20 字的原著片段或故事大纲，或点击上方示例体验！', 'warn');
    return;
  }

  state.isForging = true;
  state.fallbackReason = '';
  state.stages = createDefaultStages(state.enableWebSearch, state.playMode);
  renderForgeView();

  try {
    const targetRule = state.playMode === 'tower_sim' ? 'TOWERSIM' : state.classicRuleSystem;
    const result = await forgeModuleFromSource({
      rawText: text,
      mode: state.mode,
      playMode: state.playMode,
      ruleSystem: targetRule,
      enableWebSearch: state.enableWebSearch,
      searchKeywords: state.searchKeywords,
      titleHint: state.titleHint,
      timelineAnchor: state.timelineAnchor,
      onProgress: ({ stages }) => {
        state.stages = stages;
        updatePipelineDomOnly();
      }
    });

    state.draftModule = result.module;
    state.usedMock = Boolean(result.usedMock);
    state.fallbackReason = result.fallbackReason || '';
    state.stages = result.stages || state.stages;
    state.activePreviewTab = 'rules';
    state.rawJsonText = JSON.stringify(result.module, null, 2);

    if (result.fallbackReason) {
      _bus?.notify?.(`远程模型异常（${result.fallbackReason}），已平滑切换离线演示模式并完成铸造。`, 'warn');
    } else if (result.usedMock) {
      _bus?.notify?.(`离线铸造完成：《${stripAngleBrackets(result.module.title)}》（${result.module.ruleConfig?.ruleName}），已切至规则与部位血量面板供审阅！`, 'info');
    } else {
      _bus?.notify?.(`塔模拟工坊铸造完成：《${stripAngleBrackets(result.module.title)}》！`, 'success');
    }
  } catch (err) {
    _bus?.notify?.(`铸造失败：${err.message || err}`, 'error');
  } finally {
    state.isForging = false;
    renderForgeView();
  }
}

async function handleImportNovelFile(file) {
  if (!file || state.isImporting) return;
  state.isImporting = true;
  renderForgeView();

  try {
    const result = await importNovelFile(file);
    if (!result || !result.ok) {
      _bus?.notify?.(result?.error || `导入文件「${file.name}」失败，请确认格式或启动本地服务。`, 'error');
      return;
    }

    state.rawText = result.text;
    state.importedMeta = {
      filename: result.filename || file.name,
      format: result.format || 'TXT',
      encoding: result.encoding || 'UTF-8',
      charCount: result.charCount ?? result.text.trim().length,
      chapterCount: result.chapterCount ?? 1,
      warnings: Array.isArray(result.warnings) ? result.warnings : []
    };
    if (!state.titleHint) {
      state.titleHint = stripNovelExtension(result.filename || file.name);
    }

    const summaryBrief = `已导入 ${state.importedMeta.format} · ${state.importedMeta.encoding} · ${formatCharCountCompact(state.importedMeta.charCount)} · ${state.importedMeta.chapterCount}章`;
    _bus?.notify?.(
      state.importedMeta.warnings.length > 0
        ? `${summaryBrief}（含 ${state.importedMeta.warnings.length} 条提示）`
        : summaryBrief,
      state.importedMeta.warnings.length > 0 ? 'warn' : 'success'
    );
  } catch (err) {
    _bus?.notify?.(`读取文件失败：${err?.message || err}`, 'error');
  } finally {
    state.isImporting = false;
    renderForgeView();
  }
}

function bindForgeEvents() {
  if (!_container) return;

  // Optional secondary toggle: switch between TowerSim Single Universal Base (default) & Classic TRPG
  const classicToggle = _container.querySelector('#forge-classic-toggle');
  if (classicToggle) {
    classicToggle.addEventListener('change', () => {
      const nextMode = classicToggle.checked ? 'classic_trpg' : 'tower_sim';
      state.playMode = nextMode;
      state.ruleSystem = nextMode === 'tower_sim' ? 'TOWERSIM' : state.classicRuleSystem;
      if (!state.isForging) {
        state.stages = createDefaultStages(state.enableWebSearch, state.playMode);
      }
      renderForgeView();
    });
  }

  // Source mode toggle
  _container.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      renderForgeView();
    });
  });

  // Classic rule system selector
  const ruleEl = _container.querySelector('#forge-rule-select');
  if (ruleEl) {
    ruleEl.addEventListener('change', () => {
      state.classicRuleSystem = ruleEl.value;
      state.ruleSystem = ruleEl.value;
    });
  }

  // Title hint
  const titleEl = _container.querySelector('#forge-title-hint');
  if (titleEl) {
    titleEl.addEventListener('input', () => {
      state.titleHint = titleEl.value;
    });
  }

  // Timeline anchor (anti-spoiler)
  const anchorEl = _container.querySelector('#forge-timeline-anchor');
  if (anchorEl) {
    anchorEl.addEventListener('input', () => {
      state.timelineAnchor = anchorEl.value;
    });
  }

  // Web search toggle & custom keywords
  const webToggle = _container.querySelector('#forge-websearch-toggle');
  if (webToggle) {
    webToggle.addEventListener('change', () => {
      state.enableWebSearch = webToggle.checked;
      if (!state.isForging) {
        state.stages = createDefaultStages(state.enableWebSearch, state.playMode);
      }
      renderForgeView();
    });
  }

  const kwInput = _container.querySelector('#forge-search-keywords');
  if (kwInput) {
    kwInput.addEventListener('input', () => {
      state.searchKeywords = kwInput.value;
    });
  }

  // Source textarea
  const srcEl = _container.querySelector('#forge-source-textarea');
  if (srcEl) {
    srcEl.addEventListener('input', () => {
      state.rawText = srcEl.value;
      const statsEl = _container.querySelector('#forge-text-stats');
      if (statsEl) {
        const { len, estChunks } = getTextStats(state.rawText);
        statsEl.textContent = `${len} 字 · 预计 ${estChunks} 切片`;
      }
    });
  }

  // File uploader (multi-format via novelImporter)
  const fileInput = _container.querySelector('#forge-file-input');
  if (fileInput) {
    fileInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      handleImportNovelFile(file);
    });
  }

  // Drag-and-drop uploader (multi-format via novelImporter)
  const dropzone = _container.querySelector('#forge-dropzone');
  if (dropzone) {
    const activateDrag = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!dropzone.classList.contains('is-dragover')) {
        dropzone.classList.add('is-dragover');
      }
    };
    const deactivateDrag = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.currentTarget && e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) return;
      dropzone.classList.remove('is-dragover');
    };
    dropzone.addEventListener('dragenter', activateDrag);
    dropzone.addEventListener('dragover', activateDrag);
    dropzone.addEventListener('dragleave', deactivateDrag);
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('is-dragover');
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      handleImportNovelFile(file);
    });
  }

  // Start Forge CTA
  const startBtn = _container.querySelector('#forge-start-btn');
  if (startBtn) {
    startBtn.addEventListener('click', handleStartForge);
  }

  // Preview tab switcher
  _container.querySelectorAll('[data-preview-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.previewTab;
      if (targetTab === 'json' && state.draftModule) {
        state.rawJsonText = JSON.stringify(state.draftModule, null, 2);
      }
      state.activePreviewTab = targetTab;
      renderForgeView();
    });
  });

  // Action buttons
  _container.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const idx = Number(btn.dataset.idx);
      const mod = state.draftModule;

      if (action === 'goto-settings') {
        _bus?.switchTab?.('settings');
      } else if (action === 'fill-xianxia') {
        state.playMode = 'tower_sim';
        state.mode = 'novel';
        state.titleHint = '青云剑冢：残灵异变';
        state.searchKeywords = '修真 筑基 心魔';
        state.rawText = EXAMPLE_XIANXIA_TEXT;
        state.importedMeta = null;
        state.stages = createDefaultStages(state.enableWebSearch, state.playMode);
        _bus?.notify?.('已填入修真原著示例（将自动适配灵根/神识/灵力/心魔规则）', 'info');
        renderForgeView();
      } else if (action === 'fill-cyber') {
        state.playMode = 'tower_sim';
        state.mode = 'summary';
        state.titleHint = '霓虹零号协议';
        state.searchKeywords = '赛博朋克 赛博精神病 黑冰';
        state.rawText = EXAMPLE_CYBER_SUMMARY;
        state.importedMeta = null;
        state.stages = createDefaultStages(state.enableWebSearch, state.playMode);
        _bus?.notify?.('已填入赛博大纲示例（将自动适配义体/黑客/神经负荷/信用规则）', 'info');
        renderForgeView();
      } else if (action === 'fill-mystery') {
        state.mode = 'novel';
        state.titleHint = '鸦羽庄园的灰烬手稿';
        state.searchKeywords = '';
        state.rawText = EXAMPLE_MYSTERY_TEXT;
        state.importedMeta = null;
        _bus?.notify?.('已填入诡秘悬疑原著示例（支持塔模拟或经典 COC7）', 'info');
        renderForgeView();
      } else if (action === 'clear-text') {
        state.rawText = '';
        state.titleHint = '';
        state.timelineAnchor = '';
        state.searchKeywords = '';
        state.importedMeta = null;
        renderForgeView();
      } else if (action === 'reset-universal-base' && mod) {
        mod.playMode = 'tower_sim';
        mod.ruleSystem = 'TOWERSIM';
        mod.ruleConfig = getUniversalBaseRuleConfig();
        syncRuleConfigToPlayerTemplate(mod);
        _bus?.notify?.('已还原为「塔模拟·单一通用基座」标准属性与资源配置', 'info');
        renderForgeView();
      } else if (action === 'export-towersim' && mod) {
        triggerDownloadPackage(mod);
      } else if (action === 'save-module') {
        handleSaveDraft(false);
      } else if (action === 'save-and-play') {
        handleSaveDraft(true);
      } else if (action === 'add-rule-attr' && mod?.ruleConfig) {
        const n = (mod.ruleConfig.attributes?.length || 0) + 1;
        const isTower = mod.playMode !== 'classic_trpg';
        mod.ruleConfig.attributes.push({
          key: `custom_attr_${Date.now().toString(36).slice(-4)}`,
          label: `新属性${n}`,
          desc: '自定义行动检定属性',
          defaultValue: isTower ? 6 : 55
        });
        syncRuleConfigToPlayerTemplate(mod);
        renderForgeView();
      } else if (action === 'del-rule-attr' && mod?.ruleConfig?.attributes?.length > 2) {
        mod.ruleConfig.attributes.splice(idx, 1);
        syncRuleConfigToPlayerTemplate(mod);
        renderForgeView();
      } else if (action === 'add-rule-res' && mod?.ruleConfig) {
        const n = (mod.ruleConfig.resources?.length || 0) + 1;
        mod.ruleConfig.resources.push({
          key: `custom_res_${Date.now().toString(36).slice(-4)}`,
          label: `新资源${n}`,
          max: 10,
          defaultValue: 10,
          color: '#38bdf8'
        });
        syncRuleConfigToPlayerTemplate(mod);
        renderForgeView();
      } else if (action === 'del-rule-res' && mod?.ruleConfig?.resources?.length > 0) {
        mod.ruleConfig.resources.splice(idx, 1);
        syncRuleConfigToPlayerTemplate(mod);
        renderForgeView();
      } else if (action === 'add-chapter' && mod) {
        const nextNum = mod.chapters.length + 1;
        mod.chapters.push({
          id: `ch_${Date.now().toString(36).slice(-4)}`,
          title: `第${nextNum}章：新节点`,
          location: '新探索场景',
          objective: '继续推进探索并解开谜团。',
          gmNotes: '隐藏提示：在此填写本章底层真相。',
          triggerToNext: '完成关键事件或检定。'
        });
        renderForgeView();
      } else if (action === 'del-chapter' && mod && mod.chapters.length > 1) {
        mod.chapters.splice(idx, 1);
        renderForgeView();
      } else if (action === 'add-npc' && mod) {
        const nextNum = mod.npcs.length + 1;
        const defaultLoc = mod.chapters[0]?.location || '起始地点';
        mod.npcs.push({
          id: `npc_${Date.now().toString(36).slice(-4)}`,
          name: `新人物 ${nextNum}`,
          role: '关键线索人',
          appearance: '外表寻常，但眼神藏着隐忧。',
          personality: '谨慎克制。',
          speechStyle: '言简意赅。',
          publicInfo: '公开背景信息。',
          secret: '仅该 NPC 与塔灵/守密人知晓的隐藏秘密。',
          knownFacts: ['了解现场的初步传闻'],
          initialLocation: defaultLoc,
          affection: 0,
          firstAppearance: `第1章·${defaultLoc}`,
          appearanceChapterIndex: 0,
          observability: 'visible'
        });
        renderForgeView();
      } else if (action === 'del-npc' && mod && mod.npcs.length > 1) {
        mod.npcs.splice(idx, 1);
        renderForgeView();
      } else if (action === 'apply-npc-verify' && mod && mod.npcs[idx]) {
        const targetNpc = mod.npcs[idx];
        if (applyVerificationPatchToNpc(targetNpc)) {
          state.rawJsonText = JSON.stringify(mod, null, 2);
          _bus?.notify?.(`已将联网核验参考建议应用到【${targetNpc.name}】的 RP 人设卡，仍可继续自由微调！`, 'success');
          renderForgeView();
        }
      } else if (action === 'reverify-npc' && mod && mod.npcs[idx]) {
        const targetNpc = mod.npcs[idx];
        if (state.verifyingNpcIds.has(targetNpc.id)) return;
        state.verifyingNpcIds.add(targetNpc.id);
        renderForgeView();
        (async () => {
          try {
            const bindings = getBindings ? getBindings() : {};
            const workTitle = state.titleHint || mod.title || '';
            const timelineAnchor = mod.timelineAnchor || state.timelineAnchor || '';
            const verifyRes = await verifySingleNpcOnline({
              npc: targetNpc,
              workTitle,
              timelineAnchor,
              bindings
            });
            const verifyObj = verifyRes?.webVerification || (verifyRes?.status ? verifyRes : null);
            if (verifyObj && typeof verifyObj === 'object') {
              targetNpc.webVerification = verifyObj;
              state.rawJsonText = JSON.stringify(mod, null, 2);
              const meta = getVerificationBadgeMeta(verifyObj);
              _bus?.notify?.(`已完成【${targetNpc.name}】联网核验：${meta.label}${meta.score !== null ? `（吻合度 ${meta.score}%）` : ''}`, 'info');
            } else {
              _bus?.notify?.(`【${targetNpc.name}】未返回有效核验结果。`, 'warn');
            }
          } catch (err) {
            _bus?.notify?.(`联网核验【${targetNpc.name}】失败：${err?.message || err}`, 'error');
          } finally {
            state.verifyingNpcIds.delete(targetNpc.id);
            renderForgeView();
          }
        })();
      } else if (action === 'add-clue' && mod) {
        const nextNum = mod.clues.length + 1;
        const firstAttr = mod.ruleConfig?.attributes?.[2]?.label || mod.ruleConfig?.attributes?.[0]?.label || '洞察';
        mod.clues.push({
          id: `clue_${Date.now().toString(36).slice(-4)}`,
          title: `新线索 ${nextNum}`,
          location: mod.chapters[0]?.location || '起始地点',
          requiredSkill: firstAttr,
          difficulty: 'regular',
          description: '线索表面所见内容。',
          gmTruth: '隐藏的深层真相。'
        });
        renderForgeView();
      } else if (action === 'del-clue' && mod && mod.clues.length > 1) {
        mod.clues.splice(idx, 1);
        renderForgeView();
      } else if (action === 'apply-json') {
        const jsonEl = _container.querySelector('#forge-raw-json-editor');
        if (!jsonEl) return;
        try {
          const parsed = JSON.parse(jsonEl.value);
          state.draftModule = validateAndNormalizeModule(parsed);
          state.rawJsonText = JSON.stringify(state.draftModule, null, 2);
          _bus?.notify?.('已校验并应用 JSON 修改！', 'success');
          renderForgeView();
        } catch (err) {
          _bus?.notify?.(`JSON 解析失败：${err.message}`, 'error');
        }
      } else if (action === 'copy-json') {
        const jsonEl = _container.querySelector('#forge-raw-json-editor');
        const txt = jsonEl ? jsonEl.value : JSON.stringify(state.draftModule, null, 2);
        navigator.clipboard?.writeText(txt).then(
          () => _bus?.notify?.('已复制模组 JSON 到剪贴板', 'success'),
          () => _bus?.notify?.('复制失败，请手动全选复制', 'warn')
        );
      }
    });
  });

  // In-place live bindings for draftModule
  if (state.draftModule) {
    const mod = state.draftModule;

    _container.querySelectorAll('[data-bind-root]').forEach((el) => {
      el.addEventListener('input', () => {
        mod[el.dataset.bindRoot] = el.value;
      });
    });

    _container.querySelectorAll('[data-bind-player]').forEach((el) => {
      el.addEventListener('input', () => {
        mod.playerTemplate[el.dataset.bindPlayer] = el.value;
      });
    });

    const traitsEl = _container.querySelector('[data-bind-player-traits]');
    if (traitsEl) {
      traitsEl.addEventListener('input', () => {
        mod.playerTemplate.traits = traitsEl.value
          .split(/[,，、;；\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
      });
    }

    // RuleConfig top-level fields
    _container.querySelectorAll('[data-bind-rule]').forEach((el) => {
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        if (!mod.ruleConfig) return;
        mod.ruleConfig[el.dataset.bindRule] = el.value;
      });
    });

    // RuleConfig attributes
    _container.querySelectorAll('[data-bind-rule-attr]').forEach((el) => {
      el.addEventListener('input', () => {
        const [iStr, field] = el.dataset.bindRuleAttr.split('.');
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

    // RuleConfig resources
    _container.querySelectorAll('[data-bind-rule-res]').forEach((el) => {
      el.addEventListener('input', () => {
        const [iStr, field] = el.dataset.bindRuleRes.split('.');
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

    // BodyParts maxHp
    _container.querySelectorAll('[data-bind-bodypart]').forEach((el) => {
      el.addEventListener('input', () => {
        const partKey = el.dataset.bindBodypart;
        const part = mod.playerTemplate?.bodyParts?.[partKey];
        if (!part) return;
        const val = Math.max(4, Math.min(200, Number(el.value) || 10));
        part.maxHp = val;
        part.hp = val;
      });
    });

    _container.querySelectorAll('[data-bind-chapter]').forEach((el) => {
      el.addEventListener('input', () => {
        const [iStr, field] = el.dataset.bindChapter.split('.');
        const ch = mod.chapters[Number(iStr)];
        if (!ch) return;
        if (field === 'possibleEndings') {
          ch.possibleEndings = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
        } else {
          ch[field] = el.value;
        }
      });
    });

    _container.querySelectorAll('[data-bind-npc]').forEach((el) => {
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const [iStr, field] = el.dataset.bindNpc.split('.');
        const npc = mod.npcs[Number(iStr)];
        if (!npc) return;
        if (field === 'knownFacts') {
          npc.knownFacts = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
        } else if (field === 'affection') {
          npc.affection = Math.max(-100, Math.min(100, Number(el.value) || 0));
        } else if (field === 'appearanceChapterIndex') {
          const maxIdx = Math.max(0, (mod.chapters?.length || 1) - 1);
          const parsed = Number(el.value);
          npc.appearanceChapterIndex = Number.isFinite(parsed)
            ? Math.max(0, Math.min(maxIdx, Math.round(parsed)))
            : 0;
        } else {
          npc[field] = el.value;
        }
      });
    });

    _container.querySelectorAll('[data-bind-npc-rp]').forEach((el) => {
      el.addEventListener('input', () => {
        const [iStr, field] = el.dataset.bindNpcRp.split('.');
        const npc = mod.npcs[Number(iStr)];
        if (!npc) return;
        const rp = ensureNpcRpProfile(npc);
        if (field === 'coreTraits') {
          rp.coreTraits = el.value.split(/[,，、;；\n]+/).map((s) => s.trim()).filter(Boolean);
        } else if (field === 'sampleQuotes' || field === 'behavioralPatterns') {
          rp[field] = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
        } else if (field === 'relationships') {
          rp.relationships = parseRelationshipsFromTextarea(el.value);
        } else {
          rp[field] = el.value;
        }
      });
    });

    _container.querySelectorAll('[data-bind-clue]').forEach((el) => {
      const evt = el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const [iStr, field] = el.dataset.bindClue.split('.');
        const clue = mod.clues[Number(iStr)];
        if (!clue) return;
        clue[field] = el.value;
      });
    });

    const jsonEl = _container.querySelector('#forge-raw-json-editor');
    if (jsonEl) {
      jsonEl.addEventListener('input', () => {
        state.rawJsonText = jsonEl.value;
      });
    }
  }
}

export function initForgeView(containerEl, appBus) {
  _container = containerEl;
  _bus = appBus;
  renderForgeView();
}
