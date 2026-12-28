// js/core/moduleForge.js
// 塔模拟 (TowerSim v2.0) — Novel / Summary -> Playable Module Forge Pipeline
// Strictly adheres to docs/CONTRACT.md (zero external dependencies, ES Module)

import { callLLM, webSearch } from './llmClient.js';
import {
  getBindings,
  createDefaultRuleConfig,
  normalizeModuleV2,
  stripAngleBrackets
} from './storage.js';
import { createDefaultBodyParts } from './diceAndTools.js';
import {
  splitNovelIntoSegments,
  extractCharacterLedgersFromChunks,
  synthesizeRpPersonasFromLedgers,
  verifyCharacterPersonasOnline
} from './characterExtractor.js';

const VALID_PLAY_MODES = ['tower_sim', 'classic_trpg'];
const VALID_RULE_SYSTEMS = ['TOWERSIM', 'COC7', 'DND5E', 'FREE', 'INFINITE'];
const VALID_RESOLUTION_STYLES = ['2d6_tiered', 'd100_skill', 'narrative_tags'];
const VALID_SOURCE_TYPES = ['builtin', 'custom', 'novel_forge'];
const VALID_DIFFICULTIES = ['regular', 'hard', 'extreme', 'auto'];
const VALID_OPENING_SOURCES = ['adapted_from_text', 'synthesized'];
const VALID_OBSERVABILITY = ['visible', 'hidden', 'rumor_only'];

const BODY_PART_ORDER = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

export const RULE_SYSTEM_META = {
  TOWERSIM: {
    label: '塔模拟·类跑团通用规则（自动适配原著）',
    shortLabel: '塔模拟通用',
    playMode: 'tower_sim',
    defaultGenre: '类跑团沉浸式叙事冒险',
    defaultPlayer: {
      name: '林深',
      occupation: '异界行者',
      traits: ['临危不乱', '敏锐直觉'],
      attributes: {
        physique: 6,
        agility: 6,
        perception: 7,
        will: 6,
        social: 5,
        craft: 6
      },
      skills: {
        观察洞察: 7,
        危机应变: 6,
        交涉试探: 6,
        器械技艺: 6,
        近身格斗: 5,
        应急包扎: 5
      },
      inventory: ['便携探索笔记', '应急绷带×2', '高流明手电', '多功能折刀']
    },
    clueSkills: ['洞察', '感知', '交涉', '技艺', '观察洞察']
  },
  COC7: {
    label: 'COC 7版（克苏鲁调查）',
    shortLabel: 'COC 7版',
    playMode: 'classic_trpg',
    defaultGenre: '克苏鲁悬疑调查',
    defaultPlayer: {
      name: '林深',
      occupation: '私家调查员',
      traits: ['理性怀疑', '细心取证'],
      attributes: { STR: 55, DEX: 60, INT: 70, POW: 60, APP: 55, EDU: 70 },
      skills: {
        侦查: 65,
        聆听: 55,
        图书馆使用: 60,
        心理学: 55,
        说服: 50,
        神秘学: 45,
        急救: 50,
        斗殴: 40
      },
      inventory: ['调查笔记本', '机械怀表', '强光手电', '左轮手枪（备弹6发）']
    },
    clueSkills: ['侦查', '图书馆使用', '聆听', '心理学', '神秘学']
  },
  DND5E: {
    label: 'DND 5e（奇幻冒险）',
    shortLabel: 'DND 5e',
    playMode: 'classic_trpg',
    defaultGenre: '奇幻地城冒险',
    defaultPlayer: {
      name: '艾伦',
      occupation: '流浪游侠',
      traits: ['荒野生存', '剑术精通'],
      attributes: { STR: 65, DEX: 65, INT: 55, POW: 60, APP: 55, EDU: 50 },
      skills: {
        察觉: 65,
        调查: 60,
        游说: 55,
        奥秘: 55,
        隐匿: 55,
        运动: 60,
        求生: 55,
        威吓: 45
      },
      inventory: ['精钢长剑', '探险者背包', '火把×3', '治疗药水×2', '公会徽章']
    },
    clueSkills: ['察觉', '调查', '奥秘', '求生', '游说']
  },
  FREE: {
    label: '现代悬疑自由规则',
    shortLabel: '现代悬疑',
    playMode: 'classic_trpg',
    defaultGenre: '现代本格悬疑',
    defaultPlayer: {
      name: '顾言',
      occupation: '特邀推理顾问',
      traits: ['逻辑缜密', '微表情读取'],
      attributes: { STR: 50, DEX: 60, INT: 75, POW: 65, APP: 60, EDU: 75 },
      skills: {
        观察推理: 70,
        信息检索: 65,
        心理洞察: 65,
        沟通审讯: 60,
        潜行追踪: 50,
        急救处理: 45,
        格斗防身: 45
      },
      inventory: ['智能手机', '便携录音笔', '牛皮纸记事本', '微型手电']
    },
    clueSkills: ['观察推理', '信息检索', '心理洞察', '沟通审讯', '潜行追踪']
  },
  INFINITE: {
    label: '无限流副本规则',
    shortLabel: '无限流',
    playMode: 'classic_trpg',
    defaultGenre: '无限流规则怪谈',
    defaultPlayer: {
      name: '陆沉',
      occupation: '轮回探索者',
      traits: ['规则敏锐', '绝境求生'],
      attributes: { STR: 60, DEX: 65, INT: 70, POW: 65, APP: 50, EDU: 60 },
      skills: {
        危机直觉: 70,
        线索搜寻: 65,
        规则破译: 65,
        心理博弈: 60,
        敏捷闪避: 60,
        近战格斗: 55,
        应急医疗: 50
      },
      inventory: ['主神腕表', '止血绷带×2', '战术强光手电', '一次性镇定剂']
    },
    clueSkills: ['线索搜寻', '规则破译', '危机直觉', '心理博弈', '敏捷闪避']
  }
};

/**
 * Unified Universal Base Adaptation Overlays for TowerSim ("塔模拟·单一通用基座")
 * IMPORTANT: There is ONLY ONE unified Universal Base template (from createDefaultRuleConfig('tower_sim')):
 *   - 6 canonical dimensions: physique(体魄), agility(敏捷), perception(感知), will(意志), social(社交), craft(专精)
 *   - 2 canonical resource slots: slot0 stamina(精力), slot1 focus(心智)
 *   - 6 anatomical body parts (head/torso/leftArm/rightArm/leftLeg/rightLeg)
 *   - 2d6_tiered resolution (≤6 失败 / 7-9 代价成功 / 10-11 成功 / 12+ 大成功)
 * When forging from a novel/summary, we ALWAYS start from this ONE base and apply targeted slot-level
 * wording/flavor adaptations matching the source text & web-search lore!
 */
export const UNIVERSAL_BASE_OVERLAYS = [
  {
    id: 'xianxia',
    themeLabel: '东方修真/仙侠语境',
    keywords: /灵气|筑基|宗门|飞剑|金丹|元婴|修真|修仙|道友|法宝|丹药|阵法|剑意|剑气|渡劫|秘境|灵石|长老|师尊|仙门|炼气|御剑|灵根|魔修|心魔/g,
    ruleName: '塔模拟·通用基座（修真原著适配）',
    genre: '东方修真 / 类跑团叙事冒险',
    attributeOverlays: {
      physique: { label: '灵根', desc: '吐纳灵气、承受灵压与催动法宝的先天根基', defaultValue: 6 },
      agility: { label: '身法', desc: '御剑腾挪、闪避法术与隐匿潜行的灵动身法', defaultValue: 6 },
      perception: { label: '神识', desc: '外放探查禁制、识破幻阵与洞察暗线的念力', defaultValue: 7 },
      will: { label: '道心', desc: '抵御心魔反噬、威压震慑与绝境坚守的定力', defaultValue: 6 },
      social: { label: '机缘', desc: '斡旋宗门人情、触发秘境奇遇与逢凶化吉之势', defaultValue: 5 },
      craft: { label: '术法', desc: '掐诀施法、炼丹制符与破译古阵的修行造诣', defaultValue: 7 }
    },
    resourceOverlays: [
      { key: 'spirit', label: '灵力', max: 12, defaultValue: 12, color: '#38bdf8' },
      { key: 'heartDemon', label: '心魔', max: 10, defaultValue: 2, color: '#a855f7' }
    ],
    adaptationSummary:
      '基于【塔模拟·单一通用基座】按原著修真设定微调：六维槽位重命名为「灵根/身法/神识/道心/机缘/术法」，双资源槽适配为「灵力」与「心魔」；保留统一 2d6 分级代价判定与六部位精准伤势。',
    defaultPlayer: {
      name: '沈清河',
      occupation: '外门剑修 / 游历散修',
      traits: ['剑心通明', '灵识敏锐'],
      skills: { 神识探查: 7, 御剑身法: 6, 阵法破译: 6, 宗门交涉: 5, 吐纳调息: 6, 法术对决: 6 },
      inventory: ['青锋佩剑', '聚气丹×2', '传音玉简', '宗门令牌', '金创灵药']
    },
    fallbackLocations: ['青云山门外院', '藏经阁禁书层', '古剑冢残阵'],
    fallbackNpcs: ['叶长老', '苏师姐', '墨散人']
  },
  {
    id: 'cyberpunk',
    themeLabel: '赛博朋克/近未来语境',
    keywords: /义体|公司|黑客|霓虹|赛博|义眼|神经|芯片|黑冰|超梦|夜之城|植入|网络空间|荒坂|义肢|数据流|矩阵|雇佣兵|义体医生|中间人|机甲|星舰/g,
    ruleName: '塔模拟·通用基座（赛博原著适配）',
    genre: '赛博朋克 / 类跑团叙事冒险',
    attributeOverlays: {
      physique: { label: '义体', desc: '植入体出力、机械抗击打与武装过载性能', defaultValue: 6 },
      agility: { label: '反射', desc: '神经加速、枪斗闪避与载具急刹的瞬时反应', defaultValue: 7 },
      perception: { label: '感知', desc: '光学义眼扫描、窃听频段与环境威胁侦测', defaultValue: 6 },
      will: { label: '冷静', desc: '高压对峙、伪装潜伏与压制赛博精神病的镇定度', defaultValue: 6 },
      social: { label: '街头', desc: '地下黑市人脉、帮派谈判与打探暗网情报的声望', defaultValue: 5 },
      craft: { label: '黑客', desc: '破解企业黑冰、劫持无人机与篡改监控的接入技术', defaultValue: 7 }
    },
    resourceOverlays: [
      { key: 'cyberload', label: '神经负荷', max: 10, defaultValue: 2, color: '#f43f5e' },
      { key: 'cred', label: '信用', max: 12, defaultValue: 8, color: '#f59e0b' }
    ],
    adaptationSummary:
      '基于【塔模拟·单一通用基座】按原著赛博设定微调：六维槽位重命名为「义体/反射/感知/冷静/街头/黑客」，双资源槽适配为「神经负荷」与「信用」；保留统一 2d6 分级代价判定与六部位精准伤势。',
    defaultPlayer: {
      name: '林零',
      occupation: '独行黑客 / 暗网佣兵',
      traits: ['军用级神经插槽', '夜城老手'],
      skills: { 协议入侵: 7, 义眼扫描: 6, 街头周旋: 6, 隐匿潜行: 6, 战术射击: 5, 应急维修: 5 },
      inventory: ['神经接入仓', '加密数据芯片', '消音手枪', '肾上腺素注射剂×2', '一次性假身份卡']
    },
    fallbackLocations: ['霓虹下城区黑市', '企业数据中继站', '顶层隔离实验室'],
    fallbackNpcs: ['老K', '白鸦', '陈默']
  },
  {
    id: 'eldritch',
    themeLabel: '诡秘怪谈/悬疑调查语境',
    keywords: /诡异|浓雾|大雾|雾|禁忌|古神|克苏鲁|怪谈|规则|失踪|诅咒|仪式|深渊|旧日|密教|钟楼|畸变|污染|理智|低语|祭坛|列车|庄园|鲜血|尸|幽灵|凶宅/g,
    ruleName: '塔模拟·通用基座（诡秘原著适配）',
    genre: '诡秘悬疑 / 类跑团叙事冒险',
    attributeOverlays: {
      physique: { label: '体魄', desc: '抗击外伤、强行破门与抵御生理侵蚀的身体素质', defaultValue: 5 },
      agility: { label: '敏捷', desc: '危急脱身、无声潜行与躲避诡异袭击的身手', defaultValue: 6 },
      perception: { label: '洞察', desc: '捕捉违和细节、破译异常规则与识破谎言的敏锐度', defaultValue: 7 },
      will: { label: '意志', desc: '直视不可名状之物、抵抗低语污染与保持清醒的定力', defaultValue: 7 },
      social: { label: '交涉', desc: '安抚惊慌知情者、套取隐秘证词与心理博弈能力', defaultValue: 6 },
      craft: { label: '秘学', desc: '辨识古老符文、禁忌仪式与超自然现象的隐秘知识', defaultValue: 6 }
    },
    resourceOverlays: [
      { key: 'stamina', label: '精力', max: 12, defaultValue: 12, color: '#22c55e' },
      { key: 'sanity', label: '理智', max: 10, defaultValue: 10, color: '#8b5cf6' }
    ],
    adaptationSummary:
      '基于【塔模拟·单一通用基座】按原著诡秘悬疑设定微调：感知/社交/专精槽位适配为「洞察/交涉/秘学」，心智槽位适配为「理智」；保留统一 2d6 分级代价判定与六部位精准伤势。',
    defaultPlayer: {
      name: '沈砚',
      occupation: '异闻调查员',
      traits: ['铁石心肠', '细节猎手'],
      skills: { 现场洞察: 7, 禁忌考据: 6, 心理试探: 6, 危机闪避: 6, 应急急救: 5, 秘术辨识: 6 },
      inventory: ['防风煤油手电', '皮面调查手账', '银质怀表', '止血绷带×2', '应急信号弹']
    },
    fallbackLocations: ['迷雾笼罩的旧宅大厅', '封锁的档案书房', '渗水的地下祭坛'],
    fallbackNpcs: ['沈管家', '陆医生', '周古董商']
  },
  {
    id: 'fantasy',
    themeLabel: '奇幻魔法/地城冒险语境',
    keywords: /魔法|法师|精灵|巨龙|骑士|地城|地下城|魔力|领主|圣殿|魔物|公会|王国|勇者|冒险者|魔导|符文|精灵族|矮人|佣兵团/g,
    ruleName: '塔模拟·通用基座（奇幻原著适配）',
    genre: '剑与魔法 / 类跑团叙事冒险',
    attributeOverlays: {
      physique: { label: '力量', desc: '挥舞重武、格挡重击与攀爬负重的体格力量', defaultValue: 6 },
      agility: { label: '灵巧', desc: '翻滚闪避、解除机关与潜行伏击的敏捷度', defaultValue: 6 },
      perception: { label: '感知', desc: '侦测陷阱、荒野追踪与察觉魔力波动的直觉', defaultValue: 6 },
      will: { label: '意志', desc: '抗衡魅惑诅咒与危急关头坚守信念的精神韧性', defaultValue: 6 },
      social: { label: '魅力', desc: '说服贵族、鼓舞同伴与酒馆打探消息的感染力', defaultValue: 5 },
      craft: { label: '奥秘', desc: '施放法术、辨识遗迹铭文与魔物弱点的学识', defaultValue: 7 }
    },
    resourceOverlays: [
      { key: 'stamina', label: '体力', max: 12, defaultValue: 12, color: '#22c55e' },
      { key: 'mana', label: '魔力', max: 12, defaultValue: 12, color: '#6366f1' }
    ],
    adaptationSummary:
      '基于【塔模拟·单一通用基座】按原著奇幻冒险设定微调：体魄/敏捷/社交/专精槽位适配为「力量/灵巧/魅力/奥秘」，双资源槽适配为「体力」与「魔力」；保留统一 2d6 分级代价判定与六部位精准伤势。',
    defaultPlayer: {
      name: '罗兰',
      occupation: '秘银级冒险者',
      traits: ['魔导亲和', '陷阱直觉'],
      skills: { 遗迹探索: 7, 奥秘辨识: 6, 剑技格斗: 6, 酒馆交涉: 5, 荒野求生: 6, 伤药调配: 5 },
      inventory: ['精钢长剑', '照明晶石', '治疗药剂×2', '冒险者手记', '钩索']
    },
    fallbackLocations: ['边境迷雾酒馆', '尘封星象书库', '地底裂隙神殿'],
    fallbackNpcs: ['伊芙琳学士', '巴洛克铁匠', '凯尔队长']
  },
  {
    id: 'wuxia',
    themeLabel: '江湖武侠/古风权谋语境',
    keywords: /江湖|门派|内力|轻功|侠客|剑客|朝堂|锦衣卫|镖局|秘籍|掌门|客栈|武林|帮主|暗器|毒药|少侠|刀客|寨主|官府/g,
    ruleName: '塔模拟·通用基座（武侠原著适配）',
    genre: '东方武侠 / 类跑团叙事冒险',
    attributeOverlays: {
      physique: { label: '根骨', desc: '气血充盈、硬功抗打与抵御寒毒的体魄底蕴', defaultValue: 6 },
      agility: { label: '轻功', desc: '飞檐走壁、闪避暗器与纵跃追击的身法造诣', defaultValue: 7 },
      perception: { label: '眼力', desc: '听风辨器、拆解招式破绽与查验密室机关的敏锐度', defaultValue: 6 },
      will: { label: '定力', desc: '稳固心神、克制内伤反噬与威压不屈的侠者心志', defaultValue: 6 },
      social: { label: '侠名', desc: '江湖人脉、酒肆打探与名门正派周旋的威望口才', defaultValue: 5 },
      craft: { label: '武学', desc: '兵器招法、点穴解穴与参悟武功秘籍的造诣', defaultValue: 7 }
    },
    resourceOverlays: [
      { key: 'qi', label: '内力', max: 12, defaultValue: 12, color: '#06b6d4' },
      { key: 'stamina', label: '精力', max: 10, defaultValue: 10, color: '#22c55e' }
    ],
    adaptationSummary:
      '基于【塔模拟·单一通用基座】按原著武侠设定微调：六维槽位重命名为「根骨/轻功/眼力/定力/侠名/武学」，双资源槽适配为「内力」与「精力」；保留统一 2d6 分级代价判定与六部位精准伤势。',
    defaultPlayer: {
      name: '顾行舟',
      occupation: '游方剑客',
      traits: ['听风辨位', '侠肝义胆'],
      skills: { 剑法搏击: 7, 轻功追踪: 6, 江湖打探: 6, 机关识破: 6, 疗伤运功: 5, 辨毒解药: 5 },
      inventory: ['寒铁长剑', '金疮药×2', '解毒丸', '火折子', '江湖路引']
    },
    fallbackLocations: ['残雪荒野客栈', '听雨楼密阁', '断魂崖古碑'],
    fallbackNpcs: ['白掌柜', '柳捕头', '霍镖师']
  }
];

export const ADAPTIVE_ARCHETYPES = UNIVERSAL_BASE_OVERLAYS;

function genId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function cleanStr(val, fallback = '') {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : fallback;
  }
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  return s.length > 0 ? s : fallback;
}

function cleanStringArray(val, fallback = []) {
  if (Array.isArray(val)) {
    const cleaned = val
      .map((item) => cleanStr(item, ''))
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : [...fallback];
  }
  if (typeof val === 'string' && val.trim()) {
    const split = val
      .split(/[\n;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return split.length > 0 ? split : [...fallback];
  }
  return [...fallback];
}

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function smartTruncate(text, maxLen = 48) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'“”‘’「」『』,，。；;：:、\-—·•]+/, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned.replace(/[，,、；;：:]+$/, '');

  const slice = cleaned.slice(0, maxLen);
  const punctIdx = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('，'),
    slice.lastIndexOf('；'),
    slice.lastIndexOf('、'),
    slice.lastIndexOf(' ')
  );
  const cut = punctIdx >= Math.floor(maxLen * 0.55) ? slice.slice(0, punctIdx) : slice;
  return `${cut.replace(/[，,、；;：:“”"'「]+$/, '').trim()}…`;
}

function normalizePlayMode(rawPlayMode, rawRuleSystem) {
  const pm = cleanStr(rawPlayMode, '').toLowerCase();
  if (VALID_PLAY_MODES.includes(pm)) return pm;
  const rs = cleanStr(rawRuleSystem, '').toUpperCase();
  if (['COC7', 'DND5E', 'FREE', 'INFINITE'].includes(rs)) return 'classic_trpg';
  return 'tower_sim';
}

function normalizeRuleSystem(raw, playMode = 'tower_sim') {
  const upper = cleanStr(raw, '').toUpperCase();
  if (VALID_RULE_SYSTEMS.includes(upper)) {
    if (playMode === 'tower_sim' && !raw) return 'TOWERSIM';
    return upper;
  }
  if (upper.includes('TOWER') || upper.includes('塔模拟')) return 'TOWERSIM';
  if (upper.includes('COC') || upper.includes('克苏鲁')) return 'COC7';
  if (upper.includes('DND') || upper.includes('D&D') || upper.includes('龙与地下城') || upper.includes('奇幻')) return 'DND5E';
  if (upper.includes('INFINITE') || upper.includes('无限') || upper.includes('怪谈') || upper.includes('副本')) return 'INFINITE';
  if (upper.includes('FREE') || upper.includes('悬疑') || upper.includes('自由') || upper.includes('现代')) return 'FREE';
  return playMode === 'classic_trpg' ? 'COC7' : 'TOWERSIM';
}

function normalizeDifficulty(raw) {
  const s = cleanStr(raw, 'regular').toLowerCase();
  if (VALID_DIFFICULTIES.includes(s)) return s;
  if (s.includes('auto') || s.includes('自动') || s.includes('无')) return 'auto';
  if (s.includes('extreme') || s.includes('极难') || s.includes('极限')) return 'extreme';
  if (s.includes('hard') || s.includes('困难') || s.includes('高')) return 'hard';
  return 'regular';
}

function normalizeOpeningSource(raw, fallback = 'synthesized') {
  const s = cleanStr(raw, '').toLowerCase();
  if (VALID_OPENING_SOURCES.includes(s)) return s;
  if (s.includes('adapt') || s.includes('from_text') || s.includes('原文') || s.includes('套用')) {
    return 'adapted_from_text';
  }
  if (s.includes('synth') || s.includes('构思') || s.includes('生成')) {
    return 'synthesized';
  }
  return VALID_OPENING_SOURCES.includes(fallback) ? fallback : 'synthesized';
}

function normalizeObservability(raw, fallback = 'visible') {
  const s = cleanStr(raw, '').toLowerCase();
  if (VALID_OBSERVABILITY.includes(s)) return s;
  if (s.includes('rumor') || s.includes('传闻') || s.includes('提及')) return 'rumor_only';
  if (s.includes('hidden') || s.includes('潜伏') || s.includes('暗处') || s.includes('隐藏')) return 'hidden';
  if (s.includes('visible') || s.includes('可见') || s.includes('在场')) return 'visible';
  return VALID_OBSERVABILITY.includes(fallback) ? fallback : 'visible';
}

function parseChineseNumeral(str) {
  const s = String(str || '').trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const map = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === '十') return 10;
  if (s.includes('十')) {
    const [tens, ones] = s.split('十');
    return (tens ? (map[tens] ?? 1) : 1) * 10 + (ones ? (map[ones] ?? 0) : 0);
  }
  return map[s] ?? NaN;
}

function parseChapterIndexFromText(text, maxIdx = 0) {
  const s = String(text || '');
  const m = s.match(/第\s*([0-9一二三四五六七八九十两]+)\s*[章幕节回卷]/);
  if (!m) return null;
  const num = parseChineseNumeral(m[1]);
  if (!Number.isFinite(num) || num < 1) return null;
  return Math.max(0, Math.min(maxIdx, num - 1));
}

function inferNpcTemporalFields(npc, idx, chapters, defaultLocation) {
  const maxChIdx = Math.max(0, (Array.isArray(chapters) ? chapters.length : 1) - 1);
  const npcLoc = cleanStr(npc?.initialLocation, defaultLocation);

  let appearanceChapterIndex;
  const rawChIdx = npc?.appearanceChapterIndex;
  if (rawChIdx !== undefined && rawChIdx !== null && rawChIdx !== '' && Number.isFinite(Number(rawChIdx))) {
    appearanceChapterIndex = Math.max(0, Math.min(maxChIdx, Math.round(Number(rawChIdx))));
  } else {
    const parsedFromLabel = parseChapterIndexFromText(npc?.firstAppearance, maxChIdx);
    if (parsedFromLabel !== null) {
      appearanceChapterIndex = parsedFromLabel;
    } else if (Array.isArray(chapters) && chapters.length > 0) {
      const matchedIdx = chapters.findIndex(
        (ch) => ch?.location && (ch.location === npcLoc || npcLoc.includes(ch.location) || ch.location.includes(npcLoc))
      );
      appearanceChapterIndex = matchedIdx >= 0 ? matchedIdx : 0;
    } else {
      appearanceChapterIndex = 0;
    }
  }

  const chObj = Array.isArray(chapters) ? chapters[appearanceChapterIndex] : null;
  const fallbackLoc = npcLoc || chObj?.location || defaultLocation;
  const firstAppearance = cleanStr(
    npc?.firstAppearance,
    `第${appearanceChapterIndex + 1}章·${fallbackLoc}`
  );

  const observability = normalizeObservability(npc?.observability, 'visible');

  return {
    firstAppearance,
    appearanceChapterIndex,
    observability
  };
}

function detectHasAdaptableOpening(rawText, mode = 'novel') {
  if (mode === 'summary') return false;
  const text = String(rawText || '').trim();
  if (text.length < 40) return false;

  const outlineMarkers = (text.match(/【(?:故事大纲|背景|设定|人物|梗概)[^】]*】|世界观与背景|核心人物\s*[:：]|三幕推进|设定集|剧情梗概|人物表|百科词条|^\s*[-•*]\s*[\u4e00-\u9fa5A-Za-z]{2,10}[（(]/gm) || []).length;
  const sceneDialogueCues = (text.match(/[“"「『][^”"」』]{4,}[”"」』]|推开|踏入|站在|倚在|低声|冷笑|目光|空气里|窗外|雨夜|冷雾|脚步声|门后/g) || []).length;

  if (outlineMarkers >= 2 && sceneDialogueCues < 3) return false;
  return sceneDialogueCues >= 2 || (outlineMarkers === 0 && text.length >= 80);
}

function buildClassicRuleConfig(ruleSystem) {
  const base = typeof createDefaultRuleConfig === 'function'
    ? createDefaultRuleConfig('classic_trpg')
    : {
        playMode: 'classic_trpg',
        ruleName: '经典跑团规则',
        resolutionStyle: 'd100_skill',
        attributes: [],
        resources: [],
        adaptationNotes: ''
      };

  const preset = RULE_SYSTEM_META[ruleSystem] || RULE_SYSTEM_META.COC7;
  const attrDescMap = {
    STR: '力量：体格、负重与近战爆发',
    DEX: '敏捷：闪避、先攻与精细操作',
    INT: '智力：推理、直觉与逻辑分析',
    POW: '意志：精神韧性与抵抗异常影响',
    APP: '外貌：第一印象与社交魅力',
    EDU: '教育：知识储备与专业背景'
  };
  const dp = preset.defaultPlayer;
  const attributes = Object.entries(dp.attributes || {}).map(([key, val]) => ({
    key,
    label: key,
    desc: attrDescMap[key] || `${key} 核心属性`,
    defaultValue: val
  }));

  const resources = ruleSystem === 'DND5E'
    ? [
        { key: 'stamina', label: '体力', max: 16, defaultValue: 16, color: '#10b981' },
        { key: 'mp', label: '法力(MP)', max: 18, defaultValue: 18, color: '#6366f1' }
      ]
    : [
        { key: 'san', label: '理智(SAN)', max: 99, defaultValue: 65, color: '#8b5cf6' },
        { key: 'mp', label: '魔力(MP)', max: 14, defaultValue: 12, color: '#38bdf8' }
      ];

  return {
    ...base,
    playMode: 'classic_trpg',
    ruleName: preset.label,
    resolutionStyle: 'd100_skill',
    attributes: attributes.length > 0 ? attributes : base.attributes,
    resources,
    adaptationNotes: `经典纯跑团模式（${preset.shortLabel}），保留传统技能百分检定与六部位精细伤势追踪。`
  };
}

/**
 * Returns the SINGLE unified Universal Base RuleConfig ("塔模拟·单一通用基座").
 */
export function getUniversalBaseRuleConfig() {
  if (typeof createDefaultRuleConfig === 'function') {
    return deepClone(createDefaultRuleConfig('tower_sim'));
  }
  return {
    playMode: 'tower_sim',
    ruleName: '塔模拟·泛用叙事规则',
    resolutionStyle: '2d6_tiered',
    attributes: [
      { key: 'physique', label: '体魄', desc: '力量、耐力与承受物理冲击的能力', defaultValue: 6 },
      { key: 'agility', label: '敏捷', desc: '闪避、潜行、反应速度与肢体协调', defaultValue: 6 },
      { key: 'perception', label: '感知', desc: '洞察环境细节、陷阱破绽与暗藏线索', defaultValue: 7 },
      { key: 'will', label: '意志', desc: '抵抗精神侵蚀、恐惧与高塔压迫的定力', defaultValue: 6 },
      { key: 'social', label: '社交', desc: '交涉、说服、察言观色与同盟建立', defaultValue: 6 },
      { key: 'craft', label: '专精', desc: '机关拆解、考据分析与急救实务能力', defaultValue: 6 }
    ],
    resources: [
      { key: 'stamina', label: '精力', max: 12, defaultValue: 12, color: '#22c55e' },
      { key: 'focus', label: '心智', max: 10, defaultValue: 10, color: '#38bdf8' }
    ],
    adaptationNotes:
      '塔模拟单一通用基座：2d6 + 属性修正 - 部位伤势减益（≤6失败 / 7-9代价成功 / 10-11成功 / 12+大成功）+ 六部位解剖血量 + 双动态资源槽。'
  };
}

/**
 * Computes a clean diff between the ONE Universal Base ("塔模拟·单一通用基座") and an adapted RuleConfig.
 */
export function computeUniversalBaseDiff(ruleConfig) {
  const base = getUniversalBaseRuleConfig();
  const current = ruleConfig && typeof ruleConfig === 'object' ? ruleConfig : base;

  const attrDiffs = [];
  const curAttrs = Array.isArray(current.attributes) ? current.attributes : [];
  base.attributes.forEach((baseAttr, idx) => {
    const matched = curAttrs.find((a) => a.key === baseAttr.key) || curAttrs[idx];
    if (!matched) return;
    const renamed = matched.label !== baseAttr.label;
    const valChanged = Number(matched.defaultValue) !== Number(baseAttr.defaultValue);
    attrDiffs.push({
      slotKey: baseAttr.key,
      baseLabel: baseAttr.label,
      adaptedLabel: matched.label,
      baseValue: baseAttr.defaultValue,
      adaptedValue: matched.defaultValue,
      desc: matched.desc,
      changed: renamed || valChanged
    });
  });

  const resDiffs = [];
  const curRes = Array.isArray(current.resources) ? current.resources : [];
  base.resources.forEach((baseRes, idx) => {
    const matched = curRes[idx];
    if (!matched) return;
    const renamed = matched.label !== baseRes.label;
    const rangeChanged = Number(matched.max) !== Number(baseRes.max) || Number(matched.defaultValue) !== Number(baseRes.defaultValue);
    resDiffs.push({
      slotIndex: idx,
      baseLabel: baseRes.label,
      adaptedLabel: matched.label,
      baseRange: `${baseRes.defaultValue}/${baseRes.max}`,
      adaptedRange: `${matched.defaultValue}/${matched.max}`,
      color: matched.color,
      changed: renamed || rangeChanged
    });
  });

  const extraAttrs = curAttrs.slice(base.attributes.length).map((a) => a.label);
  const extraResources = curRes.slice(base.resources.length).map((r) => r.label);

  return {
    baseRuleName: base.ruleName,
    adaptedRuleName: current.ruleName || base.ruleName,
    resolutionStyle: current.resolutionStyle || base.resolutionStyle,
    attrDiffs,
    resDiffs,
    extraAttrs,
    extraResources,
    changedCount:
      attrDiffs.filter((d) => d.changed).length +
      resDiffs.filter((d) => d.changed).length +
      extraAttrs.length +
      extraResources.length
  };
}

/**
 * Starts from the SINGLE unified Universal Base ("塔模拟·单一通用基座") and applies
 * targeted slot-level adaptations for the uploaded novel/summary text.
 */
export function detectAdaptiveRuleConfig(rawText = '', playMode = 'tower_sim', ruleSystem = 'TOWERSIM') {
  const normPlayMode = normalizePlayMode(playMode, ruleSystem);
  const normRule = normalizeRuleSystem(ruleSystem, normPlayMode);

  if (normPlayMode === 'classic_trpg') {
    const preset = RULE_SYSTEM_META[normRule] || RULE_SYSTEM_META.COC7;
    return {
      archetypeId: normRule.toLowerCase(),
      archetypeName: preset.shortLabel,
      ruleConfig: buildClassicRuleConfig(normRule),
      genre: preset.defaultGenre,
      defaultPlayer: deepClone(preset.defaultPlayer),
      clueSkills: [...preset.clueSkills],
      fallbackLocations: ['事件起点的旧厅', '封锁的档案书房', '尘封的核心密室'],
      fallbackNpcs: ['沈书砚', '陆知微', '周延川']
    };
  }

  // ALWAYS start from the ONE SINGLE Universal Base template!
  const baseCfg = getUniversalBaseRuleConfig();
  const text = String(rawText || '');
  let bestOverlay = null;
  let bestScore = 0;

  for (const overlay of UNIVERSAL_BASE_OVERLAYS) {
    const matches = text.match(overlay.keywords);
    const score = matches ? matches.length : 0;
    if (score > bestScore) {
      bestScore = score;
      bestOverlay = overlay;
    }
  }

  if (bestOverlay && bestScore >= 2) {
    const adaptedAttributes = baseCfg.attributes.map((baseAttr) => {
      const ov = bestOverlay.attributeOverlays?.[baseAttr.key];
      if (!ov) return { ...baseAttr };
      return {
        key: baseAttr.key, // Keep canonical Universal Base slot key!
        label: ov.label || baseAttr.label,
        desc: ov.desc || baseAttr.desc,
        defaultValue: ov.defaultValue ?? baseAttr.defaultValue
      };
    });

    const adaptedResources = Array.isArray(bestOverlay.resourceOverlays) && bestOverlay.resourceOverlays.length > 0
      ? deepClone(bestOverlay.resourceOverlays)
      : deepClone(baseCfg.resources);

    const adaptedRuleConfig = {
      ...baseCfg,
      playMode: 'tower_sim',
      ruleName: bestOverlay.ruleName,
      resolutionStyle: '2d6_tiered',
      attributes: adaptedAttributes,
      resources: adaptedResources,
      adaptationNotes: bestOverlay.adaptationSummary
    };

    return {
      archetypeId: bestOverlay.id,
      archetypeName: bestOverlay.themeLabel,
      ruleConfig: adaptedRuleConfig,
      genre: bestOverlay.genre,
      defaultPlayer: deepClone(bestOverlay.defaultPlayer),
      clueSkills: adaptedAttributes.map((a) => a.label).slice(0, 5),
      fallbackLocations: [...bestOverlay.fallbackLocations],
      fallbackNpcs: [...bestOverlay.fallbackNpcs]
    };
  }

  // Keep the untouched SINGLE Universal Base when text is general/unbiased
  const universalPreset = RULE_SYSTEM_META.TOWERSIM;
  return {
    archetypeId: 'universal_base',
    archetypeName: '单一通用基座（标准形态）',
    ruleConfig: baseCfg,
    genre: universalPreset.defaultGenre,
    defaultPlayer: deepClone(universalPreset.defaultPlayer),
    clueSkills: baseCfg.attributes.map((a) => a.label).slice(0, 5),
    fallbackLocations: ['灰雾笼罩的起始大厅', '尘封的档案回廊', '封锁的核心密室'],
    fallbackNpcs: ['沈书砚', '陆知微', '周延川']
  };
}

/**
 * Robustly extracts a JSON object from LLM text output (handles code fences, prose wrappers, trailing commas).
 */
export function extractJsonObject(text) {
  if (!text) return null;
  if (typeof text === 'object') return text;
  const raw = String(text).trim();

  const tryParse = (candidate) => {
    try {
      return JSON.parse(candidate);
    } catch (_) {
      try {
        const repaired = candidate.replace(/,\s*([}\]])/g, '$1');
        return JSON.parse(repaired);
      } catch (__) {
        return null;
      }
    }
  };

  let parsed = tryParse(raw);
  if (parsed && typeof parsed === 'object') return parsed;

  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch && fenceMatch[1]) {
    parsed = tryParse(fenceMatch[1].trim());
    if (parsed && typeof parsed === 'object') return parsed;
  }

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start !== -1 && end > start) {
    parsed = tryParse(raw.slice(start, end + 1));
    if (parsed && typeof parsed === 'object') return parsed;
  }

  return null;
}

function normalizeBodyPartAugments(rawAugments, partKey) {
  if (!Array.isArray(rawAugments)) return [];
  return rawAugments
    .filter((a) => a && typeof a === 'object' && cleanStr(a.name, ''))
    .map((a, idx) => ({
      id: cleanStr(a.id, `aug_${partKey}_${idx + 1}`),
      name: cleanStr(a.name, ''),
      effect: cleanStr(a.effect, ''),
      bonus: Number.isFinite(Number(a.bonus)) ? clamp(a.bonus, -5, 10, 0) : 0
    }));
}

function normalizeBodyParts(rawParts) {
  const base = typeof createDefaultBodyParts === 'function'
    ? deepClone(createDefaultBodyParts())
    : {
        head: { key: 'head', label: '头部', hp: 10, maxHp: 10, status: 'healthy', debuffs: [], augments: [] },
        torso: { key: 'torso', label: '躯干', hp: 16, maxHp: 16, status: 'healthy', debuffs: [], augments: [] },
        leftArm: { key: 'leftArm', label: '左臂', hp: 10, maxHp: 10, status: 'healthy', debuffs: [], augments: [] },
        rightArm: { key: 'rightArm', label: '右臂', hp: 10, maxHp: 10, status: 'healthy', debuffs: [], augments: [] },
        leftLeg: { key: 'leftLeg', label: '左腿', hp: 12, maxHp: 12, status: 'healthy', debuffs: [], augments: [] },
        rightLeg: { key: 'rightLeg', label: '右腿', hp: 12, maxHp: 12, status: 'healthy', debuffs: [], augments: [] }
      };

  for (const key of BODY_PART_ORDER) {
    if (base[key] && !Array.isArray(base[key].augments)) {
      base[key].augments = [];
    }
  }

  if (!rawParts || typeof rawParts !== 'object') return base;

  for (const key of BODY_PART_ORDER) {
    const incoming = rawParts[key];
    if (incoming && typeof incoming === 'object') {
      const def = base[key];
      const maxHp = clamp(incoming.maxHp ?? incoming.hp, 4, 200, def.maxHp);
      const hp = clamp(incoming.hp, 0, maxHp, maxHp);
      base[key] = {
        key,
        label: cleanStr(incoming.label, def.label),
        hp,
        maxHp,
        status: cleanStr(incoming.status, 'healthy'),
        debuffs: Array.isArray(incoming.debuffs) ? incoming.debuffs.map((d) => cleanStr(d, '')).filter(Boolean) : [],
        augments: normalizeBodyPartAugments(incoming.augments, key)
      };
    }
  }
  return base;
}

function normalizeRuleConfigObject(rawCfg, playMode, ruleSystem) {
  const fallback = playMode === 'classic_trpg'
    ? buildClassicRuleConfig(ruleSystem)
    : (typeof createDefaultRuleConfig === 'function'
        ? deepClone(createDefaultRuleConfig('tower_sim'))
        : detectAdaptiveRuleConfig('', 'tower_sim', 'TOWERSIM').ruleConfig);

  if (!rawCfg || typeof rawCfg !== 'object') return fallback;

  const isTowerSim = playMode === 'tower_sim';
  const minVal = isTowerSim ? 1 : 10;
  const maxVal = isTowerSim ? 10 : 95;
  const defAttrVal = isTowerSim ? 6 : 55;

  const rawAttrs = Array.isArray(rawCfg.attributes) ? rawCfg.attributes : [];
  const seenAttrKeys = new Set();
  const attributes = rawAttrs
    .filter((a) => a && typeof a === 'object')
    .map((a, idx) => {
      let key = cleanStr(a.key, `attr_${idx + 1}`).replace(/[^\w\u4e00-\u9fa5]/g, '_');
      if (seenAttrKeys.has(key)) key = `${key}_${idx + 1}`;
      seenAttrKeys.add(key);
      return {
        key,
        label: cleanStr(a.label, key),
        desc: cleanStr(a.desc, `${cleanStr(a.label, key)}相关行动与检定`),
        defaultValue: clamp(a.defaultValue, minVal, maxVal, defAttrVal)
      };
    });

  const rawRes = Array.isArray(rawCfg.resources) ? rawCfg.resources : [];
  const seenResKeys = new Set();
  const defaultColors = ['#10b981', '#8b5cf6', '#38bdf8', '#f59e0b', '#f43f5e'];
  const resources = rawRes
    .filter((r) => r && typeof r === 'object')
    .map((r, idx) => {
      let key = cleanStr(r.key, `res_${idx + 1}`).replace(/[^\w\u4e00-\u9fa5]/g, '_');
      if (seenResKeys.has(key)) key = `${key}_${idx + 1}`;
      seenResKeys.add(key);
      const max = clamp(r.max, 1, 999, 10);
      const defaultValue = clamp(r.defaultValue ?? r.value, 0, max, max);
      return {
        key,
        label: cleanStr(r.label, key),
        max,
        defaultValue,
        color: cleanStr(r.color, defaultColors[idx % defaultColors.length])
      };
    });

  const resolutionStyle = VALID_RESOLUTION_STYLES.includes(rawCfg.resolutionStyle)
    ? rawCfg.resolutionStyle
    : fallback.resolutionStyle;

  return {
    playMode,
    ruleName: cleanStr(rawCfg.ruleName, fallback.ruleName),
    resolutionStyle,
    attributes: attributes.length > 0 ? attributes : fallback.attributes,
    resources: resources.length > 0 ? resources : fallback.resources,
    adaptationNotes: cleanStr(rawCfg.adaptationNotes, fallback.adaptationNotes)
  };
}

function normalizeWebKnowledge(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      query: cleanStr(item.query, '未命名考据词条'),
      summary: cleanStr(item.summary, ''),
      ruleMapping: cleanStr(item.ruleMapping, '已转译为当前模组的世界观与检定机制'),
      sources: cleanStringArray(item.sources, []),
      fetchedAt: cleanStr(item.fetchedAt, new Date().toISOString())
    }))
    .filter((item) => item.summary.length > 0);
}

function normalizeRelationships(rawRel) {
  if (!rawRel) return [];
  if (Array.isArray(rawRel)) {
    return rawRel
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const target = cleanStr(item.target ?? item.name ?? item.character, '');
          const relation = cleanStr(item.relation ?? item.type ?? item.role, '');
          const attitude = cleanStr(item.attitude ?? item.note ?? item.description, '');
          if (!target && !relation && !attitude) return null;
          return {
            ...item,
            target: target || '相关人物',
            relation: relation || '关联人物',
            attitude
          };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (typeof rawRel === 'object') {
    return Object.entries(rawRel)
      .map(([k, v]) => {
        const target = cleanStr(k, '');
        if (!target) return null;
        if (typeof v === 'string') {
          return { target, relation: cleanStr(v, '关联人物'), attitude: '' };
        }
        if (v && typeof v === 'object') {
          return {
            target,
            relation: cleanStr(v.relation ?? v.type, '关联人物'),
            attitude: cleanStr(v.attitude ?? v.note ?? v.description, '')
          };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (typeof rawRel === 'string' && rawRel.trim()) {
    return rawRel
      .split(/[\n;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeRpProfile(rawRp) {
  if (!rawRp || typeof rawRp !== 'object' || Array.isArray(rawRp)) return undefined;

  let surfaceVsInner = '';
  if (typeof rawRp.surfaceVsInner === 'string') {
    surfaceVsInner = rawRp.surfaceVsInner.trim();
  } else if (rawRp.surfaceVsInner && typeof rawRp.surfaceVsInner === 'object') {
    const s = cleanStr(rawRp.surfaceVsInner.surface, '');
    const i = cleanStr(rawRp.surfaceVsInner.inner, '');
    surfaceVsInner = [s ? `表：${s}` : '', i ? `里：${i}` : ''].filter(Boolean).join(' ｜ ');
  }

  let speechPattern = '';
  if (typeof rawRp.speechPattern === 'string') {
    speechPattern = rawRp.speechPattern.trim();
  } else if (rawRp.speechPattern && typeof rawRp.speechPattern === 'object') {
    speechPattern = Object.values(rawRp.speechPattern)
      .map((v) => (Array.isArray(v) ? v.join('、') : cleanStr(v, '')))
      .filter(Boolean)
      .join('；');
  }

  let valuesAndTaboos = '';
  if (typeof rawRp.valuesAndTaboos === 'string') {
    valuesAndTaboos = rawRp.valuesAndTaboos.trim();
  } else if (Array.isArray(rawRp.valuesAndTaboos)) {
    valuesAndTaboos = cleanStringArray(rawRp.valuesAndTaboos, []).join('\n');
  } else if (rawRp.valuesAndTaboos && typeof rawRp.valuesAndTaboos === 'object') {
    const vals = cleanStringArray(rawRp.valuesAndTaboos.values, []);
    const tabs = cleanStringArray(rawRp.valuesAndTaboos.taboos, []);
    valuesAndTaboos = [
      ...vals.map((v) => (v.startsWith('信条') || v.startsWith('价值') ? v : `信条：${v}`)),
      ...tabs.map((t) => (t.startsWith('禁忌') || t.startsWith('底线') ? t : `禁忌：${t}`))
    ].join('\n');
  }

  let rpDirectives = '';
  if (typeof rawRp.rpDirectives === 'string') {
    rpDirectives = rawRp.rpDirectives.trim();
  } else if (Array.isArray(rawRp.rpDirectives)) {
    rpDirectives = cleanStringArray(rawRp.rpDirectives, []).join('\n');
  }

  return {
    ...deepClone(rawRp),
    coreTraits: cleanStringArray(rawRp.coreTraits, []),
    surfaceVsInner,
    speechPattern,
    sampleQuotes: cleanStringArray(rawRp.sampleQuotes, []),
    behavioralPatterns: cleanStringArray(rawRp.behavioralPatterns, []),
    valuesAndTaboos,
    relationships: normalizeRelationships(rawRp.relationships),
    rpDirectives
  };
}

function normalizeLedgerEntries(rawEntries) {
  if (!Array.isArray(rawEntries)) return [];
  return rawEntries
    .map((entry) => {
      if (typeof entry === 'string') return entry.trim();
      if (entry && typeof entry === 'object') {
        const cloned = deepClone(entry);
        if (cloned.segment !== undefined && Number.isFinite(Number(cloned.segment))) {
          cloned.segment = Number(cloned.segment);
        }
        if (cloned.segmentIndex !== undefined && Number.isFinite(Number(cloned.segmentIndex))) {
          cloned.segmentIndex = Number(cloned.segmentIndex);
        }
        return cloned;
      }
      return null;
    })
    .filter(Boolean);
}

function normalizeBehaviorLedger(rawLedger) {
  if (!rawLedger || typeof rawLedger !== 'object' || Array.isArray(rawLedger)) return undefined;

  const segmentIndices = Array.isArray(rawLedger.segmentIndices)
    ? [...new Set(rawLedger.segmentIndices.map((n) => Number(n)).filter((n) => Number.isFinite(n)))].sort((a, b) => a - b)
    : [];
  const actions = normalizeLedgerEntries(rawLedger.actions);
  const quotes = normalizeLedgerEntries(rawLedger.quotes);
  const emotions = normalizeLedgerEntries(rawLedger.emotions);
  const appearances = Number.isFinite(Number(rawLedger.appearances))
    ? Math.max(0, Math.round(Number(rawLedger.appearances)))
    : Math.max(segmentIndices.length, actions.length > 0 || quotes.length > 0 ? 1 : 0);

  return {
    ...deepClone(rawLedger),
    appearances,
    segmentIndices,
    actions,
    quotes,
    emotions
  };
}

function normalizeWebVerification(rawVerify) {
  if (!rawVerify || typeof rawVerify !== 'object' || Array.isArray(rawVerify)) return undefined;

  const cloned = deepClone(rawVerify);
  const rawScore = rawVerify.accuracyScore ?? rawVerify.score ?? rawVerify.confidence;
  const accuracyScore =
    rawScore !== null && rawScore !== undefined && Number.isFinite(Number(rawScore))
      ? clamp(rawScore, 0, 100, null)
      : null;

  const rawSources = Array.isArray(rawVerify.sources) ? rawVerify.sources : [];
  const sources = rawSources
    .map((s) => {
      if (typeof s === 'string') {
        const str = s.trim();
        return str ? { title: str, url: /^https?:\/\//i.test(str) ? str : '' } : null;
      }
      if (s && typeof s === 'object') {
        const title = cleanStr(s.title ?? s.name ?? s.url, '');
        const url = cleanStr(s.url ?? s.link, '');
        if (!title && !url) return null;
        return {
          ...s,
          title: title || url,
          url
        };
      }
      return null;
    })
    .filter(Boolean);

  const suggestedEdits = Array.isArray(rawVerify.suggestedEdits)
    ? cleanStringArray(rawVerify.suggestedEdits, []).join('\n')
    : cleanStr(rawVerify.suggestedEdits, '');

  return {
    ...cloned,
    checked: typeof rawVerify.checked === 'boolean' ? rawVerify.checked : true,
    matched: typeof rawVerify.matched === 'boolean' ? rawVerify.matched : accuracyScore !== null,
    status: cleanStr(rawVerify.status, 'not_found'),
    accuracyScore,
    query: cleanStr(rawVerify.query, ''),
    onlineSummary: cleanStr(rawVerify.onlineSummary ?? rawVerify.summary, ''),
    sources,
    differences: cleanStringArray(rawVerify.differences, []),
    spoilerWarnings: cleanStringArray(rawVerify.spoilerWarnings, []),
    suggestedEdits,
    ...(rawVerify.suggestedPatch && typeof rawVerify.suggestedPatch === 'object'
      ? { suggestedPatch: deepClone(rawVerify.suggestedPatch) }
      : {}),
    verifiedAt: cleanStr(rawVerify.verifiedAt ?? rawVerify.checkedAt, new Date().toISOString())
  };
}

/**
 * Defensively validates and normalizes any AI-generated or user-imported object
 * into a strictly compliant v2.0 TrpgModule matching docs/CONTRACT.md.
 */
export function validateAndNormalizeModule(rawObj) {
  let src = rawObj;
  if (typeof src === 'string') {
    src = extractJsonObject(src) || {};
  }
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    src = {};
  }

  const playMode = normalizePlayMode(src.playMode ?? src.ruleConfig?.playMode, src.ruleSystem);
  const ruleSystem = normalizeRuleSystem(src.ruleSystem, playMode);
  const preset = RULE_SYSTEM_META[ruleSystem] || RULE_SYSTEM_META.TOWERSIM;
  const sourceType = VALID_SOURCE_TYPES.includes(src.sourceType) ? src.sourceType : 'custom';

  const ruleConfig = normalizeRuleConfigObject(src.ruleConfig, playMode, ruleSystem);

  // Normalize playerTemplate (v2: bodyParts + dynamic resources + traits + attributes + skills + inventory)
  const rawPlayer = (src.playerTemplate && typeof src.playerTemplate === 'object') ? src.playerTemplate : {};
  const dp = preset.defaultPlayer;

  const isTowerSim = playMode === 'tower_sim';
  const attrMin = isTowerSim ? 1 : 10;
  const attrMax = isTowerSim ? 10 : 95;

  const rawAttrs = (rawPlayer.attributes && typeof rawPlayer.attributes === 'object') ? rawPlayer.attributes : {};
  const attributes = {};
  for (const attrDef of ruleConfig.attributes) {
    const rawVal = rawAttrs[attrDef.key] ?? rawAttrs[attrDef.label] ?? attrDef.defaultValue;
    attributes[attrDef.key] = clamp(rawVal, attrMin, attrMax, attrDef.defaultValue);
  }
  // Keep any extra explicit numeric attributes if present
  for (const [k, v] of Object.entries(rawAttrs)) {
    if (!(k in attributes) && Number.isFinite(Number(v))) {
      attributes[k] = clamp(v, attrMin, attrMax, attrDefFallback(isTowerSim));
    }
  }

  const rawResObj = (rawPlayer.resources && typeof rawPlayer.resources === 'object' && !Array.isArray(rawPlayer.resources))
    ? rawPlayer.resources
    : {};
  const resources = {};
  for (const resDef of ruleConfig.resources) {
    const existing = rawResObj[resDef.key];
    const max = clamp(existing?.max ?? resDef.max, 1, 999, resDef.max);
    const val = clamp(existing?.value ?? resDef.defaultValue, 0, max, resDef.defaultValue);
    resources[resDef.key] = {
      key: resDef.key,
      label: cleanStr(existing?.label, resDef.label),
      value: val,
      max,
      color: cleanStr(existing?.color, resDef.color)
    };
  }

  const bodyParts = normalizeBodyParts(rawPlayer.bodyParts);

  const skills = {};
  if (rawPlayer.skills && typeof rawPlayer.skills === 'object' && !Array.isArray(rawPlayer.skills)) {
    for (const [k, v] of Object.entries(rawPlayer.skills)) {
      const key = cleanStr(k, '');
      if (key) {
        skills[key] = isTowerSim ? clamp(v, 1, 10, 6) : clamp(v, 5, 99, 50);
      }
    }
  }
  if (Object.keys(skills).length === 0) {
    Object.assign(skills, dp.skills);
  }

  const playerTemplate = {
    name: cleanStr(rawPlayer.name, dp.name),
    occupation: cleanStr(rawPlayer.occupation, dp.occupation),
    traits: cleanStringArray(rawPlayer.traits, dp.traits || ['冷静敏锐']),
    bodyParts,
    resources,
    attributes,
    skills,
    inventory: cleanStringArray(rawPlayer.inventory, dp.inventory)
  };

  // Normalize chapters
  const rawChapters = Array.isArray(src.chapters) ? src.chapters : [];
  const usedChapterIds = new Set();
  let chapters = rawChapters
    .filter((ch) => ch && typeof ch === 'object')
    .map((ch, idx) => {
      let id = cleanStr(ch.id, `ch_${idx + 1}`);
      if (usedChapterIds.has(id)) id = `ch_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`;
      usedChapterIds.add(id);

      const chapterObj = {
        id,
        title: cleanStr(ch.title, `第${idx + 1}章：未命名节点`),
        location: cleanStr(ch.location, idx === 0 ? '起始探索点' : `探索区域 ${idx + 1}`),
        objective: cleanStr(ch.objective, '搜集现场线索并与关键人物交谈，推进事态发展。'),
        gmNotes: cleanStr(ch.gmNotes, '塔灵/守密人提示：保持悬念节奏，根据探索者的检定结果与代价逐步释放真相。'),
        triggerToNext: cleanStr(
          ch.triggerToNext,
          idx === rawChapters.length - 1 ? '完成最终抉择，触发结局分支。' : '获取关键线索或说服关键NPC后推进至下一章节。'
        )
      };

      const endings = cleanStringArray(ch.possibleEndings, []);
      if (endings.length > 0) {
        chapterObj.possibleEndings = endings;
      }
      return chapterObj;
    });

  if (chapters.length === 0) {
    chapters = [
      {
        id: 'ch_1',
        title: '第一章：迷雾初现',
        location: '事件起点的会客厅',
        objective: '了解委托背景，检查现场异常并结识在场人物。',
        gmNotes: '隐藏真相：看似寻常的异变背后隐藏着被刻意抹去的旧案。',
        triggerToNext: '发现第一条核心线索或察觉某位NPC言辞中的矛盾。'
      },
      {
        id: 'ch_2',
        title: '第二章：暗流涌动',
        location: '封锁的档案室',
        objective: '交叉比对各方证词，揭开表面之下隐藏的秘密。',
        gmNotes: '隐藏真相：关键人物各怀鬼胎，真正的幕后动机藏在遗留记录中。',
        triggerToNext: '拼凑出完整时间线并锁定核心禁地。'
      },
      {
        id: 'ch_3',
        title: '第三章：真相与抉择',
        location: '尘封的核心密室',
        objective: '直面事件核心危机，做出决定众人命运的最终选择。',
        gmNotes: '隐藏真相：探索者必须在揭露真相与承担代价之间做出抉择。',
        triggerToNext: '达成结局条件。',
        possibleEndings: [
          '真结局：拨云见日——彻底揭穿真相并化解危机。',
          '普通结局：余烬未熄——虽逃出生天，但仍有隐患潜伏暗处。',
          '坏结局：坠入深渊——被局势反噬，真相随黑夜一同沉寂。'
        ]
      }
    ];
  } else {
    const lastChapter = chapters[chapters.length - 1];
    if (!lastChapter.possibleEndings || lastChapter.possibleEndings.length === 0) {
      lastChapter.possibleEndings = [
        '真结局：揭开全部真相并成功破局。',
        '普通结局：付出一定代价后幸存离场。',
        '坏结局：行动失败，危机失控蔓延。'
      ];
    }
  }

  const defaultLocation = chapters[0].location;

  // Normalize NPCs
  const rawNpcs = Array.isArray(src.npcs) ? src.npcs : [];
  const usedNpcIds = new Set();
  let npcs = rawNpcs
    .filter((npc) => npc && typeof npc === 'object')
    .map((npc, idx) => {
      let id = cleanStr(npc.id, `npc_${idx + 1}`);
      if (usedNpcIds.has(id)) id = `npc_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`;
      usedNpcIds.add(id);

      const publicInfo = cleanStr(npc.publicInfo, '事件相关人士，表面态度配合，似乎对现状颇为忧虑。');
      const knownFacts = cleanStringArray(npc.knownFacts, [
        publicInfo,
        `知晓${defaultLocation}近日发生过异常动静。`
      ]);

      const rpProfile = normalizeRpProfile(npc.rpProfile);
      const behaviorLedger = normalizeBehaviorLedger(npc.behaviorLedger);
      const webVerification = normalizeWebVerification(npc.webVerification);
      const initialLocation = cleanStr(npc.initialLocation, chapters[idx % chapters.length]?.location || defaultLocation);
      const temporal = inferNpcTemporalFields({ ...npc, initialLocation }, idx, chapters, defaultLocation);

      return {
        id,
        name: cleanStr(npc.name, `未知人物 ${idx + 1}`),
        role: cleanStr(npc.role, '关键见证者'),
        appearance: cleanStr(npc.appearance, '神色略显疲惫，衣着整洁但细节处透着仓促。'),
        personality: cleanStr(npc.personality, '谨慎克制，对外人保有一定戒心。'),
        speechStyle: cleanStr(npc.speechStyle, '语速平缓，措辞委婉，遇到敏感问题会刻意停顿。'),
        publicInfo,
        secret: cleanStr(npc.secret, '其实隐瞒了一段与事件起因直接相关的过往，不到万不得已不会吐露。'),
        knownFacts,
        initialLocation,
        affection: clamp(npc.affection, -100, 100, 0),
        firstAppearance: temporal.firstAppearance,
        appearanceChapterIndex: temporal.appearanceChapterIndex,
        observability: temporal.observability,
        ...(rpProfile ? { rpProfile } : {}),
        ...(behaviorLedger ? { behaviorLedger } : {}),
        ...(webVerification ? { webVerification } : {})
      };
    });

  if (npcs.length === 0) {
    npcs = [
      {
        id: 'npc_1',
        name: '周管家',
        role: '现场接待人',
        appearance: '身着深灰旧式大衣的中年人，眼神时刻留意四周动静。',
        personality: '表面彬彬有礼，实则守口如瓶。',
        speechStyle: '敬语不断，但总在关键细节处巧妙转移话题。',
        publicInfo: '负责打理此地日常事务，声称一切异常都是从三天前的雨夜开始的。',
        secret: '雨夜当晚他曾亲眼目睹有人潜入禁区，但因收受胁迫不敢声张。',
        knownFacts: [
          '三天前的雨夜发生过停电与怪响',
          '知道禁区钥匙的备用存放位置',
          '并不清楚幕后黑手的真实目的'
        ],
        initialLocation: defaultLocation,
        affection: 5,
        firstAppearance: `第1章·${defaultLocation}`,
        appearanceChapterIndex: 0,
        observability: 'visible'
      }
    ];
  }

  // Normalize clues
  const rawClues = Array.isArray(src.clues) ? src.clues : [];
  const usedClueIds = new Set();
  const fallbackSkill = isTowerSim
    ? (ruleConfig.attributes[2]?.label || ruleConfig.attributes[0]?.label || '洞察')
    : (preset.clueSkills[0] || '侦查');

  let clues = rawClues
    .filter((c) => c && typeof c === 'object')
    .map((c, idx) => {
      let id = cleanStr(c.id, `clue_${idx + 1}`);
      if (usedClueIds.has(id)) id = `clue_${idx + 1}_${Math.random().toString(36).slice(2, 5)}`;
      usedClueIds.add(id);

      const difficulty = normalizeDifficulty(c.difficulty);
      const reqSkill = cleanStr(c.requiredSkill, difficulty === 'auto' ? '无' : fallbackSkill);

      return {
        id,
        title: cleanStr(c.title, `线索 ${idx + 1}`),
        location: cleanStr(c.location, chapters[idx % chapters.length]?.location || defaultLocation),
        requiredSkill: reqSkill,
        difficulty,
        description: cleanStr(c.description, '一件不起眼却与当前谜团紧密相连的物证。'),
        gmTruth: cleanStr(c.gmTruth, '隐藏真相：此线索可直接戳穿某位关键人物的谎言，并指引下一处探索地点。')
      };
    });

  if (clues.length === 0) {
    clues = [
      {
        id: 'clue_1',
        title: '被撕去一半的残页',
        location: defaultLocation,
        requiredSkill: fallbackSkill,
        difficulty: 'regular',
        description: '夹在旧书缝隙中的手写纸页，字迹潦草，记录着一个异常的日期与人名缩写。',
        gmTruth: '隐藏真相：这是事件爆发前夜留下的警告，指向第二章隐藏的秘密区域。'
      }
    ];
  }

  const candidate = {
    id: cleanStr(src.id, genId('mod')),
    title: cleanStr(src.title, '未命名塔模拟剧本'),
    playMode,
    ruleSystem,
    ruleConfig,
    genre: cleanStr(src.genre, preset.defaultGenre),
    summary: cleanStr(src.summary, '一段迷雾重重的沉浸式类跑团冒险故事，等待探索者揭开被掩埋的真相。'),
    worldSetting: cleanStr(src.worldSetting, '在这片表面平静却暗流涌动的世界里，异常事件悄然发生，各方势力与秘密交织在一起。'),
    openingNarration: cleanStr(
      src.openingNarration,
      `夜色渐深，你踏入了「${defaultLocation}」。空气中弥漫着微妙的不安气息，一段注定改变众人命运的旅程就此拉开序幕……`
    ),
    openingSource: normalizeOpeningSource(src.openingSource, 'synthesized'),
    timelineAnchor: cleanStr(src.timelineAnchor, ''),
    sourceType,
    createdAt: cleanStr(src.createdAt, new Date().toISOString()),
    webKnowledge: normalizeWebKnowledge(src.webKnowledge),
    playerTemplate,
    chapters,
    npcs,
    clues
  };

  if (typeof normalizeModuleV2 === 'function') {
    const normalized = normalizeModuleV2(candidate);
    // Preserve our carefully sanitized ruleConfig / webKnowledge / playMode / openingSource / timelineAnchor / bodyParts.augments / NPC temporal & RP fields
    return {
      ...normalized,
      playMode: candidate.playMode,
      ruleSystem: candidate.ruleSystem,
      ruleConfig: candidate.ruleConfig,
      openingSource: candidate.openingSource,
      timelineAnchor: candidate.timelineAnchor,
      webKnowledge: candidate.webKnowledge,
      playerTemplate: {
        ...normalized.playerTemplate,
        ...candidate.playerTemplate,
        bodyParts: candidate.playerTemplate.bodyParts
      },
      npcs: candidate.npcs
    };
  }

  return candidate;
}

function attrDefFallback(isTowerSim) {
  return isTowerSim ? 6 : 50;
}

/**
 * Splits long text into ~chunkSize character chunks (max maxChunks).
 */
export function chunkText(rawText, chunkSize = 2500, maxChunks = 6) {
  const cleaned = String(rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];
  if (cleaned.length <= chunkSize) return [cleaned];

  const paragraphs = cleaned.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const allChunks = [];
  let buffer = '';

  for (const para of paragraphs) {
    if (para.length > chunkSize) {
      if (buffer) {
        allChunks.push(buffer);
        buffer = '';
      }
      for (let i = 0; i < para.length; i += chunkSize) {
        allChunks.push(para.slice(i, i + chunkSize));
      }
      continue;
    }

    if ((buffer.length + para.length + 1) > chunkSize && buffer.length > 0) {
      allChunks.push(buffer);
      buffer = para;
    } else {
      buffer = buffer ? `${buffer}\n${para}` : para;
    }
  }
  if (buffer) allChunks.push(buffer);

  if (allChunks.length <= maxChunks) return allChunks;

  const selected = [];
  for (let i = 0; i < maxChunks; i++) {
    const idx = Math.round((i * (allChunks.length - 1)) / (maxChunks - 1));
    selected.push(allChunks[idx]);
  }
  return selected;
}

// ============================================================================
// Crisp & Smart Offline Chinese/English Text Analyzer
// ============================================================================

const CN_STOPWORDS = new Set([
  '一个', '这个', '那个', '我们', '他们', '她们', '自己', '什么', '没有', '已经',
  '但是', '然而', '因为', '所以', '如果', '虽然', '不过', '于是', '突然', '终于',
  '其实', '只是', '仿佛', '似乎', '这里', '那里', '现在', '时候', '事情', '地方',
  '声音', '眼神', '目光', '脸色', '空气', '黑暗', '光芒', '真相', '秘密', '故事',
  '第一章', '第二章', '第三章', '第一幕', '第二幕', '第三幕', '大纲', '总结',
  '背景', '简介', '人物', '地点', '调查', '线索', '案件', '世界', '时间', '命运',
  '记忆', '所有人', '没有人', '一切', '众人', '有人', '大家', '少年', '少女', '女子',
  '男子', '老人', '身影', '此时', '此刻', '片刻', '随后', '接着', '只见', '却见',
  '忽然', '猛地', '缓缓', '微微', '悄然', '渐渐', '世界观', '核心人物', '主线冲突',
  '规则', '探索者', '调查员', '主角', '副本', '列车上', '空气里', '话音未落', '窗外',
  '远处', '深处', '角落', '眼前', '背后', '心中', '手中', '脚下', '身旁', '门外',
  '如今', '当年', '曾经', '原本', '必须', '可以', '不能', '不要', '无法', '开始',
  '最后', '最终', '一直', '一起', '一边', '一面', '不仅', '而且', '甚至', '或者'
]);

const EN_STOPWORDS = new Set([
  'The', 'This', 'That', 'There', 'Their', 'They', 'When', 'Where', 'While', 'With',
  'From', 'Into', 'After', 'Before', 'Chapter', 'Part', 'Act', 'Scene', 'Summary',
  'Story', 'Novel', 'However', 'Suddenly', 'Finally', 'Because', 'Although', 'Inside',
  'Outside', 'Night', 'Morning', 'Evening', 'Blood', 'Shadow', 'Secret', 'Truth', 'TowerSim'
]);

const EXPANDED_CN_SURNAMES =
  '王李张刘陈杨黄赵周吴徐孙朱马胡郭林何高梁郑罗宋谢唐韩曹许邓萧冯曾程蔡彭潘袁于董余苏叶吕魏蒋田杜丁沈姜范江傅钟卢汪戴崔任陆廖姚方金邱夏谭韦贾邹石熊孟秦阎薛侯雷白龙段郝孔邵史毛常万顾赖武康贺严尹钱施牛洪龚温纪季霍裴楚莫卫宁晏池祁景容虞洛凌沐云墨风花慕司上南东';

function isValidCnNameCandidate(cand) {
  if (!cand || cand.length < 2 || cand.length > 6) return false;
  if (CN_STOPWORDS.has(cand)) return false;
  if (/[的了是在有和与把被向往从对说看想让给去来上中下里外前后左右这那每各都也还就又很更最之乎者也吗呢吧啊呀]/.test(cand)) {
    return false;
  }
  if (/^[0-9一二三四五六七八九十零百千万第]/.test(cand)) return false;
  return true;
}

function analyzeSourceTextOffline(rawText, titleHint) {
  const text = String(rawText || '').replace(/\r\n/g, '\n').trim();
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  // 1. Extract title candidate
  let extractedTitle = cleanStr(titleHint, '');
  if (!extractedTitle) {
    const bookTitleMatch = text.match(/《([^《》]{2,26})》/);
    const bracketTitleMatch = text.match(/【(?:故事大纲|原著|剧本|背景)?[:：]?\s*([^【】]{2,26})】/);
    if (bookTitleMatch) {
      extractedTitle = bookTitleMatch[1].trim();
    } else if (bracketTitleMatch) {
      extractedTitle = bracketTitleMatch[1].trim();
    } else if (lines[0] && lines[0].length <= 28 && !/[。！？，,]$/.test(lines[0])) {
      extractedTitle = lines[0].replace(/^[#\s【\[]+|[】\]]+$/g, '').trim();
    }
  }

  // 2. Extract candidate character names (structured lists + titles + dialogue + expanded surnames + English)
  const nameScores = new Map();
  const nameRoles = new Map();
  const addName = (name, weight = 1, role = '') => {
    const n = String(name || '').trim().replace(/^[·\-—*•\d.\s]+/, '');
    if (!n || n.length < 2 || n.length > 18) return;
    if (CN_STOPWORDS.has(n) || EN_STOPWORDS.has(n)) return;
    if (/^[0-9\W]+$/.test(n)) return;
    if (/[\u4e00-\u9fa5]/.test(n) && !isValidCnNameCandidate(n)) return;
    nameScores.set(n, (nameScores.get(n) || 0) + weight);
    if (role && !nameRoles.has(n)) {
      nameRoles.set(n, role.trim());
    }
  };

  let m;

  // 2a. Structured outline character entries: "- 苏明澈（列车长）：..." or "1. 林砚(调查员):"
  const structuredCharRegex = /(?:^|\n)\s*[-•*·\d.、]+\s*([\u4e00-\u9fa5A-Za-z]{2,10})\s*[（(]([^）)\n]{1,18})[）)]\s*[:：]/g;
  while ((m = structuredCharRegex.exec(text)) !== null) {
    addName(m[1], 10, m[2]);
  }

  // 2b. Explicit label lines: "主角：陈平安" / "师父：清微道长"
  const labeledCharRegex = /(?:主角|人物|角色|NPC|导师|反派|委托人|同伴)\s*[:：]\s*([\u4e00-\u9fa5A-Za-z]{2,8})/g;
  while ((m = labeledCharRegex.exec(text)) !== null) {
    addName(m[1], 8);
  }

  // 2c. Explicit Chinese role/title patterns e.g. 沈医生, 顾教授, 艾琳小姐, 老周, 青云长老, 苏师姐
  const titleRoleRegex = /([\u4e00-\u9fa5]{1,3}(?:医生|教授|警官|侦探|先生|小姐|女士|船长|管家|神父|修女|馆长|老板|队长|法师|骑士|大师|道长|长老|师尊|师兄|师姐|师弟|师妹|掌门|宗主|公爵|伯爵|夫人|院长|博士|记者|律师|掌柜|捕头|镖师|大夫|爵士|列车长))/g;
  while ((m = titleRoleRegex.exec(text)) !== null) {
    const cand = m[1].replace(/^(?:代理|老|年轻的|那位|这位|神秘|失踪)/, '');
    if (cand.length >= 2) addName(cand, 5);
  }

  // 2d. Dialogue & action attribution in Chinese
  const dialogueRegex = /(?:^|[，。！？：“”\n\s])([\u4e00-\u9fa5]{2,3})(?:说道|问道|低声|冷笑|笑道|叹道|喊道|开口|回答|推开|俯身|倚在|站在|盯着|转身|摇头|点头|皱眉|沉默|拿出|递过|握紧|拔出|冷声|轻声|沉声|压低声音|缓缓道)/g;
  while ((m = dialogueRegex.exec(text)) !== null) {
    addName(m[1], 4);
  }

  // 2e. Expanded Chinese surname + 1-2 given name chars
  const surnameRegex = new RegExp(`([${EXPANDED_CN_SURNAMES}])([\\u4e00-\\u9fa5]{1,2})`, 'g');
  const surnameHits = new Map();
  while ((m = surnameRegex.exec(text)) !== null) {
    const candidate = m[1] + m[2];
    if (isValidCnNameCandidate(candidate)) {
      surnameHits.set(candidate, (surnameHits.get(candidate) || 0) + 1);
    }
  }
  for (const [cand, count] of surnameHits.entries()) {
    if (count >= 2) {
      addName(cand, count * 3);
    } else if (cand.length === 3 && count === 1) {
      // 3-char Chinese names are far less likely to be accidental common words
      addName(cand, 2);
    }
  }

  // 2f. English proper names
  const enNameRegex = /\b([A-Z][a-z]{2,12}(?:\s+[A-Z][a-z]{2,12})?)\b/g;
  while ((m = enNameRegex.exec(text)) !== null) {
    const cand = m[1];
    if (!EN_STOPWORDS.has(cand.split(' ')[0])) {
      addName(cand, 3);
    }
  }

  const rankedNames = [...nameScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([n]) => n)
    .filter((n, idx, arr) => !arr.some((other, j) => j < idx && (other.includes(n) || n.includes(other))))
    .slice(0, 6);

  // 3. Extract candidate locations (cleanly stripped of verb/preposition prefixes)
  const locationSet = new Set();
  const cnLocRegex = /([\u4e00-\u9fa50-9]{1,6}(?:古堡|庄园|书房|大厅|地下室|教堂|医院|旅馆|码头|车站|地铁站|车厢|餐车|机车头|学院|图书馆|藏经阁|山门|宗门|秘境|洞府|剑冢|森林|村庄|小镇|密室|酒吧|黑市|公寓|钟楼|灯塔|实验室|中继站|船舱|墓园|宫殿|酒馆|客栈|遗迹|大厦|剧院|博物馆|诊所|山谷|阁楼|酒窖|港口|庭院|祭坛|走廊|回廊|病房|别墅|站台|档案间))/g;
  while ((m = cnLocRegex.exec(text)) !== null) {
    const loc = m[1]
      .replace(/^(?:在|到|从|向|于|这|那|个|座|间|入|进|出|往|沿|着|的|了|和|与|通往|进入|前往|停靠在|锁在|站在)/, '')
      .trim();
    if (loc.length >= 2 && loc.length <= 12 && !/^[的了是在]/.test(loc)) {
      locationSet.add(loc);
    }
  }
  const enLocRegex = /\b(?:the\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\s+(?:Manor|House|Castle|Library|Church|Hotel|Station|Tower|Forest|Village|Clinic|Museum|Harbor|Inn|Tavern|Ruins|Hall|Lab|Island|Sector|District))\b/g;
  while ((m = enLocRegex.exec(text)) !== null) {
    locationSet.add(m[1]);
  }
  const locations = [...locationSet].slice(0, 6);

  // 4. Extract crisp dramatic / clue sentences
  const sentences = text
    .split(/[。！？!?\n]+/)
    .map((s) => s.replace(/^[\s\-•*·\d.、]+/, '').trim())
    .filter((s) => s.length >= 12 && s.length <= 150 && !/^【.*】$/.test(s));

  const tensionKeywords = /秘密|失踪|死亡|谋杀|日记|信件|钥匙|鲜血|诅咒|仪式|线索|档案|真相|阴影|凶手|任务|规则|封印|遗物|背叛|诡异|异象|预言|怪物|宝藏|密道|灵气|心魔|黑冰|芯片|义体|禁制|阵法|机芯|手稿|密匣|车票|篡改|secret|murder|missing|diary|letter|key|blood|curse|ritual|clue|truth|shadow|monster|rule/i;
  const keySentences = sentences.filter((s) => tensionKeywords.test(s));
  const representativeSentences = keySentences.length >= 3
    ? keySentences.slice(0, 6)
    : [...keySentences, ...sentences.filter((s) => !keySentences.includes(s))].slice(0, 6);

  // 5. Extract crisp candidate objects/items (strip verbs & quantifiers cleanly!)
  const itemMatches = new Set();
  const cnItemRegex = /([‘'“"「『]?[\u4e00-\u9fa5]{1,5}(?:日记|信件|钥匙|怀表|照片|档案|残页|手稿|契约|戒指|徽章|匕首|地图|录音|录像|画作|账本|药瓶|法典|护符|玉佩|玉简|石碑|笔记本|密匣|车票|相机|芯片|丹药|令牌|飞剑|长剑|古钟|齿轮|扳手))/g;
  while ((m = cnItemRegex.exec(text)) !== null) {
    let item = m[1]
      .replace(/^[‘'“"「『]+|[’'”"」』]+$/g, '')
      .replace(/^(?:拿着|握着|攥着|带着|藏着|留下的|遗留的|发现了|找到|一本|一封|一把|一块|一张|一份|一枚|一台|半页|那本|那封|那个|那枚|这本|这封|旧的|新的|的|着|了|与|和)/g, '')
      .replace(/^(?:的|着|了|把|将|被|在|里|中|上|下)/, '')
      .trim();
    if (item.length >= 2 && item.length <= 10 && !CN_STOPWORDS.has(item)) {
      itemMatches.add(item);
    }
  }
  const items = [...itemMatches].slice(0, 6);

  // 6. Extract potential search terms (IP names, quoted lore terms, rare proper concepts)
  const searchTermCandidates = [];
  if (extractedTitle) searchTermCandidates.push(extractedTitle);
  const quotedTermRegex = /[‘'“"「『《]([\u4e00-\u9fa5A-Za-z0-9·]{2,16})[’'”"」』》]/g;
  while ((m = quotedTermRegex.exec(text)) !== null) {
    const term = m[1].trim();
    if (term.length >= 2 && !CN_STOPWORDS.has(term) && !searchTermCandidates.includes(term)) {
      searchTermCandidates.push(term);
    }
  }
  for (const loc of locations.slice(0, 2)) {
    if (!searchTermCandidates.includes(loc)) searchTermCandidates.push(loc);
  }
  for (const item of items.slice(0, 2)) {
    if (!searchTermCandidates.includes(item)) searchTermCandidates.push(item);
  }

  return {
    extractedTitle,
    names: rankedNames,
    nameRoles: Object.fromEntries(nameRoles.entries()),
    locations,
    sentences: representativeSentences,
    items,
    searchTerms: searchTermCandidates.slice(0, 4),
    snippetStart: sentences[0] || smartTruncate(text, 80),
    snippetMid: sentences[Math.floor(sentences.length / 2)] || smartTruncate(text, 80),
    snippetEnd: sentences[sentences.length - 1] || smartTruncate(text.slice(-100), 80),
    charCount: text.length
  };
}

// ============================================================================
// Stage 2: Live Web Search & Rule Conversion Helper
// ============================================================================

function buildSearchQueries({ rawText, analysis, titleHint, searchKeywords, archetype }) {
  const queries = [];
  const pushUnique = (q) => {
    const cleaned = cleanStr(q, '');
    if (cleaned.length >= 2 && !queries.includes(cleaned)) {
      queries.push(cleaned);
    }
  };

  // 1. User-supplied custom search keywords take top priority
  if (searchKeywords && String(searchKeywords).trim()) {
    String(searchKeywords)
      .split(/[,，;；\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3)
      .forEach(pushUnique);
  }

  // 2. Title hint / book title / IP concept
  if (queries.length < 2 && titleHint) {
    pushUnique(`${titleHint} 世界观 设定`);
  } else if (queries.length < 2 && analysis.extractedTitle) {
    pushUnique(`${analysis.extractedTitle} 设定 背景`);
  }

  // 3. Quoted proper nouns / rare terms from text
  for (const term of analysis.searchTerms || []) {
    if (queries.length >= 2) break;
    if (term !== titleHint && term !== analysis.extractedTitle) {
      pushUnique(`${term} ${archetype?.archetypeName || ''} 设定`.trim());
    }
  }

  // 4. Fallback if text is very short/brief
  if (queries.length === 0 && rawText.trim().length > 0) {
    pushUnique(smartTruncate(rawText, 24).replace(/…$/, ''));
  }

  return queries.slice(0, 3);
}

function mapSnippetToRuleMechanics(query, snippets, ruleConfig) {
  const attrLabels = (ruleConfig?.attributes || []).map((a) => a.label).slice(0, 3).join('/');
  const resLabels = (ruleConfig?.resources || []).map((r) => r.label).join('/');
  const combined = snippets.map((s) => `${s.title} ${s.snippet}`).join(' ');

  let focusHint = `关联检定属性【${attrLabels || '洞察/意志'}】，失败或代价成功时消耗【${resLabels || '精力/心智'}】`;
  if (/伤|血|战|毒|击|裂|陷阱|爆炸|袭击|痛/.test(combined)) {
    focusHint += '，并触发对应解剖部位（躯干/四肢/头部）的精准伤势与减速/失能减益。';
  } else if (/秘密|传说|历史|档案|仪式|符文|古|真相|组织/.test(combined)) {
    focusHint += '，可转化为模组内的隐藏考据线索、NPC 秘密与特性加值。';
  } else {
    focusHint += '，已融合进当前模组的世界观规则注释与角色初始特性。';
  }

  return `【${ruleConfig?.ruleName || '塔模拟通用规则'}转译】词条「${query}」：${focusHint}`;
}

async function runWebResearchStage({
  rawText,
  analysis,
  titleHint,
  searchKeywords,
  archetype,
  forgeProfileId,
  onStatus
}) {
  const queries = buildSearchQueries({ rawText, analysis, titleHint, searchKeywords, archetype });
  if (queries.length === 0 || typeof webSearch !== 'function') {
    return {
      webKnowledge: [],
      convertedTraits: [],
      convertedClues: [],
      extraAdaptationNote: '',
      searchedCount: 0,
      hitCount: 0
    };
  }

  const rawResearchBundle = [];
  let hitCount = 0;

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    onStatus?.(`正在联网检索 (${i + 1}/${queries.length})：「${q}」...`);
    try {
      const res = await webSearch(q, 3);
      if (res && res.ok && Array.isArray(res.results) && res.results.length > 0) {
        hitCount += res.results.length;
        rawResearchBundle.push({
          query: q,
          source: res.source || 'web',
          results: res.results.slice(0, 3)
        });
      }
    } catch (_) {
      // Gracefully ignore single-query network failure
    }
  }

  if (rawResearchBundle.length === 0) {
    return {
      webKnowledge: [],
      convertedTraits: [],
      convertedClues: [],
      extraAdaptationNote: '',
      searchedCount: queries.length,
      hitCount: 0
    };
  }

  const nowIso = new Date().toISOString();
  const webKnowledge = rawResearchBundle.map((bundle) => {
    const summaryText = bundle.results
      .map((r) => `${cleanStr(r.title, '')}${r.snippet ? `：${smartTruncate(r.snippet, 90)}` : ''}`)
      .filter(Boolean)
      .join('；');

    return {
      query: bundle.query,
      summary: smartTruncate(summaryText, 240),
      ruleMapping: mapSnippetToRuleMechanics(bundle.query, bundle.results, archetype.ruleConfig),
      sources: bundle.results.map((r) => cleanStr(r.url || r.title, '')).filter(Boolean),
      fetchedAt: nowIso
    };
  });

  // If real LLM is bound, use it to translate web snippets into crisp rule mechanics
  let convertedTraits = [];
  let convertedClues = [];
  let extraAdaptationNote = '';

  if (forgeProfileId) {
    try {
      onStatus?.(`检索命中 ${hitCount} 条资料，正在调用工坊引擎转译为「${archetype.ruleConfig.ruleName}」规则要素...`);
      const convRes = await callLLM({
        profileId: forgeProfileId,
        systemPrompt: [
          '你是塔模拟（TowerSim）规则转译设计师。',
          '请将联网检索到的参考资料，转译为当前模组规则可直接游玩的机械要素（禁止生硬照抄百科，必须融入规则检定、资源消耗、部位风险或线索）。',
          '严格只输出合法 JSON 对象：',
          '{',
          '  "ruleMappings": [{"query":"词条","summary":"120字内精炼设定摘要","ruleMapping":"如何映射到当前属性/资源/部位伤害的规则说明"}],',
          '  "adaptationNote": "一段简短的规则适配补充说明",',
          '  "bonusTraits": ["特性1", "特性2"],',
          '  "bonusClue": {"title":"考据线索名","requiredSkill":"检定属性或技能名","difficulty":"regular","description":"线索描述","gmTruth":"守密人真相"}',
          '}'
        ].join('\n'),
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              currentRule: archetype.ruleConfig,
              webResults: rawResearchBundle
            }, null, 2)
          }
        ],
        jsonMode: true,
        temperature: 0.4
      });

      if (convRes && !convRes.usedMock) {
        const parsed = extractJsonObject(convRes.text);
        if (parsed) {
          if (Array.isArray(parsed.ruleMappings) && parsed.ruleMappings.length > 0) {
            parsed.ruleMappings.forEach((rm, idx) => {
              if (webKnowledge[idx]) {
                webKnowledge[idx].summary = cleanStr(rm.summary, webKnowledge[idx].summary);
                webKnowledge[idx].ruleMapping = cleanStr(rm.ruleMapping, webKnowledge[idx].ruleMapping);
              }
            });
          }
          if (parsed.adaptationNote) extraAdaptationNote = cleanStr(parsed.adaptationNote, '');
          if (Array.isArray(parsed.bonusTraits)) {
            convertedTraits = parsed.bonusTraits.map((t) => cleanStr(t, '')).filter(Boolean).slice(0, 2);
          }
          if (parsed.bonusClue && typeof parsed.bonusClue === 'object' && parsed.bonusClue.title) {
            convertedClues.push(parsed.bonusClue);
          }
        }
      }
    } catch (_) {
      // Keep deterministic rule mapping already built in webKnowledge
    }
  }

  // Deterministic offline bonus trait & lore clue when LLM didn't generate them
  if (convertedTraits.length === 0 && webKnowledge.length > 0) {
    const firstTopic = webKnowledge[0].query.split(/\s+/)[0].slice(0, 8);
    convertedTraits.push(`考据洞察·${firstTopic}`);
  }
  if (convertedClues.length === 0 && webKnowledge.length > 0) {
    const first = webKnowledge[0];
    convertedClues.push({
      title: `考据密录：${smartTruncate(first.query, 16)}`,
      requiredSkill: archetype.clueSkills?.[0] || '洞察',
      difficulty: 'regular',
      description: `一段与「${first.query}」相互印证的稀缺记载：${smartTruncate(first.summary, 88)}`,
      gmTruth: `联网考据转译真相：${first.ruleMapping}`
    });
  }
  if (!extraAdaptationNote && webKnowledge.length > 0) {
    extraAdaptationNote = `已结合 ${webKnowledge.length} 组联网考据词条补全模糊设定，并将其转译为当前规则的检定与代价机制。`;
  }

  return {
    webKnowledge,
    convertedTraits,
    convertedClues,
    extraAdaptationNote,
    searchedCount: queries.length,
    hitCount
  };
}

// ============================================================================
// Rich Offline Demo Module Builder (v2.0)
// ============================================================================

function buildRichOfflineModule({
  rawText,
  mode,
  playMode,
  ruleSystem,
  titleHint,
  timelineAnchor = '',
  archetype,
  analysis,
  researchResult
}) {
  const normPlayMode = normalizePlayMode(playMode, ruleSystem);
  const normRule = normalizeRuleSystem(ruleSystem, normPlayMode);
  const info = analysis || analyzeSourceTextOffline(rawText, titleHint);
  const arch = archetype || detectAdaptiveRuleConfig(rawText, normPlayMode, normRule);

  const loc1 = info.locations[0] || arch.fallbackLocations[0] || '起始探索厅';
  const loc2 = info.locations[1] || arch.fallbackLocations[1] || '封锁档案室';
  const loc3 = info.locations[2] || arch.fallbackLocations[2] || '核心禁地密室';

  const npcName1 = info.names[0] || arch.fallbackNpcs[0] || '沈书砚';
  const npcName2 = info.names[1] || arch.fallbackNpcs[1] || '陆知微';
  const npcName3 = info.names[2] || arch.fallbackNpcs[2] || '周延川';

  const npcRole1 = info.nameRoles?.[npcName1] || '表面委托人 / 知情者';
  const npcRole2 = info.nameRoles?.[npcName2] || '关键涉事者 / 守密人';
  const npcRole3 = info.nameRoles?.[npcName3] || '神秘旁观者 / 暗线推手';

  const item1 = info.items[0] || '残缺的手写日志';
  const item2 = info.items[1] || '加密的旧档案';
  const item3 = info.items[2] || '刻着暗纹的旧信物';
  const item4 = info.items[3] || '未寄出的警告信';

  const modeLabel = mode === 'summary' ? '大纲扩写' : '原著切片';
  const title = info.extractedTitle
    ? `${info.extractedTitle}`
    : `${loc1}的未解谜局`;

  const s0 = smartTruncate(info.sentences[0] || info.snippetStart, 56);
  const s1 = smartTruncate(info.sentences[1] || info.snippetMid, 56);
  const s2 = smartTruncate(info.sentences[2] || info.snippetEnd, 56);
  const s3 = smartTruncate(info.sentences[3] || s1, 56);

  const skills = arch.clueSkills;
  const ruleConfig = deepClone(arch.ruleConfig);
  if (researchResult?.extraAdaptationNote) {
    ruleConfig.adaptationNotes = `${ruleConfig.adaptationNotes}\n${researchResult.extraAdaptationNote}`;
  }

  // Build v2 playerTemplate aligned with ruleConfig
  const basePlayer = deepClone(arch.defaultPlayer);
  const attrMap = {};
  for (const attr of ruleConfig.attributes) {
    attrMap[attr.key] = attr.defaultValue;
  }
  const resMap = {};
  for (const res of ruleConfig.resources) {
    resMap[res.key] = {
      key: res.key,
      label: res.label,
      value: res.defaultValue,
      max: res.max,
      color: res.color
    };
  }
  const traits = [
    ...(basePlayer.traits || ['临危不乱']),
    ...(researchResult?.convertedTraits || [])
  ].slice(0, 5);

  const clues = [
    {
      id: 'clue_1',
      title: item1,
      location: loc1,
      requiredSkill: skills[0] || '洞察',
      difficulty: 'regular',
      description: `在「${loc1}」角落发现的物证，表面留有匆忙涂改的痕迹，隐约映证着：“${s0}”。`,
      gmTruth: `隐藏真相：细节与${npcName1}的说法存在明显时间差，证明其早于公开宣称的时间便知晓异变。`
    },
    {
      id: 'clue_2',
      title: item2,
      location: loc2,
      requiredSkill: skills[1] || skills[0] || '洞察',
      difficulty: 'hard',
      description: `藏在「${loc2}」暗格中的核心记录，交叉提及了“${s1}”，并标注了异常的时间节点。`,
      gmTruth: `隐藏真相：这份记录曾被${npcName2}刻意遮掩关键一页，若当面对质可逼出隐藏实情。`
    },
    {
      id: 'clue_3',
      title: item3,
      location: loc2,
      requiredSkill: skills[2] || skills[0] || '交涉',
      difficulty: 'regular',
      description: `一件做工奇特的关键信物，表面纹路与「${loc3}」的禁制/锁具完全吻合。`,
      gmTruth: `隐藏真相：这是开启第三章禁地的物理凭证，同时证明${npcName3}早已暗中涉足此地。`
    },
    {
      id: 'clue_4',
      title: item4,
      location: loc3,
      requiredSkill: skills[3] || skills[0] || '意志',
      difficulty: 'hard',
      description: `尘封在「${loc3}」深处的隐秘真相，直指核心矛盾：“${s3}”。字里行间透着紧迫警告。`,
      gmTruth: `隐藏真相：解锁真结局的核心拼图，揭示整个事件真正的因果闭环与代价解法。`
    }
  ];

  // Append web-research converted clue if available
  if (Array.isArray(researchResult?.convertedClues)) {
    researchResult.convertedClues.forEach((bc, idx) => {
      clues.push({
        id: `clue_web_${idx + 1}`,
        title: cleanStr(bc.title, '考据补充线索'),
        location: loc2,
        requiredSkill: cleanStr(bc.requiredSkill, skills[0] || '洞察'),
        difficulty: normalizeDifficulty(bc.difficulty),
        description: cleanStr(bc.description, '通过外部考据转译出的世界观隐秘线索。'),
        gmTruth: cleanStr(bc.gmTruth, '此线索可将外部世界观考据直接转化为当前局面的破局筹码。')
      });
    });
  }

  const webSummarySuffix = researchResult?.webKnowledge?.length
    ? ` 并融合了 ${researchResult.webKnowledge.length} 条联网考据设定转译。`
    : '';

  const hasAdaptableOpening = detectHasAdaptableOpening(rawText, mode);
  const openingSource = hasAdaptableOpening ? 'adapted_from_text' : 'synthesized';
  const anchorPrefix = cleanStr(timelineAnchor, '')
    ? `正值「${cleanStr(timelineAnchor, '')}」之际，`
    : '';
  const openingNarration = openingSource === 'adapted_from_text'
    ? `空气仿佛在这一刻凝滞。你踏入「${loc1}」时，异变的气息扑面而来——“${s0}”。不远处，${npcName1}（${npcRole1}）正神色紧绷地注视着你的到来，周遭的阴影似乎隐藏着不为人知的端倪。你的行动就此开始。`
    : `${anchorPrefix}你初抵「${loc1}」，眼前景象尚且维持着微妙的平静，唯有空气里残留的一丝违和感暗示着暗流已动。此时此刻，现场只有${npcName1}（${npcRole1}）在留意你的动静——那些仍留在传闻与后续章节里的身影尚未现身。你可以先环顾四周、检查「${item1}」，或上前与${npcName1}试探交谈。`;

  const rawModule = {
    id: genId('mod_forge'),
    title,
    playMode: normPlayMode,
    ruleSystem: normRule,
    ruleConfig,
    genre: `${arch.genre}（${modeLabel}）`,
    summary: `基于你提供的 ${info.charCount} 字文本（${mode === 'novel' ? '原著切片提炼' : '大纲核心扩写'}）铸造的「${ruleConfig.ruleName}」可游玩模组。故事围绕「${loc1}」至「${loc3}」的连环异变展开，${npcName1}、${npcName2}与${npcName3}各藏秘密。${webSummarySuffix}`,
    worldSetting: `舞台聚焦于危机暗涌的「${loc1}」周边区域。原文本核心情境：“${s0}”。表面秩序之下，各方人物正围绕「${item1}」与「${loc3}」的隐秘展开无声博弈。本模组采用「${ruleConfig.ruleName}」，支持六部位伤势与动态资源追踪。`,
    openingNarration,
    openingSource,
    timelineAnchor: cleanStr(timelineAnchor, ''),
    sourceType: 'novel_forge',
    createdAt: new Date().toISOString(),
    webKnowledge: researchResult?.webKnowledge || [],
    playerTemplate: {
      name: basePlayer.name,
      occupation: basePlayer.occupation,
      traits,
      bodyParts: createDefaultBodyParts(),
      resources: resMap,
      attributes: attrMap,
      skills: basePlayer.skills,
      inventory: basePlayer.inventory
    },
    chapters: [
      {
        id: 'ch_1',
        title: `第一章：初入${loc1}`,
        location: loc1,
        objective: `与${npcName1}及在场人员接触，查明“${smartTruncate(s0, 32)}”背后的起因，并寻找通往「${loc2}」的线索。`,
        gmNotes: `隐藏真相：${npcName1}在开场时隐瞒了关键时间点；现场遗落的「${item1}」能直接戳穿表面说辞。若玩家检定触发代价成功，可让环境危险造成轻度肢体擦伤或扣除少量${ruleConfig.resources[0]?.label || '精力'}。`,
        triggerToNext: `发现「${item1}」或识破${npcName1}证词中的破绽，获得进入「${loc2}」的契机。`
      },
      {
        id: 'ch_2',
        title: `第二章：${loc2}的暗影`,
        location: loc2,
        objective: `深入探索「${loc2}」，核实${npcName2}与${npcName3}之间的隐秘瓜葛，还原“${smartTruncate(s1, 32)}”的完整经过。`,
        gmNotes: `隐藏真相：${npcName2}曾试图藏匿「${item2}」，而${npcName3}暗中掌握着通往「${loc3}」的「${item3}」。严格保持 NPC 信息隔离，切勿让未亲历此事者剧透。`,
        triggerToNext: `集齐「${item2}」与「${item3}」，锁定「${loc3}」的真实入口与核心危机。`
      },
      {
        id: 'ch_3',
        title: `第三章：终局·${loc3}`,
        location: loc3,
        objective: `踏入「${loc3}」直面最终异变与幕后执念——“${smartTruncate(s2, 32)}”，在代价与真相之间做出决定命运的抉择。`,
        gmNotes: `隐藏真相：真正推动一切的并非单纯恶意，而是被扭曲的执念。结合「${item4}」与关键人物达成高信任对话，可在不承受致命躯干/头部重创的前提下解锁真结局。`,
        triggerToNext: '完成核心对抗、破局或揭露真相，进入最终结局结算。',
        possibleEndings: [
          `真结局·破晓微光：集齐核心证物并说服${npcName1}直面真相，彻底终结「${loc3}」的隐患。`,
          `普通结局·沉寂余波：付出部分代价后成功脱身，但${npcName3}带走的另一半秘密去向不明。`,
          `坏结局·迷雾吞噬：在终局检定或搏杀中落败，「${loc1}」再度陷入无法逆转的沉默。`
        ]
      }
    ],
    npcs: [
      {
        id: 'npc_1',
        name: npcName1,
        role: npcRole1,
        appearance: '神情克制而疲惫，指节微微发白，目光不时掠过角落的阴影。',
        personality: '理智谨慎，重视承诺，但出于愧疚而习惯性回避核心话题。',
        speechStyle: '言辞条理清晰，偶尔停顿思索，被追问痛处时会下意识反问。',
        publicInfo: `常驻于「${loc1}」，自称因察觉近日异象才寻求协助，希望尽快平息风波。`,
        secret: `其实早已见过「${item1}」的内容，且与事件最初的导火索有直接牵连，害怕真相曝光会牵连无辜者。`,
        knownFacts: [
          `「${loc1}」近期频发无法解释的异常状况`,
          `知道「${loc2}」藏有旧记录，但声称通行凭据早已遗失`,
          `对${npcName2}近来的反常举动心存戒备`
        ],
        initialLocation: loc1,
        affection: 10,
        firstAppearance: `第1章·${loc1}`,
        appearanceChapterIndex: 0,
        observability: 'visible'
      },
      {
        id: 'npc_2',
        name: npcName2,
        role: npcRole2,
        appearance: '衣着干练却沾着些许灰尘，随身带着一枚不起眼的旧式信物。',
        personality: '防备心极强，行事果决，对探索者先冷后热。',
        speechStyle: '简短犀利，喜欢用事实试探对方底细，绝不轻易表态。',
        publicInfo: `负责看管「${loc2}」一带的出入秩序，对外宣称一切记录均已封存。`,
        secret: `曾私自撕下并藏匿了「${item2}」中最关键的一页，企图独自前往「${loc3}」解决后患。`,
        knownFacts: [
          `关于近期变故的记忆：“${smartTruncate(s1, 42)}”`,
          `知道「${loc2}」内有机关暗格`,
          `并不确定${npcName3}究竟站在哪一方`
        ],
        initialLocation: loc2,
        affection: -5,
        firstAppearance: `第2章·${loc2}`,
        appearanceChapterIndex: 1,
        observability: 'rumor_only'
      },
      {
        id: 'npc_3',
        name: npcName3,
        role: npcRole3,
        appearance: '总是半隐在光线照不到的角落，唇边挂着捉摸不透的浅笑。',
        personality: '冷静城府深，乐于在暗中观察人心在危机下的抉择。',
        speechStyle: '语调从容，常带双关与隐喻，擅长以半真半假的信息引导对话。',
        publicInfo: `频繁出入「${loc1}」与「${loc2}」之间，似乎对当地陈年秘闻了如指掌。`,
        secret: `暗中掌握着开启「${loc3}」的「${item3}」，一直在等待足够敏锐的探索者替自己打破僵局。`,
        knownFacts: [
          `知晓“${smartTruncate(s2, 42)}”背后的部分隐情`,
          `清楚${npcName1}与${npcName2}各自都有隐瞒`,
          `知道进入「${loc3}」的真实代价`
        ],
        initialLocation: loc1,
        affection: 0,
        firstAppearance: `第1章·${loc1}暗处`,
        appearanceChapterIndex: 0,
        observability: 'hidden'
      }
    ],
    clues
  };

  return validateAndNormalizeModule(rawModule);
}

// ============================================================================
// Main Forge Pipeline (Map-Reduce Character Extraction + Universal Base Forge)
// ============================================================================

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getLedgerSummary(ledgers) {
  if (!ledgers) return { count: 0, names: [] };
  if (Array.isArray(ledgers)) {
    const names = ledgers.map((l) => cleanStr(l?.name, '')).filter(Boolean);
    return { count: ledgers.length, names };
  }
  if (ledgers instanceof Map) {
    const names = [...ledgers.values()].map((l) => cleanStr(l?.name, '')).filter(Boolean);
    return { count: ledgers.size, names };
  }
  if (typeof ledgers === 'object') {
    const vals = Object.entries(ledgers);
    const names = vals.map(([k, v]) => cleanStr(v?.name, k)).filter(Boolean);
    return { count: vals.length, names };
  }
  return { count: 0, names: [] };
}

function mergeSynthesizedNpcsWithDraft(synthesizedNpcs, draftNpcs, chapters) {
  const validSynth = Array.isArray(synthesizedNpcs)
    ? synthesizedNpcs.filter((n) => n && typeof n === 'object' && cleanStr(n.name, ''))
    : [];
  const validDraft = Array.isArray(draftNpcs)
    ? draftNpcs.filter((n) => n && typeof n === 'object')
    : [];

  if (validSynth.length === 0) {
    return validDraft;
  }

  const chapterLocations = Array.isArray(chapters)
    ? chapters.map((c) => cleanStr(c?.location, '')).filter(Boolean)
    : [];
  const defaultLoc = chapterLocations[0] || '起始探索点';

  const draftByName = new Map();
  for (const dn of validDraft) {
    const key = cleanStr(dn.name, '').toLowerCase();
    if (key) draftByName.set(key, dn);
  }

  return validSynth.map((sn, idx) => {
    const key = cleanStr(sn.name, '').toLowerCase();
    const matchedDraft = draftByName.get(key) || null;
    const assignedLoc = cleanStr(
      sn.initialLocation || matchedDraft?.initialLocation,
      chapterLocations[idx % Math.max(1, chapterLocations.length)] || defaultLoc
    );

    const mergedKnownFacts = [
      ...(Array.isArray(sn.knownFacts) ? sn.knownFacts : []),
      ...(Array.isArray(matchedDraft?.knownFacts) ? matchedDraft.knownFacts : [])
    ]
      .map((f) => cleanStr(f, ''))
      .filter((f, i, arr) => f && arr.indexOf(f) === i)
      .slice(0, 10);

    const hasSynthChIdx = sn.appearanceChapterIndex !== undefined && sn.appearanceChapterIndex !== null && Number.isFinite(Number(sn.appearanceChapterIndex));
    const hasDraftChIdx = matchedDraft?.appearanceChapterIndex !== undefined && matchedDraft?.appearanceChapterIndex !== null && Number.isFinite(Number(matchedDraft.appearanceChapterIndex));
    const resolvedChIdx = hasSynthChIdx
      ? Number(sn.appearanceChapterIndex)
      : (hasDraftChIdx ? Number(matchedDraft.appearanceChapterIndex) : undefined);

    const temporal = inferNpcTemporalFields(
      {
        initialLocation: assignedLoc,
        firstAppearance: cleanStr(sn.firstAppearance, cleanStr(matchedDraft?.firstAppearance, '')),
        appearanceChapterIndex: resolvedChIdx,
        observability: sn.observability ?? matchedDraft?.observability
      },
      idx,
      chapters,
      defaultLoc
    );

    return {
      ...matchedDraft,
      ...sn,
      id: cleanStr(sn.id, `npc_${idx + 1}`),
      name: cleanStr(sn.name, `未知人物 ${idx + 1}`),
      role: cleanStr(sn.role, matchedDraft?.role || '关键人物'),
      appearance: cleanStr(sn.appearance, matchedDraft?.appearance || ''),
      personality: cleanStr(sn.personality, matchedDraft?.personality || ''),
      speechStyle: cleanStr(sn.speechStyle || sn.rpProfile?.speechPattern, matchedDraft?.speechStyle || ''),
      publicInfo: cleanStr(sn.publicInfo, matchedDraft?.publicInfo || ''),
      secret: cleanStr(sn.secret, matchedDraft?.secret || ''),
      knownFacts: mergedKnownFacts.length > 0 ? mergedKnownFacts : (sn.knownFacts || []),
      initialLocation: assignedLoc,
      affection: Number.isFinite(Number(sn.affection)) ? Number(sn.affection) : (matchedDraft?.affection ?? 0),
      firstAppearance: temporal.firstAppearance,
      appearanceChapterIndex: temporal.appearanceChapterIndex,
      observability: temporal.observability,
      ...(sn.rpProfile ? { rpProfile: sn.rpProfile } : {}),
      ...(sn.behaviorLedger ? { behaviorLedger: sn.behaviorLedger } : {})
    };
  });
}

/**
 * Forges a playable v2.0 TrpgModule from novel text or story summary/outline,
 * running the full Map-Reduce Character Behavior Aggregation & Deep RP Persona Synthesis pipeline.
 * @param {object} opts
 * @param {string} opts.rawText
 * @param {"novel"|"summary"} [opts.mode="novel"]
 * @param {"tower_sim"|"classic_trpg"} [opts.playMode="tower_sim"]
 * @param {"TOWERSIM"|"COC7"|"DND5E"|"FREE"|"INFINITE"} [opts.ruleSystem]
 * @param {boolean} [opts.enableWebSearch=true]
 * @param {string} [opts.searchKeywords=""]
 * @param {string} [opts.titleHint=""]
 * @param {string} [opts.timelineAnchor=""]
 * @param {function} [opts.onProgress]
 * @returns {Promise<{ module: object, usedMock: boolean, stages: Array<{name:string,status:string,detail:string}>, fallbackReason?: string }>}
 */
export async function forgeModuleFromSource({
  rawText,
  mode = 'novel',
  playMode = 'tower_sim',
  ruleSystem,
  enableWebSearch = true,
  searchKeywords = '',
  titleHint = '',
  timelineAnchor = '',
  onProgress
} = {}) {
  const cleanedText = String(rawText || '').trim();
  if (cleanedText.length < 20) {
    throw new Error('请至少输入 20 字以上的原著片段或故事大纲后再开始铸造。');
  }

  const normMode = mode === 'summary' ? 'summary' : 'novel';
  const normPlayMode = normalizePlayMode(playMode, ruleSystem);
  const normRule = normalizeRuleSystem(ruleSystem, normPlayMode);
  const useWeb = Boolean(enableWebSearch);
  const cleanTimelineAnchor = cleanStr(timelineAnchor, '');

  // Detect adaptive rule config upfront so both web conversion & synthesis share the exact same world rule target
  const archetype = detectAdaptiveRuleConfig(cleanedText, normPlayMode, normRule);
  const offlineAnalysis = analyzeSourceTextOffline(cleanedText, titleHint);
  const segments = splitNovelIntoSegments(cleanedText, 2200, 16);

  const stageIdxExtract = 0;
  const stageIdxWeb = useWeb ? 1 : -1;
  const stageIdxSynth = useWeb ? 2 : 1;
  const stageIdxValidate = useWeb ? 3 : 2;

  const stages = useWeb
    ? [
        { name: '🧬 分段人物行为归档', status: 'pending', detail: '等待长文智能分段，逐段归档人物行动、原话、情绪与认知边界...' },
        { name: '🌐 联网考据与规则转译', status: 'pending', detail: '等待检索原著模糊设定并转译为当前规则机制...' },
        {
          name: normPlayMode === 'tower_sim' ? '🧬 终态 RP 人设提炼与规则适配' : '🧬 终态 RP 人设提炼与经典编排',
          status: 'pending',
          detail: '等待读完全文账本后提炼深度 RP 人设卡，并适配规则、章节与线索...'
        },
        { name: '结构校验与封装', status: 'pending', detail: '等待校验 v2.0 Schema、RP 人设卡与六部位血量并封装模组...' }
      ]
    : [
        { name: '🧬 分段人物行为归档', status: 'pending', detail: '等待长文智能分段，逐段归档人物行动、原话、情绪与认知边界...' },
        {
          name: normPlayMode === 'tower_sim' ? '🧬 终态 RP 人设提炼与规则适配' : '🧬 终态 RP 人设提炼与经典编排',
          status: 'pending',
          detail: '等待读完全文账本后提炼深度 RP 人设卡，并适配规则、章节与线索...'
        },
        { name: '结构校验与封装', status: 'pending', detail: '等待校验 v2.0 Schema、RP 人设卡与六部位血量并封装模组...' }
      ];

  const notifyStage = (idx, status, detail) => {
    if (idx < 0 || idx >= stages.length) return;
    stages[idx] = { ...stages[idx], status, detail };
    if (typeof onProgress === 'function') {
      try {
        onProgress({
          stageIndex: idx,
          stage: { ...stages[idx] },
          stages: stages.map((s) => ({ ...s }))
        });
      } catch (_) {
        // Ignore UI callback errors
      }
    }
  };

  const makeChunkProgressHandler = (prefix = '🧬 分段人物行为归档') => (infoOrIdx, maybeTotal, maybeDetail) => {
    let detailMsg = '';
    if (infoOrIdx && typeof infoOrIdx === 'object') {
      const total = Number(infoOrIdx.totalSegments ?? infoOrIdx.totalChunks ?? infoOrIdx.total ?? segments.length) || 1;
      const cur = infoOrIdx.completed !== undefined
        ? Number(infoOrIdx.completed)
        : Number(infoOrIdx.segmentIndex ?? infoOrIdx.chunkIndex ?? infoOrIdx.index ?? 0) + 1;
      const ledgerCnt = infoOrIdx.characterCount ?? infoOrIdx.ledgerCount ?? (Array.isArray(infoOrIdx.characters) ? infoOrIdx.characters.length : null);
      detailMsg = cleanStr(
        infoOrIdx.message || infoOrIdx.detail,
        `${prefix} (${Math.min(cur, total)}/${total} 段)${ledgerCnt != null ? ` · 已聚合 ${ledgerCnt} 位人物言行账本` : ''}...`
      );
    } else {
      const total = Number(maybeTotal) || segments.length || 1;
      const cur = (Number(infoOrIdx) || 0) + 1;
      detailMsg = typeof maybeDetail === 'string' && maybeDetail.trim()
        ? maybeDetail.trim()
        : `${prefix} (${Math.min(cur, total)}/${total} 段)...`;
    }
    notifyStage(stageIdxExtract, 'running', detailMsg);
  };

  const makeCharProgressHandler = (prefix = '🧬 终态 RP 人设提炼') => (infoOrIdx, maybeTotal, maybeDetail) => {
    let detailMsg = '';
    if (infoOrIdx && typeof infoOrIdx === 'object') {
      const total = Number(infoOrIdx.total ?? infoOrIdx.totalCharacters ?? 1) || 1;
      const cur = infoOrIdx.completed !== undefined
        ? Number(infoOrIdx.completed)
        : Number(infoOrIdx.index ?? infoOrIdx.charIndex ?? 0) + 1;
      const charName = cleanStr(infoOrIdx.name ?? infoOrIdx.characterName, '');
      detailMsg = cleanStr(
        infoOrIdx.message || infoOrIdx.detail,
        `${prefix} (${Math.min(cur, total)}/${total})${charName ? `：正在基于全篇账本提炼【${charName}】深度 RP 人设...` : '...'}`
      );
    } else if (typeof maybeDetail === 'string' && maybeDetail.trim()) {
      detailMsg = `🧬 ${maybeDetail.trim()}`;
    } else {
      const total = Number(maybeTotal) || 1;
      const cur = Math.min(total, Math.max(1, Number(infoOrIdx) || 1));
      detailMsg = `${prefix} (${cur}/${total})...`;
    }
    notifyStage(stageIdxSynth, 'running', detailMsg);
  };

  const makeVerifyProgressHandler = (prefix = '🌐 联网核验角色人设') => (infoOrIdx, maybeTotal, maybeDetail) => {
    let detailMsg = '';
    if (infoOrIdx && typeof infoOrIdx === 'object') {
      const total = Number(infoOrIdx.total ?? infoOrIdx.totalCharacters ?? 1) || 1;
      const cur = infoOrIdx.completed !== undefined
        ? Number(infoOrIdx.completed)
        : Number(infoOrIdx.index ?? infoOrIdx.charIndex ?? 0) + 1;
      const charName = cleanStr(infoOrIdx.name ?? infoOrIdx.characterName, '');
      detailMsg = cleanStr(
        infoOrIdx.message || infoOrIdx.detail,
        `${prefix} (${Math.min(cur, total)}/${total})${charName ? `：正在检索并比对【${charName}】的公开人设资料...` : '...'}`
      );
    } else if (typeof maybeDetail === 'string' && maybeDetail.trim()) {
      detailMsg = `🌐 ${maybeDetail.trim()}`;
    } else {
      const total = Number(maybeTotal) || 1;
      const cur = Math.min(total, Math.max(1, Number(infoOrIdx) || 1));
      detailMsg = `${prefix} (${cur}/${total})...`;
    }
    notifyStage(stageIdxSynth, 'running', detailMsg);
  };

  const bindings = getBindings ? getBindings() : {};
  const forgeProfileId = bindings?.forge || null;

  // --------------------------------------------------------------------------
  // Helper: Offline Demo Mode (runs full Map-Reduce character pipeline + live Web Search!)
  // --------------------------------------------------------------------------
  const runOfflineFallback = async (reason = '', precomputedResearch = null, precomputedLedgerRes = null) => {
    let ledgerRes = precomputedLedgerRes;
    if (!ledgerRes) {
      notifyStage(
        stageIdxExtract,
        'running',
        `🧬 离线演示模式：已切分为 ${segments.length} 个文本分段，正在逐段归档人物行动、原话、情绪与关系...`
      );
      ledgerRes = await extractCharacterLedgersFromChunks({
        segments,
        bindings: {},
        onChunkProgress: makeChunkProgressHandler('🧬 离线分段人物行为归档')
      });
    }

    const ledgerStats = getLedgerSummary(ledgerRes?.ledgers);
    const segProcessed = ledgerRes?.segmentsProcessed || segments.length;
    const detectedTag = normPlayMode === 'tower_sim'
      ? `自动识别题材「${archetype.archetypeName}」`
      : `经典模式「${RULE_SYSTEM_META[normRule]?.shortLabel || normRule}」`;

    notifyStage(
      stageIdxExtract,
      'done',
      `🧬 分段归档完成：已遍历 ${segProcessed} 段文本，汇总 ${ledgerStats.count} 位人物行为账本、${offlineAnalysis.locations.length} 处场景、${offlineAnalysis.items.length} 件物证；${detectedTag}${reason ? `（已自动降级：${reason}）` : ''}。`
    );

    let researchResult = precomputedResearch;
    if (useWeb && !researchResult) {
      notifyStage(stageIdxWeb, 'running', '正在检测模糊词条并尝试通过 /api/web-search 联网考据...');
      researchResult = await runWebResearchStage({
        rawText: cleanedText,
        analysis: offlineAnalysis,
        titleHint,
        searchKeywords,
        archetype,
        forgeProfileId: null,
        onStatus: (msg) => notifyStage(stageIdxWeb, 'running', msg)
      });
      if (researchResult.webKnowledge.length > 0) {
        notifyStage(
          stageIdxWeb,
          'done',
          `联网考据完成：检索 ${researchResult.searchedCount} 组词条，命中 ${researchResult.hitCount} 条外部资料并转译为「${archetype.ruleConfig.ruleName}」机械与线索！`
        );
      } else {
        notifyStage(
          stageIdxWeb,
          'done',
          '联网检索未命中外部结果或处于离线环境，已平滑降级为本地文本考据并继续铸造。'
        );
      }
    }

    notifyStage(
      stageIdxSynth,
      'running',
      `正在按「${archetype.ruleConfig.ruleName}」适配通用基座、编排章节线索，并准备从全篇账本提炼终态 RP 人设...`
    );
    await delay(140);
    const builtModule = buildRichOfflineModule({
      rawText: cleanedText,
      mode: normMode,
      playMode: normPlayMode,
      ruleSystem: normRule,
      titleHint,
      timelineAnchor: cleanTimelineAnchor,
      archetype,
      analysis: offlineAnalysis,
      researchResult
    });

    // Reduce phase: Synthesize deep RP personas from full-text character ledgers AFTER all chunks are read
    let rpCount = 0;
    if (ledgerStats.count > 0) {
      const synthPersonaRes = await synthesizeRpPersonasFromLedgers({
        ledgers: ledgerRes.ledgers,
        worldSummary: builtModule.worldSetting || builtModule.summary,
        locations: (builtModule.chapters || []).map((c) => c.location).filter(Boolean),
        bindings: {},
        maxCharacters: 6,
        onCharProgress: makeCharProgressHandler('🧬 终态 RP 人设提炼（离线引擎）')
      });
      if (Array.isArray(synthPersonaRes?.npcs) && synthPersonaRes.npcs.length > 0) {
        builtModule.npcs = mergeSynthesizedNpcsWithDraft(
          synthPersonaRes.npcs,
          builtModule.npcs,
          builtModule.chapters
        );
        rpCount = builtModule.npcs.filter((n) => n.rpProfile).length;
      }
    }

    // Automatic Online Character Verification right after persona synthesis (when enableWebSearch is true)
    let verifiedCount = 0;
    if (useWeb && Array.isArray(builtModule.npcs) && builtModule.npcs.length > 0 && typeof verifyCharacterPersonasOnline === 'function') {
      try {
        notifyStage(
          stageIdxSynth,
          'running',
          `🌐 正在自动联网核验 ${builtModule.npcs.length} 位角色的 RP 人设并生成参考对比...`
        );
        const verifyRes = await verifyCharacterPersonasOnline({
          npcs: builtModule.npcs,
          workTitle: cleanStr(titleHint, builtModule.title),
          timelineAnchor: cleanTimelineAnchor,
          bindings: {},
          onVerifyProgress: makeVerifyProgressHandler('🌐 联网核验角色人设')
        });
        if (Array.isArray(verifyRes?.npcs) && verifyRes.npcs.length > 0) {
          builtModule.npcs = verifyRes.npcs;
        }
        verifiedCount = Number(verifyRes?.matchedCount ?? verifyRes?.verifiedCount) || 0;
      } catch (_) {
        // Keep synthesized NPCs cleanly if online verification fails
      }
    }

    notifyStage(
      stageIdxSynth,
      'done',
      `🧬 提炼与编排完成：已适配「${builtModule.ruleConfig.ruleName}」，生成 ${builtModule.chapters.length} 章节、${builtModule.npcs.length} 位 NPC（含 ${rpCount} 份深度 RP 人设卡${useWeb ? ` · 🌐 核验命中 ${verifiedCount} 位` : ''}）、${builtModule.clues.length} 条线索。`
    );

    notifyStage(stageIdxValidate, 'running', '正在校验 TowerSim v2.0 数据结构、RP 人设卡、行为账本与六部位血量...');
    await delay(120);
    const finalModule = validateAndNormalizeModule(builtModule);
    notifyStage(
      stageIdxValidate,
      'done',
      `封装完成：《${stripAngleBrackets(finalModule.title)}》已就绪（${finalModule.playMode === 'tower_sim' ? '类跑团·塔模拟' : '经典纯跑团'} · ${finalModule.npcs.length} 位深度角色 · 离线演示模式）。`
    );

    return {
      module: finalModule,
      usedMock: true,
      stages: stages.map((s) => ({ ...s })),
      ...(reason ? { fallbackReason: reason } : {})
    };
  };

  // No API profile bound -> Rich Offline Demo Mode directly (still runs full Map-Reduce + real webSearch!)
  if (!forgeProfileId) {
    return runOfflineFallback();
  }

  // --------------------------------------------------------------------------
  // Real LLM Pipeline (Full Map-Reduce Character Ledger -> Web Search -> Universal Base + RP Persona Reduce)
  // --------------------------------------------------------------------------
  let webResearchResult = null;
  let ledgerResult = null;
  try {
    // === STAGE 1: Map Phase — Split into Segments + Per-Chunk Character Behavior Ledger Aggregation + World Elements ===
    notifyStage(
      stageIdxExtract,
      'running',
      `🧬 已智能切分为 ${segments.length} 个文本分段，正在启动逐段人物行为归档（行动 / 原话 / 情绪 / 关系 / 认知边界）...`
    );

    ledgerResult = await extractCharacterLedgersFromChunks({
      segments,
      bindings,
      onChunkProgress: makeChunkProgressHandler('🧬 分段人物行为归档')
    });

    if (ledgerResult && ledgerResult.usedMock) {
      return runOfflineFallback('当前绑定的工坊模型未配置 API Key', null, ledgerResult);
    }

    const ledgerStats = getLedgerSummary(ledgerResult?.ledgers);

    // Extract world lore, locations, conflicts, items & ambiguous terms for Stage 2 & Stage 3
    const worldChunks = normMode === 'novel'
      ? chunkText(cleanedText, 2500, 6)
      : chunkText(cleanedText, 4000, 2);

    const extractedList = [];
    const extractSystemPrompt = [
      '你是塔模拟（TowerSim）资深模组策划与文本分析师。',
      '请从用户提供的故事文本切片中，精准提炼用于改编为可游玩剧本的世界观、场景、核心冲突、关键道具，并标注需要联网考据的模糊专有名词/世界观词条。',
      '必须严格只输出合法 JSON 对象，禁止输出 Markdown 说明或额外文字。',
      'JSON 结构：',
      '{',
      '  "worldLore": "世界观与氛围摘要（80-180字）",',
      '  "locations": ["地点1", "地点2"],',
      '  "characters": [{"name":"姓名","role":"身份","appearance":"外貌","personality":"性格","publicInfo":"公开印象","secret":"隐藏秘密或动机"}],',
      '  "keyConflicts": ["核心冲突或谜团1", "核心冲突2"],',
      '  "secrets": ["底层真相或伏笔1"],',
      '  "keyItems": ["关键道具或线索物证1"],',
      '  "ambiguousTerms": ["需要外部检索补全的专有名词或IP设定词1"]',
      '}'
    ].join('\n');

    for (let i = 0; i < worldChunks.length; i++) {
      notifyStage(
        stageIdxExtract,
        'running',
        `人物行为账本已归档 ${ledgerStats.count} 位角色；正在提炼世界观与剧情冲突切片 (${i + 1}/${worldChunks.length})...`
      );
      const res = await callLLM({
        profileId: forgeProfileId,
        systemPrompt: extractSystemPrompt,
        messages: [
          {
            role: 'user',
            content: `标题提示：${titleHint || '无'}\n模式：${normMode === 'novel' ? '原著长文切片提炼' : '故事大纲扩写'}\n目标玩法：${normPlayMode === 'tower_sim' ? '类跑团·塔模拟通用规则（自动随原著改规则）' : `经典纯跑团（${normRule}）`}\n已归档核心人物：${ledgerStats.names.slice(0, 8).join('、') || '待提取'}\n\n【切片 ${i + 1}/${worldChunks.length}】\n${worldChunks[i]}`
          }
        ],
        jsonMode: true,
        temperature: 0.4
      });

      if (res && res.usedMock) {
        return runOfflineFallback('当前绑定的工坊模型未配置 API Key', null, ledgerResult);
      }

      const parsedChunk = extractJsonObject(res?.text);
      if (parsedChunk) {
        extractedList.push(parsedChunk);
      }
    }

    if (extractedList.length === 0) {
      throw new Error('模型未能返回有效的要素提取 JSON');
    }

    const mergedEntities = {
      worldLore: extractedList.map((e) => e.worldLore).filter(Boolean).join('\n'),
      locations: [...new Set(extractedList.flatMap((e) => Array.isArray(e.locations) ? e.locations : []))].slice(0, 8),
      characters: extractedList.flatMap((e) => Array.isArray(e.characters) ? e.characters : []).slice(0, 8),
      keyConflicts: [...new Set(extractedList.flatMap((e) => Array.isArray(e.keyConflicts) ? e.keyConflicts : []))].slice(0, 8),
      secrets: [...new Set(extractedList.flatMap((e) => Array.isArray(e.secrets) ? e.secrets : []))].slice(0, 8),
      keyItems: [...new Set(extractedList.flatMap((e) => Array.isArray(e.keyItems) ? e.keyItems : []))].slice(0, 8),
      ambiguousTerms: [...new Set(extractedList.flatMap((e) => Array.isArray(e.ambiguousTerms) ? e.ambiguousTerms : []))].slice(0, 4)
    };

    notifyStage(
      stageIdxExtract,
      'done',
      `🧬 分段归档完成：已遍历 ${ledgerResult?.segmentsProcessed || segments.length} 段文本，汇总 ${ledgerStats.count} 位人物行为账本、${mergedEntities.locations.length} 处场景与 ${mergedEntities.keyConflicts.length} 个核心冲突。`
    );

    // === STAGE 2 (Optional): Live Web Search + Rule Conversion ===
    if (useWeb) {
      notifyStage(stageIdxWeb, 'running', '正在汇总模糊设定词条并发起联网考据...');
      const combinedAnalysis = {
        ...offlineAnalysis,
        searchTerms: [
          ...mergedEntities.ambiguousTerms,
          ...(offlineAnalysis.searchTerms || [])
        ].slice(0, 4)
      };
      webResearchResult = await runWebResearchStage({
        rawText: cleanedText,
        analysis: combinedAnalysis,
        titleHint,
        searchKeywords,
        archetype,
        forgeProfileId,
        onStatus: (msg) => notifyStage(stageIdxWeb, 'running', msg)
      });

      if (webResearchResult.webKnowledge.length > 0) {
        notifyStage(
          stageIdxWeb,
          'done',
          `联网考据与规则转译完成：命中 ${webResearchResult.hitCount} 条参考资料，已生成 ${webResearchResult.webKnowledge.length} 组规则转译词条。`
        );
      } else {
        notifyStage(
          stageIdxWeb,
          'done',
          '未检索到额外外部词条或处于离线环境，已自动沿用原著切片要素进入规则编排。'
        );
      }
    }

    // === STAGE 3: Reduce Phase — Adaptive Universal Base + Module Skeleton + Deep RP Persona Synthesis ===
    notifyStage(
      stageIdxSynth,
      'running',
      `正在按「${archetype.ruleConfig.ruleName}」适配通用基座并编排章节、线索与主线骨架...`
    );

    const isTowerSim = normPlayMode === 'tower_sim';
    const synthesisSystemPrompt = [
      '你是塔模拟（TowerSim v2.0）顶级桌面叙事总编剧与单一通用基座适配架构师。',
      isTowerSim
        ? '当前模式为【塔模拟·单一通用基座（tower_sim）】：所有原著都从同一套统一通用基座出发——6大固定槽位键（physique 体魄 / agility 敏捷 / perception 感知 / will 意志 / social 社交 / craft 专精）+ 2个通用资源槽（stamina 精力 / focus 心智）+ 六部位解剖血量（head/torso/leftArm/rightArm/leftLeg/rightLeg）+ 2d6_tiered 分级判定（≤6失败 / 7-9代价成功 / 10-11成功 / 12+大成功）。你不是切换另一套独立规则书，而是【基于这套单一通用基座】，结合原著世界观与联网考据结果，微调槽位显示名（label）、描述（desc）、默认数值（1~10）与双资源槽名称/上限/颜色，并在 adaptationNotes 中清晰写明“通用基座 → 原著适配变更”。'
        : `当前模式为【经典纯跑团（classic_trpg · ${normRule}）】：保留传统规则属性（10~90）与技能百分检定，同时输出标准 v2.0 ruleConfig 与六部位 bodyParts。`,
      '核心设计铁律：',
      '1. 严格信息隔离：每个 NPC 必须区分 publicInfo、secret、knownFacts（有限认知边界数组，禁止全知视角）。',
      '2. 章节设计：生成 3~4 个推进流畅的章节（chapters），每章含 location、objective、gmNotes、triggerToNext；终章含 possibleEndings（3个分支结局）。',
      '3. 线索设计：生成 4~6 条线索（clues），含 location、requiredSkill（需与当前 ruleConfig 属性或技能对应）、difficulty（regular|hard|extreme|auto）、description、gmTruth。',
      '4. 角色模板（playerTemplate）：包含 name、occupation、traits（2~4个特色标签）、attributes（键与 ruleConfig.attributes[].key 一致）、skills、inventory。',
      '5. 若提供了 webKnowledge（联网考据资料），请将其有机融入 worldSetting、ruleConfig.adaptationNotes、线索或 NPC 秘密中。',
      '6. 若提供了 timelineAnchor（剧情时间线锚点），严格将开局设定与 NPC 初始认知锁定在该时间点之前，严禁剧透或提前引入未来结局/黑化/阵亡情节。',
      '7. 【开场文案智能识别与构思（强制）】：先判断上传文案是否包含可直接套用的开场场景：',
      '   - 若有合适开场场景 → 输出 "openingSource": "adapted_from_text"，贴合原文精修 openingNarration；',
      '   - 若无合适开场（如纯设定集/梗概/百科/大纲）→ 输出 "openingSource": "synthesized"，结合 timelineAnchor、第1章开局地点与此时【确实在场且可见】的人物合理构思沉浸式 openingNarration，严禁剧透或提前拉入后续章节才登场的人物。',
      '8. 【NPC 时间段与可观测性标签（强制）】：为 npcs 数组中的每个 NPC 强制生成并准确对照开局章节：',
      '   - "firstAppearance": 字符串（如 "第1章·遗忘前厅"、"第3章·学院祭典后段"）',
      '   - "appearanceChapterIndex": 整数（0 起算的首次登场章节索引，务必与 chapters 数组索引一致，开局即登场填 0）',
      '   - "observability": "visible" | "hidden" | "rumor_only"（开局或常驻可观测状态：visible=直接可见 / hidden=潜伏暗处 / rumor_only=仅传闻提及）',
      '9. 严格只输出一个合法 JSON 对象，禁止输出任何 Markdown 注释或额外解释。',
      '必须包含字段：title, playMode, ruleSystem, ruleConfig, genre, summary, worldSetting, openingNarration, openingSource, timelineAnchor, playerTemplate, chapters, npcs, clues。'
    ].join('\n');

    const synthRes = await callLLM({
      profileId: forgeProfileId,
      systemPrompt: synthesisSystemPrompt,
      messages: [
        {
          role: 'user',
          content: JSON.stringify({
            titleHint: titleHint || '请根据原著剧情起一个富有感染力的中文模组名',
            timelineAnchor: cleanTimelineAnchor || '故事开篇（严格防剧透）',
            playMode: normPlayMode,
            ruleSystem: normRule,
            mode: normMode,
            openingDetectionHint: detectHasAdaptableOpening(cleanedText, normMode) ? 'adapted_from_text' : 'synthesized',
            suggestedRuleConfig: archetype.ruleConfig,
            extractedEntities: mergedEntities,
            archivedCharacters: ledgerStats.names.slice(0, 8),
            webKnowledge: webResearchResult?.webKnowledge || []
          }, null, 2)
        }
      ],
      jsonMode: true,
      temperature: 0.72
    });

    if (synthRes && synthRes.usedMock) {
      return runOfflineFallback('工坊模型返回了离线响应', webResearchResult, ledgerResult);
    }

    const rawSynthesized = extractJsonObject(synthRes?.text);
    if (!rawSynthesized) {
      throw new Error('规则与模组编排阶段未能解析出合法的 JSON');
    }

    // Reduce Phase: Now that ALL chunks have been read and chapter locations are known,
    // synthesize deep RP personas from full-text per-character ledgers!
    let finalNpcs = Array.isArray(rawSynthesized.npcs) ? rawSynthesized.npcs : [];
    const synthChapterLocations = Array.isArray(rawSynthesized.chapters)
      ? rawSynthesized.chapters.map((c) => cleanStr(c?.location, '')).filter(Boolean)
      : mergedEntities.locations;

    if (ledgerStats.count > 0) {
      notifyStage(
        stageIdxSynth,
        'running',
        `规则与章节骨架已完成，正在基于全篇行为账本为 ${Math.min(ledgerStats.count, 6)} 位核心人物提炼终态深度 RP 人设...`
      );
      const rpSynthRes = await synthesizeRpPersonasFromLedgers({
        ledgers: ledgerResult.ledgers,
        worldSummary: cleanStr(rawSynthesized.worldSetting, rawSynthesized.summary || mergedEntities.worldLore),
        locations: synthChapterLocations,
        bindings,
        maxCharacters: 6,
        onCharProgress: makeCharProgressHandler('🧬 终态 RP 人设提炼')
      });

      if (Array.isArray(rpSynthRes?.npcs) && rpSynthRes.npcs.length > 0) {
        finalNpcs = mergeSynthesizedNpcsWithDraft(
          rpSynthRes.npcs,
          finalNpcs,
          rawSynthesized.chapters
        );
      }
    }

    // Automatic Online Character Verification right after persona synthesis (when enableWebSearch is true)
    let verifiedCount = 0;
    const resolvedWorkTitle = cleanStr(titleHint, cleanStr(rawSynthesized.title, offlineAnalysis.extractedTitle));
    if (useWeb && Array.isArray(finalNpcs) && finalNpcs.length > 0 && typeof verifyCharacterPersonasOnline === 'function') {
      try {
        notifyStage(
          stageIdxSynth,
          'running',
          `🌐 正在自动联网核验 ${finalNpcs.length} 位角色的 RP 人设与原著百科参考对比...`
        );
        const verifyRes = await verifyCharacterPersonasOnline({
          npcs: finalNpcs,
          workTitle: resolvedWorkTitle,
          timelineAnchor: cleanTimelineAnchor,
          bindings,
          onVerifyProgress: makeVerifyProgressHandler('🌐 联网核验角色人设')
        });
        if (Array.isArray(verifyRes?.npcs) && verifyRes.npcs.length > 0) {
          finalNpcs = verifyRes.npcs;
        }
        verifiedCount = Number(verifyRes?.matchedCount ?? verifyRes?.verifiedCount) || 0;
      } catch (_) {
        // Keep synthesized NPCs cleanly if online verification fails
      }
    }

    const rpReadyCount = finalNpcs.filter((n) => n && n.rpProfile).length;
    notifyStage(
      stageIdxSynth,
      'done',
      `🧬 终态 RP 人设提炼与规则编排完成：生成 ${finalNpcs.length} 位 NPC（含 ${rpReadyCount} 份深度 RP 人设与原著行为账本${useWeb ? ` · 🌐 核验命中 ${verifiedCount} 位` : ''}），准备执行最终封装校验...`
    );

    // === STAGE 4: Schema Validation & V2 Packaging ===
    notifyStage(stageIdxValidate, 'running', '正在校验 TowerSim v2.0 结构完整性、RP 人设卡、行为账本与六部位血量...');

    const mergedTraits = [
      ...cleanStringArray(rawSynthesized.playerTemplate?.traits, []),
      ...(webResearchResult?.convertedTraits || [])
    ].filter((t, i, arr) => arr.indexOf(t) === i);

    const finalModule = validateAndNormalizeModule({
      ...rawSynthesized,
      npcs: finalNpcs,
      id: genId('mod_forge'),
      title: titleHint ? cleanStr(rawSynthesized.title, titleHint) : rawSynthesized.title,
      openingSource: normalizeOpeningSource(
        rawSynthesized.openingSource,
        detectHasAdaptableOpening(cleanedText, normMode) ? 'adapted_from_text' : 'synthesized'
      ),
      timelineAnchor: cleanTimelineAnchor || cleanStr(rawSynthesized.timelineAnchor, ''),
      playMode: normPlayMode,
      ruleSystem: normRule,
      ruleConfig: rawSynthesized.ruleConfig || archetype.ruleConfig,
      webKnowledge: webResearchResult?.webKnowledge || [],
      playerTemplate: {
        ...(rawSynthesized.playerTemplate || {}),
        traits: mergedTraits.length > 0 ? mergedTraits : archetype.defaultPlayer.traits
      },
      sourceType: 'novel_forge',
      createdAt: new Date().toISOString()
    });

    notifyStage(
      stageIdxValidate,
      'done',
      `铸造成功：《${stripAngleBrackets(finalModule.title)}》（${finalModule.ruleConfig.ruleName} · ${finalModule.chapters.length} 章节 / ${finalModule.npcs.length} 位深度 RP 角色 / ${finalModule.clues.length} 线索）`
    );

    return {
      module: finalModule,
      usedMock: false,
      stages: stages.map((s) => ({ ...s }))
    };
  } catch (err) {
    const reason = err?.message || '远程 API 请求失败';
    return runOfflineFallback(reason, webResearchResult, ledgerResult);
  }
}
