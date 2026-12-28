import { SAMPLE_MODULE, CLASSIC_SAMPLE_MODULE } from "../data/sampleModule.js";
import { EXTRA_BUILTIN_MODULES } from "../data/presetTemplates.js";
import { createDefaultBodyParts, evaluateBodyPartState } from "./diceAndTools.js";

const STORAGE_KEY = "ai_trpg_studio_v1";
const CURRENT_SCHEMA_VERSION = "1.6";
const SUPPORTED_IMPORT_SCHEMA_VERSIONS = new Set(["1.0", "1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "2.0", "3.0"]);
const PERSONAL_HOOK_TYPES = new Set(["支线", "宿敌", "弱点", "执念"]);
const REASONING_EFFORT_OPTIONS = new Set(["auto", "off", "low", "medium", "high"]);
const RANDOM_EVENT_FREQUENCIES = new Set(["low", "medium", "high"]);
const NPC_OBSERVABILITIES = new Set(["visible", "hidden", "rumor_only"]);
const OPENING_SOURCES = new Set(["adapted_from_text", "synthesized"]);
const DEFAULT_TIMELINE_ANCHOR = "故事开篇节点（此时间点后的原著剧透与既定结局默认隔离）";
const BASE_ATTRIBUTE_KEYS = ["physique", "agility", "perception", "will", "social", "craft"];
const DEFAULT_ITEM_DESC = "随身携带的物品。";
const DEFAULT_ITEM_EFFECT = "暂无特殊量化效果，可在行动中描述使用方式。";
const DEFAULT_ITEM_CATEGORY = "杂物";
const DEFAULT_MEMORY_CONFIG = { longTermSummaryInterval: 5 };

export const PROVIDER_PRESETS = [
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    hint: "性价比极高，推荐 deepseek-chat / deepseek-reasoner"
  },
  {
    id: "dashscope",
    name: "阿里云百炼 (DashScope)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    hint: "通义千问 OpenAI 兼容端点，支持 qwen-plus / qwen-max / deepseek"
  },
  {
    id: "tokenrhythm",
    name: "基元律动 TokenRhythm",
    baseUrl: "https://api.tokenrhythm.com/v1",
    hint: "基元律动聚合中转站（可按实际后台地址微调）"
  },
  {
    id: "moonshot",
    name: "Kimi / Moonshot",
    baseUrl: "https://api.moonshot.cn/v1",
    hint: "长上下文叙事稳定，支持 moonshot-v1 / kimi-k2 系列"
  },
  {
    id: "zhipu",
    name: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    hint: "智谱开放平台 OpenAI 兼容接口（glm-4 系列）"
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    hint: "官方端点，支持 gpt-4o / o3 / o4-mini 等"
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    hint: "全球多模型统一网关，一键切换 Claude / Gemini / GPT / Llama"
  },
  {
    id: "custom",
    name: "自定义兼容站",
    baseUrl: "",
    hint: "填入任意 OpenAI 兼容 Base URL（如中转站、Ollama、vLLM、OneAPI）"
  }
];

export const ITEM_CATALOG_HINTS = {
  // Starter character card: 沈清秋
  "防潮皮面手札": {
    desc: "涂有蜂蜡的厚实皮面笔记本，即使在浓雾与潮湿环境中也能保持纸页平整不晕墨。",
    effect: "记录与整理线索更条理分明，考据/推理类行动叙事有利（建议 +1）",
    category: "道具"
  },
  "老式黄铜怀表": {
    desc: "机芯走时沉稳的黄铜怀表，秒针清脆的滴答声能在高压环境中令人迅速平复呼吸。",
    effect: "精准计时并充当临时心理锚点，抗干扰/意志稳固时提供叙事优势",
    category: "装备"
  },
  "炭笔与印泥": {
    desc: "便携式石墨炭笔与朱砂印泥盒，适合快速拓印碑文、标记密室暗记与绘制现场草图。",
    effect: "用于拓印铭文、标记路线或核验文书细节",
    category: "道具"
  },
  "便携急救绷带": {
    desc: "经过简易消毒处理的弹性止血绷带卷，收束轻巧，适合战后或脱险时应急包扎。",
    effect: "包扎处理可为受伤部位额外恢复约 5 HP 并缓解出血/痛感减益",
    category: "消耗品"
  },
  // Starter character card: 陆昭
  "折叠战术扳手": {
    desc: "高碳钢打造的重型折叠扳手，既能拧动卡死的工业螺栓，也可充当趁手的近战防身器具。",
    effect: "拆解机关、撬门与应急近战防卫时提供工具优势",
    category: "装备"
  },
  "高流明强光手电": {
    desc: "配备聚焦反光杯的强光手电，光线足以刺破厚重灰雾与地下甬道的深邃黑暗。",
    effect: "照明幽暗环境、提升侦查细节清晰度，短暂致盲弱光生物",
    category: "装备"
  },
  "多用工具钳与绝缘胶带": {
    desc: "集剪线、夹持、拧螺丝于一体的工程钳与工业级绝缘胶带，应对电路与锁具故障的常备搭档。",
    effect: "临时修补器具、绕过简易电路锁扣或加固受损装备",
    category: "道具"
  },
  "应急止血喷雾": {
    desc: "压缩罐装的高效凝血与镇痛喷雾，喷洒在创口表面可迅速形成透气保护膜。",
    effect: "紧急止血镇痛，可快速恢复指定部位 HP 并缓解轻伤掣肘",
    category: "消耗品"
  },
  // Sample Module: 《灰塔第零层：遗忘回廊》
  "刻纹炭笔与测绘本": {
    desc: "专为遗物测绘设计的格纹手账与细尖炭笔，可精确记录摆锤节拍与石碑铭文比例。",
    effect: "测绘机关、比对节拍规律时提供【专精/感知】叙事优势",
    category: "道具"
  },
  "止血绷带（2卷）": {
    desc: "密封在油纸袋内的两卷医用止血绷带，在遍布断肢风险的灰塔回廊里尤为珍贵。",
    effect: "包扎休整时显著提升受伤部位恢复量（约 +5 HP），可应对 2 次急救",
    category: "消耗品"
  },
  "黄铜配重怀表": {
    desc: "内部加装平衡配重的精密黄铜怀表，在灰塔第零层的迷雾中隐隐透出微温。",
    effect: "充当自我认知锚点，短暂抵御记忆剥离与塔压共鸣侵蚀",
    category: "装备"
  },
  "折光棱镜": {
    desc: "切面莹澈的三棱光学水晶，可将弥散的灰雾光束折射为清晰的刻度投影。",
    effect: "配合【感知/意志】破解光学铭文与铭刻之门天平的关键道具",
    category: "线索"
  },
  "碎裂的零层通行铭牌": {
    desc: "从中间裂开的暗青色金属铭牌，边缘仍能辨认出模糊的第零层旧式核验编号。",
    effect: "向青铜傀儡「编号柒」出示核验身份，解锁封存档案情报",
    category: "线索"
  },
  "逆转配重栓": {
    desc: "六角形淬火金属插栓，表面刻有齿轮啮合凹槽，与倒悬齿轮廊的锁槽严丝合缝。",
    effect: "楔入倒悬齿轮廊锁槽可令巨型摆锤强制减速十秒，避免断肢风险",
    category: "道具"
  },
  "记忆砝码": {
    desc: "由灰袍收税人莫尔掌握的沉重青铜砝码，指腹贴近时能听见微弱的过往回响。",
    effect: "校准【铭刻之门】天平左盘、开启灰塔第一层升阶通道的关键器物",
    category: "线索"
  },
  // Classic Sample Module: 《雾港钟楼的第七声》
  "黄铜怀表": {
    desc: "走时略显老旧却依旧可靠的口袋怀表，便于在浓雾弥漫的午夜准确核对钟鸣时间。",
    effect: "精确卡点子夜报时与共振间隔，时间敏感行动中提供参考",
    category: "道具"
  },
  "煤油手电": {
    desc: "改良防风罩的便携煤油灯，暖黄灯火在潮湿海雾中不易熄灭。",
    effect: "驱散酒馆外围与钟楼底层黑暗，协助近距离勘察痕迹",
    category: "装备"
  },
  "调查笔记本": {
    desc: "密密麻麻记着访谈时间线、失踪名单与疑点的调查手记，是抽丝剥茧的好帮手。",
    effect: "梳理证词漏洞与线索交叉比对时提供叙事辅助",
    category: "道具"
  },
  "旧港防波堤地图": {
    desc: "泛黄折痕明显的雾港镇老地图，标出了防波堤、老钟楼后侧旧工具间及潮汐暗礁。",
    effect: "规划潜入路线、绕开港务局正门封锁哨卡时提供引导",
    category: "线索"
  },
  "点三八左轮手枪（6发）": {
    desc: "压满六发弹药的经典转轮手枪，在直面未知危险时给予调查员最后一道防线。",
    effect: "远程自卫威慑武器，危急时刻提供强力物理应对手段（限 6 发）",
    category: "装备"
  },
  "钟楼后门铁钥匙": {
    desc: "林浅珍藏的生锈备用铁钥匙，齿纹对应老钟楼后侧旧工具间的地下通道。",
    effect: "可悄然绕开正门岗哨，直通雾港钟楼底层机芯室",
    category: "线索"
  },
  // Extra Builtin Module: 《青云剑冢：残剑问心》
  "青云掌门密令玉牌": {
    desc: "温润白玉雕琢的掌门手令，背面铭刻听剑阁暗纹，在宗门外山具相当权威。",
    effect: "查验卷宗、与守墓老人或执法堂交涉时可作为身份凭证",
    category: "线索"
  },
  "青钢制式长剑": {
    desc: "青云宗外门弟子配发的青钢剑，刃口平整，虽无灵宝神异却胜在稳固可靠。",
    effect: "近身格斗防身与格挡残余剑气的基础兵器",
    category: "装备"
  },
  "静心镇煞符（3张）": {
    desc: "朱砂绘制的宗门制式护心符箓，燃起淡青灵光时可暂时驱散怨煞侵蚀。",
    effect: "稳固道心、降低心魔增长或缓解剑煞幻象压迫（共 3 张）",
    category: "消耗品"
  },
  "火折与墨拓绢布": {
    desc: "用于照明暗龛与拓印古碑铭文的随身用具，墨色不易随寒雾褪去。",
    effect: "勘察古碑残刻并完整留存文字证据",
    category: "道具"
  },
  "回灵凝露（1瓶）": {
    desc: "封装在青瓷小瓶内的清冽灵露，饮下后能迅速润泽经脉、补益损耗灵力。",
    effect: "服下可恢复【灵力】并稍微缓解轻度内息紊乱（限 1 次）",
    category: "消耗品"
  },
  // Extra Builtin Module: 《霓虹九层：记忆走私案》
  "便携式黑冰接入甲板": {
    desc: "改装过的地下黑客接入终端，外挂手动断连拨片，防止遭遇反追踪黑冰时瞬间烧脑。",
    effect: "执行【黑客/神经侵入】、破解加密终端与抵御黑冰反噬的核心装备",
    category: "装备"
  },
  "消音智能手枪（8发）": {
    desc: "配备低声压消音管与简易辅助瞄准链的智能手枪，适配雨夜窄巷中的精准压制。",
    effect: "隐蔽远程武装与危机交火应对工具（弹匣 8 发）",
    category: "装备"
  },
  "电磁脉冲微弹（2枚）": {
    desc: "拇指大小的微型 EMP 干扰弹，引爆后能在短半径内致盲无人机与电子门锁。",
    effect: "瘫痪侦察无人机、电子安防或暂缓义体敌人追击（共 2 枚）",
    category: "消耗品"
  },
  "一次性货运电梯伪造码": {
    desc: "从黑市渠道买来的临时验证磁码，仅能骗过下城区货运电梯闸机一次。",
    effect: "隐蔽绕开公司封锁电梯井、快速转往中层黑市数据廊",
    category: "线索"
  },
  "神经镇定注射剂（2支）": {
    desc: "蓝紫色透明液体密封在自动注射笔中，能在脑机濒临过热时强行拉低神经噪点。",
    effect: "降低【神经负荷】并稳定因黑冰冲击受损的头部状态（共 2 支）",
    category: "消耗品"
  }
};

export function getInventoryItemName(item) {
  if (item === null || item === undefined) return "";
  if (typeof item === "string") {
    const trimmed = item.trim();
    return trimmed === "[object Object]" ? "" : trimmed;
  }
  if (typeof item === "object") {
    const candidate = item.name ?? item.label ?? item.title ?? "";
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      return trimmed === "[object Object]" ? "" : trimmed;
    }
    return "";
  }
  const str = String(item).trim();
  return str === "[object Object]" ? "" : str;
}

export function normalizeInventoryItem(item) {
  if (item === null || item === undefined) return null;
  if (typeof item === "string") {
    const name = item.trim();
    if (!name || name === "[object Object]") return null;
    const hint = ITEM_CATALOG_HINTS[name] || null;
    return {
      name,
      desc: hint?.desc || DEFAULT_ITEM_DESC,
      effect: hint?.effect || DEFAULT_ITEM_EFFECT,
      category: hint?.category || DEFAULT_ITEM_CATEGORY
    };
  }
  if (typeof item === "object") {
    const name = getInventoryItemName(item);
    if (!name) return null;
    const hint = ITEM_CATALOG_HINTS[name] || null;
    const rawDesc = typeof item.desc === "string" && item.desc.trim()
      ? item.desc.trim()
      : typeof item.description === "string" && item.description.trim()
        ? item.description.trim()
        : "";
    const rawEffect = typeof item.effect === "string" && item.effect.trim() ? item.effect.trim() : "";
    const rawCategory = typeof item.category === "string" && item.category.trim() ? item.category.trim() : "";
    return {
      name,
      desc: rawDesc || hint?.desc || DEFAULT_ITEM_DESC,
      effect: rawEffect || hint?.effect || DEFAULT_ITEM_EFFECT,
      category: rawCategory || hint?.category || DEFAULT_ITEM_CATEGORY
    };
  }
  return null;
}

function normalizeInventoryList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const rawItem of rawList) {
    const normalized = normalizeInventoryItem(rawItem);
    if (!normalized) continue;
    if (seen.has(normalized.name)) continue;
    seen.add(normalized.name);
    out.push(normalized);
  }
  return out;
}

function normalizeMemoryConfig(rawCfg) {
  const src = rawCfg && typeof rawCfg === "object" ? rawCfg : {};
  const n = Math.round(Number(src.longTermSummaryInterval));
  const longTermSummaryInterval = Number.isFinite(n) ? Math.max(1, Math.min(30, n)) : DEFAULT_MEMORY_CONFIG.longTermSummaryInterval;
  return { longTermSummaryInterval };
}

function normalizeReasoningEffort(value) {
  const key = String(value || "").trim().toLowerCase();
  return REASONING_EFFORT_OPTIONS.has(key) ? key : "auto";
}

function normalizeRandomEventFrequency(value) {
  const key = String(value || "").trim().toLowerCase();
  return RANDOM_EVENT_FREQUENCIES.has(key) ? key : "medium";
}

function normalizeNpcObservability(value) {
  const key = String(value || "").trim().toLowerCase();
  return NPC_OBSERVABILITIES.has(key) ? key : "visible";
}

function normalizeOpeningSource(value) {
  const key = String(value || "").trim().toLowerCase();
  return OPENING_SOURCES.has(key) ? key : "adapted_from_text";
}

function normalizeGrowthState(rawGrowth) {
  const src = rawGrowth && typeof rawGrowth === "object" ? rawGrowth : {};
  const levelRaw = Math.round(Number(src.level));
  const level = Number.isFinite(levelRaw) && levelRaw >= 1 ? levelRaw : 1;
  const expRaw = Math.round(Number(src.exp));
  const exp = Number.isFinite(expRaw) && expRaw >= 0 ? expRaw : 0;
  const defaultNext = Math.max(100, 100 + (level - 1) * 50);
  const nextRaw = Math.round(Number(src.nextLevelExp));
  const nextLevelExp = Number.isFinite(nextRaw) && nextRaw >= 10 ? nextRaw : defaultNext;
  const ptsRaw = Math.round(Number(src.skillPoints));
  const skillPoints = Number.isFinite(ptsRaw) && ptsRaw >= 0 ? ptsRaw : 0;
  const totalRaw = Math.round(Number(src.totalExp));
  const totalExp = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : exp;
  const milestones = Array.isArray(src.milestones)
    ? src.milestones
        .filter((m) => m && typeof m === "object" && String(m.text || "").trim())
        .map((m) => {
          const t = Math.round(Number(m.turn));
          return {
            turn: Number.isFinite(t) && t >= 0 ? t : 0,
            text: String(m.text).trim().slice(0, 160)
          };
        })
        .slice(-50)
    : [];
  return { level, exp, nextLevelExp, skillPoints, totalExp, milestones };
}

function normalizeDivergenceAlerts(rawAlerts) {
  if (!Array.isArray(rawAlerts)) return [];
  const seen = new Set();
  const out = [];
  for (let idx = 0; idx < rawAlerts.length; idx++) {
    const item = rawAlerts[idx];
    if (!item || typeof item !== "object") continue;
    const reason = String(item.reason || "").trim();
    const suggestion = String(item.suggestion || item.temporaryCorrection || "").trim();
    if (!reason && !suggestion) continue;
    const turnRaw = Math.round(Number(item.turn));
    const turn = Number.isFinite(turnRaw) && turnRaw >= 0 ? turnRaw : 0;
    let id = String(item.id || "").trim();
    if (!id || seen.has(id)) {
      id = `div_${turn}_${fnv1aHex(`${reason}_${idx}`).slice(0, 6)}`;
    }
    seen.add(id);
    const levelRaw = String(item.level || item.divergenceLevel || "medium").trim().toLowerCase();
    const level = ["low", "medium", "high", "critical", "none"].includes(levelRaw) ? levelRaw : "medium";
    out.push({
      id,
      turn,
      level,
      reason: reason.slice(0, 300),
      suggestion: suggestion.slice(0, 300),
      resolved: Boolean(item.resolved)
    });
  }
  return out.slice(-30);
}

function inferPresetKeyFromUrl(baseUrl) {
  const clean = String(baseUrl || "").trim().toLowerCase();
  if (!clean) return "custom";
  if (clean.includes("deepseek.com")) return "deepseek";
  if (clean.includes("dashscope.aliyuncs.com")) return "dashscope";
  if (clean.includes("tokenrhythm")) return "tokenrhythm";
  if (clean.includes("moonshot.cn")) return "moonshot";
  if (clean.includes("bigmodel.cn")) return "zhipu";
  if (clean.includes("api.openai.com")) return "openai";
  if (clean.includes("openrouter.ai")) return "openrouter";
  return "custom";
}

function inferProviderNameFromUrl(baseUrl, fallbackName = "") {
  const presetKey = inferPresetKeyFromUrl(baseUrl);
  if (presetKey !== "custom") {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetKey);
    if (preset) return preset.name;
  }
  const cleanUrl = String(baseUrl || "").trim();
  if (cleanUrl) {
    try {
      const host = new URL(cleanUrl).hostname;
      if (host) return host;
    } catch {
      // Ignore malformed URL
    }
  }
  const fb = String(fallbackName || "").trim();
  return fb ? `${fb}（厂商）` : "未命名厂商";
}

function makeProviderDedupKey(baseUrl, apiKey) {
  const normUrl = String(baseUrl || "").trim().replace(/\/+$/, "").toLowerCase();
  const normKey = String(apiKey || "").trim();
  return `${normUrl}||${normKey}`;
}

export function normalizeProvider(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const baseUrl = String(src.baseUrl || "").trim();
  const apiKey = String(src.apiKey || "").trim();
  const presetKey =
    typeof src.presetKey === "string" && src.presetKey.trim()
      ? src.presetKey.trim()
      : inferPresetKeyFromUrl(baseUrl);
  const id = String(src.id || `prov_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).trim();
  const name = String(src.name || "").trim() || inferProviderNameFromUrl(baseUrl);
  const models = dedupeStrings(Array.isArray(src.models) ? src.models : []);
  const lastFetchedAt =
    typeof src.lastFetchedAt === "string" && src.lastFetchedAt.trim() ? src.lastFetchedAt.trim() : null;
  return {
    id,
    name,
    baseUrl,
    apiKey,
    models,
    lastFetchedAt,
    presetKey
  };
}

function normalizeProfile(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const providerId =
    typeof src.providerId === "string" && src.providerId.trim() ? src.providerId.trim() : null;
  return {
    id: String(src.id || `profile_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).trim(),
    providerId,
    name: String(src.name || "未命名配置").trim() || "未命名配置",
    baseUrl: String(src.baseUrl || "").trim(),
    apiKey: String(src.apiKey || "").trim(),
    model: String(src.model || "").trim(),
    temperature: Number.isFinite(Number(src.temperature)) ? Number(src.temperature) : 0.7,
    maxTokens:
      Number.isFinite(Number(src.maxTokens)) && Number(src.maxTokens) > 0
        ? Math.round(Number(src.maxTokens))
        : 1500,
    reasoningEffort: normalizeReasoningEffort(src.reasoningEffort)
  };
}

function migrateProvidersAndProfiles(rawProviders, rawProfiles) {
  const providers = [];
  const providerById = new Map();
  const providerByKey = new Map();

  if (Array.isArray(rawProviders)) {
    for (const rp of rawProviders) {
      if (!rp || typeof rp !== "object") continue;
      const np = normalizeProvider(rp);
      if (providerById.has(np.id)) continue;
      providers.push(np);
      providerById.set(np.id, np);
      if (np.baseUrl || np.apiKey) {
        const dk = makeProviderDedupKey(np.baseUrl, np.apiKey);
        if (!providerByKey.has(dk)) {
          providerByKey.set(dk, np);
        }
      }
    }
  }

  const profiles = [];
  if (Array.isArray(rawProfiles)) {
    for (const rprof of rawProfiles) {
      if (!rprof || typeof rprof !== "object") continue;
      const prof = normalizeProfile(rprof);

      if (prof.providerId && providerById.has(prof.providerId)) {
        const linked = providerById.get(prof.providerId);
        if (!prof.baseUrl && linked.baseUrl) prof.baseUrl = linked.baseUrl;
        if (!prof.apiKey && linked.apiKey) prof.apiKey = linked.apiKey;
      } else if (prof.baseUrl || prof.apiKey) {
        const dk = makeProviderDedupKey(prof.baseUrl, prof.apiKey);
        let matched = providerByKey.get(dk) || null;
        if (!matched) {
          matched = normalizeProvider({
            id: `prov_mig_${fnv1aHex(dk)}`,
            name: inferProviderNameFromUrl(prof.baseUrl, prof.name),
            baseUrl: prof.baseUrl,
            apiKey: prof.apiKey,
            models: prof.model ? [prof.model] : [],
            lastFetchedAt: null,
            presetKey: inferPresetKeyFromUrl(prof.baseUrl)
          });
          let suffix = 1;
          const baseId = matched.id;
          while (providerById.has(matched.id)) {
            matched.id = `${baseId}_${suffix++}`;
          }
          providers.push(matched);
          providerById.set(matched.id, matched);
          providerByKey.set(dk, matched);
        } else if (prof.model && !matched.models.includes(prof.model)) {
          matched.models.push(prof.model);
        }
        prof.providerId = matched.id;
      } else {
        prof.providerId = null;
      }

      profiles.push(prof);
    }
  }

  return { providers, profiles };
}

function isSupportedImportSchemaVersion(ver) {
  const s = String(ver || "").trim();
  if (!s) return true;
  if (SUPPORTED_IMPORT_SCHEMA_VERSIONS.has(s)) return true;
  const num = Number(s);
  return Number.isFinite(num) && num >= 1.0 && num <= 3.0;
}

function inferOptionStyleReward(opt) {
  const text = `${opt?.focus || ""} ${opt?.label || ""} ${opt?.action || ""}`;
  let style = typeof opt?.style === "string" ? opt.style.trim().slice(0, 4) : "";
  let reward = typeof opt?.reward === "string" ? opt.reward.trim().slice(0, 6) : "";

  if (!style) {
    if (/(包扎|急救|休整|稳神|掩体|退守|防御|撤|观察退路)/.test(text)) style = "防守";
    else if (/(交涉|说服|试探|套话|打听|询问|合作|安抚|交易|社交|质问)/.test(text)) style = "交涉";
    else if (/(巧取|绕开|潜行|工具|拆解|伪装|偷|卡位|机关|撬|借势)/.test(text)) style = "巧取";
    else if (/(强行|破门|硬闯|突进|压制|果断|正面|攻|施压|破局)/.test(text)) style = "激进";
    else if (/(钩子|共鸣|心锚|记忆|执念|直觉|灵觉|呼应|宿命)/.test(text)) style = "共鸣";
    else style = "探索";
  }

  if (!reward) {
    if (style === "防守") reward = /(包扎|急救|休整|止血)/.test(text) ? "保状态" : "避风险";
    else if (style === "交涉") reward = /(质问|施压|揭穿)/.test(text) ? "破局" : "拉好感";
    else if (style === "巧取") reward = "省精力";
    else if (style === "激进") reward = "破局";
    else if (style === "共鸣") reward = "解钩子";
    else reward = /(前路|前往|推进|出口|捷径)/.test(text) ? "稳推进" : "高情报";
  }

  return { style, reward };
}

function normalizeActionOptionItem(opt, fallbackId) {
  if (!opt || typeof opt !== "object") return null;
  const rawAction = String(opt.action ?? opt.text ?? opt.label ?? "").trim();
  const rawLabel = String(opt.label ?? opt.title ?? rawAction.slice(0, 14) ?? "").trim();
  if (!rawAction && !rawLabel) return null;
  const parsedId = Math.round(Number(opt.id));
  const id = parsedId >= 1 && parsedId <= 3 ? parsedId : fallbackId;
  const { style, reward } = inferOptionStyleReward(opt);
  return {
    id,
    label: rawLabel || rawAction.slice(0, 14),
    action: rawAction || rawLabel,
    focus: typeof opt.focus === "string" ? opt.focus.trim() : "",
    risk: typeof opt.risk === "string" ? opt.risk.trim() : "",
    style,
    reward
  };
}

function normalizeHookType(rawType) {
  const s = String(rawType ?? "").trim();
  if (!s) return "支线";
  if (PERSONAL_HOOK_TYPES.has(s)) return s;
  if (/(宿敌|敌手|仇敌|死敌|对手|追猎|宿命之敌|rival|enemy|nemesis)/i.test(s) || /[敌仇]/.test(s)) {
    return "宿敌";
  }
  if (/(弱点|缺陷|软肋|破绽|旧伤|恐惧|忌讳|创伤|代价|flaw|weakness|defect)/i.test(s) || /[弱缺忌怕]/.test(s)) {
    return "弱点";
  }
  if (/(执念|目标|夙愿|信念|誓言|心结|执着|欲望|宿命|追求|obsession|goal|ideal|bond|destiny)/i.test(s) || /[执愿誓]/.test(s)) {
    return "执念";
  }
  return "支线";
}

export function normalizePersonalHooks(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seenIds = new Set();
  for (let idx = 0; idx < rawList.length; idx++) {
    const item = rawList[idx];
    if (!item || typeof item !== "object") continue;
    const title = String(item.title ?? item.name ?? item.label ?? "").trim();
    if (!title) continue;
    let id = String(item.id || "").trim();
    if (!id || seenIds.has(id)) {
      id = `hook_${idx + 1}_${fnv1aHex(`${title}_${idx}`).slice(0, 6)}`;
    }
    if (seenIds.has(id)) {
      id = `hook_${idx + 1}_${Date.now().toString(36).slice(-4)}`;
    }
    seenIds.add(id);
    out.push({
      id,
      title: title.slice(0, 48),
      type: normalizeHookType(item.type),
      desc: String(item.desc ?? item.description ?? "").trim(),
      triggerHint: String(item.triggerHint ?? item.trigger ?? item.hint ?? "").trim()
    });
    if (out.length >= 4) break;
  }
  return out;
}

function normalizeWorldlineEvents(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seenIds = new Set();
  for (let idx = 0; idx < rawList.length; idx++) {
    const ev = rawList[idx];
    if (!ev || typeof ev !== "object") continue;
    const title = String(ev.title || "").trim();
    if (!title) continue;
    const turn = Math.round(Number(ev.turn));
    const safeTurn = Number.isFinite(turn) && turn >= 0 ? turn : 0;
    let id = String(ev.id || "").trim();
    if (!id || seenIds.has(id)) {
      id = `wl_${safeTurn}_${fnv1aHex(`${title}_${idx}`).slice(0, 6)}`;
    }
    seenIds.add(id);
    out.push({
      id,
      turn: safeTurn,
      title: title.slice(0, 60),
      impact: String(ev.impact || "").trim(),
      originalDivergence: String(ev.originalDivergence || "").trim(),
      irreversible: ev.irreversible !== undefined ? Boolean(ev.irreversible) : true
    });
  }
  return out.slice(-50);
}

function normalizeRelationshipTimeline(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seenIds = new Set();
  for (let idx = 0; idx < rawList.length; idx++) {
    const rel = rawList[idx];
    if (!rel || typeof rel !== "object") continue;
    const npcName = String(rel.npcName ?? rel.name ?? "").trim();
    if (!npcName) continue;
    const turn = Math.round(Number(rel.turn));
    const safeTurn = Number.isFinite(turn) && turn >= 0 ? turn : 0;
    const rawTrust = Number(rel.trust);
    const trust = Number.isFinite(rawTrust) ? Math.max(0, Math.min(100, Math.round(rawTrust))) : 50;
    const rawDelta = Number(rel.trustDelta);
    const trustDelta = Number.isFinite(rawDelta) ? Math.round(rawDelta) : 0;
    const defaultAttitude =
      trust >= 75 ? "信任" : trust >= 60 ? "友善" : trust <= 25 ? "敌对" : trust <= 40 ? "戒备" : "观察中";
    let id = String(rel.id || "").trim();
    if (!id || seenIds.has(id)) {
      id = `rel_${safeTurn}_${fnv1aHex(`${npcName}_${idx}`).slice(0, 6)}`;
    }
    seenIds.add(id);
    out.push({
      id,
      turn: safeTurn,
      npcName: npcName.slice(0, 32),
      attitude: String(rel.attitude || defaultAttitude).trim() || defaultAttitude,
      trust,
      trustDelta,
      note: String(rel.note || "").trim()
    });
  }
  return out.slice(-80);
}

function normalizeTurnSummaryItem(item) {
  if (!item || typeof item !== "object") return null;
  const turn = Math.round(Number(item.turn));
  const summary = String(item.summary || "").trim();
  if (!summary) return null;
  const keyEvents = Array.isArray(item.keyEvents) ? dedupeStrings(item.keyEvents) : [];
  const createdAt = Number.isFinite(Number(item.createdAt))
    ? Number(item.createdAt)
    : Date.now();
  return {
    turn: Number.isFinite(turn) && turn >= 0 ? turn : 0,
    summary,
    keyEvents,
    createdAt
  };
}

let memoryFallbackStore = null;

function deepClone(obj) {
  if (obj === null || obj === undefined) return obj;
  return JSON.parse(JSON.stringify(obj));
}

export function stripAngleBrackets(title) {
  let s = String(title ?? "").trim();
  while (s.startsWith("《") && s.endsWith("》") && s.length >= 2) {
    let depth = 0;
    let wrapsWhole = true;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "《") depth++;
      else if (s[i] === "》") depth--;
      if (depth === 0 && i < s.length - 1) {
        wrapsWhole = false;
        break;
      }
    }
    if (wrapsWhole && depth === 0) {
      s = s.slice(1, -1).trim();
    } else {
      break;
    }
  }
  return s;
}

function dedupeStrings(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = String(item ?? "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function normalizeAugmentsList(rawList, partKey = "torso") {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((a) => a && typeof a === "object" && String(a.name || "").trim())
    .map((a, idx) => ({
      id: String(a.id || `aug_${partKey}_${idx + 1}`),
      name: String(a.name).trim(),
      effect: String(a.effect || "").trim(),
      bonus: Number.isFinite(Number(a.bonus)) ? Math.max(-3, Math.min(4, Math.round(Number(a.bonus)))) : 0
    }));
}

function normalizeAugmentsMap(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object") return out;
  for (const [partKey, list] of Object.entries(rawMap)) {
    const normalized = normalizeAugmentsList(list, partKey);
    if (normalized.length > 0) {
      out[partKey] = normalized;
    }
  }
  return out;
}

function createStarterCharacterCards() {
  const now = new Date().toISOString();
  return [
    {
      id: "card_preset_shen_qingqiu",
      name: "沈清秋",
      occupation: "游历记录者",
      background:
        "随身携带着防潮皮面手札与老式黄铜怀表的跨界记录者，习惯在异象与风暴边缘保持冷静，擅长从环境细节、典籍残页与人物微表情中还原隐秘真相。",
      traits: ["过目不忘", "冷静观察", "典籍考据"],
      baseAttributes: {
        physique: 5,
        agility: 6,
        perception: 8,
        will: 7,
        social: 7,
        craft: 7
      },
      inventory: [
        "防潮皮面手札",
        "老式黄铜怀表",
        "炭笔与印泥",
        "便携急救绷带"
      ].map((name) => normalizeInventoryItem(name)),
      designRationale:
        "定位为偏向观察与记录的智谋型旅者：感知(8)为核心强项，意志/社交/专精(7)均衡支撑高压考据与交涉，敏捷(6)保证基本机动，体魄(5)略偏弱作为合理短板。",
      augments: {
        torso: [
          {
            id: "aug_preset_yupei",
            name: "护心青玉符",
            effect: "微弱凝神静气，面对压迫与诡谲异象时稳住心脉",
            bonus: 1
          }
        ]
      },
      personalHooks: [
        {
          id: "hook_sqq_journal",
          title: "残缺的零号手札",
          type: "支线",
          desc: "师承前辈曾留下一段被撕去的异象手札，页脚残印似乎指向各地失控的时间锚点与封存档案。",
          triggerHint: "接触加密档案、古老碑文或异常记录者时"
        },
        {
          id: "hook_sqq_watch",
          title: "倒转的怀表低语",
          type: "弱点",
          desc: "随身老式黄铜怀表在强精神侵蚀或高共鸣场合会短暂倒转，勾起一段被主动封存的失序记忆。",
          triggerHint: "遭遇精神侵蚀、认知干扰或直视禁忌真相时"
        }
      ],
      createdAt: now
    },
    {
      id: "card_preset_lu_zhao",
      name: "陆昭",
      occupation: "机械战术师",
      background:
        "出身边缘工坊的前线工程与战术专家，擅长机关拆解、临时改装器具与应急近战防卫，坚信任何看似无解的异界法则背后都存在可被观测与撬动的支点。",
      traits: ["临场改装", "战场直觉", "机械亲和"],
      baseAttributes: {
        physique: 7,
        agility: 7,
        perception: 6,
        will: 6,
        social: 5,
        craft: 9
      },
      inventory: [
        "折叠战术扳手",
        "高流明强光手电",
        "多用工具钳与绝缘胶带",
        "应急止血喷雾"
      ].map((name) => normalizeInventoryItem(name)),
      designRationale:
        "定位为前线技术专家：专精(9)拉满体现顶级机关与改装造诣，体魄与敏捷(7)支撑现场施作与应急防卫，感知与意志(6)稳健，社交(5)体现不善虚套的工匠性格。",
      augments: {
        rightArm: [
          {
            id: "aug_preset_brace",
            name: "碳纤战术护腕",
            effect: "稳固右臂发力与精细拆装操作，降低受创风险",
            bonus: 1
          }
        ]
      },
      personalHooks: [
        {
          id: "hook_lz_rival",
          title: "失窃的工坊共振核",
          type: "宿敌",
          desc: "当年背叛边缘工坊的旧搭档带走了陆昭亲手设计的共振核心，其改装痕迹仍会出现在危险机关中。",
          triggerHint: "遇到精密机关、黑市改装品或异常机械构造时"
        },
        {
          id: "hook_lz_pivot",
          title: "万物皆有可撬支点",
          type: "执念",
          desc: "拒绝向无法量化的宿命妥协，即使面对超常异象也执意寻找能以工程手段拆解或卡死的物理破绽。",
          triggerHint: "陷入绝境封锁、遭遇强敌压制或面对无解谜题时"
        }
      ],
      createdAt: now
    }
  ];
}

function normalizeCharacterCard(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawAttrs = src.baseAttributes && typeof src.baseAttributes === "object" ? src.baseAttributes : {};
  const baseAttributes = {};
  for (const key of BASE_ATTRIBUTE_KEYS) {
    const val = Number(rawAttrs[key]);
    baseAttributes[key] = Number.isFinite(val) ? Math.max(1, Math.min(10, Math.round(val))) : 6;
  }

  return {
    id: String(src.id || `card_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    name: String(src.name || "无名旅者").trim() || "无名旅者",
    occupation: String(src.occupation || "自由探索者").trim() || "自由探索者",
    background: String(src.background || "").trim(),
    designRationale: String(src.designRationale || "").trim(),
    traits: dedupeStrings(src.traits),
    baseAttributes,
    inventory: normalizeInventoryList(src.inventory),
    augments: normalizeAugmentsMap(src.augments),
    personalHooks: normalizePersonalHooks(deepClone(src.personalHooks)),
    createdAt: String(src.createdAt || new Date().toISOString())
  };
}

function normalizeCodexUnlocked(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    world: dedupeStrings(src.world),
    npcs: dedupeStrings(src.npcs),
    npcSecrets: dedupeStrings(src.npcSecrets),
    locations: dedupeStrings(src.locations),
    clues: dedupeStrings(src.clues),
    items: dedupeStrings(src.items)
  };
}

function fnv1aHex(str) {
  let hash = 0x811c9dc5;
  const text = String(str || "");
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function sanitizeFilename(title) {
  const cleaned = String(title || "towersim_module")
    .replace(/[《》<>:"/\\|?*\x00-\x1f]/g, "")
    .replace(/\s+/g, "_")
    .trim();
  return cleaned.slice(0, 64) || "towersim_module";
}

export function createDefaultRuleConfig(playMode = "tower_sim") {
  if (playMode === "classic_trpg") {
    return {
      playMode: "classic_trpg",
      ruleName: "克苏鲁的呼唤 7版（经典规则）",
      resolutionStyle: "d100_skill",
      attributes: [
        { key: "STR", label: "力量 (STR)", desc: "肌肉力量与近身对抗", defaultValue: 55 },
        { key: "DEX", label: "敏捷 (DEX)", desc: "身手反应与闪避能力", defaultValue: 60 },
        { key: "INT", label: "智力 (INT)", desc: "逻辑推理与灵感洞察", defaultValue: 70 },
        { key: "POW", label: "意志 (POW)", desc: "精神韧性与抗神秘侵蚀", defaultValue: 60 },
        { key: "APP", label: "外貌 (APP)", desc: "第一印象与社交亲和力", defaultValue: 55 },
        { key: "EDU", label: "教育 (EDU)", desc: "学识背景与文献检索", defaultValue: 65 }
      ],
      resources: [
        { key: "san", label: "理智 (SAN)", max: 99, defaultValue: 65, color: "#a855f7" },
        { key: "mp", label: "魔力 (MP)", max: 12, defaultValue: 12, color: "#3b82f6" }
      ],
      adaptationNotes: "经典百分骰（1d100 ≤ 技能值）跑团规则，配合六大解剖部位伤势判定与理智/魔力资源条。"
    };
  }

  return {
    playMode: "tower_sim",
    ruleName: "塔模拟·泛用叙事规则",
    resolutionStyle: "2d6_tiered",
    attributes: [
      { key: "physique", label: "体魄", desc: "力量、耐力与承受物理冲击的能力", defaultValue: 6 },
      { key: "agility", label: "敏捷", desc: "闪避、潜行、反应速度与肢体协调", defaultValue: 6 },
      { key: "perception", label: "感知", desc: "洞察环境细节、陷阱破绽与暗藏线索", defaultValue: 7 },
      { key: "will", label: "意志", desc: "抵抗精神侵蚀、恐惧与高塔压迫的定力", defaultValue: 6 },
      { key: "social", label: "社交", desc: "交涉、说服、察言观色与同盟建立", defaultValue: 6 },
      { key: "craft", label: "专精", desc: "机关拆解、考据分析与急救实务能力", defaultValue: 6 }
    ],
    resources: [
      { key: "stamina", label: "精力", max: 12, defaultValue: 12, color: "#22c55e" },
      { key: "focus", label: "心智", max: 10, defaultValue: 10, color: "#38bdf8" }
    ],
    adaptationNotes:
      "塔模拟通用类跑团规则：2d6 + 属性修正 - 部位伤势减益，≤6失败 / 7-9代价成功 / 10-11成功 / 12+大成功；可按不同世界观随时改名与微调。"
  };
}

function normalizeBodyPartsObject(rawParts, legacyHp, legacyMaxHp) {
  const defaults = createDefaultBodyParts();
  const result = {};

  for (const [key, defPart] of Object.entries(defaults)) {
    const src = rawParts && typeof rawParts === "object" && rawParts[key] && typeof rawParts[key] === "object" ? rawParts[key] : null;
    const maxHp = src && Number(src.maxHp) > 0 ? Math.round(Number(src.maxHp)) : defPart.maxHp;
    const hp = src && Number.isFinite(Number(src.hp)) ? Math.round(Number(src.hp)) : maxHp;
    const part = {
      key,
      label: src?.label ? String(src.label) : defPart.label,
      hp,
      maxHp,
      status: "healthy",
      debuffs: [],
      augments: normalizeAugmentsList(src?.augments, key)
    };
    evaluateBodyPartState(part);
    result[key] = part;
  }

  // If migrating a damaged v1 session/template without bodyParts, reflect HP loss on torso
  if ((!rawParts || typeof rawParts !== "object") && Number.isFinite(Number(legacyHp)) && Number.isFinite(Number(legacyMaxHp)) && Number(legacyMaxHp) > 0) {
    const ratio = Math.max(0, Math.min(1, Number(legacyHp) / Number(legacyMaxHp)));
    if (ratio < 1) {
      result.torso.hp = Math.round(result.torso.maxHp * ratio);
      evaluateBodyPartState(result.torso);
    }
  }

  return result;
}

function normalizeRuleConfig(rawCfg, playMode) {
  const fallback = createDefaultRuleConfig(playMode);
  if (!rawCfg || typeof rawCfg !== "object") {
    return fallback;
  }

  const resolvedPlayMode = rawCfg.playMode === "classic_trpg" || rawCfg.playMode === "tower_sim" ? rawCfg.playMode : playMode;
  const resolutionStyle = ["2d6_tiered", "d100_skill", "narrative_tags"].includes(rawCfg.resolutionStyle)
    ? rawCfg.resolutionStyle
    : fallback.resolutionStyle;

  const attributes =
    Array.isArray(rawCfg.attributes) && rawCfg.attributes.length > 0
      ? rawCfg.attributes
          .filter((a) => a && typeof a === "object" && (a.key || a.label))
          .map((a, idx) => ({
            key: String(a.key || `attr_${idx + 1}`).trim(),
            label: String(a.label || a.key || `属性${idx + 1}`).trim(),
            desc: String(a.desc || "").trim(),
            defaultValue: Number.isFinite(Number(a.defaultValue))
              ? Number(a.defaultValue)
              : resolvedPlayMode === "classic_trpg"
                ? 55
                : 6
          }))
      : fallback.attributes;

  const resources =
    Array.isArray(rawCfg.resources) && rawCfg.resources.length > 0
      ? rawCfg.resources
          .filter((r) => r && typeof r === "object" && (r.key || r.label))
          .map((r, idx) => {
            const max = Math.max(1, Math.round(Number(r.max) || 10));
            const defVal = Number.isFinite(Number(r.defaultValue)) ? Math.round(Number(r.defaultValue)) : max;
            return {
              key: String(r.key || `res_${idx + 1}`).trim(),
              label: String(r.label || r.key || `资源${idx + 1}`).trim(),
              max,
              defaultValue: Math.max(0, Math.min(max, defVal)),
              color: String(r.color || "#38bdf8").trim()
            };
          })
      : fallback.resources;

  return {
    playMode: resolvedPlayMode,
    ruleName: String(rawCfg.ruleName || fallback.ruleName).trim(),
    resolutionStyle,
    attributes,
    resources,
    adaptationNotes: String(rawCfg.adaptationNotes || fallback.adaptationNotes || "").trim()
  };
}

function buildResourcesMap(rawResources, ruleConfig, legacyPlayer = {}) {
  const map = {};
  const cfgResources = Array.isArray(ruleConfig?.resources) ? ruleConfig.resources : [];

  for (const rCfg of cfgResources) {
    const existing = rawResources && typeof rawResources === "object" ? rawResources[rCfg.key] : null;
    const max = Math.max(1, Math.round(Number(existing?.max ?? rCfg.max) || 10));
    let val = existing && Number.isFinite(Number(existing.value)) ? Number(existing.value) : Number(rCfg.defaultValue);

    // Seamless migration of v1 san / mp
    if (!existing) {
      if (rCfg.key === "san" && Number.isFinite(Number(legacyPlayer.san))) {
        val = Number(legacyPlayer.san);
      } else if (rCfg.key === "mp" && Number.isFinite(Number(legacyPlayer.mp))) {
        val = Number(legacyPlayer.mp);
      }
    }

    map[rCfg.key] = {
      key: rCfg.key,
      label: String(existing?.label || rCfg.label || rCfg.key),
      value: Math.max(0, Math.min(max, Math.round(Number.isFinite(val) ? val : max))),
      max,
      color: String(existing?.color || rCfg.color || "#38bdf8")
    };
  }

  // Preserve any extra custom resources already present
  if (rawResources && typeof rawResources === "object") {
    for (const [k, res] of Object.entries(rawResources)) {
      if (!(k in map) && res && typeof res === "object") {
        const max = Math.max(1, Math.round(Number(res.max) || 10));
        const value = Math.max(0, Math.min(max, Math.round(Number(res.value) || 0)));
        map[k] = {
          key: k,
          label: String(res.label || k),
          value,
          max,
          color: String(res.color || "#38bdf8")
        };
      }
    }
  }

  return map;
}

export function normalizeModuleV2(mod) {
  if (!mod || typeof mod !== "object") {
    return deepClone(SAMPLE_MODULE);
  }

  const raw = deepClone(mod);
  const rawRuleSystem = String(raw.ruleSystem || "").toUpperCase();
  const inferredPlayMode =
    raw.playMode === "tower_sim" || raw.playMode === "classic_trpg"
      ? raw.playMode
      : raw.ruleConfig?.playMode === "tower_sim" || raw.ruleConfig?.playMode === "classic_trpg"
        ? raw.ruleConfig.playMode
        : rawRuleSystem === "COC7" || rawRuleSystem === "DND5E"
          ? "classic_trpg"
          : "tower_sim";

  const ruleSystem = ["TOWERSIM", "COC7", "DND5E", "FREE", "INFINITE"].includes(rawRuleSystem)
    ? rawRuleSystem
    : inferredPlayMode === "classic_trpg"
      ? "COC7"
      : "TOWERSIM";

  const ruleConfig = normalizeRuleConfig(raw.ruleConfig, inferredPlayMode);
  const tpl = raw.playerTemplate && typeof raw.playerTemplate === "object" ? raw.playerTemplate : {};

  // Build normalized attributes from ruleConfig + existing playerTemplate.attributes
  const attributes = {};
  for (const attrCfg of ruleConfig.attributes) {
    const existingVal = tpl.attributes?.[attrCfg.key] ?? tpl.attributes?.[attrCfg.label];
    attributes[attrCfg.key] = Number.isFinite(Number(existingVal)) ? Number(existingVal) : attrCfg.defaultValue;
  }
  if (tpl.attributes && typeof tpl.attributes === "object") {
    for (const [k, v] of Object.entries(tpl.attributes)) {
      if (!(k in attributes) && Number.isFinite(Number(v))) {
        attributes[k] = Number(v);
      }
    }
  }

  const bodyParts = normalizeBodyPartsObject(tpl.bodyParts, tpl.hp, tpl.maxHp);
  const resources = buildResourcesMap(tpl.resources, ruleConfig, tpl);
  const traits = Array.isArray(tpl.traits)
    ? tpl.traits.map((t) => String(t).trim()).filter(Boolean)
    : [];

  const chapters = Array.isArray(raw.chapters)
    ? raw.chapters.map((ch, idx) => ({
        id: String(ch?.id || `ch_${idx + 1}`),
        title: String(ch?.title || `第${idx + 1}幕`),
        location: String(ch?.location || `区域${idx + 1}`),
        objective: String(ch?.objective || "探索当前区域并收集线索"),
        gmNotes: String(ch?.gmNotes || ""),
        triggerToNext: String(ch?.triggerToNext || ""),
        possibleEndings: Array.isArray(ch?.possibleEndings) ? ch.possibleEndings.map(String) : []
      }))
    : [];

  const npcs = Array.isArray(raw.npcs)
    ? raw.npcs.map((n, idx) => {
        const parsedChapIdx = Math.round(Number(n?.appearanceChapterIndex));
        const baseNpc = {
          id: String(n?.id || `npc_${idx + 1}`),
          name: String(n?.name || `角色${idx + 1}`),
          role: String(n?.role || "关键人物"),
          appearance: String(n?.appearance || ""),
          personality: String(n?.personality || ""),
          speechStyle: String(n?.speechStyle || ""),
          publicInfo: String(n?.publicInfo || ""),
          secret: String(n?.secret || ""),
          knownFacts: Array.isArray(n?.knownFacts) ? n.knownFacts.map(String).filter(Boolean) : [],
          initialLocation: String(n?.initialLocation || chapters[0]?.location || "起点场景"),
          affection: Number.isFinite(Number(n?.affection)) ? Number(n.affection) : 0,
          firstAppearance: String(n?.firstAppearance || "").trim(),
          appearanceChapterIndex: Number.isFinite(parsedChapIdx) && parsedChapIdx >= 0 ? parsedChapIdx : 0,
          observability: normalizeNpcObservability(n?.observability)
        };
        if (n?.rpProfile && typeof n.rpProfile === "object") {
          baseNpc.rpProfile = deepClone(n.rpProfile);
        }
        if (n?.behaviorLedger && typeof n.behaviorLedger === "object") {
          baseNpc.behaviorLedger = deepClone(n.behaviorLedger);
        }
        if (n?.webVerification && typeof n.webVerification === "object") {
          baseNpc.webVerification = deepClone(n.webVerification);
        }
        return baseNpc;
      })
    : [];

  const clues = Array.isArray(raw.clues)
    ? raw.clues.map((c, idx) => ({
        id: String(c?.id || `clue_${idx + 1}`),
        title: String(c?.title || `线索${idx + 1}`),
        location: String(c?.location || chapters[0]?.location || "起点场景"),
        requiredSkill: String(c?.requiredSkill || (inferredPlayMode === "classic_trpg" ? "侦查" : "感知")),
        difficulty: ["regular", "hard", "extreme", "auto"].includes(c?.difficulty) ? c.difficulty : "regular",
        description: String(c?.description || ""),
        gmTruth: String(c?.gmTruth || "")
      }))
    : [];

  const webKnowledge = Array.isArray(raw.webKnowledge)
    ? raw.webKnowledge
        .filter((w) => w && typeof w === "object")
        .map((w) => ({
          query: String(w.query || ""),
          summary: String(w.summary || ""),
          ruleMapping: String(w.ruleMapping || ""),
          sources: Array.isArray(w.sources) ? w.sources.map(String) : [],
          fetchedAt: String(w.fetchedAt || new Date().toISOString())
        }))
    : [];

  return {
    id: String(raw.id || `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    title: String(raw.title || "《未命名塔模拟模组》"),
    playMode: inferredPlayMode,
    ruleSystem,
    ruleConfig,
    genre: String(raw.genre || (inferredPlayMode === "classic_trpg" ? "悬疑调查" : "高塔类跑团")),
    summary: String(raw.summary || ""),
    worldSetting: String(raw.worldSetting || ""),
    openingNarration: String(raw.openingNarration || raw.summary || ""),
    openingSource: normalizeOpeningSource(raw.openingSource),
    timelineAnchor: String(raw.timelineAnchor || "").trim() || DEFAULT_TIMELINE_ANCHOR,
    sourceType: ["builtin", "custom", "novel_forge"].includes(raw.sourceType) ? raw.sourceType : "custom",
    createdAt: String(raw.createdAt || new Date().toISOString()),
    webKnowledge,
    playerTemplate: {
      name: String(tpl.name || (inferredPlayMode === "classic_trpg" ? "调查员" : "无铭登塔者")),
      occupation: String(tpl.occupation || (inferredPlayMode === "classic_trpg" ? "私家侦探" : "探索者")),
      traits,
      bodyParts,
      resources,
      attributes,
      skills: tpl.skills && typeof tpl.skills === "object" ? deepClone(tpl.skills) : {},
      inventory: normalizeInventoryList(tpl.inventory)
    },
    chapters,
    npcs,
    clues
  };
}

function normalizeSessionV2(rawSession, modules) {
  if (!rawSession || typeof rawSession !== "object" || !rawSession.id) return null;
  const s = deepClone(rawSession);
  const mod = modules.find((m) => m.id === s.moduleId) || null;
  const ruleConfig = mod?.ruleConfig || createDefaultRuleConfig(mod?.playMode || "tower_sim");

  if (!s.player || typeof s.player !== "object") {
    s.player = {};
  }
  s.player.name = String(s.player.name || mod?.playerTemplate?.name || "探索者");
  s.player.occupation = String(s.player.occupation || mod?.playerTemplate?.occupation || "自由探索者");
  s.player.background = String(s.player.background || "").trim();
  s.player.traits = Array.isArray(s.player.traits)
    ? s.player.traits.map(String)
    : Array.isArray(mod?.playerTemplate?.traits)
      ? [...mod.playerTemplate.traits]
      : [];
  s.player.bodyParts = normalizeBodyPartsObject(s.player.bodyParts, s.player.hp, s.player.maxHp);
  s.player.resources = buildResourcesMap(s.player.resources, ruleConfig, s.player);
  s.player.attributes = s.player.attributes && typeof s.player.attributes === "object" ? s.player.attributes : {};
  s.player.skills = s.player.skills && typeof s.player.skills === "object" ? s.player.skills : {};
  s.player.inventory = normalizeInventoryList(s.player.inventory);
  s.player.personalHooks = normalizePersonalHooks(deepClone(s.player.personalHooks));

  // Remove obsolete monolithic HP bar fields cleanly after migration
  delete s.player.hp;
  delete s.player.maxHp;

  const parsedRefreshSeed = Math.round(Number(s.optionsRefreshSeed));
  s.optionsRefreshSeed = Number.isFinite(parsedRefreshSeed) && parsedRefreshSeed >= 0 ? parsedRefreshSeed : 0;

  const parsedSimNum = Math.round(Number(s.simNumber));
  s.simNumber = Number.isFinite(parsedSimNum) && parsedSimNum >= 1 ? parsedSimNum : 1;
  const cleanModTitle = stripAngleBrackets(mod?.title || s.moduleTitle || "未命名模组") || "未命名模组";
  s.displayLabel =
    typeof s.displayLabel === "string" && s.displayLabel.trim()
      ? s.displayLabel.trim()
      : `《${cleanModTitle}》· 第 ${s.simNumber} 次模拟`;
  s.visionMode = s.visionMode === "omniscient" || s.visionMode === "fog" ? s.visionMode : "fog";
  s.characterOrigin = ["card", "existing_npc", "guided_new"].includes(s.characterOrigin)
    ? s.characterOrigin
    : "guided_new";
  s.playingAsNpcId = typeof s.playingAsNpcId === "string" && s.playingAsNpcId.trim() ? s.playingAsNpcId.trim() : null;
  const strictnessNum = Number(s.ruleStrictness);
  s.ruleStrictness = Number.isFinite(strictnessNum) ? Math.max(0, Math.min(100, Math.round(strictnessNum))) : 55;
  const deviationNum = Number(s.canonDeviation);
  s.canonDeviation = Number.isFinite(deviationNum) ? Math.max(0, Math.min(100, Math.round(deviationNum))) : 50;
  s.timelineAnchor =
    typeof s.timelineAnchor === "string" && s.timelineAnchor.trim()
      ? s.timelineAnchor.trim()
      : mod?.timelineAnchor || DEFAULT_TIMELINE_ANCHOR;
  s.enableCharacterGrowth = Boolean(s.enableCharacterGrowth);
  s.growth = normalizeGrowthState(s.growth);
  s.enableRandomEvents = Boolean(s.enableRandomEvents);
  s.randomEventFrequency = normalizeRandomEventFrequency(s.randomEventFrequency);
  const cooldownRaw = Math.round(Number(s.randomEventCooldown));
  s.randomEventCooldown = Number.isFinite(cooldownRaw) && cooldownRaw >= 0 ? cooldownRaw : 0;
  s.codexUnlocked = normalizeCodexUnlocked(s.codexUnlocked);

  if (!Array.isArray(s.discoveredClues)) s.discoveredClues = [];
  if (!s.npcStates || typeof s.npcStates !== "object") s.npcStates = {};
  if (!Array.isArray(s.currentOptions)) {
    s.currentOptions = [];
  } else {
    s.currentOptions = s.currentOptions
      .map((opt, idx) => normalizeActionOptionItem(opt, idx + 1))
      .filter(Boolean)
      .slice(0, 3)
      .map((opt, idx) => ({ ...opt, id: idx + 1 }));
  }
  if (!s.memory || typeof s.memory !== "object") {
    s.memory = {
      shortTermSummary: "",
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
    };
  }
  if (typeof s.memory.shortTermSummary !== "string") s.memory.shortTermSummary = "";
  if (!Array.isArray(s.memory.turnSummaries)) {
    s.memory.turnSummaries = [];
  } else {
    s.memory.turnSummaries = s.memory.turnSummaries.map(normalizeTurnSummaryItem).filter(Boolean);
  }
  if (typeof s.memory.longTermChronicle !== "string") s.memory.longTermChronicle = "";
  if (!Array.isArray(s.memory.longTermFacts)) s.memory.longTermFacts = [];
  else s.memory.longTermFacts = dedupeStrings(s.memory.longTermFacts);
  s.memory.worldlineEvents = normalizeWorldlineEvents(deepClone(s.memory.worldlineEvents));
  s.memory.relationshipTimeline = normalizeRelationshipTimeline(deepClone(s.memory.relationshipTimeline));
  s.memory.divergenceAlerts = normalizeDivergenceAlerts(deepClone(s.memory.divergenceAlerts));
  s.memory.activeTemporaryCorrection =
    typeof s.memory.activeTemporaryCorrection === "string"
      ? s.memory.activeTemporaryCorrection.trim()
      : "";
  const lastLTS = Math.round(Number(s.memory.lastLongTermSummaryTurn));
  s.memory.lastLongTermSummaryTurn = Number.isFinite(lastLTS) && lastLTS >= 0 ? lastLTS : 0;
  if (!Array.isArray(s.memory.recentToolLogs)) s.memory.recentToolLogs = [];
  if (!Array.isArray(s.memory.webSearchLogs)) s.memory.webSearchLogs = [];
  if (!Array.isArray(s.history)) s.history = [];

  return s;
}

function getAllBuiltinModules() {
  return [SAMPLE_MODULE, ...EXTRA_BUILTIN_MODULES, CLASSIC_SAMPLE_MODULE].map((m) => normalizeModuleV2(m));
}

function createDefaultState() {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    seededV2Samples: true,
    seededV2Extra: true,
    seededStarterCards: true,
    migratedStarterHooksV15: true,
    providers: [],
    profiles: [],
    bindings: {
      director: null,
      actor: null,
      archivist: null,
      longTermArchivist: null,
      forge: null
    },
    memoryConfig: { ...DEFAULT_MEMORY_CONFIG },
    modules: getAllBuiltinModules(),
    characterCards: createStarterCharacterCards(),
    moduleSimCounters: {},
    activeSessionId: null,
    sessions: []
  };
}

function hasLocalStorage() {
  try {
    return typeof globalThis !== "undefined" && typeof globalThis.localStorage !== "undefined" && globalThis.localStorage !== null;
  } catch {
    return false;
  }
}

function normalizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== "object") {
    return base;
  }

  const { providers, profiles } = migrateProvidersAndProfiles(raw.providers, raw.profiles);
  const rawBindings = raw.bindings && typeof raw.bindings === "object" ? raw.bindings : {};
  const bindings = {
    director: typeof rawBindings.director === "string" && rawBindings.director ? rawBindings.director : null,
    actor: typeof rawBindings.actor === "string" && rawBindings.actor ? rawBindings.actor : null,
    archivist: typeof rawBindings.archivist === "string" && rawBindings.archivist ? rawBindings.archivist : null,
    longTermArchivist:
      typeof rawBindings.longTermArchivist === "string" && rawBindings.longTermArchivist
        ? rawBindings.longTermArchivist
        : null,
    forge: typeof rawBindings.forge === "string" && rawBindings.forge ? rawBindings.forge : null
  };
  const memoryConfig = normalizeMemoryConfig(raw.memoryConfig);

  let modules = Array.isArray(raw.modules)
    ? raw.modules.filter((m) => m && typeof m === "object" && m.id).map((m) => normalizeModuleV2(m))
    : [];

  // Upgrade existing v1/v2 users smoothly: ensure built-in TowerSim & adapted showcase modules are seeded once
  if (!raw.seededV2Samples || !raw.seededV2Extra) {
    const builtins = getAllBuiltinModules();
    for (const bm of builtins) {
      if (!modules.some((m) => m.id === bm.id)) {
        if (bm.id === SAMPLE_MODULE.id) modules.unshift(bm);
        else modules.push(bm);
      }
    }
  }

  if (modules.length === 0) {
    modules = getAllBuiltinModules();
  }

  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions.map((s) => normalizeSessionV2(s, modules)).filter(Boolean)
    : [];

  let characterCards = Array.isArray(raw.characterCards)
    ? raw.characterCards.filter((c) => c && typeof c === "object").map((c) => normalizeCharacterCard(c))
    : [];

  if (!raw.seededStarterCards) {
    for (const starter of createStarterCharacterCards()) {
      if (!characterCards.some((c) => c.id === starter.id)) {
        characterCards.push(starter);
      }
    }
  } else if (!raw.migratedStarterHooksV15) {
    const starterMap = new Map(createStarterCharacterCards().map((s) => [s.id, s]));
    characterCards = characterCards.map((c) => {
      const starter = starterMap.get(c.id);
      if (starter && (!Array.isArray(c.personalHooks) || c.personalHooks.length === 0)) {
        return { ...c, personalHooks: normalizePersonalHooks(deepClone(starter.personalHooks)) };
      }
      return c;
    });
  }

  const moduleSimCounters = {};
  if (raw.moduleSimCounters && typeof raw.moduleSimCounters === "object") {
    for (const [modId, count] of Object.entries(raw.moduleSimCounters)) {
      const n = Math.round(Number(count));
      if (modId && Number.isFinite(n) && n >= 0) {
        moduleSimCounters[modId] = n;
      }
    }
  }
  for (const s of sessions) {
    if (s.moduleId) {
      const existing = Number(moduleSimCounters[s.moduleId]) || 0;
      const simNum = Math.max(1, Math.round(Number(s.simNumber) || 1));
      if (simNum > existing) {
        moduleSimCounters[s.moduleId] = simNum;
      }
    }
  }

  let activeSessionId = typeof raw.activeSessionId === "string" ? raw.activeSessionId : null;
  if (activeSessionId && !sessions.some((s) => s.id === activeSessionId)) {
    activeSessionId = null;
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    seededV2Samples: true,
    seededV2Extra: true,
    seededStarterCards: true,
    migratedStarterHooksV15: true,
    providers,
    profiles,
    bindings,
    memoryConfig,
    modules,
    characterCards,
    moduleSimCounters,
    activeSessionId,
    sessions
  };
}

export function loadState() {
  try {
    let rawJson = null;
    if (hasLocalStorage()) {
      rawJson = globalThis.localStorage.getItem(STORAGE_KEY);
    } else {
      rawJson = memoryFallbackStore;
    }

    if (!rawJson) {
      const initial = createDefaultState();
      saveState(initial);
      return initial;
    }

    const parsed = JSON.parse(rawJson);
    const normalized = normalizeState(parsed);

    // Persist automatic migration to v1.6 once
    if (
      parsed?.schemaVersion !== CURRENT_SCHEMA_VERSION ||
      !Array.isArray(parsed?.providers) ||
      !parsed?.seededV2Samples ||
      !parsed?.seededStarterCards ||
      !parsed?.memoryConfig ||
      !parsed?.bindings ||
      !("longTermArchivist" in parsed.bindings) ||
      !Array.isArray(parsed?.modules) ||
      parsed.modules.length === 0
    ) {
      saveState(normalized);
    }
    return normalized;
  } catch (err) {
    console.warn("[storage] Failed to load state, resetting to defaults:", err);
    const fallback = createDefaultState();
    saveState(fallback);
    return fallback;
  }
}

export function saveState(state) {
  const normalized = normalizeState(deepClone(state));
  const serialized = JSON.stringify(normalized);
  if (hasLocalStorage()) {
    try {
      globalThis.localStorage.setItem(STORAGE_KEY, serialized);
    } catch (err) {
      console.error("[storage] localStorage.setItem failed:", err);
      memoryFallbackStore = serialized;
    }
  } else {
    memoryFallbackStore = serialized;
  }
  return deepClone(normalized);
}

// --- Portable .towersim Module Export / Import ---

export function exportTowerSimPackage(mod) {
  const normalizedMod = normalizeModuleV2(mod);
  const canonicalModuleJson = JSON.stringify(normalizedMod);
  const checksum = fnv1aHex(canonicalModuleJson);

  const pkg = {
    format: "towersim-module",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appName: "塔模拟",
    exportedAt: new Date().toISOString(),
    checksum,
    module: normalizedMod
  };

  const filename = `${sanitizeFilename(normalizedMod.title)}.towersim`;
  const content = JSON.stringify(pkg, null, 2);

  return { filename, content, pkg };
}

export function importTowerSimPackage(rawText) {
  let parsed = null;
  if (typeof rawText === "string") {
    const trimmed = rawText.trim();
    if (!trimmed) {
      return { ok: false, error: "导入内容为空。" };
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return { ok: false, error: `JSON 解析失败：${err?.message || "格式非法"}` };
    }
  } else if (rawText && typeof rawText === "object") {
    parsed = rawText;
  } else {
    return { ok: false, error: "不支持的导入数据格式。" };
  }

  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "模组文件内容不是有效的 JSON 对象。" };
  }

  let rawModule = null;
  const warnings = [];

  if (parsed.format === "towersim-module" && parsed.module && typeof parsed.module === "object") {
    rawModule = parsed.module;
    const pkgVer = String(parsed.schemaVersion || "").trim();
    if (pkgVer && !isSupportedImportSchemaVersion(pkgVer)) {
      warnings.push(`检测到未知模组版本 v${pkgVer}，已按塔模拟 v${CURRENT_SCHEMA_VERSION} 兼容规范导入。`);
    }
    if (typeof parsed.checksum === "string" && parsed.checksum.trim()) {
      const actualHash = fnv1aHex(JSON.stringify(parsed.module));
      if (actualHash !== parsed.checksum.trim().toLowerCase()) {
        warnings.push("校验和与导出记录不完全一致（可能经人工编辑），已完成结构校验。");
      }
    }
  } else if (parsed.title || Array.isArray(parsed.chapters) || Array.isArray(parsed.npcs)) {
    // Backwards-compatible legacy plain JSON TrpgModule
    rawModule = parsed;
    warnings.push(`检测到旧版/纯 JSON 模组格式，已自动升级为塔模拟 v${CURRENT_SCHEMA_VERSION} 规范（补全通用规则、部位装备与时间线锚点）。`);
  } else {
    return { ok: false, error: "无法识别的模组结构：缺少 format='towersim-module' 或 title/chapters 字段。" };
  }

  const hasTitle = typeof rawModule.title === "string" && rawModule.title.trim().length > 0;
  const hasContent =
    (Array.isArray(rawModule.chapters) && rawModule.chapters.length > 0) ||
    (Array.isArray(rawModule.npcs) && rawModule.npcs.length > 0) ||
    (typeof rawModule.worldSetting === "string" && rawModule.worldSetting.trim().length > 0);

  if (!hasTitle || !hasContent) {
    return { ok: false, error: "模组缺少必要字段（需至少包含 title 以及 chapters/npcs/worldSetting 之一）。" };
  }

  const normalized = normalizeModuleV2(rawModule);
  if (normalized.sourceType === "builtin") {
    normalized.sourceType = "custom";
  }

  // Resolve ID collisions cleanly against existing stored modules
  const existingIds = new Set(getModules().map((m) => m.id));
  if (existingIds.has(normalized.id)) {
    const newId = `mod_imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    warnings.push(`模组 ID「${normalized.id}」与本地已有模组重复，已自动重分配为「${newId}」。`);
    normalized.id = newId;
  }

  return {
    ok: true,
    module: normalized,
    warning: warnings.length > 0 ? warnings.join(" ") : undefined
  };
}

// --- API Providers ---

export function getProviders() {
  return deepClone(loadState().providers || []);
}

export function upsertProvider(provider) {
  if (!provider || typeof provider !== "object") {
    throw new Error("Invalid provider object");
  }
  const state = loadState();
  if (!Array.isArray(state.providers)) state.providers = [];
  const clean = normalizeProvider(deepClone(provider));

  const idx = state.providers.findIndex((p) => p.id === clean.id);
  if (idx >= 0) {
    state.providers[idx] = clean;
  } else {
    state.providers.push(clean);
  }

  // Keep profiles bound to this provider synchronized with updated credentials
  if (Array.isArray(state.profiles)) {
    for (const prof of state.profiles) {
      if (prof && prof.providerId === clean.id) {
        prof.baseUrl = clean.baseUrl;
        prof.apiKey = clean.apiKey;
      }
    }
  }

  saveState(state);
  return deepClone(clean);
}

export function deleteProvider(providerId) {
  const state = loadState();
  state.providers = (state.providers || []).filter((p) => p.id !== providerId);
  if (Array.isArray(state.profiles)) {
    for (const prof of state.profiles) {
      if (prof && prof.providerId === providerId) {
        prof.providerId = null;
      }
    }
  }
  saveState(state);
  return deepClone(state.providers);
}

// --- API Profiles ---

export function getProfiles() {
  return deepClone(loadState().profiles);
}

export function upsertProfile(profile) {
  if (!profile || typeof profile !== "object") {
    throw new Error("Invalid profile object");
  }
  const state = loadState();
  const clean = normalizeProfile({
    ...profile,
    id: profile.id || `profile_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  });

  if (clean.providerId && Array.isArray(state.providers)) {
    const linked = state.providers.find((p) => p.id === clean.providerId);
    if (linked) {
      if (!clean.baseUrl) clean.baseUrl = linked.baseUrl;
      if (!clean.apiKey) clean.apiKey = linked.apiKey;
    } else {
      clean.providerId = null;
    }
  }

  const idx = state.profiles.findIndex((p) => p.id === clean.id);
  if (idx >= 0) {
    state.profiles[idx] = clean;
  } else {
    state.profiles.push(clean);
  }
  saveState(state);
  return deepClone(clean);
}

export function deleteProfile(id) {
  const state = loadState();
  state.profiles = state.profiles.filter((p) => p.id !== id);
  for (const key of ["director", "actor", "archivist", "longTermArchivist", "forge"]) {
    if (state.bindings[key] === id) {
      state.bindings[key] = null;
    }
  }
  saveState(state);
  return deepClone(state.profiles);
}

// --- Engine Bindings ---

export function getBindings() {
  return deepClone(loadState().bindings);
}

export function saveBindings(bindings) {
  const state = loadState();
  const next = bindings && typeof bindings === "object" ? bindings : {};
  state.bindings = {
    director: typeof next.director === "string" && next.director ? next.director : null,
    actor: typeof next.actor === "string" && next.actor ? next.actor : null,
    archivist: typeof next.archivist === "string" && next.archivist ? next.archivist : null,
    longTermArchivist:
      typeof next.longTermArchivist === "string" && next.longTermArchivist ? next.longTermArchivist : null,
    forge: typeof next.forge === "string" && next.forge ? next.forge : null
  };
  saveState(state);
  return deepClone(state.bindings);
}

// --- Memory Configuration ---

export function getMemoryConfig() {
  return deepClone(normalizeMemoryConfig(loadState().memoryConfig));
}

export function saveMemoryConfig(cfg) {
  const state = loadState();
  state.memoryConfig = normalizeMemoryConfig(cfg);
  saveState(state);
  return deepClone(state.memoryConfig);
}

// --- TRPG Modules ---

export function getModules() {
  return loadState().modules;
}

export function getModuleById(id) {
  if (!id) return null;
  return loadState().modules.find((m) => m.id === id) || null;
}

export function upsertModule(mod) {
  if (!mod || typeof mod !== "object") {
    throw new Error("Invalid module object");
  }
  const state = loadState();
  const copy = normalizeModuleV2(mod);

  const idx = state.modules.findIndex((m) => m.id === copy.id);
  if (idx >= 0) {
    state.modules[idx] = copy;
  } else {
    state.modules.unshift(copy);
  }
  saveState(state);
  return copy;
}

export function deleteModule(id) {
  const state = loadState();
  state.modules = state.modules.filter((m) => m.id !== id);
  if (state.modules.length === 0) {
    state.modules = [normalizeModuleV2(SAMPLE_MODULE), normalizeModuleV2(CLASSIC_SAMPLE_MODULE)];
  }
  saveState(state);
  return state.modules;
}

// --- Game Sessions ---

export function getSessions() {
  return deepClone(loadState().sessions);
}

export function getSessionById(id) {
  if (!id) return null;
  const found = loadState().sessions.find((s) => s.id === id);
  return found ? deepClone(found) : null;
}

export function saveSession(session) {
  if (!session || typeof session !== "object" || !session.id) {
    throw new Error("Invalid session object");
  }
  const state = loadState();
  const normalized = normalizeSessionV2(deepClone(session), state.modules);
  const idx = state.sessions.findIndex((s) => s.id === normalized.id);
  if (idx >= 0) {
    state.sessions[idx] = normalized;
  } else {
    state.sessions.unshift(normalized);
  }
  saveState(state);
  return deepClone(normalized);
}

export function deleteSession(id) {
  const state = loadState();
  state.sessions = state.sessions.filter((s) => s.id !== id);
  if (state.activeSessionId === id) {
    state.activeSessionId = state.sessions.length > 0 ? state.sessions[0].id : null;
  }
  saveState(state);
  return state.sessions;
}

export function getActiveSessionId() {
  return loadState().activeSessionId;
}

export function setActiveSessionId(id) {
  const state = loadState();
  if (!id) {
    state.activeSessionId = null;
  } else {
    state.activeSessionId = state.sessions.some((s) => s.id === id) ? id : null;
  }
  saveState(state);
  return state.activeSessionId;
}

// --- Simulation Counter per Module ---

export function nextSimNumberForModule(moduleId) {
  const state = loadState();
  const key = String(moduleId || "default").trim() || "default";
  if (!state.moduleSimCounters || typeof state.moduleSimCounters !== "object") {
    state.moduleSimCounters = {};
  }
  const current = Number(state.moduleSimCounters[key]) || 0;
  const next = current + 1;
  state.moduleSimCounters[key] = next;
  saveState(state);
  return next;
}

// --- Global Reusable Character Cards ---

export function getCharacterCards() {
  return deepClone(loadState().characterCards);
}

export function upsertCharacterCard(card) {
  if (!card || typeof card !== "object") {
    throw new Error("Invalid character card object");
  }
  const state = loadState();
  const normalized = normalizeCharacterCard(deepClone(card));
  const idx = state.characterCards.findIndex((c) => c.id === normalized.id);
  if (idx >= 0) {
    state.characterCards[idx] = normalized;
  } else {
    state.characterCards.unshift(normalized);
  }
  saveState(state);
  return deepClone(normalized);
}

export function deleteCharacterCard(id) {
  const state = loadState();
  state.characterCards = state.characterCards.filter((c) => c.id !== id);
  saveState(state);
  return deepClone(state.characterCards);
}

function mapAttrConfigToBaseKey(attrCfg, idx) {
  const keyLower = String(attrCfg?.key || "").trim().toLowerCase();
  const label = String(attrCfg?.label || "").trim();
  const combined = `${keyLower} ${label.toLowerCase()}`;

  if (BASE_ATTRIBUTE_KEYS.includes(keyLower)) {
    return keyLower;
  }
  if (/(^str\b|^con\b|^siz\b|体魄|力量|体质|武力|根骨|体格|强壮|肉体)/.test(combined)) {
    return "physique";
  }
  if (/(^dex\b|敏捷|身法|反应|机动|灵巧|潜行|闪避|速度)/.test(combined)) {
    return "agility";
  }
  if (/(^int\b|感知|洞察|侦查|智力|悟性|灵觉|神识|直觉|观察)/.test(combined)) {
    return "perception";
  }
  if (/(^pow\b|意志|心智|定力|精神|灵魂|道心|理智|抗性)/.test(combined)) {
    return "will";
  }
  if (/(^app\b|^cha\b|社交|外貌|魅力|交涉|人脉|声望|威仪|言灵)/.test(combined)) {
    return "social";
  }
  if (/(^edu\b|专精|教育|学识|技艺|工艺|机械|谋略|法术|炼器|术式|知识)/.test(combined)) {
    return "craft";
  }
  return BASE_ATTRIBUTE_KEYS[idx % BASE_ATTRIBUTE_KEYS.length];
}

export function adaptCharacterCardToModule(card, moduleData) {
  const normalizedCard = normalizeCharacterCard(card);
  const mod = normalizeModuleV2(moduleData);
  const ruleConfig = mod.ruleConfig || createDefaultRuleConfig(mod.playMode || "tower_sim");
  const isClassic = mod.playMode === "classic_trpg" || ruleConfig.resolutionStyle === "d100_skill";

  const attributes = {};
  const mappedPreview = [];

  (ruleConfig.attributes || []).forEach((attrCfg, idx) => {
    const baseKey = mapAttrConfigToBaseKey(attrCfg, idx);
    const baseVal = Number(normalizedCard.baseAttributes[baseKey]) || 6;
    const adaptedVal = isClassic
      ? Math.max(30, Math.min(85, Math.round(30 + ((baseVal - 1) / 9) * 55)))
      : Math.max(1, Math.min(10, Math.round(baseVal)));
    attributes[attrCfg.key] = adaptedVal;
    mappedPreview.push(`${attrCfg.label || attrCfg.key} ${adaptedVal}`);
  });

  const resources = buildResourcesMap({}, ruleConfig, {});
  if (isClassic && resources.san && Number.isFinite(Number(attributes.POW))) {
    resources.san.value = Math.max(1, Math.min(resources.san.max, Math.round(attributes.POW)));
  }

  const bodyParts = createDefaultBodyParts();
  let augmentCount = 0;
  for (const [partKey, augList] of Object.entries(normalizedCard.augments || {})) {
    const targetKey = bodyParts[partKey] ? partKey : "torso";
    const normalizedList = normalizeAugmentsList(augList, targetKey);
    if (normalizedList.length > 0) {
      bodyParts[targetKey].augments = [...bodyParts[targetKey].augments, ...normalizedList];
      augmentCount += normalizedList.length;
    }
  }
  for (const part of Object.values(bodyParts)) {
    evaluateBodyPartState(part);
  }

  const skills =
    mod.playerTemplate?.skills && typeof mod.playerTemplate.skills === "object"
      ? deepClone(mod.playerTemplate.skills)
      : {};

  const player = {
    name: normalizedCard.name,
    occupation: normalizedCard.occupation,
    background: normalizedCard.background,
    traits: [...normalizedCard.traits],
    bodyParts,
    resources,
    attributes,
    skills,
    inventory: normalizeInventoryList(normalizedCard.inventory),
    personalHooks: normalizePersonalHooks(deepClone(normalizedCard.personalHooks))
  };

  const resPreview = Object.values(resources)
    .map((r) => `${r.label} ${r.value}/${r.max}`)
    .join("、");
  const modeNote = isClassic ? "经典百分制（30~85 换算）" : "塔模拟（1~10 维直映）";
  const cleanTitle = stripAngleBrackets(mod.title || "当前模组");
  const augNote = augmentCount > 0 ? `；保留 ${augmentCount} 项部位装备/强化` : "";
  const hookNote = player.personalHooks.length > 0 ? `；携带 ${player.personalHooks.length} 条专属开局钩子` : "";
  const adaptationNote = `已将通用人物卡「${normalizedCard.name}（${normalizedCard.occupation}）」按《${cleanTitle}》的「${ruleConfig.ruleName}」完成适配（${modeNote}）：属性【${mappedPreview.join(" / ")}】，资源【${resPreview || "默认"}】${augNote}${hookNote}。`;

  return { player, adaptationNote };
}

export function snapshotGrownPlayerToCharacterCard(session, customName = "") {
  if (!session || typeof session !== "object") {
    throw new Error("Invalid session object");
  }
  const player = session.player && typeof session.player === "object" ? deepClone(session.player) : {};
  const growth = normalizeGrowthState(session.growth);
  const mod = session.moduleId ? getModuleById(session.moduleId) : null;
  const ruleConfig = mod?.ruleConfig || null;
  const isClassic =
    mod?.playMode === "classic_trpg" ||
    ruleConfig?.resolutionStyle === "d100_skill" ||
    Object.values(player.attributes || {}).some((v) => Number(v) > 15);

  const baseAttributes = {};
  for (const key of BASE_ATTRIBUTE_KEYS) {
    baseAttributes[key] = 6;
  }
  const assignedKeys = new Set();
  const attrEntries = Object.entries(player.attributes || {});
  const cfgAttrMap = new Map(
    (ruleConfig?.attributes || []).map((a) => [String(a.key || "").trim(), a])
  );

  attrEntries.forEach(([rawKey, rawVal], idx) => {
    const numVal = Number(rawVal);
    if (!Number.isFinite(numVal)) return;
    const cfg = cfgAttrMap.get(rawKey) || { key: rawKey, label: rawKey };
    const baseKey = mapAttrConfigToBaseKey(cfg, idx);
    const converted = isClassic
      ? Math.max(1, Math.min(10, Math.round(1 + ((numVal - 30) / 55) * 9)))
      : Math.max(1, Math.min(10, Math.round(numVal)));
    if (!assignedKeys.has(baseKey)) {
      baseAttributes[baseKey] = converted;
      assignedKeys.add(baseKey);
    } else if (converted > baseAttributes[baseKey]) {
      baseAttributes[baseKey] = converted;
    }
  });

  const augments = {};
  if (player.bodyParts && typeof player.bodyParts === "object") {
    for (const [partKey, partObj] of Object.entries(player.bodyParts)) {
      const normalizedAugs = normalizeAugmentsList(partObj?.augments, partKey);
      if (normalizedAugs.length > 0) {
        augments[partKey] = normalizedAugs;
      }
    }
  }

  const rawName = String(player.name || "无名旅者").trim() || "无名旅者";
  const finalName =
    String(customName || "").trim() ||
    (growth.level > 1 ? `${rawName} · Lv.${growth.level}` : `${rawName}（成长快照）`);

  const modTitle = stripAngleBrackets(mod?.title || session.moduleTitle || "未知模组");
  const milestoneTexts = growth.milestones
    .slice(-8)
    .map((m) => `T${m.turn} ${m.text}`)
    .join("；");
  const turnNum = Number.isFinite(Number(session.turn)) ? Math.round(Number(session.turn)) : 0;
  const growthSummary = `成长快照来源：《${modTitle}》（第 ${turnNum} 回合，Lv.${growth.level}，累计经验 ${growth.totalExp}${growth.skillPoints > 0 ? `，未分配点数 ${growth.skillPoints}` : ""}）${milestoneTexts ? `。里程碑：${milestoneTexts}` : "。"}`;

  const existingRationale = String(player.designRationale || "").trim();
  const designRationale = existingRationale ? `${existingRationale}\n${growthSummary}` : growthSummary;

  const newCard = {
    id: `card_grown_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: finalName,
    occupation: String(player.occupation || "自由探索者").trim() || "自由探索者",
    background: String(player.background || "").trim(),
    traits: dedupeStrings(player.traits),
    baseAttributes,
    inventory: normalizeInventoryList(player.inventory),
    augments,
    personalHooks: normalizePersonalHooks(deepClone(player.personalHooks)),
    designRationale,
    createdAt: new Date().toISOString()
  };

  return upsertCharacterCard(newCard);
}
