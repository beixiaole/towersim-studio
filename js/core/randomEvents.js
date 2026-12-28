import { getBindings, saveSession, normalizeModuleV2, stripAngleBrackets } from "./storage.js";
import { callLLM } from "./llmClient.js";
import { classifyNpcPresence } from "./trpgEngine.js";

const EVENT_TYPE_LABELS = {
  combat: "冲突遭遇战",
  scavenge: "隐藏搜刮",
  encounter: "意外奇遇",
  hazard: "机关试炼",
  trade: "游商暗市"
};

const FREQUENCY_COOLDOWN_MAP = {
  low: 5,
  medium: 3,
  high: 2
};

function makeId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function nowIso() {
  return new Date().toISOString();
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

function detectGenreKey(mod) {
  const haystack = `${mod.title || ""} ${mod.genre || ""} ${mod.worldSetting || ""} ${mod.summary || ""}`.toLowerCase();
  if (/(赛博|机甲|星际|废土|辐射|义体|量子|终端|霓虹|cyber|sci-fi|科幻)/.test(haystack)) {
    return "scifi";
  }
  if (/(克苏鲁|诡秘|调查员|旧日|怪谈|噩梦|古宅|理智|coc|horror|恐怖|悬疑)/.test(haystack)) {
    return "horror";
  }
  if (/(修仙|宗门|灵气|剑修|江湖|武林|客栈|镖局|王朝|古风|仙侠|玄幻|秘境)/.test(haystack)) {
    return "eastern";
  }
  if (/(塔|地下城|骑士|魔法|公会|地牢|深渊|冒险者|奇幻|fantasy)/.test(haystack)) {
    return "fantasy";
  }
  return "general";
}

function normalizeOptions(rawOptions, fallbackOptions) {
  const list = Array.isArray(rawOptions) ? rawOptions : [];
  const out = [];
  for (let i = 0; i < 3; i++) {
    const src = list[i] && typeof list[i] === "object" ? list[i] : null;
    const fb = fallbackOptions[i];
    const label = String(src?.label || fb.label).trim().slice(0, 14) || fb.label;
    const action = String(src?.action || fb.action).trim() || fb.action;
    const focus = String(src?.focus || fb.focus).trim() || fb.focus;
    const risk = String(src?.risk || fb.risk).trim() || fb.risk;
    const style = String(src?.style || fb.style).trim().slice(0, 4) || fb.style;
    const reward = String(src?.reward || fb.reward).trim().slice(0, 6) || fb.reward;
    out.push({ id: i + 1, label, action, focus, risk, style, reward });
  }
  return out;
}

function buildOfflineSideEventPool(genre, loc, isClassic) {
  const checkHard = isClassic ? "格斗/力量" : "体魄";
  const checkCunning = isClassic ? "说服/心理学" : "社交/感知";
  const checkEscape = isClassic ? "敏捷/潜行" : "敏捷";

  const pools = {
    scifi: [
      {
        eventType: "combat",
        eventTitle: "失控的巡逻安保无人机",
        narration: `在【${loc}】的阴影拐角处，一台外壳斑驳、光学镜头闪烁着红光的失控安保无人机骤然降落。它的识别模块似乎已经错乱，电弧在微型电击爪间滋啦作响，正一步步朝你逼近。\n\n这不是主线势力派来的追兵，只是某处废弃节点泄露出来的游荡铁疙瘩——但它的核心主板和电池组显然很值钱，拆解下来或许还能换点实用补给或经验。`,
        options: [
          { label: "硬刚摧毁核心", action: "迎上前抓住它过载的瞬间强行击碎光学传感器与核心主板", focus: checkHard, risk: "高", style: "激进", reward: "高战利" },
          { label: "巧取电磁干扰", action: "借掩体观察其扫描频率，寻找线路裸露处或利用环境短接让它宕机", focus: "专精/感知", risk: "中", style: "巧取", reward: "省状态" },
          { label: "脱身隐入死角", action: "压低动静绕到传感器盲区，迅速脱离这片巡逻扇区", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "scavenge",
        eventTitle: "密封失联的维修补给匣",
        narration: `你在【${loc}】的管道夹层后踢到了一个布满灰尘的军规橙色补给匣，侧面的指示灯还微弱地闪烁着黄光。锁扣已经锈死半截，但缝隙里隐约透出密封药包和未拆封能源棒的轮廓。\n\n没人知道是谁把它忘在这里的，撬开它不会惊动主线大人物，却可能给你添一件顺手的小玩意。`,
        options: [
          { label: "强行暴力撬开", action: "找根趁手的硬物直接别开锈死锁扣，抢先拿到里面物资", focus: checkHard, risk: "中", style: "激进", reward: "快搜刮" },
          { label: "细致拆解暗锁", action: "先检查外壳是否有防盗电击或报警线路，再稳妥解开机械锁扣", focus: "专精/感知", risk: "低", style: "探索", reward: "稳收获" },
          { label: "做个记号暂退", action: "记住夹层位置与外部特征，保留体力与时间继续专注眼前局势", focus: checkEscape, risk: "低", style: "防守", reward: "零风险" }
        ]
      },
      {
        eventType: "trade",
        eventTitle: "兜帽下的游走拾荒客",
        narration: `一个披着隔热斗篷、看不清五官的陌生拾荒客悄悄从【${loc}】的通风口旁探出半个身子。他不问你的来历，也不谈此地的风云变幻，只轻轻敲了敲腰间鼓囊囊的工具袋。\n\n“顺路捡到几样不烫手的小玩意——急救贴、高能电池，还有一枚来历不明的旧徽章。拿多余的东西换，或者出点线索抵账，过这村没这店。”`,
        options: [
          { label: "强压价格试探", action: "故意挑剔货色成色，强硬压价并留意他是否暗藏后手", focus: checkCunning, risk: "中", style: "交涉", reward: "省物资" },
          { label: "公平等价交换", action: "挑选最急需的实用补给，用随身余物或无关紧要的小情报换取", focus: checkCunning, risk: "低", style: "巧取", reward: "稳补给" },
          { label: "婉拒迅速脱身", action: "保持警惕拒绝交易，退回安全位置免得惹上不明麻烦", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "hazard",
        eventTitle: "漏电震荡的临时屏障",
        narration: `头顶一段老化的线缆突然咔嚓断裂，带起的蓝白色电弧瞬间把【${loc}】旁的一道捷径封得噼啪作响。火花溅落之处隐约露出一枚闪光的金属数据芯片，但盲目伸手多半会被电得半边胳膊发麻。`,
        options: [
          { label: "硬闯抢取芯片", action: "裹紧衣袖算准电弧间歇，一口气冲过去捞回那枚闪光芯片", focus: checkHard, risk: "高", style: "激进", reward: "高回报" },
          { label: "导流稳妥排险", action: "利用周边干燥绝缘物将线缆挑开断路，再安稳检视残留物件", focus: "专精/感知", risk: "低", style: "巧取", reward: "获经验" },
          { label: "绕道避开险情", action: "不去招惹这处危险故障，沿着安全边缘快速绕开", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "encounter",
        eventTitle: "残留的旧日全息日志",
        narration: `在【${loc}】角落的断壁后，一枚受损的民用全息信标忽然自行通电，投射出一段断断续续的模糊影像——似乎是某位早年途经此地的无名技师留下的随手心得，末尾还附带了一条实用的简易技巧与应急坐标。`,
        options: [
          { label: "强制读取深层区", action: "尝试拍打修复信标电池接触不良，把最后加密的技巧记录也榨出来", focus: "专精", risk: "中", style: "探索", reward: "高经验" },
          { label: "记录要点并共鸣", action: "冷静记下映像中的实用技法与逃生盲点，化作自身临场经验", focus: "意志/感知", risk: "低", style: "共鸣", reward: "稳成长" },
          { label: "切断电源防引注意", action: "担心光亮引来不必要的窥探，快速记个大概便果断关闭信标", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      }
    ],
    eastern: [
      {
        eventType: "combat",
        eventTitle: "闯入领地的游荡灵兽",
        narration: `一阵腥风擦过【${loc}】的屋檐或林隙，一头毛发焦黑、双目赤红的低阶游荡精怪低吼着扑了出来。它并非任何名门大派驱使的爪牙，只是寻常被散逸灵气吸引而来的野物。\n\n若能利落收拾它，不仅能磨砺身手，其身上或许还凝着一两枚可用作补给的微薄灵材。`,
        options: [
          { label: "正面迎击镇压", action: "稳住呼吸催动气力，正面迎上与这头游荡精怪硬碰硬分个高下", focus: checkHard, risk: "高", style: "激进", reward: "高战利" },
          { label: "巧借地利驱赶", action: "观察它畏惧的光亮或声响，以巧劲周旋将其引开或困住", focus: checkCunning, risk: "中", style: "巧取", reward: "省状态" },
          { label: "敛息抽身避锋", action: "迅速退入隐蔽遮挡处压低气息，待野物自行散去", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "scavenge",
        eventTitle: "无主遗落的旧行囊",
        narration: `【${loc}】不起眼的石缝或案几暗格下，塞着一只沾满泥尘的粗布旧行囊，绳结早已风化。透过裂口，能隐约嗅到一股微苦的止血草药味，还夹杂着几枚磨损的铜钱与一块刻纹木牌。`,
        options: [
          { label: "利落搜刮一空", action: "警惕四周无人后迅速翻检行囊，将有用药材与财物一并收起", focus: "感知", risk: "中", style: "探索", reward: "快收获" },
          { label: "仔细辨查暗机", action: "小心确认布囊内有无毒针或残留禁制，再稳妥挑出完好之物", focus: "感知/专精", risk: "低", style: "巧取", reward: "稳收获" },
          { label: "原样放回不动", action: "唯恐沾上无妄因果，按捺好奇迅速离开此地", focus: checkEscape, risk: "低", style: "防守", reward: "零风险" }
        ]
      },
      {
        eventType: "trade",
        eventTitle: "路过的神秘行脚货郎",
        narration: `清脆的拨浪鼓或竹杖叩地声忽远忽近，一名从未见过的青衫货郎挑着担子在【${loc}】外短暂歇脚。他笑眯眯地打量你一眼，压低嗓门道：“俺只做过路小本买卖，金疮药、安神香、破旧护身符应有尽有，客官可要瞧瞧？”`,
        options: [
          { label: "仗势压价周旋", action: "挑明货物来路普通，用言辞与气场试试能不能狠砍一刀", focus: checkCunning, risk: "中", style: "交涉", reward: "省耗费" },
          { label: "等价置换补给", action: "与货郎寒暄几句，换一两样眼前最实用的急救散或奇巧小物", focus: checkCunning, risk: "低", style: "巧取", reward: "稳补给" },
          { label: "拱手婉拒离开", action: "礼貌谢绝后即刻收步抽身，不多停留打探", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "hazard",
        eventTitle: "残缺古阵的余波震颤",
        narration: `你脚边一块不起眼的砖石突然泛起暗淡纹路，四周空气骤然沉重数分。原来是【${loc}】不知多少年前留下的残缺护院小阵偶然回光返照——阵眼中心隐约浮着一缕精纯微光，可若踏错步子怕要吃点暗亏。`,
        options: [
          { label: "硬抗威压夺光", action: "咬紧牙关顶着沉重阵压向前探手，强行撷取阵眼微光", focus: checkHard, risk: "高", style: "激进", reward: "高成长" },
          { label: "踏准生门卸阵", action: "细看纹路缺口，顺着残留脉络轻点泄去余波再稳妥取利", focus: "感知/意志", risk: "中", style: "巧取", reward: "稳成长" },
          { label: "立刻退步撤出", action: "毫不贪恋直接抽身退到阵纹范围之外，静待微光消散", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "encounter",
        eventTitle: "古碑上未抹净的心得刻痕",
        narration: `【${loc}】角落一块风化的残碑背面，竟藏着前人醉后随手刻下的几行粗浅行气/身法感悟。虽非什么绝世秘典，读来却颇有接地气的实用门道，令人胸臆微开。`,
        options: [
          { label: "强行参悟深意", action: "凝神沉浸于刻痕走势，试着在当下就把残缺法门融会贯通", focus: "意志", risk: "中", style: "共鸣", reward: "高经验" },
          { label: "临摹要点备忘", action: "冷静记下最实在的发力与调息窍门，不急于一时强求", focus: "感知/专精", risk: "低", style: "探索", reward: "稳经验" },
          { label: "收敛心神离开", action: "担心停留过久惹人注意，略扫一眼便抽身继续行程", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      }
    ],
    horror: [
      {
        eventType: "combat",
        eventTitle: "窜出的疯狂野犬与鼠群",
        narration: `【${loc}】阴湿的墙根下忽然传出一阵令人头皮发麻的抓挠与低呜，几只眼眶泛红、举止反常的流浪野物不知受了什么惊吓，正嘶吼着挡住了去路。它们并非不可名状的古神，只是受惊失常的活物——但扑上来照样会见血。`,
        options: [
          { label: "抄起硬物驱杀", action: "操起手边最趁手的重物迎头痛击，干脆利落打散这群疯兽", focus: checkHard, risk: "高", style: "激进", reward: "高经验" },
          { label: "强光异响惊走", action: "制造刺耳声响或闪动光源吓退它们的动物本能", focus: "感知/意志", risk: "中", style: "巧取", reward: "省状态" },
          { label: "关门退避脱身", action: "紧贴墙面缓缓退向障碍物后，封住视线脱离冲突", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "scavenge",
        eventTitle: "夹墙里的旧皮质手提箱",
        narration: `指尖敲到【${loc}】一处空心护墙板时发出闷响，撬开松动木片，里面藏着一只发霉的棕色旧手提箱。箱扣上没有诡异符文，只有泛黄的报纸残片、半瓶未开封的烈酒/消毒药水，以及一盏尚有油量的黄铜防风灯。`,
        options: [
          { label: "果断撬开查验", action: "抓紧机会直接掀开箱盖，把能救命的应急工具先收进背包", focus: "感知", risk: "中", style: "探索", reward: "获物资" },
          { label: "细查夹层隐暗", action: "戴好防护仔细翻找报纸夹层，防范锈钉或异物划伤", focus: "侦查/感知", risk: "低", style: "巧取", reward: "稳收获" },
          { label: "掩回木板离开", action: "不愿在陌生狭处耽搁，将护墙板复原后警惕退出", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "trade",
        eventTitle: "守夜的落魄旧货商",
        narration: `一名裹着厚呢大衣、手指微颤的路边旧货贩子躲在【${loc}】背风处点烟。他显然也被今夜的古怪气氛搞得坐立不安，看见你便压低声音搭话：“朋友，我手里还有些绷带、干电池和防身小家伙，换点能让我早点离开这鬼地方的东西吧。”`,
        options: [
          { label: "冷静套话压价", action: "借机安抚他紧张的神经，同时顺手压低交换代价", focus: checkCunning, risk: "中", style: "交涉", reward: "省物资" },
          { label: "互惠交换急需", action: "干脆利落与他交易最实用的照明或医疗补给，彼此省心", focus: checkCunning, risk: "低", style: "巧取", reward: "稳补给" },
          { label: "保持距离脱身", action: "对夜里的陌生面孔保持戒心，简短点头后迅速拉开距离", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "hazard",
        eventTitle: "塌陷腐朽的暗道木板",
        narration: `你经过【${loc}】一处潮湿角落时，脚下发黑的地板忽然发出令人心惊的咯吱声，缝隙下隐约传来水滴与金属反光。再多停半秒，那块朽板怕是要直接连人带灰一块塌下去。`,
        options: [
          { label: "探身抢捞反光物", action: "借旁边牢固支架稳住重心，冒险探手去够缝隙下的金属物", focus: checkHard, risk: "高", style: "激进", reward: "高收获" },
          { label: "先测承重再取", action: "用随身长物轻敲探明四周梁木走向，稳妥试探能否捞回物件", focus: "感知/专精", risk: "低", style: "巧取", reward: "稳经验" },
          { label: "后跃撤回实处", action: "立刻收脚退回坚实地面，远离危险塌陷区", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "encounter",
        eventTitle: "泛黄笔记里的生存手札",
        narration: `你在【${loc}】的旧柜缝里翻到几页被人仓促撕下的生存手札，字迹虽潦草，却都是实打实的包扎、控息与防慌技巧。虽然完全不涉及今夜的主线谜案，却意外让人镇定了不少。`,
        options: [
          { label: "深读强记稳心神", action: "趁隙仔细研读其中的镇定诀窍，让紧绷的精神稍微回暖", focus: "意志", risk: "低", style: "共鸣", reward: "稳恢复" },
          { label: "拆解笔记搜细节", action: "逐字比对手札上提到的应急小窍门，看看有无遗漏妙用", focus: "感知/专精", risk: "低", style: "探索", reward: "高经验" },
          { label: "折好塞入袖袋走", action: "不在这里久留，收起残页便继续警惕四周", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      }
    ],
    fantasy: [
      {
        eventType: "combat",
        eventTitle: "游荡的低阶影甲守卫/魔物",
        narration: `【${loc}】侧廊的石柱阴影突然蠕动起来，一只不知游荡了多久的裂甲构装体（或低阶窟兽）拖着沉重节肢拦住了去路。它没有理智，也不效忠任何主线角色，纯粹是凭本能攻击靠近的活物。\n\n击倒它既能磨砺实战经验，残骸里往往还嵌着可回收的补给晶体或实用配件。`,
        options: [
          { label: "硬刚正面击破", action: "蓄势迎击找准它甲壳接缝的破绽，以凌厉攻势强行击碎", focus: checkHard, risk: "高", style: "激进", reward: "高战利" },
          { label: "巧取绕背断能", action: "利用地形石柱周旋消耗，盯准其活动核心寻找巧击机会", focus: "敏捷/感知", risk: "中", style: "巧取", reward: "省状态" },
          { label: "脱身甩开纠缠", action: "借着它的转身迟缓迅速掠入侧道，不作无谓硬拼", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "scavenge",
        eventTitle: "苔藓掩盖的破旧行者宝箱",
        narration: `在【${loc}】堆满碎石的死角，一抹褪色的铁箍露出了半截。拨开浮灰，那是一口被前代无名探索者遗弃的小铁箱，搭扣微松，里面多半留着些应急绷带、干粮、小护符或磨损币袋。`,
        options: [
          { label: "暴力砸开铁搭扣", action: "不浪费功夫，直接用硬物撬砸开箱体清点里面战利品", focus: checkHard, risk: "中", style: "激进", reward: "快搜刮" },
          { label: "仔细排查小机关", action: "先观察锁孔周围是否有锈蚀弹簧或暗针，再小心启封", focus: "感知/专精", risk: "低", style: "探索", reward: "稳收获" },
          { label: "忽略箱体保精力", action: "保持谨慎不为意外财物分神，迅速返回主路线", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "trade",
        eventTitle: "隐在角落的流浪行商",
        narration: `一盏微弱的提灯在【${loc}】的拱洞下晃了晃，一个背着超大木架的陌生矮个子游商正盘腿打盹。听见脚步声，他揉揉眼露出职业化的笑容：“过路的冒险者？我这儿有点应急药膏、磨刀石和稀奇小挂坠，来场公平买卖不？”`,
        options: [
          { label: "犀利议价试探", action: "装出见多识广的行家口吻，试着压低价码或顺便套点实用小常识", focus: checkCunning, risk: "中", style: "交涉", reward: "省耗费" },
          { label: "交换实用补给", action: "挑选此刻最能保命或提效的实用小物，痛快成交", focus: checkCunning, risk: "低", style: "巧取", reward: "稳补给" },
          { label: "礼貌告别撤离", action: "按捺消费冲动，点头致意后直接离开", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "hazard",
        eventTitle: "松动的坠石与失衡压力板",
        narration: `【${loc}】一截偏僻石阶忽然发出轻脆的“咔哒”声——脚下是一块极易被忽略的旧式压力板，头顶则悬着摇摇欲坠的碎石堆，石缝间偏偏还卡着一枚闪亮的银色小物。`,
        options: [
          { label: "强行飞身抢物", action: "抢在机关彻底落下前箭步蹿出，伸手捞走卡在缝里的银色物件", focus: checkHard, risk: "高", style: "激进", reward: "高回报" },
          { label: "配重替换巧解", action: "找块重量相近的石块稳稳压住踏板，安全卸除机关隐患", focus: "感知/专精", risk: "低", style: "巧取", reward: "获经验" },
          { label: "迅疾后退绕行", action: "绝不踩踏可疑机关，贴着墙根敏捷避开这片危险区域", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "encounter",
        eventTitle: "微光浮现的无名祭坛/路碑",
        narration: `你意外在【${loc}】背风处发现了一座半掩的古旧路碑，碑底压着几片枯萎却不腐的药草，石面隐隐散出令人安心的微温。看来它曾庇护过无数疲惫的过路旅人。`,
        options: [
          { label: "静心触碰求共鸣", action: "伸手轻贴路碑石面，体会残留的温热余韵以振作状态与领悟", focus: "意志", risk: "低", style: "共鸣", reward: "稳恢复" },
          { label: "拓印碑文悟窍门", action: "仔细辨认石碑底座刻着的旅行记号与急救小诀窍", focus: "感知/专精", risk: "低", style: "探索", reward: "高经验" },
          { label: "致意后速速离去", action: "留下一丝敬意不作久留，保持节奏回到当前探索", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      }
    ],
    general: [
      {
        eventType: "combat",
        eventTitle: "突如其来的街头/角落摩擦",
        narration: `就在你穿过【${loc}】某处冷清拐角时，一个满身酒气或眼神不善的陌生麻烦制造者突然横挡在面前，手里掂着硬物试图讹诈或动手。对方明显不是主线人物，纯粹是这场旅程里不长眼的插曲。`,
        options: [
          { label: "强硬震慑硬刚", action: "毫不退缩正面反制，用利落身手迅速结束这场无谓挑衅", focus: checkHard, risk: "高", style: "激进", reward: "高经验" },
          { label: "巧言周旋化解", action: "冷静观察对方底气与退路，用话术或小聪明让他知难而退", focus: checkCunning, risk: "中", style: "交涉", reward: "省状态" },
          { label: "迅速抽身脱围", action: "不与烂人纠缠，借着环境掩护果断转身拉开距离", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "scavenge",
        eventTitle: "被人遗忘的无主储物包",
        narration: `【${loc}】一处不起眼的角落静静躺着一只拉链微开的帆布储物包，看起来已经被人遗弃了相当一阵子。里面隐约露出一卷干净绷带、几样趁手小工具和一枚摸不清用途的旧徽章。`,
        options: [
          { label: "翻找清点全部", action: "快速拉开拉链仔细清点里面的可用之物，顺便留意有无夹层", focus: "感知", risk: "低", style: "探索", reward: "稳收获" },
          { label: "先察环境防陷阱", action: "环顾四周确认不是别人故意设下的钓饵后，再谨慎取走物资", focus: "感知/意志", risk: "低", style: "巧取", reward: "稳经验" },
          { label: "不动声色绕开", action: "多一事不如少一事，不去触碰来历不明的包袋", focus: checkEscape, risk: "低", style: "防守", reward: "零风险" }
        ]
      },
      {
        eventType: "trade",
        eventTitle: "神秘的过路收藏小贩",
        narration: `一位衣着朴素却目光精明的陌生小贩在【${loc}】旁歇脚，悄悄向你掀开布囊一角：“正好缺两样小东西，你要是有兴趣，我这儿有急救用品、实用小工具和冷门纪念品，随时可以换。”`,
        options: [
          { label: "试探讨价还价", action: "仔细打量货物成色，借着信息差试试压个好价", focus: checkCunning, risk: "中", style: "交涉", reward: "省耗费" },
          { label: "公平换取所需", action: "挑一件当前最顺手的实用小物，干脆利落完成交易", focus: checkCunning, risk: "低", style: "巧取", reward: "稳补给" },
          { label: "谢绝转身离开", action: "暂时不需要额外物件，微笑婉拒后继续自己的步调", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "hazard",
        eventTitle: "突发的环境小故障与坠物",
        narration: `头顶或身侧的旧结构突然传来一阵让人牙酸的嘎吱脆响，杂物与尘埃扑面滑落，偏偏滚落的东西里夹着一件光泽颇为特别的小物件。反应快的话或许还能顺手捡个便宜。`,
        options: [
          { label: "冒险抢截亮物", action: "盯紧那道闪光迎步探手，在杂物落定前一把捞回来", focus: checkHard, risk: "高", style: "激进", reward: "高回报" },
          { label: "巧妙格挡取物", action: "先护住要害找稳落脚点，再用巧劲拨开碎物拾取", focus: "敏捷/专精", risk: "低", style: "巧取", reward: "稳收获" },
          { label: "迅速闪避退开", action: "安全第一，干脆利落向后撤步避开坠物范围", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      },
      {
        eventType: "encounter",
        eventTitle: "偶然发现的实用经验小记",
        narration: `你在【${loc}】的歇脚处意外瞥见一段别人留下的随手备忘/涂鸦，里面记着几条相当接地气的本地生存小窍门——与宏大主线无关，却令人眼前一亮、受益匪浅。`,
        options: [
          { label: "深入琢磨融会", action: "结合自己当下的处境反复推敲这几条窍门，转化为实打实的成长", focus: "意志/感知", risk: "低", style: "共鸣", reward: "高经验" },
          { label: "顺手记录细节", action: "迅速记住重点提示，留待后续行动中灵活派上用场", focus: "感知/专精", risk: "低", style: "探索", reward: "稳成长" },
          { label: "一扫而过继续", action: "心念已定不再旁逸斜出，直接迈步回到正事上", focus: checkEscape, risk: "低", style: "防守", reward: "保状态" }
        ]
      }
    ]
  };

  return pools[genre] || pools.general;
}

export async function triggerRandomSideEvent({ session, moduleData, onStage } = {}) {
  if (!session || typeof session !== "object") {
    return { ok: false, eventTitle: "", eventType: "encounter", usedMock: true, message: "无效的会话对象" };
  }

  const mod = normalizeModuleV2(moduleData || {});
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
  const isClassic = mod.playMode === "classic_trpg";
  const freq =
    session.randomEventFrequency === "low" || session.randomEventFrequency === "high"
      ? session.randomEventFrequency
      : "medium";
  const loc = String(session.currentLocation || mod.chapters?.[0]?.location || "当前区域").trim();
  const genre = detectGenreKey(mod);
  const offlinePool = buildOfflineSideEventPool(genre, loc, isClassic);
  const pickOffline = offlinePool[Math.floor(Math.random() * offlinePool.length)] || offlinePool[0];

  const presence = classifyNpcPresence(session, mod);
  const forbiddenNames = [
    ...presence.notYetIntroducedNpcs.map((n) => `${n.name}(未登场)`),
    ...presence.hiddenHereNpcs.map((n) => `${n.name}(隐藏/仅传闻)`),
    ...presence.offstageNpcs.map((n) => `${n.name}(不在场)`)
  ];
  const visibleNames = presence.visibleNpcs.map((n) => n.name);

  emitStage("director", "⚡ 正在生成不抢主线的非主线随机遭遇...");

  let eventType = pickOffline.eventType;
  let eventTitle = pickOffline.eventTitle;
  let narration = pickOffline.narration;
  let options = normalizeOptions(null, pickOffline.options);
  let usedMock = true;

  if (bindings.director) {
    const sysPrompt = [
      "你是塔模拟 (TowerSim Studio) 的【⚡ 非主线随机事件生成器】。",
      `当前模组：《${stripAngleBrackets(mod.title || "当前模组")}》｜游玩模式：${isClassic ? "经典纯跑团(COC7)" : "塔模拟类跑团(2d6)"}｜随机事件频率：${freq}。`,
      "【核心铁律】：",
      "1. 生成一个有趣、节奏明快、能提供经验成长/补给/战利品，但【绝不抢主线、不剧透幕后真相、不强行推进或改写主线章节】的非主线随机遭遇。",
      "2. 事件类型必须是以下五种之一：combat（打怪/冲突）、scavenge（搜刮）、encounter（奇遇）、hazard（机关试炼）、trade（黑市/偶遇商人）。",
      `3. 【严格在场防穿帮铁律】：${
        forbiddenNames.length > 0
          ? `绝对禁止提及、拉入或让以下未登场/离场/隐藏的主线 NPC 现身或发声：${forbiddenNames.join("、")}。`
          : "请仅使用无名路人、野兽、环境机关或无主器物。"
      }`,
      `   当前可观测在场人物（仅可作远景背景，勿喧宾夺主）：${visibleNames.length > 0 ? visibleNames.join("、") : "无"}。`,
      "4. 必须给出恰好 3 条风格各异的应对选项（例如：硬刚战斗 / 巧取周旋 / 脱身保命），每条含 label(4-10字)、action(具体描述)、focus(检定维度)、risk(低/中/高)、style(2字)、reward(2-4字)。",
      "严格输出 JSON：",
      JSON.stringify({
        eventType: "combat | scavenge | encounter | hazard | trade",
        eventTitle: "简洁有吸引力的遭遇标题（6-14字）",
        narration: "100-220字沉浸式中文遭遇描写，点出风险与潜在成长/战利品诱惑，留出行动悬念",
        options: [
          { label: "硬刚正面解决", action: "具体行动", focus: "体魄", risk: "高", style: "激进", reward: "高战利" },
          { label: "巧取周旋化解", action: "具体行动", focus: "感知/社交", risk: "中", style: "巧取", reward: "省状态" },
          { label: "脱身保命绕开", action: "具体行动", focus: "敏捷", risk: "低", style: "防守", reward: "保状态" }
        ]
      })
    ].join("\n");

    const userPrompt = JSON.stringify({
      worldSetting: String(mod.worldSetting || mod.summary || "").slice(0, 320),
      timelineAnchor: session.timelineAnchor || "",
      currentLocation: loc,
      inGameTime: session.inGameTime || "",
      player: {
        name: session.player?.name || "探索者",
        occupation: session.player?.occupation || "自由探索者",
        traits: Array.isArray(session.player?.traits) ? session.player.traits.slice(0, 4) : []
      },
      preferredTypeHint: pickOffline.eventType,
      recentSummary: session.memory?.shortTermSummary || ""
    });

    try {
      const res = await callLLM({
        profileId: bindings.director,
        systemPrompt: sysPrompt,
        messages: [{ role: "user", content: userPrompt }],
        jsonMode: true,
        temperature: 0.88
      });
      if (!res.usedMock && res.text) {
        const parsed = parseJsonSafe(res.text);
        if (parsed && typeof parsed.narration === "string" && parsed.narration.trim()) {
          const candidateType = String(parsed.eventType || "").trim().toLowerCase();
          eventType = candidateType in EVENT_TYPE_LABELS ? candidateType : pickOffline.eventType;
          const candidateTitle = String(parsed.eventTitle || "").trim();
          eventTitle = candidateTitle ? candidateTitle.slice(0, 28) : pickOffline.eventTitle;
          narration = parsed.narration.trim();
          options = normalizeOptions(parsed.options, pickOffline.options);
          usedMock = false;
        }
      }
    } catch (err) {
      emitStage("director", `⚠️ 随机遭遇 API 调用失败（${err.message}），已启用离线事件池`);
    }
  }

  const typeLabel = EVENT_TYPE_LABELS[eventType] || "随机奇遇";
  const displayContent = `⚡ 非主线随机遭遇：${eventTitle}（${typeLabel}）\n\n${narration}`;

  if (!Array.isArray(session.history)) {
    session.history = [];
  }
  const entry = {
    id: makeId("msg"),
    turn: Math.max(0, Math.round(Number(session.turnCount) || 0)),
    role: "director",
    content: displayContent,
    meta: {
      eventType: "side_event",
      sideEventType: eventType,
      eventTitle,
      usedMock
    },
    timestamp: nowIso()
  };
  session.history.push(entry);

  session.currentOptions = options;
  session.randomEventCooldown = FREQUENCY_COOLDOWN_MAP[freq] ?? 3;

  saveSession(session);

  emitStage(
    "director",
    `⚡ 已触发非主线随机遭遇「${eventTitle}」（${typeLabel} · 下次冷却 ${session.randomEventCooldown} 轮${usedMock ? " · 离线事件池" : ""}）`
  );

  return {
    ok: true,
    eventTitle,
    eventType,
    usedMock
  };
}
