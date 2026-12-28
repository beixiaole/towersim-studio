// js/core/characterBuilderChat.js
// TowerSim Studio v1.4 — 对话式 AI 建卡引擎
// 支持真实 LLM JSON 推演 + 离线智能中文推理兜底（永不拒绝荒诞/夸张设定）

import { callLLM } from "./llmClient.js";
import { getBindings, normalizeInventoryItem, normalizePersonalHooks } from "./storage.js";

export const PERSONAL_HOOK_TYPES = ["支线", "宿敌", "弱点", "执念"];

export const BASE_STAT_META = [
  { key: "physique", label: "体魄", short: "体", color: "#f97316", desc: "力量、耐力与承受冲击" },
  { key: "agility", label: "敏捷", short: "敏", color: "#38d9c0", desc: "闪避、潜行与反应速度" },
  { key: "perception", label: "感知", short: "感", color: "#38bdf8", desc: "洞察细节、陷阱与直觉" },
  { key: "will", label: "意志", short: "意", color: "#c084fc", desc: "抵抗恐惧、精神压迫与执念" },
  { key: "social", label: "社交", short: "社", color: "#f472b6", desc: "交涉、说服与气场魅力" },
  { key: "craft", label: "专精", short: "专", color: "#f5b963", desc: "技艺、机关、术式与脑洞实务" }
];

export const BODY_PART_LABELS = {
  head: "头部",
  torso: "躯干",
  leftArm: "左臂",
  rightArm: "右臂",
  leftLeg: "左腿",
  rightLeg: "右腿"
};

export const INSPIRATION_CHIPS = [
  "一只会用电磁炮的失忆橘猫",
  "拿拖把当圣剑的社畜",
  "靠喝冰美式复活的古神",
  "害怕血迹的星际外科医生"
];

const VALID_CATEGORIES = new Set(["装备", "道具", "线索", "强化", "消耗品", "杂物"]);
const STAT_KEYS = BASE_STAT_META.map((m) => m.key);

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function dedupeStrings(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const s = String(item ?? "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function normalizeItemSafe(item) {
  if (typeof normalizeInventoryItem === "function") {
    const res = normalizeInventoryItem(item);
    if (res && res.name) {
      return {
        name: String(res.name).trim(),
        category: VALID_CATEGORIES.has(res.category) ? res.category : String(res.category || "杂物").trim() || "杂物",
        desc: String(res.desc || "随身携带的物品。").trim(),
        effect: String(res.effect || "暂无特殊量化效果，可在行动中描述使用方式。").trim()
      };
    }
  }
  if (!item) return null;
  if (typeof item === "string") {
    const name = item.trim();
    if (!name) return null;
    return {
      name,
      category: "杂物",
      desc: "随身携带的物品。",
      effect: "暂无特殊量化效果，可在行动中描述使用方式。"
    };
  }
  if (typeof item === "object") {
    const name = String(item.name || item.title || item.label || "").trim();
    if (!name) return null;
    return {
      name,
      category: String(item.category || "杂物").trim() || "杂物",
      desc: String(item.desc || item.description || "随身携带的物品。").trim(),
      effect: String(item.effect || "暂无特殊量化效果，可在行动中描述使用方式。").trim()
    };
  }
  return null;
}

function normalizeAugments(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object") return out;
  for (const [partKey, list] of Object.entries(rawMap)) {
    const targetKey = BODY_PART_LABELS[partKey] ? partKey : "torso";
    const arr = Array.isArray(list) ? list : list && typeof list === "object" ? [list] : [];
    const normalized = arr
      .filter((a) => a && typeof a === "object" && String(a.name || "").trim())
      .map((a, idx) => ({
        id: String(a.id || `aug_${targetKey}_${Date.now()}_${idx + 1}`),
        name: String(a.name).trim(),
        effect: String(a.effect || "提供特殊部位能力。").trim(),
        bonus: clampInt(a.bonus, -3, 4, 1)
      }));
    if (normalized.length > 0) {
      out[targetKey] = [...(out[targetKey] || []), ...normalized];
    }
  }
  return out;
}

function normalizeHooksSafe(rawList) {
  if (typeof normalizePersonalHooks === "function") {
    return normalizePersonalHooks(rawList);
  }
  if (!Array.isArray(rawList)) return [];
  const validTypes = new Set(PERSONAL_HOOK_TYPES);
  const out = [];
  for (let i = 0; i < rawList.length && out.length < 4; i++) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const title = String(item.title || "").trim();
    if (!title) continue;
    const rawType = String(item.type || "支线").trim();
    out.push({
      id: String(item.id || `hook_${Date.now()}_${i + 1}`).trim(),
      title: title.slice(0, 32),
      type: validTypes.has(rawType) ? rawType : "支线",
      desc: String(item.desc || "").trim(),
      triggerHint: String(item.triggerHint || "触发相关剧情线索或危机时").trim()
    });
  }
  return out;
}

export function normalizeCharacterDraft(raw, fallbackDraft = null) {
  const src = raw && typeof raw === "object" ? raw : {};
  const fb = fallbackDraft && typeof fallbackDraft === "object" ? fallbackDraft : {};
  const rawStats =
    src.baseAttributes && typeof src.baseAttributes === "object"
      ? src.baseAttributes
      : src.stats && typeof src.stats === "object"
        ? src.stats
        : fb.baseAttributes && typeof fb.baseAttributes === "object"
          ? fb.baseAttributes
          : fb.stats && typeof fb.stats === "object"
            ? fb.stats
            : {};

  const baseAttributes = {};
  for (const key of STAT_KEYS) {
    baseAttributes[key] = clampInt(rawStats[key], 1, 10, 6);
  }

  const rawInventory = Array.isArray(src.inventory)
    ? src.inventory
    : Array.isArray(fb.inventory)
      ? fb.inventory
      : [];
  const seenInv = new Set();
  const inventory = [];
  for (const item of rawInventory) {
    const norm = normalizeItemSafe(item);
    if (!norm || seenInv.has(norm.name)) continue;
    seenInv.add(norm.name);
    inventory.push(norm);
  }

  const name = String(src.name || fb.name || "未命名异想旅者").trim() || "未命名异想旅者";
  const occupation = String(src.occupation || src.title || src.archetype || fb.occupation || "自由探索者").trim() || "自由探索者";
  const background = String(src.background || src.bio || src.concept || fb.background || "").trim();
  const personality = String(src.personality || fb.personality || "").trim();
  const traits = dedupeStrings(Array.isArray(src.traits) ? src.traits : fb.traits || []).slice(0, 8);
  const augments = normalizeAugments(src.augments !== undefined ? src.augments : fb.augments);
  const personalHooks = normalizeHooksSafe(
    src.personalHooks !== undefined ? src.personalHooks : fb.personalHooks
  );
  const designRationale = String(src.designRationale || src.rationale || fb.designRationale || "").trim();

  const draft = {
    name,
    occupation,
    title: occupation,
    archetype: occupation,
    background,
    bio: background,
    concept: background,
    personality,
    traits,
    baseAttributes,
    stats: { ...baseAttributes },
    inventory,
    augments,
    personalHooks,
    designRationale
  };

  if (src.id || fb.id) {
    draft.id = String(src.id || fb.id);
  }
  return draft;
}

function parseJsonObject(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // continue
  }

  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    try {
      const parsed = JSON.parse(fencedMatch[1].trim());
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // continue
    }
  }

  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // continue
    }
  }
  return null;
}

function buildSystemPrompt() {
  return `你是 TowerSim Studio（塔模拟）的首席「脑洞角色架构师」。
你的核心工作是通过轻松有趣的多轮中文对话，把玩家模糊、夸张、离谱、荒诞甚至“不合理”的角色描述，认真转化成一张数值合理、富有戏剧反差、可直接进入跑团/类跑团模组的通用人物卡。

【最高准则】
1. 无论玩家的设定多模糊、夸张、离谱或不合理（比如「会用电磁炮的失忆橘猫」「拿拖把当圣剑的社畜」「靠喝冰美式复活的古神」「害怕血迹的星际外科医生」），**都必须欣然接受并认真设计**！绝对不要拒绝、说教或要求玩家“写得正常一点”。
2. 做真正的数值权衡（1–10 整数）：强项要突出（7–10），弱点/反差萌也要敢给低分（2–5），并在 \`designRationale\` 中像真正的游戏策划一样说明「为什么这项高、为什么那项低、怎么在玩法里制造乐趣」。
3. 如果玩家是在既有 \`currentDraft\` 上提出微调要求，请保留未要求改动的核心魅力，精准更新需要修改的字段，并在 \`reply\` 里交代改动点。
4. 物品必须结构化：每件物品都含 \`name\`, \`category\`（装备/道具/线索/强化/消耗品/杂物）, \`desc\`（风味简介）, \`effect\`（明确机制效果）。
5. 可以合理配置 0–2 项躯体强化/挂载 \`augments\`（合法部位键名：head, torso, leftArm, rightArm, leftLeg, rightLeg；每项含 name, effect, bonus 整数 -3~4）。
6. 必须为角色反推 **1–2 条跨模组适配的专属开局钩子 \`personalHooks\`**（最多 4 条），每条包含 \`id\`, \`title\`（简短有记忆点）, \`type\`（严格四选一：'支线' | '宿敌' | '弱点' | '执念'）, \`desc\`（钩子风味与冲突）, \`triggerHint\`（跨模组通用的触发时机提示，不要写死某个单一模组地名）。
   - 如果玩家要求「把宿敌改成…」「加一个怕打雷的弱点」「删除弱点钩子」等，精准修改 \`personalHooks\` 并在 \`reply\` 里交代变化！
7. 严格只输出一个合法 JSON 对象，不要附加任何解释或 Markdown。

【输出 JSON 结构】
{
  "reply": "给玩家的中文回复：热情幽默、概括本次构建/调整亮点（含专属开局钩子变化），并抛出 1-2 个有趣的微调灵感（例如性格口癖、关键弱点或随身怪东西）",
  "rationale": "简洁的六维数值思考理由（1-3 句）",
  "draft": {
    "name": "角色姓名（如果玩家没起名，起一个有记忆点又贴合人设的名字）",
    "occupation": "定位/职业/称号",
    "background": "2-4句背景与核心动机，体现设定的荒诞魅力与冒险理由",
    "personality": "性格特征 + 1句代表性口癖",
    "traits": ["特质1", "特质2", "特质3"],
    "baseAttributes": {
      "physique": 1到10整数,
      "agility": 1到10整数,
      "perception": 1到10整数,
      "will": 1到10整数,
      "social": 1到10整数,
      "craft": 1到10整数
    },
    "inventory": [
      { "name": "物品名", "category": "装备", "desc": "风味简介", "effect": "明确机制效果" }
    ],
    "augments": {
      "rightArm": [
        { "name": "强化/挂载名", "effect": "效果说明", "bonus": 1 }
      ]
    },
    "personalHooks": [
      {
        "id": "hook_1",
        "title": "简短有梗的钩子标题",
        "type": "支线",
        "desc": "跨模组通用的隐藏支线/宿敌/弱点/执念描述",
        "triggerHint": "通用触发时机提示（如：接触加密档案或实验体时）"
      }
    ],
    "designRationale": "详细的数值权衡理由：说明高分项如何兑现爽点、低分项如何制造戏剧冲突"
  }
}`;
}

function buildUserPrompt({ chatHistory, userMessage, currentDraft }) {
  const recentHistory = Array.isArray(chatHistory)
    ? chatHistory
        .slice(-8)
        .filter((m) => m && m.content)
        .map((m) => `${m.role === "assistant" ? "AI设计师" : "玩家"}：${String(m.content).slice(0, 500)}`)
        .join("\n")
    : "";

  const draftJson = currentDraft
    ? JSON.stringify(
        {
          name: currentDraft.name,
          occupation: currentDraft.occupation,
          background: currentDraft.background,
          personality: currentDraft.personality,
          traits: currentDraft.traits,
          baseAttributes: currentDraft.baseAttributes || currentDraft.stats,
          inventory: currentDraft.inventory,
          augments: currentDraft.augments,
          personalHooks: currentDraft.personalHooks || [],
          designRationale: currentDraft.designRationale
        },
        null,
        2
      )
    : "（当前暂无草稿，这是全新角色的第一轮构思）";

  return `【当前人物卡草稿】
${draftJson}

【近期对话】
${recentHistory || "（无）"}

【玩家本轮输入】
${String(userMessage || "").trim()}

请严格按 JSON 结构返回更新后的完整 \`draft\`、\`rationale\` 和自然有趣的 \`reply\`。`;
}

// ============================================================
// Offline Smart Inference Engine (Mock Fallback)
// ============================================================

const ARCHETYPE_RULES = [
  {
    id: "orange_cat",
    match: /(橘猫|猫咪?|喵|小猫|猫主子)/,
    names: ["“胖橘”零号", "大橘·阿尔法", "橘座"],
    occupation: "毛茸茸异能生物",
    deltas: { physique: -1, agility: +2, perception: +2, social: +2 },
    traits: ["猫科柔韧", "卖萌免伤", "好奇心害死人"],
    personality: "慵懒高傲却极易被会发光的东西和罐头吸引。口癖：「喵呜？（歪头）——别碰本座尾巴。」",
    backgroundHint: "明明只是一只圆滚滚的橘猫，却不知为何背负着连自己也记不清的高危档案。",
    items: [
      {
        name: "半空金枪鱼罐头",
        category: "消耗品",
        desc: "拉环还留着奇怪的焦痕，散发着令猫科生物无法抗拒的香气。",
        effect: "食用后恢复精力/情绪，并在下一次意志检定中 +1"
      }
    ],
    hooks: [
      {
        id: "hook_cat_log",
        title: "寻找0号实验日志",
        type: "支线",
        desc: "爪垫与残存记忆里总闪过编号「0」的标签，真相或许藏在某个封存的档案室里。",
        triggerHint: "接触加密档案、旧实验记录或异象源头时"
      }
    ],
    reason: "体型娇小偏圆让体魄略吃亏，但猫科天生的反应、夜视听觉与「靠脸混饭吃」的社交吸引力直接拉满。"
  },
  {
    id: "railgun",
    match: /(电磁炮|轨道炮|超电磁|镭射|激光|炮台|重炮|狙击)/,
    names: ["雷弧", "磁轨先驱"],
    occupation: "掌上电磁炮手",
    deltas: { physique: -1, perception: +2, craft: +3, will: +1 },
    traits: ["超导过载", "弹道直觉", "静电炸毛"],
    personality: "平时淡定，一进入充能倒计时瞳孔就会泛起蓝光。口癖：「警告，接下来可能会有点炸毛。」",
    backgroundHint: "体内或随身藏着远超常理的电磁加速回路，每一次全力发射都会伴随轻微的静电事故。",
    items: [
      {
        name: "硬币与废铁弹袋",
        category: "道具",
        desc: "装满磨亮钢珠、旧铜币与奇怪螺丝的小袋子，全都是廉价高杀伤弹药。",
        effect: "配合电磁能力远程打击时，检定 +1；在现代场景可随时补货"
      }
    ],
    augment: {
      part: "head",
      name: "生物超导电磁线圈",
      effect: "可积蓄静电并发射迷你电磁炮（过度使用会眩晕炸毛）",
      bonus: 2
    },
    hooks: [
      {
        id: "hook_rail_wet",
        title: "潮湿雷雨静电过载",
        type: "弱点",
        desc: "遇水、高湿或雷暴环境时体内超导回路极易走火炸毛，甚至误触发电磁脉冲。",
        triggerHint: "进入雨夜、涉水、雷暴或潮湿密室时"
      }
    ],
    reason: "电磁炮本身吃的是精密瞄准与能量回路掌控，因此感知与专精显著拔高，代价是后坐力与散热对小身板不太友好。"
  },
  {
    id: "amnesia",
    match: /(失忆|忘记|记不清|记忆空白|失落记忆)/,
    names: ["无名氏", "零页"],
    occupation: "空白档案旅人",
    deltas: { will: -1, perception: +1, social: +1 },
    traits: ["记忆断片", "肌肉记忆", "直觉警报"],
    personality: "遇事总先愣半秒，但身体会比脑子更快做出专业到吓人的反应。口癖：「奇怪，我以前……应该挺擅长这个的？」",
    backgroundHint: "关于过去的一切像被撕去半页的日记，唯有偶发闪回的碎片与莫名娴熟的本能提醒着曾经的身份。",
    items: [
      {
        name: "字迹模糊的旧便签",
        category: "线索",
        desc: "折了七道的纸条，上面只剩「别信穿红衣的人」与半枚爪印/印章。",
        effect: "剧情中可作为 GM 触发记忆闪回或隐藏线索的钩子"
      }
    ],
    hooks: [
      {
        id: "hook_amnesia_log",
        title: "寻找0号实验日志",
        type: "支线",
        desc: "被撕去的过往档案里似乎记录着自己失忆前的真实代号与最后一项任务。",
        triggerHint: "发现残缺档案、加密记录或似曾相识的旧物时"
      }
    ],
    reason: "缺失过去锚点让意志偶尔动摇，但对陌生环境的警觉反而更敏锐，也留下极大剧情成长空间。"
  },
  {
    id: "corporate_slave",
    match: /(社畜|打工人|加班|PPT|KPI|老板|工位|牛马|职场|摸鱼)/i,
    names: ["林加班", "陈九六", "周周报"],
    occupation: "满级牛马圣骑士",
    deltas: { physique: -1, will: +3, social: +1, craft: +2 },
    traits: ["加班成圣", "PPT话术", "怨气具现"],
    personality: "眼神清澈中透着一丝看透世事的疲惫，唯独听到「改需求」会瞬间燃起黑炎。口癖：「好的收到，马上处理——但如果再加需求我就斩了。」",
    backgroundHint: "在连续通宵的某个凌晨把灵魂典当给了待办清单，从此获得了把日常工具强行赋予史诗含义的执念。",
    items: [
      {
        name: "未保存的年度总结U盘",
        category: "线索",
        desc: "传说里封印着 47 版《最终版_真最终版_打死不改版》汇报稿。",
        effect: "面对官僚、审查或逻辑诡辩场景时，社交/交涉检定 +1"
      },
      {
        name: "工牌挂绳（已褪色）",
        category: "杂物",
        desc: "能刷开大楼门禁，也能在关键时刻当作防身绳结使用。",
        effect: "日常潜入办公或制度型区域时可降低怀疑度"
      }
    ],
    hooks: [
      {
        id: "hook_kpi_rival",
        title: "跨维度KPI监工",
        type: "宿敌",
        desc: "仿佛无论逃到哪个世界，总有一位拿着未批复周报与绩效表的监工影子紧盯着你。",
        triggerHint: "遭遇官僚审查、苛刻契约或权威考核场面时"
      },
      {
        id: "hook_off_work",
        title: "准点下班宣言",
        type: "执念",
        desc: "发誓绝不再无偿加班，任何试图临时加需求或拖延收工的人都会激起你的满腔斗志。",
        triggerHint: "任务被临时加码、被迫熬夜或面临无理压榨时"
      }
    ],
    reason: "久坐熬夜让体魄略弱，但被甲方与死线锤炼出的钢铁意志、应急救火能力与「糊弄学」交涉堪称一绝。"
  },
  {
    id: "mop_excalibur",
    match: /(拖把|扫把|圣剑|咸鱼|平底锅|键盘|扫帚|武器.*离谱|离谱.*武器)/,
    names: ["净世洁灵", "保洁圣骑"],
    occupation: "清洁圣剑使",
    deltas: { physique: +2, will: +1, craft: +1 },
    traits: ["万物皆剑", "强力去污", "信念附魔"],
    personality: "认真到令人肃然起敬，举着廉价工具却自带圣歌BGM的既视感。口癖：「地板可以脏，底线不能脏——拔剑吧！」",
    backgroundHint: "不知是幻觉还是隐藏神谕，反正本人坚信手里那件离谱家伙就是选定勇者的圣物。",
    items: [
      {
        name: "“誓约胜利”不锈钢拖把",
        category: "装备",
        desc: "超市特价 19.9 元购入，柄部却因日夜擦地与怨气浸泡隐隐泛着圣光。",
        effect: "近战挥舞检定 +1；对污秽、黏液与低阶阴翳存在有额外威慑"
      }
    ],
    augment: {
      part: "rightArm",
      name: "起茧的握柄圣印",
      effect: "持握长柄/日常杂物作为武器时稳定发力",
      bonus: 1
    },
    hooks: [
      {
        id: "hook_mop_clean",
        title: "洁癖圣骑士誓约",
        type: "执念",
        desc: "见不得污秽、混乱与拖延的脏活，总想顺手把反派连同地板一起擦亮。",
        triggerHint: "置身污浊废墟、混乱现场或直面腐化存在时"
      }
    ],
    reason: "既然能把拖把挥出圣剑气势，体魄发力与信念意志必然在线，缺点是常规场合很容易被保安误会。"
  },
  {
    id: "iced_americano",
    match: /(冰美式|咖啡|美式|拿铁|奶茶|可乐|续命|复活)/,
    names: ["卡费因", "冰萃冕下"],
    occupation: "咖啡因不死体",
    deltas: { physique: -1, will: +2, perception: +2, social: +1 },
    traits: ["双份浓缩复活", "低温清醒", "戒断暴躁"],
    personality: "没喝到第一口前语气像刚出土的石碑，喝完后语速翻倍且洞察惊人。口癖：「……先让我吸一口冰的，灭世的事往后排。」",
    backgroundHint: "把古老灵魂绑定在了某种苦涩冰凉的现代液体里，只要冰块还没融化，就不会彻底陨落。",
    items: [
      {
        name: "超大杯无糖冰美式",
        category: "消耗品",
        desc: "凝结着霜雾与微弱黑雾的塑料杯，底部似乎沉着某种不应属于咖啡豆的星尘。",
        effect: "饮用后立即恢复心智/精力，短暂解除昏沉并令感知检定 +1"
      }
    ],
    hooks: [
      {
        id: "hook_coffee_san",
        title: "断咖掉SAN反噬",
        type: "弱点",
        desc: "超过半天没补充冰冷提神饮品就会理智摇晃、语调化作远古低语，连队友都想离远点。",
        triggerHint: "物资紧缺、长时间赶路或无法补给饮品时"
      }
    ],
    reason: "严重依赖外部液体续命让基础体魄偏低，但冰冷咖啡因赋予的极致清醒与抗压意志非常逆天。"
  },
  {
    id: "elder_god",
    match: /(古神|克苏鲁|旧日|邪神|触手|深渊|不可名状|神明|魔王)/,
    names: ["拉莱耶·小陈", "阿撒·冰萃", "沉眠者“黑杯”"],
    occupation: "降维混日子的旧日支配者",
    deltas: { physique: +1, will: +3, perception: +2, social: -2, craft: +1 },
    traits: ["不可名状低语", "理智绝缘", "人类常识缺失"],
    personality: "用毁灭星河的庄严语气认真研究今天点什么外卖，偶尔把人类礼仪理解歪。口癖：「渺小的凡人……这个吸管为什么是斜的？」",
    backgroundHint: "原本沉眠于星海夹缝，醒来却因维度缩水被迫靠微薄供品/奇特契约维持现世化身。",
    items: [
      {
        name: "星蚀吸管与黑曜杯套",
        category: "强化",
        desc: "看似外卖赠品，实则能缓慢过滤高维低语与精神反噬。",
        effect: "抵抗精神污染与恐惧时检定 +1；对普通人略显诡异"
      }
    ],
    augment: {
      part: "torso",
      name: "折迭维度神性碎片",
      effect: "承受致命冲击时可短瞬扭曲部分伤害，但容易惊动灵异存在",
      bonus: 1
    },
    hooks: [
      {
        id: "hook_coffee_bean",
        title: "寻回初代咖啡豆",
        type: "支线",
        desc: "沉眠苏醒后神格残缺，传说某颗散落在异界黑市或遗迹里的初代原豆能稳固你的现世化身。",
        triggerHint: "探索黑市、奇物铺、商会或远古遗迹时"
      }
    ],
    reason: "旧日神性让意志与高维感知极高，但因为太不擅长用人类方式寒暄（还容易让人掉 SAN），社交特意压低以制造反差。"
  },
  {
    id: "space_doctor",
    match: /(医生|外科|手术|护士|急救|医疗|星际.*医|怕血|晕血|血迹)/,
    names: ["白澄", "埃里克·零血", "苏无菌"],
    occupation: "洁癖星际外科医生",
    deltas: { physique: -1, agility: +1, perception: +2, will: -2, craft: +4 },
    traits: ["闭眼缝合", "极致无菌", "见血发抖"],
    personality: "理论与微操堪称神技，偏偏看见鲜红液体就会瞬间脸白捂眼，必须靠全息滤镜把血替换成彩虹果酱才能开刀。口癖：「别慌，我把视觉滤镜调成薄荷蓝了——把止血钳递给我！」",
    backgroundHint: "星际医学院连续三届第一名，却因童年阴影患上了离奇的晕血洁癖，只能依靠科技滤镜与超凡手速完成手术。",
    items: [
      {
        name: "彩虹滤镜护目镜",
        category: "装备",
        desc: "可将视界内的血迹实时渲染成马卡龙色果汁或星屑粒子的定制医疗镜。",
        effect: "佩戴时大幅缓解恐血 debuff，精细手术/急救/拆解检定 +1"
      },
      {
        name: "便携无菌纳米缝合包",
        category: "消耗品",
        desc: "含低温止血凝胶、无痕缝合线与香柠檬味消毒喷雾。",
        effect: "可稳定处理外伤，显著恢复单个身体部位的伤势"
      }
    ],
    augment: {
      part: "rightArm",
      name: "稳定微操机械指节",
      effect: "滤掉生理性手抖，令精密医疗与拆解操作极为稳健",
      bonus: 1
    },
    hooks: [
      {
        id: "hook_doc_blood",
        title: "见血晕厥危机",
        type: "弱点",
        desc: "全息滤镜一旦失效或直面鲜红液体，这位星际第一神医瞬间腿软冒冷汗、几乎晕厥。",
        triggerHint: "遭遇血腥现场、严重外伤或护目镜受损时"
      },
      {
        id: "hook_doc_oath",
        title: "零伤亡手术誓言",
        type: "执念",
        desc: "再怎么发抖也绝不容许生命在自己眼前白白流逝，总要第一时间抢救伤者。",
        triggerHint: "同伴濒危、无辜者重伤或面对紧急救治时"
      }
    ],
    reason: "专精拉到近乎满分的 9–10 兑现「神医」爽点，同时故意压低意志与体魄来还原「看见红汤都会腿软」的爆笑反差。"
  },
  {
    id: "hacker",
    match: /(黑客|赛博|程序|代码|AI|义体|网络|键盘侠|技术宅)/i,
    names: ["零号端口", "陆游标", "404"],
    occupation: "潜网构筑师",
    deltas: { physique: -2, agility: +1, perception: +2, craft: +3, social: -1 },
    traits: ["协议嗅探", "熬夜体质", "社恐直球"],
    personality: "面对终端比面对活人自在十倍，说话喜欢夹带系统状态词。口癖：「别吵，防火墙正在跟我谈恋爱。」",
    backgroundHint: "长期游走在现实与数据阴影之间，把一切规则都看作等待寻找漏洞的旧代码。",
    items: [
      {
        name: "口袋式入侵终端",
        category: "装备",
        desc: "缠着绝缘胶带的改装掌机，贴着好几张可爱贴纸掩人耳目。",
        effect: "破解电子锁、检索记录与干扰安防时检定 +1"
      }
    ],
    augment: {
      part: "head",
      name: "神经直连数据插槽",
      effect: "快速解析信息流与机械信号",
      bonus: 1
    },
    hooks: [
      {
        id: "hook_hack_trace",
        title: "旧网幽灵追捕令",
        type: "宿敌",
        desc: "曾经入侵过某座禁忌服务器的痕迹一直没擦干净，追踪程序正换着马甲跨界找上门。",
        triggerHint: "接入陌生终端、触发安防警报或遇见情报贩子时"
      }
    ],
    reason: "技术专精与环境感知大幅领先，代价是缺乏户外锻炼导致的低体魄以及略显生硬的面对面社交。"
  },
  {
    id: "magic",
    match: /(魔法|法师|巫师|魔杖|炼金|符文|咒语|精灵|魔导)/,
    names: ["艾琳·星屑", "莫非斯", "砚墨"],
    occupation: "异端术式学者",
    deltas: { physique: -2, perception: +2, will: +2, craft: +3 },
    traits: ["符文解析", "奥术直觉", "玻璃大炮"],
    personality: "对未知禁忌充满学术般的狂热，常把危险遗迹称作「绝佳的田野样本」。口癖：「理论上不会爆炸——我重申，只是理论上。」",
    backgroundHint: "因把实验笔记改写成离经叛道的公式而被学院挂名放逐，如今拎着魔导书到处验证猜想。",
    items: [
      {
        name: "会打呼噜的活字魔导书",
        category: "装备",
        desc: "翻页时偶尔会夹到手指，但总能在关键时刻自动翻到冷门咒文。",
        effect: "术式考据、辨识神秘现象与施法检定 +1"
      }
    ],
    hooks: [
      {
        id: "hook_magic_paper",
        title: "补完被禁的第三章",
        type: "支线",
        desc: "被学院除名的那篇离经叛道公式还缺最后一组实测数据，每个异象现场都是绝佳样本。",
        triggerHint: "遇到未知术式、古老碑文或异常能量波动时"
      }
    ],
    reason: "典型高智力高意志的玻璃大炮定位：专精、感知、意志出色，但体魄偏弱，逼迫玩家善用脑子与距离。"
  },
  {
    id: "knight",
    match: /(骑士|剑士|重甲|圣殿|勇者|盾卫|侠客|武士)/,
    names: ["霍恩", "沈长锋", "阿雷斯"],
    occupation: "誓言前锋",
    deltas: { physique: +3, will: +2, agility: -1, social: +1, craft: -1 },
    traits: ["铁壁誓言", "正面破阵", "直来直去"],
    personality: "极重承诺，遇到阴谋诡计第一反应是「能不能一剑劈开」。口癖：「退后，前面交给我。」",
    backgroundHint: "背负着一道古老而固执的守望誓言，在变幻莫测的世界里依然相信正面迎战的价值。",
    items: [
      {
        name: "铭刻裂纹的旧护盾",
        category: "装备",
        desc: "边缘布满刀痕与爪印，每次举起都能让人莫名安心。",
        effect: "格挡正面物理冲击时检定 +1"
      }
    ],
    hooks: [
      {
        id: "hook_knight_vow",
        title: "守望绝不背弃之人",
        type: "执念",
        desc: "哪怕自己盾裂负伤，也绝不把无辜者或同行队友单独留在险境里。",
        triggerHint: "队伍陷入包围、面临撤退抉择或有人受威胁时"
      }
    ],
    reason: "高体魄与坚定意志构筑可靠前排，但偏笨重且不擅长精细机关与圆滑权谋。"
  },
  {
    id: "ghost",
    match: /(幽灵|鬼|亡灵|灵魂|透明|阿飘|怨灵)/,
    names: ["雾弥", "半透明的阿七", "回声"],
    occupation: "游荡半透明体",
    deltas: { physique: -3, agility: +3, perception: +2, will: +1, social: -1 },
    traits: ["虚实穿行", "存在感稀薄", "怕大蒜与强光"],
    personality: "温和又有点天然呆，经常忘记自己其实可以走门却习惯穿墙。口癖：「哇，你看得见我？那你能帮我按一下电梯吗？」",
    backgroundHint: "执念未散而留在现世的灵体，因无法触碰大部分实体物品而不得不学会各种迂回小聪明。",
    items: [
      {
        name: "写着自己名字的残破灯笼",
        category: "道具",
        desc: "微弱青光能帮自己稳定实体轮廓，也能照亮阴冷角落。",
        effect: "潜行、侦查灵异痕迹或短瞬稳固形体时检定 +1"
      }
    ],
    hooks: [
      {
        id: "hook_ghost_light",
        title: "强光驱散心慌",
        type: "弱点",
        desc: "刺眼的强光、烈日或满屋喧闹容易令你的半透明轮廓不稳定发颤。",
        triggerHint: "暴露在探照灯、强光法阵或灼热环境中时"
      }
    ],
    reason: "无实体特性让敏捷侦查极其灵活，但物理体魄几乎垫底，也让每次接触现实世界都充满喜剧感。"
  },
  {
    id: "chef",
    match: /(厨师|大厨|料理|做饭|炒菜|美食|火锅|颠勺|厨房)/,
    names: ["苏铁锅", "老周颠勺", "火候"],
    occupation: "战地灵魂主厨",
    deltas: { physique: +2, agility: +1, perception: +1, social: +2, craft: +2 },
    traits: ["铁锅格挡", "香气交涉", "食材鉴定"],
    personality: "相信世上没有一顿热饭解决不了的仇怨，如果有就加双倍辣。口癖：「别急着打，锅里汤还没收汁！」",
    backgroundHint: "随身带着传家铸铁锅闯荡危险世界的厨师，擅长用极其严肃的料理哲学化解战斗与危机。",
    items: [
      {
        name: "玄铁铸造老炒锅",
        category: "装备",
        desc: "锅底油光发亮，既能爆炒龙肉也能正面弹开暗器。",
        effect: "临时盾防与炊事料理检定均 +1"
      },
      {
        name: "秘制万能辣酱瓶",
        category: "消耗品",
        desc: "一口驱寒提神，涂在门缝或怪味食物上还能掩盖气息。",
        effect: "安抚同伴情绪、快速振作或作为社交破冰礼物 +1"
      }
    ],
    hooks: [
      {
        id: "hook_chef_recipe",
        title: "搜集异界绝版食材",
        type: "支线",
        desc: "立志用一口铸铁锅煮遍诸天奇珍，无论多危险的地方都要先问一句「这玩意能炒吗？」。",
        triggerHint: "进入新市集、发现奇特动植物或遇到挑剔 NPC 时"
      }
    ],
    reason: "颠勺练就扎实臂力体魄，好手艺与烟火气更是最强的社交破冰利器，是团队里极其讨喜的万能支柱。"
  },
  {
    id: "detective",
    match: /(侦探|推理|调查|线索|柯南|福尔摩斯|警官)/,
    names: ["顾推", "许见微"],
    occupation: "敏锐线索猎人",
    deltas: { perception: +3, craft: +1, social: +1, physique: -1 },
    traits: ["微表情捕捉", "现场重构", "好奇上头"],
    personality: "总在别人放松时突然盯住人家袖口上的灰尘。口癖：「等一下，时间线对不上。」",
    backgroundHint: "执着于拼凑真相碎片，哪怕面对离奇异象也坚持先找证据链。",
    items: [
      {
        name: "高倍黄铜放大镜",
        category: "道具",
        desc: "镜框有点刮花，却见证过无数次逆转全局的微末线索。",
        effect: "调查现场细节与追踪痕迹时检定 +1"
      }
    ],
    hooks: [
      {
        id: "hook_det_case",
        title: "未结的第七号悬案",
        type: "支线",
        desc: "随身夹层里压着一张无头悬案简报，每次遇到相似手法都让你忍不住追查到底。",
        triggerHint: "发现密室诡计、伪造证词或雷同印记时"
      }
    ],
    reason: "感知与逻辑专精突出，擅长撬开迷雾模式里的隐藏线索，但硬碰硬体魄相对平平。"
  },
  {
    id: "retiree",
    match: /(大爷|大妈|退休|保温杯|枸杞|广场舞|老头|老太太)/,
    names: ["张大爷", "王姨", "李建国"],
    occupation: "深藏不露退休高手",
    deltas: { physique: -1, will: +2, social: +3, perception: +1 },
    traits: ["广场霸气", "砍价神技", "保温杯回蓝"],
    personality: "波澜不惊，看再恐怖的怪物都像在看早市没买到新鲜菜。口癖：「小伙子，你这装备买贵了吧？」",
    backgroundHint: "表面只是晨练溜达的退休长辈，实则阅历极深、人脉成谜，总能用生活常识破解高维难题。",
    items: [
      {
        name: "满载枸杞的保温杯",
        category: "消耗品",
        desc: "旋开盖子就能冒出让人心平气和的热气。",
        effect: "饮用后稳固意志并缓慢恢复精力，面对压迫时 +1"
      }
    ],
    hooks: [
      {
        id: "hook_ret_debt",
        title: "绝不让街坊吃亏",
        type: "执念",
        desc: "见不得奸商坑人、也见不得年轻人受欺负，保温杯一拧就能讲上半小时道理。",
        triggerHint: "遇到黑心交易、霸凌场面或谈判砍价时"
      }
    ],
    reason: "年龄让体魄稍有妥协，但数十年积攒的人情世故、心态定力与菜市场级洞察力绝对是顶级面板。"
  }
];

const STAT_KEYWORD_MAP = [
  { key: "physique", label: "体魄", re: /(体魄|力量|体质|力气|耐力|血量|肉体|抗打|武力|壮)/ },
  { key: "agility", label: "敏捷", re: /(敏捷|速度|闪避|身手|灵活|潜行|反应|快)/ },
  { key: "perception", label: "感知", re: /(感知|侦查|洞察|直觉|观察|眼力|敏锐|发现)/ },
  { key: "will", label: "意志", re: /(意志|理智|精神|定力|胆量|心态|san|抗恐|执念)/i },
  { key: "social", label: "社交", re: /(社交|魅力|口才|交涉|说服|颜值|气场|人缘|萌)/ },
  { key: "craft", label: "专精", re: /(专精|智力|聪明|技术|学识|技巧|医术|魔法|黑客|机关|手艺|知识)/ }
];

function extractCustomNameFromText(text) {
  const m = String(text || "").match(/(?:改名(?:字)?(?:叫|为)?|名字(?:改)?(?:叫|为)?|叫他|叫她|叫做|昵称(?:是|叫)?)\s*[「『"“]?([^\s，,。！!？?」』"”]{1,14})[」』"”]?/);
  if (m && m[1]) {
    const cleaned = m[1].replace(/^(?:为|作|成|吧|啊)/, "").trim();
    if (cleaned.length >= 1 && cleaned.length <= 12) return cleaned;
  }
  return null;
}

function extractAddedItemFromText(text) {
  const m = String(text || "").match(/(?:加|增加|新增|塞|给|带上|装备)(?:一个|一件|一把|一瓶|一只|一条|点)?\s*[「『"“]?([^，,。！!？?」』"”]{2,18})[」』"”]?/);
  if (m && m[1]) {
    const raw = m[1].replace(/(?:物品|道具|装备|东西|进去|吧|好了|给我)$/g, "").trim();
    if (raw.length >= 2 && !/(体魄|敏捷|感知|意志|社交|专精|力量|速度|魅力|智力)/.test(raw)) {
      return raw;
    }
  }
  return null;
}

function inferHookTypeFromText(text, fallback = "支线") {
  const s = String(text || "");
  if (/(宿敌|仇敌|仇人|死敌|追兵|对手|冤家|债主|监工)/.test(s)) return "宿敌";
  if (/(弱点|缺点|毛病|恐惧|害怕|晕血|忌讳|克星|反噬|过敏|禁忌|怕[^，。！？]{1,8})/.test(s)) return "弱点";
  if (/(执念|誓言|底线|信念|强迫症|宣言|原则|绝不|必须|死守)/.test(s)) return "执念";
  if (/(支线|线索|真相|寻找|找回|调查|秘密|档案|日志|悬案|宝藏|身世|回忆)/.test(s)) return "支线";
  return PERSONAL_HOOK_TYPES.includes(fallback) ? fallback : "支线";
}

function inferDefaultTriggerHint(type, title) {
  const t = String(title || "");
  if (/(雷|雨|水|潮|湿|电)/.test(t)) return "进入雨夜、涉水、雷暴或潮湿密室时";
  if (/(血|伤|死|尸)/.test(t)) return "遭遇血腥现场、重伤危机或紧急救治时";
  if (/(咖啡|茶|喝|饿|吃|断粮)/.test(t)) return "物资紧缺、长时间赶路或无法补给时";
  if (/(黑|暗|光|影|夜)/.test(t)) return "进入幽暗空间、停电或强光直射环境时";
  if (/(钱|债|商|买|价|契约|税)/.test(t)) return "涉及交易、契约条款或财务纠纷时";
  if (/(日志|档案|记录|书|信|线索|真相|记忆|秘密)/.test(t)) return "接触加密档案、旧物或隐藏线索时";
  if (type === "宿敌") return "遭遇权威审查、旧怨势力或陌生追兵时";
  if (type === "弱点") return "环境骤变、高压逼迫或触发个人忌讳时";
  if (type === "执念") return "面临道德抉择、临时加码或同伴遇险时";
  return "探索新区域、接触关键 NPC 或发现异象痕迹时";
}

function buildHookDescFromEdit(type, title) {
  if (type === "宿敌") return `不知为何总能跨界找上门的棘手对手「${title}」，每次相遇都会令局势瞬间升温。`;
  if (type === "弱点") return `令角色破防失态的致命软肋「${title}」，一旦触发容易闹出笑话或制造险情。`;
  if (type === "执念") return `刻进骨子里的行动准则「${title}」，关键时刻会驱使角色做出令人意想不到的选择。`;
  return `贯穿跨模组旅途的个人隐藏支线「${title}」，零散线索往往藏在不显眼的角落。`;
}

function applyOfflineHookRefinement(text, draft) {
  const hooks = normalizeHooksSafe(draft.personalHooks).map((h) => ({ ...h }));
  const changes = [];
  const raw = String(text || "").trim();

  const clearAll = /(清空|删除全部|删掉所有|去掉全部|移除所有|不要任何).*?(钩子|支线|宿敌|弱点|执念)/.test(raw);
  if (clearAll) {
    if (hooks.length > 0) {
      draft.personalHooks = [];
      return { matched: true, changes: [`清空了全部 ${hooks.length} 条专属开局钩子`] };
    }
    return { matched: true, changes: ["当前已无专属开局钩子"] };
  }

  // Detect delete hook request
  const delMatch = raw.match(/(?:删除|删掉|去掉|移除|不要|取消)(?:那个|这个|这条|一条|一个)?\s*[「『"“]?([^，,。！!？?」』"”]{1,20})[」』"”]?/);
  const looksLikeHookDelete =
    /(?:删除|删掉|去掉|移除|不要|取消)/.test(raw) &&
    /(钩子|支线|宿敌|弱点|执念|毛病|缺点|仇敌|仇人)/.test(raw) &&
    !/(?:改成|改为|换成)/.test(raw);

  if (looksLikeHookDelete && delMatch) {
    const targetPhrase = delMatch[1].replace(/(?:的)?(?:钩子|吧|了|呀|啊)$/g, "").trim();
    const targetType = /(支线|宿敌|弱点|执念)/.exec(raw)?.[1] || null;
    const beforeLen = hooks.length;
    const nextHooks = hooks.filter((h) => {
      if (targetPhrase && h.title.includes(targetPhrase)) return false;
      if (targetType && h.type === targetType && (targetPhrase === targetType || targetPhrase === "" || !hooks.some((x) => x.title.includes(targetPhrase)))) {
        return false;
      }
      return true;
    });
    if (nextHooks.length < beforeLen) {
      const removed = hooks.filter((h) => !nextHooks.some((n) => n.id === h.id));
      draft.personalHooks = normalizeHooksSafe(nextHooks);
      changes.push(`删除钩子：${removed.map((r) => `[${r.type}]「${r.title}」`).join("、")}`);
      return { matched: true, changes };
    }
    return { matched: true, changes: ["未找到匹配类型的钩子可供删除"] };
  }

  // Detect modify existing hook: 「把宿敌改成XXX」「弱点改为怕黑」
  const modMatch = raw.match(/(?:把|将)?\s*(支线|宿敌|弱点|执念|钩子)(?:钩子|标题|内容|目标|对象)?\s*(?:改成|改为|换成|修改成|修改为|变成|设为|调成)\s*[「『"“]?([^，,。！!？?」』"”]{2,26})[」』"”]?/);
  if (modMatch) {
    const rawSlot = modMatch[1];
    const newTitle = modMatch[2].replace(/(?:吧|好了|就行|即可|呀|啊)$/g, "").trim();
    if (newTitle.length >= 2) {
      const targetType = rawSlot === "钩子" ? inferHookTypeFromText(newTitle, hooks[0]?.type || "支线") : rawSlot;
      const idx = rawSlot === "钩子" ? 0 : hooks.findIndex((h) => h.type === targetType);
      const nextHint = inferDefaultTriggerHint(targetType, newTitle);
      const nextDesc = buildHookDescFromEdit(targetType, newTitle);
      if (idx >= 0 && hooks[idx]) {
        const oldTitle = hooks[idx].title;
        hooks[idx] = {
          ...hooks[idx],
          type: targetType,
          title: newTitle,
          desc: nextDesc,
          triggerHint: nextHint
        };
        draft.personalHooks = normalizeHooksSafe(hooks);
        changes.push(`将[${targetType}]钩子从「${oldTitle}」改为「${newTitle}」`);
      } else {
        hooks.push({
          id: `hook_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          title: newTitle,
          type: targetType,
          desc: nextDesc,
          triggerHint: nextHint
        });
        draft.personalHooks = normalizeHooksSafe(hooks);
        changes.push(`新增[${targetType}]钩子「${newTitle}」`);
      }
      return { matched: true, changes };
    }
  }

  // Detect add hook:
  // Pattern A: 「加一个怕打雷的弱点」「新增一条寻找失落猫粮的支线」
  const addPatternA = raw.match(/(?:再)?(?:加|增加|新增|添|补|塞)(?:一个|一条|个|点)?\s*[「『"“]?([^，,。！!？?」』"”]{2,24}?)[」』"”]?(?:的)?\s*(支线|宿敌|弱点|执念|毛病|缺点|钩子)(?:钩子)?(?:吧|啊|呀)?$/);
  // Pattern B: 「加一个弱点：怕打雷」「新增宿敌 跨界讨债人」
  const addPatternB = raw.match(/(?:再)?(?:加|增加|新增|添|补)(?:一个|一条|个|点)?\s*(支线|宿敌|弱点|执念|毛病|缺点|钩子)(?:钩子)?\s*[:：是叫为]?\s*[「『"“]?([^，,。！!？?」』"”]{2,24})[」』"”]?/);

  let addedType = null;
  let addedTitle = "";
  if (addPatternA && addPatternA[1] && !/^(一个|一条|个|点|新|新的)$/.test(addPatternA[1].trim())) {
    const rawLabel = addPatternA[2];
    addedTitle = addPatternA[1].replace(/^(?:新的?|一个|一条)\s*/, "").trim();
    addedType = rawLabel === "毛病" || rawLabel === "缺点" ? "弱点" : rawLabel === "钩子" ? inferHookTypeFromText(addedTitle, "支线") : rawLabel;
  } else if (addPatternB && addPatternB[2]) {
    const rawLabel = addPatternB[1];
    addedTitle = addPatternB[2].replace(/(?:吧|好了|就行|呀|啊)$/g, "").trim();
    addedType = rawLabel === "毛病" || rawLabel === "缺点" ? "弱点" : rawLabel === "钩子" ? inferHookTypeFromText(addedTitle, "支线") : rawLabel;
  }

  if (addedType && addedTitle.length >= 2) {
    if (hooks.length >= 4) {
      return {
        matched: true,
        changes: ["专属开局钩子已达上限（4/4 条），你可以先说「删除弱点钩子」腾出位置再添加"]
      };
    }
    if (hooks.some((h) => h.title === addedTitle)) {
      return { matched: true, changes: [`已存在同名钩子「${addedTitle}」`] };
    }
    const newHook = {
      id: `hook_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      title: addedTitle,
      type: addedType,
      desc: buildHookDescFromEdit(addedType, addedTitle),
      triggerHint: inferDefaultTriggerHint(addedType, addedTitle)
    };
    hooks.push(newHook);
    draft.personalHooks = normalizeHooksSafe(hooks);
    changes.push(`新增[${addedType}]钩子「${addedTitle}」`);
    return { matched: true, changes };
  }

  return { matched: false, changes: [] };
}

function buildOfflinePersonalHooks(matched, text, cleanSnippet = "") {
  const has = (id) => matched.some((m) => m.id === id);

  // Iconic combo guarantees (fun, memorable, cross-module)
  if (has("orange_cat") && (has("railgun") || has("amnesia"))) {
    return normalizeHooksSafe([
      {
        id: "hook_cat_zero_log",
        title: "寻找0号实验日志",
        type: "支线",
        desc: "残缺记忆里总闪过编号「0」与蓝白色电弧，真正的来历似乎封存在某座加密档案库里。",
        triggerHint: "接触加密档案、旧实验记录或异象源头时"
      },
      {
        id: "hook_cat_storm_overload",
        title: "潮湿雷雨静电过载",
        type: "弱点",
        desc: "一旦置身暴雨、积水或雷暴环境，全身毛发会疯狂炸起，电磁回路极易走火失控。",
        triggerHint: "进入雨夜、涉水、雷暴或潮湿密室时"
      }
    ]);
  }

  if (has("corporate_slave") && has("mop_excalibur")) {
    return normalizeHooksSafe([
      {
        id: "hook_kpi_supervisor",
        title: "跨维度KPI监工",
        type: "宿敌",
        desc: "无论逃到哪座高塔，似乎都有个西装笔挺的监工影子拎着未批复的周报紧追不舍。",
        triggerHint: "遭遇官僚审查、苛刻契约或考核试炼时"
      },
      {
        id: "hook_leave_on_time",
        title: "准点下班宣言",
        type: "执念",
        desc: "发誓绝对不在任何世界无偿加班，谁敢临时加需求就请他吃一记圣剑拖把。",
        triggerHint: "任务被临时加码、被迫熬夜或遭遇压榨时"
      }
    ]);
  }

  if (has("iced_americano") && has("elder_god")) {
    return normalizeHooksSafe([
      {
        id: "hook_no_coffee_san",
        title: "断咖掉SAN反噬",
        type: "弱点",
        desc: "长时间得不到冷萃/提神饮品就会陷入石碑般的低语状态，理智与脾气双双告急。",
        triggerHint: "长途跋涉、资源紧缺或补给断绝时"
      },
      {
        id: "hook_first_coffee_bean",
        title: "寻回初代咖啡豆",
        type: "支线",
        desc: "传说某颗来自星海坠落点的烘焙原豆，能彻底稳固这具降维混日子的现世化身。",
        triggerHint: "探索黑市、奇物铺或远古遗迹时"
      }
    ]);
  }

  if (has("space_doctor")) {
    return normalizeHooksSafe([
      {
        id: "hook_blood_faint",
        title: "见血晕厥危机",
        type: "弱点",
        desc: "一旦全息滤镜失效或直面鲜红液体，这位星际第一神医瞬间腿软冒冷汗、几乎晕厥。",
        triggerHint: "遭遇血腥现场、严重外伤或护目镜受损时"
      },
      {
        id: "hook_zero_casualty",
        title: "零伤亡手术誓言",
        type: "执念",
        desc: "哪怕自己发抖到腿软，也绝不允许任何生命在眼皮底下白白流逝。",
        triggerHint: "同伴重伤濒危或面对无辜受难者时"
      }
    ]);
  }

  // Collect up to 2 hooks with distinct types/titles from matched archetypes
  const pool = [];
  const usedTitles = new Set();
  const usedTypes = new Set();
  for (const rule of matched) {
    if (!Array.isArray(rule.hooks)) continue;
    for (const h of rule.hooks) {
      if (!h || !h.title || usedTitles.has(h.title)) continue;
      if (pool.length < 2 && (!usedTypes.has(h.type) || pool.length === 0)) {
        pool.push({ ...h });
        usedTitles.add(h.title);
        usedTypes.add(h.type);
      }
    }
  }
  if (pool.length < 2) {
    for (const rule of matched) {
      if (!Array.isArray(rule.hooks)) continue;
      for (const h of rule.hooks) {
        if (pool.length >= 2) break;
        if (!h || !h.title || usedTitles.has(h.title)) continue;
        pool.push({ ...h });
        usedTitles.add(h.title);
      }
    }
  }

  if (pool.length > 0) {
    return normalizeHooksSafe(pool.slice(0, 2));
  }

  // Tailored generic fallback hooks for any arbitrary concept
  const topic = (cleanSnippet || String(text || "").replace(/[。！!？?]/g, "").slice(0, 10) || "未知异象").trim();
  const shortTopic = topic.slice(0, 6);
  return normalizeHooksSafe([
    {
      id: "hook_custom_secret",
      title: `追查「${shortTopic}」真相`,
      type: "支线",
      desc: `为何偏偏是「${topic}」造就了今天的你？不同世界中偶现的诡异巧合似乎正指向同一答案。`,
      triggerHint: "接触加密档案、古老遗迹或似曾相识的奇物时"
    },
    {
      id: "hook_custom_vow",
      title: "不走寻常路的执念",
      type: "执念",
      desc: `越被旁人认为「不合理」，越要靠自己离谱的方式把局面硬生生盘活。`,
      triggerHint: "陷入死局、遭受质疑或面临常规规则束缚时"
    }
  ]);
}

function isLikelyRefinement(userMessage, currentDraft) {
  if (!currentDraft || !currentDraft.name) return false;
  const text = String(userMessage || "").trim();
  if (!text) return false;

  const matchedArchetypes = ARCHETYPE_RULES.filter((r) => r.match.test(text));
  const hasRefineCue = /(改|调整|提高|拉高|加强|增强|加点|低一点|高一点|削弱|降低|减少|弱一点|强一点|太高|太低|换|增加|加上|带上|塞|不要|去掉|删除|删掉|移除|取消|清空|改名|叫他|叫她|更.*一点|多点|少点|性格|口癖|背景|理由|无敌|离谱|平衡|搞笑|严肃|黑深残|温柔|钩子|支线|宿敌|弱点|执念|毛病|缺点|怕)/.test(text);
  return hasRefineCue || matchedArchetypes.length === 0;
}

function pickRandomDeterministic(list, seedText) {
  if (!Array.isArray(list) || list.length === 0) return "";
  let sum = 0;
  for (let i = 0; i < seedText.length; i++) sum += seedText.charCodeAt(i);
  return list[sum % list.length];
}

function inferItemCategory(name) {
  if (/(药|水|绷带|咖啡|美式|罐头|辣酱|干粮|糖|符|茶|饮料|饭|面)/.test(name)) return "消耗品";
  if (/(剑|枪|炮|刀|棍|拖把|锅|盾|甲|衣|镜|鞋|帽|杖|伞|锤)/.test(name)) return "装备";
  if (/(信|纸|日记|笔记|U盘|照片|地图|钥匙|档案|便签)/.test(name)) return "线索";
  if (/(义体|线圈|芯片|核心|结晶|圣印|铭文|强化)/.test(name)) return "强化";
  return "道具";
}

function synthesizeOfflineRefinement(userMessage, currentDraft) {
  const draft = normalizeCharacterDraft(currentDraft);
  const text = String(userMessage || "").trim();
  const changes = [];

  // 0. Personal hooks natural-language edits (add / modify / delete)
  const hookResult = applyOfflineHookRefinement(text, draft);
  if (hookResult.matched) {
    changes.push(...hookResult.changes);
  }

  // 1. Name change
  const newName = extractCustomNameFromText(text);
  if (newName) {
    draft.name = newName;
    changes.push(`改名为「${newName}」`);
  }

  // 2. Stat ups/downs
  const wantsUp = /(提高|拉高|加强|增强|加点|多点|高一点|更高|强一点|上调|再强|拉满)/.test(text);
  const wantsDown = /(削弱|降低|减少|弱一点|低一点|更低|下调|少点|脆一点|笨一点|怂一点)/.test(text);

  if (wantsUp || wantsDown) {
    for (const st of STAT_KEYWORD_MAP) {
      if (st.re.test(text)) {
        const delta = wantsUp && !wantsDown ? 2 : wantsDown && !wantsUp ? -2 : 1;
        const oldVal = draft.baseAttributes[st.key];
        const nextVal = clampInt(oldVal + delta, 1, 10, oldVal);
        draft.baseAttributes[st.key] = nextVal;
        draft.stats[st.key] = nextVal;
        if (nextVal !== oldVal) {
          changes.push(`${st.label} ${oldVal} → ${nextVal}`);
        }
      }
    }
  }

  // 3. Global tone / power tweaks
  if (/(拉满|无敌|超模|更离谱|再夸张)/.test(text)) {
    const sorted = [...STAT_KEYS].sort((a, b) => draft.baseAttributes[b] - draft.baseAttributes[a]);
    const topKey = sorted[0];
    const bottomKey = sorted[sorted.length - 1];
    draft.baseAttributes[topKey] = clampInt(draft.baseAttributes[topKey] + 1, 1, 10, 9);
    draft.stats[topKey] = draft.baseAttributes[topKey];
    draft.baseAttributes[bottomKey] = clampInt(draft.baseAttributes[bottomKey] - 1, 1, 10, 2);
    draft.stats[bottomKey] = draft.baseAttributes[bottomKey];
    changes.push("强化了最强长板与戏剧反差短板，爽点更极致");
  } else if (/(均衡|平衡|正常一点|接地气|不要太极端)/.test(text)) {
    for (const key of STAT_KEYS) {
      const v = draft.baseAttributes[key];
      const moved = v > 7 ? v - 1 : v < 4 ? v + 1 : v;
      draft.baseAttributes[key] = moved;
      draft.stats[key] = moved;
    }
    changes.push("向均衡区间回收了极端数值，适应性更稳");
  }

  if (/(搞笑|沙雕|抽象|有梗|可爱|萌)/.test(text)) {
    draft.traits = dedupeStrings([...draft.traits, "离谱灵感"]).slice(0, 6);
    draft.personality = `${draft.personality.replace(/。?$/, "")}；遇事总能歪打正着制造喜剧名场面。`;
    changes.push("增强了反差幽默感与特质");
  } else if (/(严肃|黑深残|冷酷|悲情|帅)/.test(text)) {
    draft.traits = dedupeStrings([...draft.traits, "孤注一掷"]).slice(0, 6);
    draft.background = `${draft.background.replace(/。?$/, "")}；而在看似荒诞的外表下，其实藏着一段沉重到不愿提起的旧事。`;
    changes.push("加重了宿命感与冷冽底色");
  }

  // 4. Add item (skip when the prompt is specifically editing personal hooks)
  const itemCandidate = hookResult.matched ? null : extractAddedItemFromText(text);
  if (itemCandidate && !draft.inventory.some((i) => i.name === itemCandidate)) {
    const category = inferItemCategory(itemCandidate);
    draft.inventory.push({
      name: itemCandidate,
      category,
      desc: `应玩家要求特别塞进行囊的「${itemCandidate}」，与角色画风意外合拍。`,
      effect: category === "消耗品"
        ? "关键时刻使用可短暂振作状态或带来 +1 临时优势"
        : "贴合角色特长的行动中可提供 +1 检定优势"
    });
    changes.push(`新增初始物品「${itemCandidate}」`);
  }

  // 5. Merge any newly mentioned archetype (skip when purely editing/deleting a hook)
  const newArch = hookResult.matched && /(删除|删掉|去掉|移除|清空|改成|改为)/.test(text)
    ? null
    : ARCHETYPE_RULES.find((r) => r.match.test(text));
  if (newArch) {
    draft.traits = dedupeStrings([...draft.traits, newArch.traits[0]]).slice(0, 6);
    for (const [k, d] of Object.entries(newArch.deltas)) {
      draft.baseAttributes[k] = clampInt(draft.baseAttributes[k] + Math.sign(d), 1, 10, draft.baseAttributes[k]);
      draft.stats[k] = draft.baseAttributes[k];
    }
    if (newArch.items?.[0] && !draft.inventory.some((i) => i.name === newArch.items[0].name)) {
      draft.inventory.push(normalizeItemSafe(newArch.items[0]));
      changes.push(`融入「${newArch.occupation}」风味与道具「${newArch.items[0].name}」`);
    } else {
      changes.push(`融入了「${newArch.occupation}」要素`);
    }
  }

  if (changes.length === 0) {
    draft.traits = dedupeStrings([...draft.traits, text.slice(0, 6)]).slice(0, 6);
    draft.background = `${draft.background}${draft.background ? " " : ""}补充设定：${text}。`;
    changes.push(`将「${text.slice(0, 20)}」纳入角色背景与特质`);
  }

  const statSummary = BASE_STAT_META.map((m) => `${m.label}${draft.baseAttributes[m.key]}`).join(" / ");
  draft.designRationale = `${draft.designRationale}\n• 迭代微调（玩家要求：${text.slice(0, 32)}）：${changes.join("，")}。当前面板：${statSummary}。`;

  const hookLine = draft.personalHooks?.length
    ? `\n当前专属开局钩子（${draft.personalHooks.length}/4）：${draft.personalHooks.map((h) => `[${h.type}] ${h.title}`).join("、")}。`
    : `\n当前专属开局钩子已清空（可随时再说「加一个…」或去表单编辑补充）。`;

  const reply = `收到！我已按你的想法给「${draft.name}」做了精准微调：${changes.join("、")}。${hookLine}\n\n右侧预览卡已经实时刷新～还想继续改钩子（比如「把宿敌改成…」「加一个怕打雷的弱点」「删除弱点钩子」），还是直接点「保存到人物卡库」带进塔里？`;

  return {
    reply,
    draft: normalizeCharacterDraft(draft),
    rationale: draft.designRationale,
    usedMock: true
  };
}

function synthesizeOfflineNewCharacter(userMessage) {
  const text = String(userMessage || "").trim() || "一个爱吃面的神秘路人";
  const matched = ARCHETYPE_RULES.filter((r) => r.match.test(text));

  const baseAttributes = {
    physique: 5,
    agility: 5,
    perception: 6,
    will: 5,
    social: 5,
    craft: 5
  };

  let traits = [];
  let items = [];
  let augments = {};
  let reasonParts = [];
  let bgParts = [];
  let personality = "";
  let name = "";
  let occupation = "";

  if (matched.length > 0) {
    const primary = matched[0];
    name = pickRandomDeterministic(primary.names, text);

    // Combine names / occupations creatively for iconic combos
    if (matched.some((m) => m.id === "orange_cat") && matched.some((m) => m.id === "railgun")) {
      name = "“胖橘”阿尔法";
      occupation = "失忆超电磁橘猫";
    } else if (matched.some((m) => m.id === "corporate_slave") && matched.some((m) => m.id === "mop_excalibur")) {
      name = "林洁灵";
      occupation = "拖把圣剑社畜";
    } else if (matched.some((m) => m.id === "iced_americano") && matched.some((m) => m.id === "elder_god")) {
      name = "卡费因·阿撒";
      occupation = "冰美式续命古神";
    } else if (matched.some((m) => m.id === "space_doctor")) {
      name = "白澄";
      occupation = "恐血星际外科医生";
    } else if (matched.length >= 2) {
      occupation = `${matched[0].occupation.slice(0, 4)}·${matched[1].occupation}`;
    } else {
      occupation = primary.occupation;
    }

    for (const rule of matched) {
      for (const [k, d] of Object.entries(rule.deltas)) {
        baseAttributes[k] = clampInt(baseAttributes[k] + d, 1, 10, baseAttributes[k]);
      }
      traits.push(...rule.traits.slice(0, 2));
      items.push(...rule.items);
      reasonParts.push(rule.reason);
      bgParts.push(rule.backgroundHint);
      if (rule.augment && !augments[rule.augment.part]) {
        augments[rule.augment.part] = [
          {
            id: `aug_${rule.id}_1`,
            name: rule.augment.name,
            effect: rule.augment.effect,
            bonus: rule.augment.bonus
          }
        ];
      }
    }

    personality = primary.personality;
    if (matched[1]) {
      personality += ` 另一方面，${matched[1].personality.split("。")[0]}。`;
    }
  } else {
    // Generic smart creative fallback for ANY arbitrary/absurd prompt
    const cleanSnippet = text.replace(/[。！!？?]/g, "").slice(0, 14);
    name = `旅者·${cleanSnippet.slice(0, 3) || "异想"}`;
    occupation = cleanSnippet.length <= 10 ? `${cleanSnippet}行者` : "异想天开的闯塔者";
    baseAttributes.physique = 5;
    baseAttributes.agility = 6;
    baseAttributes.perception = 7;
    baseAttributes.will = 6;
    baseAttributes.social = 6;
    baseAttributes.craft = 7;
    traits = ["脑洞具现", "反常识直觉", "临场应变"];
    personality = `越是离奇的场面越能激起斗志，总能用让人意想不到的方式破局。口癖：「听起来很不合理？那正好轮到我出场了。」`;
    bgParts = [`围绕「${text}」诞生的独特角色。越是看似荒诞的身份设定，在多变的高塔世界中越容易触发奇妙的连锁反应。`];
    items = [
      {
        name: `${cleanSnippet.slice(0, 6) || "奇怪"}的随身信物`,
        category: "道具",
        desc: `与「${cleanSnippet}」息息相关的贴身旧物，外人摸不着头脑，本人却视若珍宝。`,
        effect: "在贴合自身设定的创意行动中，可提供 +1 检定优势"
      },
      {
        name: "应急压缩饼干与创可贴",
        category: "消耗品",
        desc: "无论设定多离谱，填饱肚子与包扎擦伤总是没错的。",
        effect: "休整时恢复少量精力或轻伤"
      }
    ];
    reasonParts = [
      `为「${cleanSnippet}」配置了偏高感知与专精（7）以便兑现脑洞创意，体魄与敏捷维持适中（5–6），留出充分的成长与自定义微调空间。`
    ];
  }

  // Override name if player explicitly gave one
  const explicitName = extractCustomNameFromText(text);
  if (explicitName) name = explicitName;

  // Always guarantee at least 2 structured items
  const uniqueItems = [];
  const seen = new Set();
  for (const it of items) {
    const norm = normalizeItemSafe(it);
    if (!norm || seen.has(norm.name)) continue;
    seen.add(norm.name);
    uniqueItems.push(norm);
  }
  if (uniqueItems.length < 2) {
    uniqueItems.push({
      name: "防潮随身记事本",
      category: "杂物",
      desc: "用来记录自己刚刚到底干了什么离谱事的小本子。",
      effect: "便于整理线索，在回忆或复盘细节时更有条理"
    });
  }

  // Gentle balance check: avoid all stats stuck at 9-10 or all 1-3
  const sum = STAT_KEYS.reduce((acc, k) => acc + baseAttributes[k], 0);
  if (sum > 43) {
    const sorted = [...STAT_KEYS].sort((a, b) => baseAttributes[a] - baseAttributes[b]);
    baseAttributes[sorted[0]] = Math.max(2, baseAttributes[sorted[0]] - 1);
  }

  const topStat = [...BASE_STAT_META].sort((a, b) => baseAttributes[b.key] - baseAttributes[a.key])[0];
  const lowStat = [...BASE_STAT_META].sort((a, b) => baseAttributes[a.key] - baseAttributes[b.key])[0];

  const designRationale =
    `针对「${text}」的数值设计：\n` +
    reasonParts.map((r) => `• ${r}`).join("\n") +
    `\n• 面板张力：最强项【${topStat.label} ${baseAttributes[topStat.key]}】负责兑现人设高光爽点，短板【${lowStat.label} ${baseAttributes[lowStat.key]}】用来制造喜剧冲突与团队互补。`;

  const personalHooks = buildOfflinePersonalHooks(
    matched,
    text,
    text.replace(/[。！!？?]/g, "").slice(0, 14)
  );

  const draft = normalizeCharacterDraft({
    name,
    occupation,
    background: bgParts.join(" "),
    personality,
    traits: dedupeStrings(traits).slice(0, 6),
    baseAttributes,
    inventory: uniqueItems.slice(0, 5),
    augments,
    personalHooks,
    designRationale
  });

  const hooksSummary = draft.personalHooks.length
    ? `\n• 专属开局钩子：${draft.personalHooks.map((h) => `**[${h.type}] ${h.title}**`).join("、")}`
    : "";

  const reply =
    `太有画面感了！「${text}」这种反差拉满的设定我超爱——我已经在右侧帮你搭好了第一版人物卡：**${draft.name}（${draft.occupation}）**。\n\n` +
    `核心数值我把 **${topStat.label} 拉到了 ${baseAttributes[topStat.key]}**，同时刻意保留了 **${lowStat.label} ${baseAttributes[lowStat.key]}** 作为萌点短板，并配好了 ${draft.inventory.length} 件自带效果的随身物品` +
    `${Object.keys(draft.augments).length > 0 ? "与专属部位强化" : ""}。${hooksSummary}\n\n` +
    `你可以直接继续吐槽微调，比如：「加一个怕打雷的弱点」「把宿敌改成…」「体魄拉高一点」或「删除弱点钩子」～`;

  return {
    reply,
    draft,
    rationale: designRationale,
    usedMock: true
  };
}

function buildMockCharacterBuilderResponse({ userMessage, currentDraft }) {
  if (isLikelyRefinement(userMessage, currentDraft)) {
    return synthesizeOfflineRefinement(userMessage, currentDraft);
  }
  return synthesizeOfflineNewCharacter(userMessage);
}

// ============================================================
// Public API
// ============================================================

export async function sendCharacterBuilderMessage({
  chatHistory = [],
  userMessage = "",
  currentDraft = null,
  bindings = null
} = {}) {
  const cleanMsg = String(userMessage || "").trim();
  if (!cleanMsg) {
    throw new Error("请输入你想要的角色描述或微调想法。");
  }

  let effectiveBindings = bindings;
  if (!effectiveBindings && typeof getBindings === "function") {
    try {
      effectiveBindings = getBindings();
    } catch {
      effectiveBindings = {};
    }
  }

  const profileId =
    effectiveBindings?.forge ||
    effectiveBindings?.director ||
    effectiveBindings?.actor ||
    null;

  if (!profileId) {
    return buildMockCharacterBuilderResponse({ userMessage: cleanMsg, currentDraft });
  }

  try {
    const res = await callLLM({
      profileId,
      systemPrompt: buildSystemPrompt(),
      messages: [
        {
          role: "user",
          content: buildUserPrompt({ chatHistory, userMessage: cleanMsg, currentDraft })
        }
      ],
      jsonMode: true,
      temperature: 0.85
    });

    if (!res || res.usedMock || !res.text) {
      return buildMockCharacterBuilderResponse({ userMessage: cleanMsg, currentDraft });
    }

    const parsed = parseJsonObject(res.text);
    if (!parsed || typeof parsed !== "object" || !parsed.draft || typeof parsed.draft !== "object") {
      console.warn("[characterBuilderChat] Failed to parse LLM JSON, falling back to offline inference.");
      return buildMockCharacterBuilderResponse({ userMessage: cleanMsg, currentDraft });
    }

    const mergedDraft = normalizeCharacterDraft(
      {
        ...parsed.draft,
        designRationale: parsed.draft.designRationale || parsed.rationale || ""
      },
      currentDraft
    );

    const rationale = String(parsed.rationale || mergedDraft.designRationale || "").trim();
    const reply =
      String(parsed.reply || "").trim() ||
      `已经帮你更新了「${mergedDraft.name}（${mergedDraft.occupation}）」的人物卡预览！右侧可以查看六维数值、思考理由和随身物品，觉得还不够离谱的话继续告诉我。`;

    return {
      reply,
      draft: mergedDraft,
      rationale,
      usedMock: false
    };
  } catch (err) {
    console.warn("[characterBuilderChat] LLM call failed, using smart offline fallback:", err?.message || err);
    const mockRes = buildMockCharacterBuilderResponse({ userMessage: cleanMsg, currentDraft });
    mockRes.reply = `${mockRes.reply}\n\n（注：实时 API 暂不可用，已自动切换离线智能推演完成本次建卡。）`;
    return mockRes;
  }
}
