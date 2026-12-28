// js/core/characterExtractor.js
// 塔模拟 (TowerSim) — Map-Reduce Character Behavior Aggregation & Deep RP Persona Synthesis Pipeline
// Zero external dependencies, ES Module.

import { callLLM, webSearch } from './llmClient.js';

// ============================================================================
// General Helpers
// ============================================================================

function cleanStr(val, fallback = '') {
  if (typeof val === 'string') {
    const t = val.trim();
    return t.length > 0 ? t : fallback;
  }
  if (val === null || val === undefined) return fallback;
  const s = String(val).trim();
  return s.length > 0 ? s : fallback;
}

function cleanStringArray(val, fallback = []) {
  if (Array.isArray(val)) {
    const out = val.map((item) => cleanStr(item, '')).filter(Boolean);
    return out.length > 0 ? out : [...fallback];
  }
  if (typeof val === 'string' && val.trim()) {
    const out = val
      .split(/[\n;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return out.length > 0 ? out : [...fallback];
  }
  return [...fallback];
}

function clamp(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function dedupeStrings(arr, maxLen = 999) {
  const seen = new Set();
  const out = [];
  for (const raw of arr || []) {
    const s = cleanStr(raw, '');
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= maxLen) break;
  }
  return out;
}

function smartTruncate(text, maxLen = 72) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const punctIdx = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('，'),
    slice.lastIndexOf('；'),
    slice.lastIndexOf('. '),
    slice.lastIndexOf(', ')
  );
  const cut = punctIdx >= Math.floor(maxLen * 0.55) ? slice.slice(0, punctIdx + 1) : slice;
  return `${cut.replace(/[，,；;：:]+$/, '').trim()}…`;
}

function extractJsonObject(text) {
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

function safeCallback(fn, ...args) {
  if (typeof fn === 'function') {
    try {
      fn(...args);
    } catch (_) {
      // Ignore UI callback errors
    }
  }
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// 1. splitNovelIntoSegments
// ============================================================================

const CHAPTER_HEADING_REGEX =
  /^(?:第[零一二三四五六七八九十百千万两0-9]{1,8}[章节回卷集部幕折篇](?:[\s：:·\-—].*)?|(?:序章|楔子|引子|前言|尾声|终章|番外|后记)(?:[\s：:·\-—].*)?|【第?[零一二三四五六七八九十百千万0-9]{1,6}[章节回卷幕篇][^】]{0,30}】|(?:Chapter|CHAPTER|Part|PART|Book|BOOK|Act|ACT|Prologue|PROLOGUE|Epilogue|EPILOGUE)\b[^\n]{0,80}|#{1,4}\s+[^\n]{1,60}|={3,}\s*[^\n]{1,60}\s*={3,})$/;

function isChapterHeading(line) {
  const t = String(line || '').trim();
  if (!t || t.length > 90) return false;
  return CHAPTER_HEADING_REGEX.test(t);
}

function splitLongParagraph(para, maxChars) {
  const parts = [];
  let remaining = para.trim();

  while (remaining.length > maxChars) {
    const windowStr = remaining.slice(0, maxChars);
    let cutIdx = -1;

    // Prefer sentence-ending punctuation outside quotes if possible
    const sentenceEnders = ['。', '！', '？', '.”', '!”', '?”', '。」', '！」', '？」', '. ', '! ', '? ', '；', '; '];
    for (const marker of sentenceEnders) {
      const idx = windowStr.lastIndexOf(marker);
      if (idx >= Math.floor(maxChars * 0.45) && idx + marker.length > cutIdx) {
        cutIdx = idx + marker.length;
      }
    }

    // Fallback to comma or whitespace
    if (cutIdx === -1) {
      const softIdx = Math.max(
        windowStr.lastIndexOf('，'),
        windowStr.lastIndexOf(', '),
        windowStr.lastIndexOf(' ')
      );
      cutIdx = softIdx >= Math.floor(maxChars * 0.5) ? softIdx + 1 : maxChars;
    }

    const head = remaining.slice(0, cutIdx).trim();
    if (head) parts.push(head);
    remaining = remaining.slice(cutIdx).trim();
  }

  if (remaining) parts.push(remaining);
  return parts;
}

/**
 * Splits long Chinese/English novel text cleanly at paragraph/chapter boundaries.
 * If the novel exceeds `maxChunks`, evenly samples beginning, middle, and ending segments
 * to preserve complete character arcs.
 *
 * @param {string} rawText
 * @param {number} [maxChunkChars=2200]
 * @param {number} [maxChunks=16]
 * @returns {Array<{ index: number, chapterHint: string, text: string, charCount: number }>}
 */
export function splitNovelIntoSegments(rawText, maxChunkChars = 2200, maxChunks = 16) {
  const normalized = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  if (!normalized) return [];

  const chunkLimit = Math.max(200, Math.round(Number(maxChunkChars) || 2200));
  const maxCount = Math.max(1, Math.round(Number(maxChunks) || 16));

  const rawLines = normalized.split('\n');
  const blocks = [];
  let currentParaLines = [];

  const flushPara = () => {
    if (currentParaLines.length === 0) return;
    const joined = currentParaLines.join('\n').trim();
    if (joined) blocks.push({ isHeading: false, text: joined });
    currentParaLines = [];
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushPara();
      continue;
    }
    if (isChapterHeading(trimmed)) {
      flushPara();
      blocks.push({ isHeading: true, text: trimmed });
    } else {
      currentParaLines.push(trimmed);
      // Treat each standalone non-empty line in Chinese web novels as a paragraph
      // so dialogue lines stay cleanly separated.
      flushPara();
    }
  }
  flushPara();

  const rawSegments = [];
  let currentChapterHint = '开篇';
  let buffer = [];
  let bufferLen = 0;
  let bufferChapterHint = currentChapterHint;

  const commitBuffer = () => {
    if (buffer.length === 0) return;
    const text = buffer.join('\n').trim();
    if (text) {
      rawSegments.push({
        chapterHint: bufferChapterHint || `片段 ${rawSegments.length + 1}`,
        text,
        charCount: text.length
      });
    }
    buffer = [];
    bufferLen = 0;
    bufferChapterHint = currentChapterHint;
  };

  for (const block of blocks) {
    if (block.isHeading) {
      // Flush previous buffer at chapter boundary if it already has substantial text
      if (bufferLen >= Math.floor(chunkLimit * 0.35)) {
        commitBuffer();
      }
      currentChapterHint = block.text.replace(/^#+\s*/, '').replace(/^={3,}|={3,}$/g, '').trim();
      if (buffer.length === 0) {
        bufferChapterHint = currentChapterHint;
      }
      if (bufferLen + block.text.length + 1 > chunkLimit && buffer.length > 0) {
        commitBuffer();
        bufferChapterHint = currentChapterHint;
      }
      buffer.push(block.text);
      bufferLen += block.text.length + 1;
      continue;
    }

    const pieces = block.text.length > chunkLimit
      ? splitLongParagraph(block.text, chunkLimit)
      : [block.text];

    for (const piece of pieces) {
      if (buffer.length > 0 && bufferLen + piece.length + 1 > chunkLimit) {
        commitBuffer();
      }
      if (buffer.length === 0) {
        bufferChapterHint = currentChapterHint;
      }
      buffer.push(piece);
      bufferLen += piece.length + 1;
    }
  }
  commitBuffer();

  if (rawSegments.length === 0) return [];

  let selected = rawSegments;
  if (rawSegments.length > maxCount) {
    if (maxCount === 1) {
      selected = [rawSegments[0]];
    } else {
      const pickedIndices = new Set();
      pickedIndices.add(0);
      pickedIndices.add(rawSegments.length - 1);
      for (let i = 1; i < maxCount - 1; i++) {
        const idx = Math.round((i * (rawSegments.length - 1)) / (maxCount - 1));
        pickedIndices.add(Math.min(rawSegments.length - 1, Math.max(0, idx)));
      }
      // If rounding caused fewer than maxCount unique indices, fill gaps evenly
      if (pickedIndices.size < maxCount) {
        for (let i = 1; i < rawSegments.length - 1 && pickedIndices.size < maxCount; i++) {
          pickedIndices.add(i);
        }
      }
      const sortedIdx = Array.from(pickedIndices).sort((a, b) => a - b);
      selected = sortedIdx.map((origIdx) => {
        const seg = rawSegments[origIdx];
        const stageTag =
          origIdx === 0
            ? '前段'
            : origIdx === rawSegments.length - 1
              ? '终段'
              : `第${origIdx + 1}/${rawSegments.length}段`;
        const hint =
          seg.chapterHint && seg.chapterHint !== '开篇'
            ? seg.chapterHint
            : stageTag;
        return {
          ...seg,
          chapterHint: hint
        };
      });
    }
  }

  return selected.map((seg, idx) => ({
    index: idx,
    chapterHint: seg.chapterHint || `片段 ${idx + 1}`,
    text: seg.text,
    charCount: seg.text.length
  }));
}

// ============================================================================
// 2. Bilingual Heuristic NLP Extractor (Offline / Fallback Map Engine)
// ============================================================================

const CN_SINGLE_SURNAMES = new Set(
  (
    '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤' +
    '常康乔赖文施洪翟齐牛温纪曲庄柴易殷苗安倪柳邢樊葛季傅蓝齐鲁俞辛凌穆裴祁霍冷宁华阮童柯涂谷舒屈项祝董梁阮席卫强路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴鬱胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍卻璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公' +
    '墨楚云燕秦萧沐洛风霜雪花叶卿玄青苍凌夜寒'
  ).split('')
);

const CN_COMPOUND_SURNAMES = [
  '欧阳', '司马', '上官', '诸葛', '慕容', '东方', '南宫', '西门', '北冥',
  '独孤', '公孙', '夏侯', '皇甫', '尉迟', '长孙', '宇文', '轩辕', '令狐',
  '端木', '百里', '闻人', '赫连', '澹台', '司徒', '司空', '太叔', '申屠'
];

const CN_TRANSLIT_STARTS = new Set(
  '艾亚阿安奥巴贝本比波布查达戴丹德迪蒂多厄法菲费芬弗福盖格哈海汉赫亨霍吉加杰捷卡凯坎科克肯库拉莱兰劳雷里理莉丽利林琳卢鲁露路罗洛马玛麦梅蒙米莫墨姆纳奈妮尼诺欧帕佩皮普齐乔切萨塞桑莎森沙珊史斯索塔泰特提托瓦维韦温文沃乌西希夏肖辛休雅伊依优尤约詹珍佐'.split('')
);

const CN_TITLE_SUFFIXES = [
  '古董商', '老板娘', '调查员', '大祭司', '副队长', '大小姐', '二小姐', '大少爷', '二少爷',
  '长老', '师兄', '师姐', '师弟', '师妹', '师尊', '师父', '掌门', '真人', '道长', '仙子',
  '老祖', '少主', '公子', '小姐', '夫人', '大人', '将军', '殿下', '陛下', '王爷', '郡主',
  '博士', '医生', '大夫', '教授', '警官', '探长', '队长', '老板', '掌柜', '管家', '先生',
  '女士', '捕头', '镖师', '执事', '祭司', '牧师', '神父', '骑士', '学士', '船长', '站长',
  '院长', '校长', '主任', '经理', '秘书', '铁匠', '散人', '道士', '和尚', '少侠', '姑娘',
  '侍卫', '护卫', '大师', '伯爵', '男爵', '公爵', '侯爵', '法官', '律师', '记者', '神探'
];

const CN_TITLE_REGEX_PART = CN_TITLE_SUFFIXES.map(escapeRegExp).join('|');

const CN_PARTICLE_CHARS = new Set(
  '的了着过把被给在从向往对和与跟及或而但却就才都也还又再很太最更越挺真不没别莫休将欲已正曾仍亦乃之乎者吗呢吧啊呀哇哦嗯哼唉哎哪啥谁怎这那每各某其此彼'.split('')
);

const CN_STOPWORDS = new Set([
  '自己', '众人', '大家', '所有人', '人们', '别人', '他人', '旁人', '外人', '有人', '无人', '某人',
  '男人', '女人', '男子', '女子', '少年', '少女', '青年', '中年', '老人', '老者', '孩子', '小孩',
  '女孩', '男孩', '家伙', '声音', '身影', '人影', '目光', '眼神', '脸色', '神色', '神情', '表情',
  '眉头', '嘴角', '双唇', '双手', '右手', '左手', '手指', '手掌', '身体', '身形', '背影', '胸口',
  '心中', '心里', '心底', '脑海', '耳边', '眼前', '身后', '面前', '身旁', '身边', '脚下', '头顶',
  '门外', '门内', '屋内', '室内', '房间', '大厅', '窗外', '窗前', '走廊', '楼梯', '街道', '广场',
  '夜色', '天色', '月光', '灯光', '火光', '空气', '风声', '雨声', '脚步', '动静', '气息', '味道',
  '东西', '事情', '问题', '真相', '线索', '秘密', '记忆', '时间', '瞬间', '片刻', '半晌', '良久',
  '突然', '忽然', '此时', '这时', '刚才', '刚刚', '随后', '然后', '接着', '之后', '之前', '以后',
  '但是', '可是', '然而', '不过', '虽然', '因为', '所以', '如果', '只要', '只有', '还是', '或者',
  '而且', '甚至', '已经', '曾经', '正在', '一直', '总是', '从来', '竟然', '居然', '果然', '似乎',
  '仿佛', '好像', '应该', '必须', '可能', '或许', '一定', '确实', '实在', '其实', '原来', '终究',
  '毕竟', '怎么', '什么', '为什么', '哪里', '那里', '这里', '那个', '这个', '那些', '这些', '一切',
  '所有', '没有', '不是', '不能', '不会', '不要', '不敢', '不知', '知道', '明白', '觉得', '以为',
  '认为', '看见', '看到', '听见', '听到', '发现', '想到', '想起', '记得', '忘记', '开始', '结束',
  '继续', '准备', '决定', '试图', '想要', '希望', '需要', '只能', '只好', '连忙', '急忙', '立刻',
  '马上', '迅速', '慢慢', '缓缓', '轻轻', '猛地', '猛然', '顿时', '不由', '不禁', '终于', '再次',
  '小心', '小时', '小声', '小姐', '老人', '老实', '老天', '老早', '大喊', '大笑', '大门', '大厅',
  '大声', '大惊', '大概', '大人', '大家', '大道', '大雾', '大雨', '大风', '大地', '天空', '世界',
  '规则', '系统', '剧情', '故事', '章节', '人物', '角色', '主角', '配角', '敌人', '对手', '同伴',
  '主要人物', '核心人物', '登场人物', '出场人物', '人物介绍', '角色介绍', '人物列表', '角色列表',
  '故事背景', '剧情简介', '内容简介', '世界设定', '背景介绍', '前情提要', '作者有话',
  '队友', '朋友', '黑影', '怪物', '诡异', '低语', '钟声', '雨夜', '黑夜', '白雾', '浓雾', '血迹',
  '纸条', '日记', '档案', '钥匙', '怀表', '手电', '长剑', '匕首', '左轮', '手枪', '芯片', '数据',
  '话音', '语气', '口吻', '沉默', '犹豫', '冷笑', '轻笑', '苦笑', '微笑', '大笑', '低声', '冷声',
  '沉声', '轻声', '厉声', '颤声', '抬头', '低头', '转身', '回头', '伸手', '抬手', '摆手', '挥手',
  '皱眉', '挑眉', '眯眼', '瞪眼', '点头', '摇头', '咬牙', '叹气', '叹息', '开口', '说道', '问道',
  '答道', '笑道', '喊道', '喝道', '怒道', '叹道', '白光', '黑雾', '红光', '青光', '金光', '银光',
  '林间', '山谷', '山门', '客栈', '酒馆', '书房', '密室', '祭坛', '钟楼', '庄园', '列车', '医院',
  '青云', '黑市', '宗门', '江湖', '朝堂', '公司', '组织', '协会', '公会', '学院', '神殿', '城堡',
  '高塔', '迷雾', '深渊', '禁区', '副本', '秘境', '遗址', '遗迹', '古墓', '荒野', '边境', '城市',
  '当下', '眼前', '如今', '昔日', '当年', '昨日', '今日', '明日', '今夜', '昨夜', '前夜', '清晨',
  '傍晚', '午夜', '凌晨', '深夜', '黄昏', '正午', '半夜', '刹那', '须臾', '转眼', '一旁', '一侧',
  '对面', '背后', '前方', '四周', '周围', '远处', '近处', '暗处', '明处', '窗边', '桌边', '床边',
  '门边', '墙角', '角落', '中央', '尽头', '入口', '出口', '表面', '深处', '内部', '外部', '上方',
  '下方', '左方', '右方', '左右', '上下', '前后', '内外', '东西', '南北', '生死', '存亡', '是非',
  '好坏', '真假', '善恶', '黑白', '明暗', '冷暖', '轻重', '缓急', '高低', '大小', '多少', '长短',
  '早晚', '快慢', '远近', '深浅', '厚薄', '宽窄', '新旧', '强弱', '胜负', '输赢', '成败', '得失',
  '来去', '进退', '攻守', '动静', '言行', '举止', '态度', '立场', '身份', '背景', '来历', '目的',
  '动机', '计划', '阴谋', '陷阱', '危机', '危险', '风险', '代价', '后果', '结果', '结局', '命运',
  '选择', '抉择', '决定', '办法', '方法', '手段', '能力', '实力', '力量', '灵力', '魔力', '内力',
  '法力', '精神', '意志', '理智', '情绪', '心情', '感觉', '直觉', '本能', '习惯', '性格', '脾气',
  '古怪', '异常', '奇怪', '诡异', '熟悉', '陌生', '平静', '安静', '寂静', '寂寥', '紧张', '压抑',
  '凝重', '森冷', '阴冷', '冰冷', '温暖', '炽热', '剧烈', '微弱', '清晰', '模糊', '真实', '虚假',
  '彻底', '完全', '几乎', '大概', '或许', '仿佛', '居然', '竟然', '显然', '明显', '果然', '偏偏',
  '分明', '明明', '终究', '到底', '究竟', '反正', '无论', '不管', '即使', '哪怕', '纵然', '除非',
  '既然', '因而', '因此', '于是', '进而', '反而', '倒是', '却也', '只是', '唯有', '独独', '恰恰'
]);

const EN_STOPWORDS = new Set([
  'The', 'This', 'That', 'These', 'Those', 'There', 'Here', 'Then', 'When', 'Where', 'What',
  'Who', 'Whom', 'Whose', 'Which', 'Why', 'How', 'But', 'And', 'For', 'Nor', 'Yet', 'With',
  'Without', 'From', 'Into', 'Onto', 'Upon', 'Over', 'Under', 'After', 'Before', 'During',
  'While', 'Although', 'Though', 'Because', 'Since', 'Unless', 'Until', 'However', 'Moreover',
  'Furthermore', 'Meanwhile', 'Suddenly', 'Finally', 'Eventually', 'Immediately', 'Slowly',
  'Quietly', 'Quickly', 'Softly', 'Gently', 'Coldly', 'Sharply', 'Darkly', 'Deeply', 'Still',
  'Just', 'Only', 'Even', 'Also', 'Again', 'Never', 'Always', 'Maybe', 'Perhaps', 'Actually',
  'Indeed', 'Instead', 'Otherwise', 'Therefore', 'Thus', 'Hence', 'Chapter', 'Part', 'Book',
  'Scene', 'Act', 'Prologue', 'Epilogue', 'Section', 'Volume', 'They', 'Their', 'Them', 'She',
  'Her', 'Hers', 'His', 'Him', 'You', 'Your', 'Yours', 'We', 'Our', 'Ours', 'Its', 'One', 'Two',
  'Three', 'Four', 'Five', 'First', 'Second', 'Third', 'Last', 'Next', 'Some', 'Many', 'Much',
  'Most', 'All', 'Every', 'Each', 'None', 'Nothing', 'Something', 'Someone', 'Somebody',
  'Everyone', 'Everybody', 'Anyone', 'Anybody', 'Nobody', 'Yes', 'No', 'Not', 'Now', 'Soon',
  'Later', 'Today', 'Tonight', 'Yesterday', 'Tomorrow', 'Morning', 'Evening', 'Night', 'Day',
  'Time', 'Moment', 'Second', 'Minute', 'Hour', 'Year', 'God', 'Lord', 'Heaven', 'Hell', 'Well',
  'Look', 'Wait', 'Stop', 'Come', 'Listen', 'Please', 'Sorry', 'Thanks', 'Thank', 'Hello',
  'Goodbye', 'Hey', 'Oh', 'Ah', 'Ugh', 'Hmm', 'Silence', 'Darkness', 'Shadow', 'Shadows',
  'Light', 'Rain', 'Wind', 'Fog', 'Mist', 'Blood', 'Door', 'Room', 'Hall', 'House', 'Tower',
  'City', 'Street', 'Forest', 'Mountain', 'River', 'Castle', 'Man', 'Woman', 'Boy', 'Girl',
  'Voice', 'Eyes', 'Face', 'Hand', 'Hands', 'Heart', 'Mind', 'World', 'Truth', 'Secret'
]);

const CN_SPEECH_VERBS = [
  '冷声道', '沉声道', '轻声道', '低声道', '厉声道', '嘶声道', '颤声道', '淡声道', '缓声道',
  '冷笑道', '轻笑道', '苦笑道', '微笑道', '大笑道', '嗤笑道', '反问道', '追问道', '质问道',
  '开口道', '接着道', '补充道', '提醒道', '警告道', '解释道', '打断道', '喃喃道', '自语道',
  '说道', '问道', '答道', '笑道', '喊道', '叫道', '喝道', '怒道', '叹道', '哭道', '骂道',
  '低声', '冷声', '沉声', '轻声', '厉声', '颤声', '冷笑', '轻笑', '苦笑', '微笑', '大笑',
  '嗤笑', '质问', '反问', '追问', '提醒', '警告', '打断', '插嘴', '补充', '安抚', '解释',
  '承认', '否认', '嘀咕', '呢喃', '自语', '咆哮', '嘶吼', '哽咽', '开口', '叹息', '叹气',
  '说', '道', '问', '答', '笑', '喊', '叫', '喝'
];

const CN_ACTION_VERBS = [
  '皱了皱眉', '皱眉', '挑了挑眉', '挑眉', '眯起眼', '眯眼', '瞪眼', '睁眼', '闭眼',
  '抬头', '低头', '侧头', '扭头', '转身', '回头', '迈步', '快步', '缓步', '停下', '站起',
  '起身', '坐下', '蹲下', '跪下', '伸手', '抬手', '摆手', '挥手', '握手', '握紧', '松开',
  '拔出', '抽出', '拔剑', '出刀', '举起', '放下', '递过', '递给', '接过', '扔出', '丢下',
  '推开', '拉住', '拽住', '关上', '锁上', '敲了敲', '摸了摸', '擦了擦', '拍了拍', '指着',
  '盯着', '看着', '望向', '瞥了', '扫视', '打量', '凝视', '端详', '拦住', '挡在', '护住',
  '扶起', '扶住', '咬牙', '摇头', '点头', '沉默', '犹豫', '顿了顿', '愣住', '一愣', '变色',
  '脸色一变', '眼神一冷', '瞳孔骤缩', '深吸一口气', '叹了口气', '哼了一声', '翻开', '合上',
  '记下', '写下', '掏出', '亮出', '扣动', '扣下', '闪身', '跃起', '退后', '上前', '逼近',
  '靠近', '离开', '离去', '潜入', '冲进', '冲出', '检查', '翻找', '搜查', '调查', '观察',
  '倾听', '隐瞒', '撒谎', '试探', '催促', '阻止', '威胁', '下令', '决定', '答应', '拒绝'
];

const CN_VERB_REGEX_PART = [...CN_SPEECH_VERBS, ...CN_ACTION_VERBS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|');

const EN_ACTION_SPEECH_VERBS =
  'said|asked|replied|answered|whispered|shouted|yelled|screamed|muttered|murmured|snapped|growled|hissed|laughed|chucked|chuckled|smiled|smirked|grinned|frowned|sighed|nodded|shook|stared|glanced|gazed|looked|turned|stepped|walked|ran|stopped|stood|sat|reached|grabbed|seized|drew|pulled|pushed|handed|passed|tossed|opened|closed|locked|pointed|blocked|shielded|hesitated|paused|interrupted|added|continued|warned|insisted|admitted|denied|lied|exclaimed|demanded|pleaded';

const EMOTION_LEXICON = [
  { tag: '警惕/多疑', pattern: /警惕|戒备|怀疑|试探|冷眼|眯眼|防备|狐疑|审视|提防|猜忌|多疑|suspicious|wary|guarded|skeptical/i },
  { tag: '冷静/克制', pattern: /冷静|淡然|平静|面无表情|不动声色|镇定|沉着|波澜不惊|克制|从容|calm|composed|stoic|steady|measured/i },
  { tag: '冷漠/疏离', pattern: /冷声|冷笑|冰冷|漠然|淡漠|冷淡|疏离|不屑|寒意|眼神一冷|冷峻|cold|icy|aloof|detached|frosty/i },
  { tag: '愤怒/压抑怒火', pattern: /怒道|愤怒|厉声|咆哮|嘶吼|咬牙|杀意|阴沉|暴怒|发火|恼怒|怒视|寒声|furious|angry|snapped|growled|rage|glared/i },
  { tag: '焦虑/紧张', pattern: /紧张|焦虑|慌张|急促|额头冒汗|坐立不安|惶恐|不安|焦急|心急|nervous|anxious|tense|uneasy|frantic/i },
  { tag: '恐惧/惊骇', pattern: /恐惧|害怕|颤抖|颤声|瞳孔骤缩|惨白|惊恐|惊骇|毛骨悚然|骇然|惊慌|terrified|afraid|fear|trembled|shuddered|pale/i },
  { tag: '悲伤/压抑', pattern: /悲伤|哽咽|落泪|眼眶泛红|黯然|苦笑|叹息|哀伤|失落|痛苦|悲痛|苍凉|sad|grief|sorrow|sighed|mournful|tears/i },
  { tag: '关切/守护', pattern: /关切|担忧|护住|挡在|扶起|温柔|轻拍|放心|别怕|照拂|护着|心疼|concerned|protective|gentle|reassuring|shielded/i },
  { tag: '嘲讽/玩味', pattern: /嘲讽|嗤笑|讥讽|玩味|戏谑|似笑非笑|嘴角一勾|调侃|讽刺|轻蔑|mocking|smirked|amused|sarcastic|scoffed/i },
  { tag: '决绝/果断', pattern: /决绝|坚定|毅然|果断|毫不犹豫|沉声|誓言|斩钉截铁|凛然|不容置疑|determined|resolute|decisive|firmly/i },
  { tag: '疲惫/沧桑', pattern: /疲惫|倦意|沙哑|沧桑|揉了揉眉心|叹了口气|精疲力竭|苍白|weary|exhausted|tired|hoarse|drained/i },
  { tag: '好奇/探究', pattern: /好奇|打量|翻看|追问|端详|思索|若有所思|探究|饶有兴致|curious|intrigued|studied|examined/i },
  { tag: '隐忍/克己', pattern: /隐忍|沉默不语|咽下|压下|按捺|欲言又止|忍住|克制|restrained|held back|suppressed|hesitated/i }
];

const ROLE_KEYWORDS = [
  { regex: /长老|宗主|掌门|师尊|真人|老祖/, role: '宗门高层/修道前辈' },
  { regex: /师兄|师姐|师弟|师妹|剑修|道长|道士|散人/, role: '同门修士/江湖行者' },
  { regex: /医生|大夫|医师|法医|院长|Dr\.|Doctor/, role: '医者/专业检验者' },
  { regex: /管家|执事|侍从|仆人|Butler/, role: '老宅管家/内部知情人' },
  { regex: /警官|探长|捕头|侦探|神探|调查员|Inspector|Detective/, role: '调查官/案情追查者' },
  { regex: /教授|博士|学士|学者|馆长|Professor/, role: '学者/典籍考据者' },
  { regex: /队长|将军|骑士|护卫|侍卫|镖师|Captain|Commander/, role: '武备指挥/护卫者' },
  { regex: /掌柜|老板|老板娘|古董商|中间人|商人/, role: '消息灵通的市井掌柜' },
  { regex: /黑客|佣兵|义体|杀手|刺客/, role: '暗影行动者/雇佣专家' },
  { regex: /祭司|牧师|神父|巫师|法师|术士/, role: '秘仪知情者/神秘学人物' },
  { regex: /小姐|公子|少主|殿下|王爷|夫人|伯爵|男爵|Lady|Lord/, role: '名门权贵/核心当事者' },
  { regex: /记者|作家|律师|法官|秘书/, role: '世俗专业见证人' }
];

const APPEARANCE_REGEX =
  /身穿|身着|穿着|一袭|披着|大衣|长袍|风衣|西装|斗篷|长衫|旗袍|礼服|铠甲|制服|眼镜|金丝|伤疤|刀疤|白发|银发|黑发|长发|短发|马尾|眉目|眸子|瞳孔|眼神|消瘦|修长|高大|魁梧|苍白|清瘦|冷峻|清冷|温润|沧桑|怀表|佩剑|折扇|拐杖|烟斗|戒指|面具|兜帽|wearing|coat|cloak|scar|glasses|hair|eyes|tall|pale|gaunt/i;

const FACT_INDICATOR_REGEX =
  /知道|知晓|清楚|发现|曾|曾经|其实|原本|身份|秘密|记得|调查|负责|来自|掌管|藏着|了解|经历|出身|线索|真相|失踪|目击|亲眼|钥匙|密码|禁区|旧案|遗书|实验|契约|背叛|仇人|家族|门派|组织|knew|known|discovered|secret|former|worked|responsible|witnessed|truth|clue|hidden/i;

function isValidChineseCandidate(name, allowRelaxed = false) {
  const s = cleanStr(name, '');
  if (!s) return false;
  if (CN_STOPWORDS.has(s)) return false;

  // Allow Chinese transliterated names with middle dot: 克莱恩·莫雷蒂
  if (/^[\u4e00-\u9fa5]{1,5}·[\u4e00-\u9fa5]{1,6}$/.test(s)) {
    return true;
  }

  // Allow 老K / 阿A style mixed names
  if (/^(?:老|小|阿)[A-Za-z0-9]{1,3}$/.test(s)) {
    return true;
  }

  if (!/^[\u4e00-\u9fa5]{2,5}$/.test(s)) return false;

  // Reject if any character is a core grammatical particle (except rare surname/title cases)
  for (let i = 0; i < s.length; i++) {
    if (CN_PARTICLE_CHARS.has(s[i])) {
      // Allow surname at index 0 like 莫/向/常/文/安/方/白 if followed by valid chars
      if (!(i === 0 && CN_SINGLE_SURNAMES.has(s[0]))) {
        return false;
      }
    }
  }

  // Reject verb-like endings
  if (/[着了过吗呢吧啊呀的得地说道问答笑喊叫看听走跑来去上下前后左右内外里边中]$/.test(s)) {
    // Allow if it ends with a recognized title suffix (e.g., 师兄/长老/先生/掌柜/管家)
    const hasTitle = CN_TITLE_SUFFIXES.some((t) => s.endsWith(t) && s.length > t.length);
    if (!hasTitle) return false;
  }

  // Title-suffixed names: 叶长老 / 沈管家 / 周古董商 / 伊芙琳学士
  for (const title of CN_TITLE_SUFFIXES) {
    if (s.endsWith(title) && s.length > title.length) {
      const prefix = s.slice(0, s.length - title.length);
      if (prefix.length === 1 && (CN_SINGLE_SURNAMES.has(prefix) || CN_TRANSLIT_STARTS.has(prefix))) {
        return true;
      }
      if (prefix.length >= 2 && prefix.length <= 3 && !CN_STOPWORDS.has(prefix)) {
        return true;
      }
    }
  }

  // Prefix nicknames: 老陈 / 阿九 / 小兰
  if (s.length === 2 && /^[老小阿]/.test(s)) {
    const second = s[1];
    if (
      CN_SINGLE_SURNAMES.has(second) ||
      /[一二三四五六七八九十兰梅竹菊青红黑白灰月星辰风雪云烟]/.test(second)
    ) {
      return !CN_STOPWORDS.has(s);
    }
  }

  // Compound surnames (3-4 chars): 欧阳锋 / 诸葛亮 / 上官婉儿
  for (const cs of CN_COMPOUND_SURNAMES) {
    if (s.startsWith(cs) && s.length >= cs.length + 1 && s.length <= cs.length + 2) {
      return true;
    }
  }

  // Standard 2-3 char Chinese personal names starting with known surname
  if ((s.length === 2 || s.length === 3) && CN_SINGLE_SURNAMES.has(s[0])) {
    return true;
  }

  // Transliterated fantasy/western names in Chinese (3-4 chars): 伊芙琳 / 巴洛克 / 克莱恩 / 奥黛丽
  if (s.length >= 3 && s.length <= 4 && CN_TRANSLIT_STARTS.has(s[0])) {
    const translitCharCount = s.split('').filter((ch) => CN_TRANSLIT_STARTS.has(ch)).length;
    if (translitCharCount >= 2) return true;
  }

  // If explicitly declared via `人物：xxx` or `【xxx】`
  if (allowRelaxed && s.length >= 2 && s.length <= 4) {
    return true;
  }

  return false;
}

function isValidEnglishCandidate(name, allowRelaxed = false) {
  const s = cleanStr(name, '');
  if (!s || s.length < 2 || s.length > 32) return false;
  if (!/^(?:(?:Dr|Mr|Mrs|Ms|Sir|Lady|Lord|Captain|Inspector|Detective|Professor)\.?\s+)?[A-Z][a-z]{1,16}(?:\s+[A-Z][a-z]{1,16})?$/.test(s)) {
    return false;
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1 && EN_STOPWORDS.has(parts[0])) return false;
  if (parts.every((p) => EN_STOPWORDS.has(p.replace(/\.$/, '')))) return false;
  if (!allowRelaxed && parts.length === 1 && parts[0].length < 3) return false;
  return true;
}

function isValidCandidateName(name, allowRelaxed = false) {
  const s = cleanStr(name, '');
  if (!s) return false;
  if (/[\u4e00-\u9fa5]/.test(s)) {
    return isValidChineseCandidate(s, allowRelaxed);
  }
  return isValidEnglishCandidate(s, allowRelaxed);
}

/**
 * Splits a segment into sentences while keeping quoted dialogue intact inside its parent sentence.
 */
function splitIntoSentencesRespectingQuotes(text) {
  const sentences = [];
  let buf = '';
  let inQuote = null;
  const quotePairs = {
    '“': '”',
    '「': '」',
    '『': '』',
    '"': '"'
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') {
      if (buf.trim()) sentences.push(buf.trim());
      buf = '';
      inQuote = null;
      continue;
    }
    buf += ch;

    if (!inQuote && quotePairs[ch]) {
      inQuote = quotePairs[ch];
    } else if (inQuote && ch === inQuote) {
      inQuote = null;
    }

    if (!inQuote && (ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?')) {
      // Include immediate closing quote if right after punctuation
      const next = text[i + 1];
      if (next && (next === '”' || next === '」' || next === '』' || next === '"')) {
        buf += next;
        i++;
      }
      if (buf.trim()) sentences.push(buf.trim());
      buf = '';
    } else if (!inQuote && ch === '.' && (i + 1 >= text.length || /\s/.test(text[i + 1]))) {
      // Avoid splitting on "Dr." / "Mr." / "Ms." / "Mrs." / "St."
      if (!/(?:Dr|Mr|Mrs|Ms|St|Prof)\.$/.test(buf)) {
        if (buf.trim()) sentences.push(buf.trim());
        buf = '';
      }
    }
  }
  if (buf.trim()) sentences.push(buf.trim());
  return sentences;
}

/**
 * Discovers candidate character names in a segment with confidence scores.
 */
function discoverCandidateNamesInText(text) {
  const scores = new Map(); // name -> { score, explicit, aliasHints: Set }

  const bump = (rawName, weight, explicit = false) => {
    const name = cleanStr(rawName, '').replace(/^[「『【\[(（"'“]+|[」』】\])）"'”：:]+$/g, '');
    if (!isValidCandidateName(name, explicit)) return;
    if (!scores.has(name)) {
      scores.set(name, { score: 0, explicit: false, aliasHints: new Set() });
    }
    const rec = scores.get(name);
    rec.score += weight;
    if (explicit) rec.explicit = true;
  };

  // 1. Explicit declarations: 人物：沈砚、陆医生 / 角色：林深（外号老林）
  const declRegex = /(?:主要人物|核心人物|登场人物|出场人物|人物|角色|主角|配角|NPC|npc|Characters?)\s*[：:]\s*([^\n。；;]{2,120})/g;
  let m;
  while ((m = declRegex.exec(text)) !== null) {
    const listStr = m[1];
    const items = listStr.split(/[、,，/｜|]+/);
    for (const item of items) {
      const cleaned = item.trim();
      const parenMatch = cleaned.match(/^([^（(\s]{2,16})[（(]([^）)]{1,24})[）)]/);
      if (parenMatch) {
        const mainName = parenMatch[1].trim();
        const desc = parenMatch[2].trim();
        bump(mainName, 6, true);
        if (scores.has(mainName) && isValidCandidateName(desc, false)) {
          scores.get(mainName).aliasHints.add(desc);
        }
      } else {
        const bare = cleaned.split(/[\s—\-：:]+/)[0];
        bump(bare, 6, true);
      }
    }
  }

  // 2. Script-style dialogue headers: `沈砚：你先别动。` or `Elena: Stay back.`
  const lines = text.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    const cnScript = trimmed.match(/^([\u4e00-\u9fa5·A-Za-z0-9]{2,8})[：:]\s*(.{2,})$/);
    if (
      cnScript &&
      !/^(?:第|时间|地点|场景|主要人物|核心人物|登场人物|出场人物|人物|角色|主角|配角|背景|简介|剧情|世界观|设定|备注|提示|说明|注|标题|章节|前言|序章|楔子|NPC|npc)/.test(cnScript[1])
    ) {
      bump(cnScript[1], 5, true);
    }
    const bracketHeader = trimmed.match(/^【([\u4e00-\u9fa5·A-Za-z]{2,10})】/);
    if (bracketHeader && !/第.*章|线索|地点|事件|规则|背景|结局|提示/.test(bracketHeader[1])) {
      bump(bracketHeader[1], 5, true);
    }
  }

  // 3. Title-suffixed Chinese names anywhere in text: 叶长老 / 沈管家 / 周古董商 / 陆医生
  const titleRegex = new RegExp(`([\\u4e00-\\u9fa5]{1,3}(?:${CN_TITLE_REGEX_PART}))`, 'g');
  while ((m = titleRegex.exec(text)) !== null) {
    bump(m[1], 3.5, false);
  }

  // 4. Chinese names directly before speech or action verbs: `沈砚冷声道` / `苏晚皱了皱眉` / `老K递过`
  const cnBeforeVerbRegex = new RegExp(
    `([\\u4e00-\\u9fa5]{2,4}|[\\u4e00-\\u9fa5]{1,4}·[\\u4e00-\\u9fa5]{1,5}|(?:老|小|阿)[A-Za-z\\u4e00-\\u9fa5])(?:[微微缓缓轻轻突然忽然猛地立刻连忙慢慢悄然冷冷默默淡淡也又却正刚就才已仍]+)?(?:${CN_VERB_REGEX_PART})`,
    'g'
  );
  while ((m = cnBeforeVerbRegex.exec(text)) !== null) {
    const candidate = m[1];
    // Try longest valid slice from the right if a 4-char match has a leading adverb/conjunction
    if (isValidChineseCandidate(candidate, false)) {
      bump(candidate, 3.2, false);
    } else if (candidate.length >= 3) {
      const sub3 = candidate.slice(-3);
      const sub2 = candidate.slice(-2);
      if (isValidChineseCandidate(sub3, false)) {
        bump(sub3, 2.8, false);
      } else if (isValidChineseCandidate(sub2, false)) {
        bump(sub2, 2.5, false);
      }
    }
  }

  // 5. Chinese names directly before quote openers with colon/comma: `沈砚：“...”`
  const cnBeforeQuoteRegex = /([\u4e00-\u9fa5]{2,4}|(?:老|小|阿)[A-Za-z\u4e00-\u9fa5])[^。！？\n]{0,8}[：:，,]\s*[“「『"]/g;
  while ((m = cnBeforeQuoteRegex.exec(text)) !== null) {
    const cand = m[1];
    if (isValidChineseCandidate(cand, false)) {
      bump(cand, 3, false);
    } else if (cand.length >= 3 && isValidChineseCandidate(cand.slice(-2), false)) {
      bump(cand.slice(-2), 2.4, false);
    }
  }

  // 6. Chinese names directly after closing quotes: `“……”沈砚说道`
  const cnAfterQuoteRegex = /[”」』"]\s*([\u4e00-\u9fa5]{2,4}|(?:老|小|阿)[A-Za-z\u4e00-\u9fa5])(?:[微微缓缓轻轻冷冷淡淡慢慢也又却]+)?(?:说|道|问|答|笑|冷声|低声|沉声|轻声|皱眉|抬头|转身|摇头|点头|叹)/g;
  while ((m = cnAfterQuoteRegex.exec(text)) !== null) {
    bump(m[1], 3.5, false);
  }

  // 7. English names before/after English speech/action verbs
  const enBeforeVerbRegex = new RegExp(
    `\\b((?:(?:Dr|Mr|Mrs|Ms|Sir|Lady|Lord|Captain|Inspector|Detective|Professor)\\.?\\s+)?[A-Z][a-z]{1,16}(?:\\s+[A-Z][a-z]{1,16})?)\\s+(?:quietly\\s+|coldly\\s+|softly\\s+|suddenly\\s+|slowly\\s+|quickly\\s+)?(?:${EN_ACTION_SPEECH_VERBS})\\b`,
    'g'
  );
  while ((m = enBeforeVerbRegex.exec(text)) !== null) {
    bump(m[1], 3.5, false);
  }

  const enAfterQuoteRegex = new RegExp(
    `["”]\\s*(?:${EN_ACTION_SPEECH_VERBS})\\s+((?:(?:Dr|Mr|Mrs|Ms|Sir|Lady|Lord|Captain|Inspector|Detective|Professor)\\.?\\s+)?[A-Z][a-z]{1,16}(?:\\s+[A-Z][a-z]{1,16})?)\\b`,
    'g'
  );
  while ((m = enAfterQuoteRegex.exec(text)) !== null) {
    bump(m[1], 3.5, false);
  }

  // 8. Boost frequency for already-discovered names across the segment
  const initialNames = Array.from(scores.keys());
  for (const name of initialNames) {
    const countMatches = text.match(new RegExp(escapeRegExp(name), 'g'));
    const count = countMatches ? countMatches.length : 0;
    const rec = scores.get(name);
    rec.mentions = Math.max(1, count);
    if (count >= 2) {
      rec.score += Math.min(6, (count - 1) * 1.2);
    }
  }

  // Filter out weak false positives and remove substring overlaps (e.g., if `沈砚` and `着沈砚` somehow both existed)
  const accepted = Array.from(scores.entries())
    .filter(([, rec]) => rec.explicit || rec.score >= 2.8)
    .sort((a, b) => b[1].score - a[1].score);

  const finalNames = [];
  for (const [name, rec] of accepted) {
    // Skip if name is a strict prefix/suffix noise of a stronger accepted full name
    const shadowed = finalNames.some((existing) => {
      if (existing.name === name) return true;
      // e.g., if "叶长老" is accepted, ignore bare "叶长"
      if (existing.name.startsWith(name) && name.length === 2 && existing.name.length >= 3 && existing.score >= rec.score) {
        return true;
      }
      return false;
    });
    if (!shadowed) {
      finalNames.push({
        name,
        score: rec.score,
        mentions: rec.mentions || 1,
        aliasHints: Array.from(rec.aliasHints)
      });
    }
  }

  return finalNames.slice(0, 18);
}

function findLikelySpeakerBeforeQuote(beforeSpan, candidateNames) {
  const objectPreRegex = /(?:看了|看着|盯着|望向|望着|瞥了|看向|朝|向|对|跟|与|和|问|告诉|扶起|扶住|挡在|护住|拉住|拦住|找到|冲着|朝着|对着|看着|asked|told|looked at|stared at|to|at)\s*$/i;
  let bestName = null;
  let bestScore = -Infinity;

  for (const name of candidateNames) {
    let searchFrom = 0;
    while (true) {
      const idx = beforeSpan.indexOf(name, searchFrom);
      if (idx === -1) break;
      searchFrom = idx + name.length;

      const prefix = beforeSpan.slice(Math.max(0, idx - 8), idx);
      const suffix = beforeSpan.slice(idx + name.length);

      let score = idx * 0.25 + name.length * 0.5;
      // Strongly penalize grammatical objects like `看了沈砚一眼` or `对沈砚道`
      if (objectPreRegex.test(prefix)) {
        score -= 40;
      }
      // Bonus if right at start of sentence/clause (subject position)
      if (idx === 0 || /[。！？!?\n；;”」』"]\s*$/.test(prefix)) {
        score += 18;
      }
      // Bonus if directly followed by speech/action tag
      if (/^[^，,。！？\n]{0,8}(?:说|道|问|答|笑|冷声|低声|沉声|轻声|厉声|颤声|提醒|警告|开口|补充|叹|喊|喝|怒|said|asked|replied|whispered|snapped|muttered|shouted)/i.test(suffix)) {
        score += 14;
      }

      if (score > bestScore) {
        bestScore = score;
        bestName = name;
      }
    }
  }

  return bestScore > -15 ? bestName : null;
}

function findFirstMentionedName(snippet, candidateNames) {
  let bestName = null;
  let bestPos = Infinity;
  for (const name of candidateNames) {
    const idx = snippet.indexOf(name);
    if (idx !== -1 && (idx < bestPos || (idx === bestPos && name.length > (bestName?.length || 0)))) {
      bestPos = idx;
      bestName = name;
    }
  }
  return bestName;
}

function detectEmotionsInText(text) {
  const found = [];
  for (const item of EMOTION_LEXICON) {
    if (item.pattern.test(text)) {
      found.push(item.tag);
    }
  }
  return found;
}

function inferRelationNote(contextText, selfName, targetName) {
  if (/保护|挡在|护住|扶起|救|帮|递给|并肩|嘱咐|担忧|照拂|shielded|saved|helped|protected/i.test(contextText)) {
    return '危急关头予以照拂或保护';
  }
  if (/质问|怒视|拔剑|出刀|威胁|冷笑|背叛|敌意|防备|反目|拦住|逼问|warned|threatened|glared|betrayed/i.test(contextText)) {
    return '存在对峙、冲突或强烈戒备';
  }
  if (/师兄|师姐|师弟|师妹|师尊|师父|徒弟|同门/.test(contextText)) {
    return '同门师承关联，彼此颇为了解';
  }
  if (/合作|同行|联手|约定|默契|交换|递过|点头示意|allied|together|agreed/i.test(contextText)) {
    return '在行动中形成临时协作或情报交换';
  }
  if (/试探|隐瞒|怀疑|打量|追问|目光|眼神|盯着|瞥了|stared|watched|suspected/i.test(contextText)) {
    return '相互试探，彼此留有保留与观察';
  }
  if (contextText.includes(selfName) && contextText.includes(targetName)) {
    return '同场交集，围绕当前局势展开互动';
  }
  return '在同一事件片段中产生交集';
}

/**
 * Extracts character behavior records from a single segment using pure JS NLP heuristics.
 */
function heuristicExtractFromSegment(segment) {
  const text = String(segment?.text || '');
  if (!text.trim()) return [];

  const candidates = discoverCandidateNamesInText(text);
  if (candidates.length === 0) return [];

  const candidateNames = candidates.map((c) => c.name);
  const recordMap = new Map();

  for (const cand of candidates) {
    recordMap.set(cand.name, {
      name: cand.name,
      aliases: [...cand.aliasHints],
      mentions: cand.mentions,
      actions: [],
      quotes: [],
      emotions: [],
      relations: [],
      knownFacts: []
    });
  }

  // --- A. Dialogue Quote Extraction & Speaker Attribution ---
  const paragraphs = text.split('\n').filter((p) => p.trim().length > 0);
  const quoteRegex = /“([^”]{2,240})”|「([^」]{2,240})」|『([^』]{2,240})』|"([^"]{2,240})"/g;
  let lastSpeaker = null;

  for (const para of paragraphs) {
    // 1) Check script-style line: `Name：quote`
    const scriptMatch = para.trim().match(/^([\u4e00-\u9fa5·A-Za-z0-9]{2,12})[：:]\s*(.{2,220})$/);
    if (scriptMatch && recordMap.has(scriptMatch[1])) {
      const speaker = scriptMatch[1];
      const spoken = scriptMatch[2].replace(/^[“「『"]+|[”」』"]+$/g, '').trim();
      if (spoken.length >= 2) {
        recordMap.get(speaker).quotes.push(smartTruncate(spoken, 120));
        recordMap.get(speaker).emotions.push(...detectEmotionsInText(spoken));
        lastSpeaker = speaker;
      }
      continue;
    }

    // 2) Quoted spans inside narrative paragraphs
    quoteRegex.lastIndex = 0;
    let qm;
    while ((qm = quoteRegex.exec(para)) !== null) {
      const quoteText = cleanStr(qm[1] || qm[2] || qm[3] || qm[4], '');
      if (quoteText.length < 2) continue;

      const beforeSpan = para.slice(Math.max(0, qm.index - 65), qm.index);
      const afterSpan = para.slice(qm.index + qm[0].length, Math.min(para.length, qm.index + qm[0].length + 45));

      let speaker = null;

      // Priority 1: Subject speaker before quote (avoids attributing to grammatical objects like `看了沈砚一眼`)
      const beforeName = findLikelySpeakerBeforeQuote(beforeSpan, candidateNames);
      if (beforeName) {
        speaker = beforeName;
      }

      // Priority 2: Name right after quote (attribution tag like `“……”沈砚说道` or `"..." Elena asked.`)
      if (!speaker) {
        const afterName = findFirstMentionedName(afterSpan, candidateNames);
        if (afterName) {
          const afterIdx = afterSpan.indexOf(afterName);
          if (afterIdx <= 18) {
            speaker = afterName;
          }
        }
      }

      // Priority 3: Check broader prefix of same paragraph
      if (!speaker) {
        const fullBefore = para.slice(0, qm.index);
        speaker = findLikelySpeakerBeforeQuote(fullBefore, candidateNames);
      }

      // Priority 4: If quote starts paragraph and paragraph has no names, check only if a single clear speaker spoke right before?
      // Better to avoid misattribution unless only 1 candidate is in paragraph.
      if (!speaker && lastSpeaker && para.trim().startsWith(qm[0]) && !findFirstMentionedName(para, candidateNames)) {
        // Keep conservative: skip unattributed alternating quotes unless very short continuation
      }

      if (speaker && recordMap.has(speaker)) {
        const rec = recordMap.get(speaker);
        rec.quotes.push(smartTruncate(quoteText, 120));
        // Emotions from surrounding speech tag + quote content
        rec.emotions.push(...detectEmotionsInText(`${beforeSpan} ${quoteText} ${afterSpan}`));
        lastSpeaker = speaker;
      }
    }
  }

  // --- B. Sentence-Level Actions, Emotions, Facts & Relations ---
  const sentences = splitIntoSentencesRespectingQuotes(text);
  const cnVerbCheck = new RegExp(`(?:${CN_VERB_REGEX_PART})`);
  const enVerbCheck = new RegExp(`\\b(?:${EN_ACTION_SPEECH_VERBS})\\b`, 'i');

  for (let sIdx = 0; sIdx < sentences.length; sIdx++) {
    const sent = sentences[sIdx];
    const present = candidateNames.filter((name) => sent.includes(name));
    if (present.length === 0) continue;

    const sentEmotions = detectEmotionsInText(sent);
    const strippedQuotes = sent.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, '').trim();
    const hasActionCue = cnVerbCheck.test(strippedQuotes) || enVerbCheck.test(strippedQuotes) || APPEARANCE_REGEX.test(strippedQuotes);
    const hasFactCue = FACT_INDICATOR_REGEX.test(sent);

    for (const name of present) {
      const rec = recordMap.get(name);
      if (sentEmotions.length > 0) {
        rec.emotions.push(...sentEmotions);
      }
      if (hasActionCue && strippedQuotes.length >= 6) {
        rec.actions.push(smartTruncate(sent, 110));
      } else if (rec.actions.length === 0 && sent.length >= 10) {
        rec.actions.push(smartTruncate(sent, 110));
      }
      if (hasFactCue && sent.length >= 10) {
        rec.knownFacts.push(smartTruncate(sent, 96));
      }
    }

    // Relations between co-occurring characters in the same sentence
    if (present.length >= 2) {
      for (let i = 0; i < present.length; i++) {
        for (let j = 0; j < present.length; j++) {
          if (i === j) continue;
          const selfName = present[i];
          const targetName = present[j];
          recordMap.get(selfName).relations.push({
            target: targetName,
            note: inferRelationNote(sent, selfName, targetName)
          });
        }
      }
    } else if (present.length === 1 && sIdx + 1 < sentences.length) {
      // Adjacent-sentence interaction
      const nextSent = sentences[sIdx + 1];
      const nextPresent = candidateNames.filter((n) => n !== present[0] && nextSent.includes(n));
      if (nextPresent.length === 1) {
        const selfName = present[0];
        const targetName = nextPresent[0];
        const pairContext = `${sent} ${nextSent}`;
        recordMap.get(selfName).relations.push({
          target: targetName,
          note: inferRelationNote(pairContext, selfName, targetName)
        });
      }
    }
  }

  return Array.from(recordMap.values()).map((rec) => ({
    name: rec.name,
    aliases: dedupeStrings(rec.aliases, 6),
    mentions: rec.mentions,
    actions: dedupeStrings(rec.actions, 12),
    quotes: dedupeStrings(rec.quotes, 10),
    emotions: dedupeStrings(rec.emotions, 8),
    relations: rec.relations.slice(0, 8),
    knownFacts: dedupeStrings(rec.knownFacts, 8)
  }));
}

// ============================================================================
// 3. Cross-Segment Aggregation & Alias Merging (extractCharacterLedgersFromChunks)
// ============================================================================

function parseTitleOrPrefixForm(name) {
  const s = cleanStr(name, '');
  if (!s) return null;

  // Chinese title form: 沈管家 / 沈先生 / 叶长老 / 苏师姐
  for (const title of CN_TITLE_SUFFIXES) {
    if (s.endsWith(title) && s.length > title.length) {
      const stem = s.slice(0, s.length - title.length);
      if (stem.length === 1 && CN_SINGLE_SURNAMES.has(stem)) {
        return { kind: 'cn_surname_title', surname: stem, title };
      }
      if (stem.length === 2 && CN_COMPOUND_SURNAMES.includes(stem)) {
        return { kind: 'cn_surname_title', surname: stem, title };
      }
    }
  }

  // Chinese prefix nickname: 老沈 / 小沈 / 阿沈
  if (s.length === 2 && /^[老小阿]/.test(s) && CN_SINGLE_SURNAMES.has(s[1])) {
    return { kind: 'cn_prefix_surname', surname: s[1], prefix: s[0] };
  }

  // English title + last name: Dr. Vance / Captain Marcus
  const enTitleMatch = s.match(/^(?:Dr|Mr|Mrs|Ms|Sir|Lady|Lord|Captain|Inspector|Detective|Professor)\.?\s+([A-Z][a-z]{1,16})$/);
  if (enTitleMatch) {
    return { kind: 'en_title_token', token: enTitleMatch[1].toLowerCase() };
  }

  return null;
}

function isFullChinesePersonalName(name) {
  const s = cleanStr(name, '');
  if (!/^[\u4e00-\u9fa5]{2,4}$/.test(s)) return false;
  if (parseTitleOrPrefixForm(s)) return false;
  for (const cs of CN_COMPOUND_SURNAMES) {
    if (s.startsWith(cs) && s.length >= cs.length + 1) return true;
  }
  return (s.length === 2 || s.length === 3) && CN_SINGLE_SURNAMES.has(s[0]);
}

function getChineseSurname(name) {
  const s = cleanStr(name, '');
  for (const cs of CN_COMPOUND_SURNAMES) {
    if (s.startsWith(cs)) return cs;
  }
  if (s.length >= 2 && CN_SINGLE_SURNAMES.has(s[0])) return s[0];
  return '';
}

function normalizeExtractedCharItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = cleanStr(raw.name, '');
  if (!name || name.length > 36) return null;

  const aliases = cleanStringArray(raw.aliases, []).filter((a) => a !== name);
  const actions = cleanStringArray(raw.actions, []);
  const quotes = cleanStringArray(raw.quotes, []).map((q) => q.replace(/^[“「『"]+|[”」』"]+$/g, '').trim()).filter(Boolean);
  const emotions = cleanStringArray(raw.emotions, []);
  const knownFacts = cleanStringArray(raw.knownFacts, []);

  const rawRelations = Array.isArray(raw.relations) ? raw.relations : [];
  const relations = [];
  for (const rel of rawRelations) {
    if (typeof rel === 'string' && rel.trim()) {
      const m = rel.match(/^([^：:(\-—]+)[：:\-—]\s*(.+)$/);
      if (m) {
        relations.push({ target: m[1].trim(), note: m[2].trim() });
      }
    } else if (rel && typeof rel === 'object') {
      const target = cleanStr(rel.target || rel.name || rel.with, '');
      const note = cleanStr(rel.note || rel.attitude || rel.relation || rel.desc, '同场互动');
      if (target && target !== name) {
        relations.push({ target, note });
      }
    }
  }

  return {
    name,
    aliases,
    mentions: Math.max(1, Number(raw.mentions) || 1),
    actions,
    quotes,
    emotions,
    relations,
    knownFacts
  };
}

/**
 * Merges per-segment character extractions into unified CharacterLedgers with smart alias resolution.
 */
function aggregateAndMergeLedgers(segmentResults) {
  // Step 1: Collect raw buckets keyed by exact lowercase name
  const buckets = new Map();

  const ensureBucket = (name) => {
    const key = name.toLowerCase();
    if (!buckets.has(key)) {
      buckets.set(key, {
        name,
        aliases: new Set(),
        appearances: 0,
        segmentIndices: new Set(),
        actions: [],
        quotes: [],
        emotions: [],
        relations: [],
        knownFacts: []
      });
    }
    return buckets.get(key);
  };

  for (const { segmentIndex, characters } of segmentResults) {
    for (const char of characters) {
      const b = ensureBucket(char.name);
      b.appearances += Math.max(1, char.mentions || 1);
      b.segmentIndices.add(segmentIndex);
      for (const a of char.aliases || []) {
        if (a && a.toLowerCase() !== b.name.toLowerCase()) b.aliases.add(a);
      }
      for (const act of char.actions || []) {
        b.actions.push({ segment: segmentIndex, text: act });
      }
      for (const q of char.quotes || []) {
        b.quotes.push({ segment: segmentIndex, text: q });
      }
      for (const emo of char.emotions || []) {
        b.emotions.push(emo);
      }
      for (const rel of char.relations || []) {
        if (rel && rel.target) {
          b.relations.push({ target: rel.target, note: rel.note || '同场交集' });
        }
      }
      for (const fact of char.knownFacts || []) {
        b.knownFacts.push(fact);
      }
    }
  }

  // Step 2: Union-Find Alias Merging across buckets
  const keys = Array.from(buckets.keys());
  const parent = new Map(keys.map((k) => [k, k]));

  const find = (x) => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    let curr = x;
    while (parent.get(curr) !== root) {
      const next = parent.get(curr);
      parent.set(curr, root);
      curr = next;
    }
    return root;
  };

  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  // 2a. Merge by explicit alias declarations
  for (const kA of keys) {
    const bA = buckets.get(kA);
    for (const alias of bA.aliases) {
      const aliasKey = alias.toLowerCase();
      if (buckets.has(aliasKey)) {
        union(kA, aliasKey);
      }
    }
  }

  // 2b. Merge unambiguous Chinese surname+title / prefix forms into full names
  // Count distinct full personal names per surname so we NEVER merge two different people sharing a surname!
  const surnameToFullKeys = new Map();
  for (const k of keys) {
    const name = buckets.get(k).name;
    if (isFullChinesePersonalName(name)) {
      const sn = getChineseSurname(name);
      if (sn) {
        if (!surnameToFullKeys.has(sn)) surnameToFullKeys.set(sn, []);
        surnameToFullKeys.get(sn).push(k);
      }
    }
  }

  for (const k of keys) {
    const name = buckets.get(k).name;
    const form = parseTitleOrPrefixForm(name);
    if (!form) continue;
    if (form.kind === 'cn_surname_title' || form.kind === 'cn_prefix_surname') {
      const fullMatches = surnameToFullKeys.get(form.surname) || [];
      if (fullMatches.length === 1) {
        union(fullMatches[0], k);
      }
    }
  }

  // 2c. Merge unambiguous English partial names (`Elena` or `Dr. Vance` -> `Elena Vance`)
  const enFullKeys = keys.filter((k) => /^[A-Z][a-z]+\s+[A-Z][a-z]+$/.test(buckets.get(k).name));
  for (const k of keys) {
    const name = buckets.get(k).name;
    if (/^[A-Z][a-z]{2,16}$/.test(name)) {
      const token = name.toLowerCase();
      const matchingFull = enFullKeys.filter((fk) => {
        const parts = buckets.get(fk).name.toLowerCase().split(/\s+/);
        return parts.includes(token);
      });
      if (matchingFull.length === 1) {
        union(matchingFull[0], k);
      }
    } else {
      const form = parseTitleOrPrefixForm(name);
      if (form && form.kind === 'en_title_token') {
        const matchingFull = enFullKeys.filter((fk) => {
          const parts = buckets.get(fk).name.toLowerCase().split(/\s+/);
          return parts.includes(form.token);
        });
        if (matchingFull.length === 1) {
          union(matchingFull[0], k);
        }
      }
    }
  }

  // Step 3: Assemble merged groups and select canonical name per group
  const groups = new Map();
  for (const k of keys) {
    const root = find(k);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(buckets.get(k));
  }

  const nameToCanonical = new Map();
  const mergedLedgers = [];

  for (const members of groups.values()) {
    // Choose canonical name: prefer full personal name, then higher appearances + quotes
    const sortedMembers = [...members].sort((a, b) => {
      const aFull = isFullChinesePersonalName(a.name) || /^[A-Z][a-z]+\s+[A-Z][a-z]+$/.test(a.name) ? 1 : 0;
      const bFull = isFullChinesePersonalName(b.name) || /^[A-Z][a-z]+\s+[A-Z][a-z]+$/.test(b.name) ? 1 : 0;
      if (aFull !== bFull) return bFull - aFull;
      const aWeight = a.appearances + a.quotes.length * 2 + a.actions.length;
      const bWeight = b.appearances + b.quotes.length * 2 + b.actions.length;
      if (aWeight !== bWeight) return bWeight - aWeight;
      return b.name.length - a.name.length;
    });

    const canonicalName = sortedMembers[0].name;
    const aliasSet = new Set();
    const segmentSet = new Set();
    let appearances = 0;
    const rawActions = [];
    const rawQuotes = [];
    const rawEmotions = [];
    const rawRelations = [];
    const rawFacts = [];

    for (const m of sortedMembers) {
      nameToCanonical.set(m.name.toLowerCase(), canonicalName);
      if (m.name !== canonicalName) aliasSet.add(m.name);
      for (const al of m.aliases) {
        nameToCanonical.set(al.toLowerCase(), canonicalName);
        if (al !== canonicalName) aliasSet.add(al);
      }
      appearances += m.appearances;
      for (const si of m.segmentIndices) segmentSet.add(si);
      rawActions.push(...m.actions);
      rawQuotes.push(...m.quotes);
      rawEmotions.push(...m.emotions);
      rawRelations.push(...m.relations);
      rawFacts.push(...m.knownFacts);
    }

    // Deduplicate actions & quotes preserving earliest segment ordering
    const seenActions = new Set();
    const actions = [];
    for (const item of rawActions.sort((a, b) => a.segment - b.segment)) {
      const norm = item.text.toLowerCase();
      if (seenActions.has(norm)) continue;
      seenActions.add(norm);
      actions.push({ segment: item.segment, text: item.text });
    }

    const seenQuotes = new Set();
    const quotes = [];
    for (const item of rawQuotes.sort((a, b) => a.segment - b.segment)) {
      const norm = item.text.toLowerCase();
      if (seenQuotes.has(norm)) continue;
      seenQuotes.add(norm);
      quotes.push({ segment: item.segment, text: item.text });
    }

    // Count emotion frequencies so most prominent emotions come first
    const emotionFreq = new Map();
    for (const emo of rawEmotions) {
      const clean = cleanStr(emo, '');
      if (!clean) continue;
      emotionFreq.set(clean, (emotionFreq.get(clean) || 0) + 1);
    }
    const emotions = Array.from(emotionFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag)
      .slice(0, 10);

    const segmentIndices = Array.from(segmentSet).sort((a, b) => a - b);

    mergedLedgers.push({
      name: canonicalName,
      aliases: Array.from(aliasSet).slice(0, 8),
      appearances: Math.max(appearances, segmentIndices.length),
      segmentIndices,
      actions: actions.slice(0, 32),
      quotes: quotes.slice(0, 24),
      emotions,
      relations: rawRelations,
      knownFacts: dedupeStrings(rawFacts, 16)
    });
  }

  // Step 4: Canonicalize relation targets & deduplicate relations per target
  for (const ledger of mergedLedgers) {
    const relByTarget = new Map();
    for (const rel of ledger.relations) {
      const mappedTarget = nameToCanonical.get(rel.target.toLowerCase()) || rel.target;
      if (!mappedTarget || mappedTarget === ledger.name) continue;
      if (!relByTarget.has(mappedTarget)) {
        relByTarget.set(mappedTarget, rel.note);
      } else {
        const existing = relByTarget.get(mappedTarget);
        if (existing.includes('同场') && !rel.note.includes('同场')) {
          relByTarget.set(mappedTarget, rel.note);
        }
      }
    }
    ledger.relations = Array.from(relByTarget.entries())
      .map(([target, note]) => ({ target, note }))
      .slice(0, 10);
  }

  // Step 5: Sort descending by appearances + actions.length + quotes.length
  mergedLedgers.sort((a, b) => {
    const scoreA = a.appearances + a.actions.length + a.quotes.length;
    const scoreB = b.appearances + b.actions.length + b.quotes.length;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (b.quotes.length !== a.quotes.length) return b.quotes.length - a.quotes.length;
    return b.appearances - a.appearances;
  });

  return mergedLedgers;
}

/**
 * MAP PHASE: Processes every novel segment (via LLM JSON extraction or bilingual NLP heuristics)
 * and merges all occurrences & aliases into a sorted array of CharacterLedgers.
 *
 * @param {object} opts
 * @param {Array<{ index: number, chapterHint: string, text: string, charCount: number }>} opts.segments
 * @param {object} [opts.bindings]
 * @param {function} [opts.onChunkProgress] - (done, total, detail) => void
 * @returns {Promise<{ ledgers: Array<object>, usedMock: boolean, segmentsProcessed: number }>}
 */
export async function extractCharacterLedgersFromChunks({
  segments = [],
  bindings = null,
  onChunkProgress
} = {}) {
  const segList = Array.isArray(segments) ? segments : [];
  const total = segList.length;

  if (total === 0) {
    return { ledgers: [], usedMock: true, segmentsProcessed: 0 };
  }

  const forgeProfileId = cleanStr(bindings?.forge, '');
  let llmSuccessCount = 0;
  const segmentResults = [];

  const mapSystemPrompt = [
    '你是塔模拟（TowerSim）的资深文学分析与角色行为档案提取器（Map 阶段）。',
    '请仔细阅读当前小说片段，提取本片段中出现的所有具名角色的行为、原话台词、情绪状态、人际互动与已知事实。',
    '严格只输出一个合法 JSON 对象，禁止输出任何 Markdown 说明或额外文字。',
    'JSON 格式：',
    '{',
    '  "characters": [',
    '    {',
    '      "name": "角色最规范的姓名（如 沈砚、Elena Vance）",',
    '      "aliases": ["本段中对该角色的称呼、外号或头衔，如 沈先生、老沈"],',
    '      "actions": ["该角色在本段中的具体动作、微表情、抉择或行为（尽量贴合原文）"],',
    '      "quotes": ["该角色在本段中亲口说出的原话台词（保持原文措辞，不含引号）"],',
    '      "emotions": ["该角色流露出的情绪或心理状态标签，如 警惕/多疑、冷漠/疏离、关切/守护"],',
    '      "relations": [{"target": "互动对象姓名", "note": "互动性质或态度"}],',
    '      "knownFacts": ["本段揭示的该角色身份、秘密、能力或掌握的情报"]',
    '    }',
    '  ]',
    '}',
    '注意：',
    '1. 不要遗漏任何有台词或有实质行动的角色，也不要编造原文不存在的台词。',
    '2. quotes 必须是该角色亲口说出的原话；若某角色本段未说话，quotes 为空数组 []。'
  ].join('\n');

  for (let i = 0; i < total; i++) {
    const seg = segList[i];
    const segIndex = typeof seg.index === 'number' ? seg.index : i;
    const hint = cleanStr(seg.chapterHint, `片段 ${i + 1}`);

    safeCallback(
      onChunkProgress,
      i,
      total,
      forgeProfileId
        ? `Map 阶段：正在调用模型精读分段 ${i + 1}/${total}（${hint}，${seg.text?.length || 0} 字）...`
        : `Map 阶段（本地解析）：正在扫描分段 ${i + 1}/${total}（${hint}，${seg.text?.length || 0} 字）...`
    );

    let extractedChars = null;

    if (forgeProfileId) {
      try {
        const res = await callLLM({
          profileId: forgeProfileId,
          systemPrompt: mapSystemPrompt,
          messages: [
            {
              role: 'user',
              content: `【分段 ${i + 1}/${total} · ${hint}】\n\n${seg.text}`
            }
          ],
          jsonMode: true,
          temperature: 0.25
        });

        if (res && !res.usedMock && res.text) {
          const parsed = extractJsonObject(res.text);
          if (parsed && Array.isArray(parsed.characters)) {
            extractedChars = parsed.characters
              .map(normalizeExtractedCharItem)
              .filter(Boolean);
            llmSuccessCount++;
          }
        }
      } catch (_) {
        // Gracefully fall back to heuristic extractor for this segment
      }
    }

    if (!extractedChars) {
      extractedChars = heuristicExtractFromSegment(seg);
    }

    segmentResults.push({
      segmentIndex: segIndex,
      characters: extractedChars
    });

    safeCallback(
      onChunkProgress,
      i + 1,
      total,
      `已完成分段 ${i + 1}/${total}（${hint}）：捕获 ${extractedChars.length} 位角色记录`
    );
  }

  const ledgers = aggregateAndMergeLedgers(segmentResults);
  const usedMock = !forgeProfileId || llmSuccessCount === 0;

  return {
    ledgers,
    usedMock,
    segmentsProcessed: total
  };
}

// ============================================================================
// 4. Deep RP Persona Synthesis (synthesizeRpPersonasFromLedgers — REDUCE PHASE)
// ============================================================================

function analyzeQuoteLinguistics(quotes = []) {
  if (!quotes || quotes.length === 0) {
    return {
      avgLen: 0,
      cadenceLabel: '寡言少语、以行动代言语',
      toneNotes: ['台词稀少，多以沉默、微表情或直接行动表明态度'],
      addressingStyle: '极少寒暄，言辞克制',
      particles: [],
      questionRatio: 0,
      exclamRatio: 0,
      ellipsisRatio: 0
    };
  }

  const texts = quotes.map((q) => (typeof q === 'string' ? q : q.text || '')).filter(Boolean);
  const count = texts.length;
  const totalLen = texts.reduce((sum, t) => sum + t.length, 0);
  const avgLen = totalLen / Math.max(1, count);

  let qCount = 0;
  let exCount = 0;
  let ellCount = 0;
  let politeCount = 0;
  let roughCount = 0;
  let archaicCount = 0;
  let scoffCount = 0;
  let softCount = 0;
  let firmCount = 0;

  for (const t of texts) {
    if (/[?？]/.test(t)) qCount++;
    if (/[!！]/.test(t)) exCount++;
    if (/……|\.{3,}|——/.test(t)) ellCount++;
    if (/您|阁下|大人|前辈|请|失礼|多谢|敢问|sir|madam|please/i.test(t)) politeCount++;
    if (/小子|蠢货|废物|滚|闭嘴|放屁|混蛋|该死|damn|fool|shut up/i.test(t)) roughCount++;
    if (/吾|本座|老夫|贫道|在下|道友|施主|阁下|休得|莫非|岂敢/.test(t)) archaicCount++;
    if (/呵|哼|啧|嗤|有意思|果然如此|heh|hmph/i.test(t)) scoffCount++;
    if (/吧|呢|呀|嘛|放心|别怕|没事/.test(t)) softCount++;
    if (/必须|绝不|休想|立刻|不准|别碰|记住|must|never|don't/i.test(t)) firmCount++;
  }

  const questionRatio = qCount / count;
  const exclamRatio = exCount / count;
  const ellipsisRatio = ellCount / count;

  let cadenceLabel;
  if (avgLen <= 13) {
    cadenceLabel = '短句利落、惜字如金';
  } else if (avgLen <= 28) {
    cadenceLabel = '节奏凝练、进退有度';
  } else {
    cadenceLabel = '句式绵密、善辩且暗藏信息量';
  }

  const toneNotes = [];
  if (questionRatio >= 0.35) toneNotes.push('频繁使用反问与追问，习惯用问题试探对方底细');
  if (exclamRatio >= 0.35) toneNotes.push('语气棱角分明，情绪或指令具明显压迫感');
  if (ellipsisRatio >= 0.25) toneNotes.push('善于停顿留白，关键处常欲言又止');
  if (scoffCount > 0) toneNotes.push('夹带轻嗤或冷嘲（「呵」「哼」等），防备中带几分疏离');
  if (firmCount >= 2 || (firmCount >= 1 && avgLen <= 16)) toneNotes.push('下判断时斩钉截铁，带有不容置疑的笃定');
  if (softCount >= 2 && roughCount === 0) toneNotes.push('尾音偏柔和，擅长安抚或迂回沟通');

  let addressingStyle = '平视交谈、措辞克制';
  if (archaicCount > 0) {
    addressingStyle = '带有鲜明古风/宗门腔调与礼仪自称';
  } else if (politeCount >= 1 && roughCount === 0) {
    addressingStyle = '礼数周全，惯用敬语但与对方保持心理距离';
  } else if (roughCount >= 1) {
    addressingStyle = '直白锋利、不拘礼节，必要时不惜言语冲撞';
  }

  const particles = [];
  if (scoffCount > 0) particles.push('呵/哼');
  if (ellipsisRatio >= 0.25) particles.push('停顿留白(……)');
  if (questionRatio >= 0.35) particles.push('反问试探');
  if (archaicCount > 0) particles.push('古风自称');
  if (firmCount > 0) particles.push('指令式短句');

  return {
    avgLen,
    cadenceLabel,
    toneNotes: toneNotes.length > 0 ? toneNotes : ['语调平稳，措辞精准，很少说无意义的客套话'],
    addressingStyle,
    particles,
    questionRatio,
    exclamRatio,
    ellipsisRatio
  };
}

function analyzeActionMotifs(actions = []) {
  const joined = actions.map((a) => (typeof a === 'string' ? a : a.text || '')).join(' ');
  const motifs = {
    combat: /(?:拔剑|出刀|拔出|抽出|扣动|开枪|格挡|闪身|逼近|出手|杀意|威胁|drew|pulled|weapon|blade|gun)/i.test(joined),
    observant: /(?:打量|观察|皱眉|扫视|倾听|检查|翻看|翻找|搜查|调查|记下|写下|端详|studied|examined|watched|glanced)/i.test(joined),
    secretive: /(?:沉默|隐瞒|撒谎|转移|退后|合上|锁上|藏|低声|悄然|不动声色|hesitated|hid|locked|silent)/i.test(joined),
    protective: /(?:挡在|护住|扶起|扶住|递给|递过|提醒|警告|安抚|救|包扎|shielded|protected|warned|helped|handed)/i.test(joined),
    commanding: /(?:下令|推开|迈步|打断|喝道|拦住|决绝|果断|转身|demanded|interrupted|stepped|ordered)/i.test(joined)
  };
  return motifs;
}

function inferCharacterRole(ledger, index) {
  // Priority 1: Direct role title inside character's own name or aliases (e.g., 周管家, 陆医生, Captain Marcus)
  const nameAndAliases = [ledger.name, ...(ledger.aliases || [])].join(' ');
  for (const item of ROLE_KEYWORDS) {
    if (item.regex.test(nameAndAliases)) {
      return item.role;
    }
  }

  // Priority 2: Role keywords appearing directly adjacent to this character's name (within 10 chars)
  // so another character's role on the same line (e.g., `沈砚（调查员）、陆知微（医生）`) never bleeds over!
  const pool = [
    ...(ledger.knownFacts || []).slice(0, 6),
    ...(ledger.actions || []).slice(0, 6).map((a) => a.text)
  ];
  const localWindows = [];
  const escapedName = escapeRegExp(ledger.name);
  const nearRegex = new RegExp(`[^、,，。；;\\n]{0,4}${escapedName}[^、,，。；;\\n]{0,10}`, 'g');
  for (const line of pool) {
    let nm;
    nearRegex.lastIndex = 0;
    while ((nm = nearRegex.exec(line)) !== null) {
      localWindows.push(nm[0]);
    }
  }
  const nearText = localWindows.join(' ');
  for (const item of ROLE_KEYWORDS) {
    if (item.regex.test(nearText)) {
      return item.role;
    }
  }

  const motifs = analyzeActionMotifs(ledger.actions);
  if (index === 0) {
    if (motifs.observant) return '核心调查推动者';
    if (motifs.combat) return '核心破局行动者';
    return '故事核心人物';
  }
  if (motifs.protective) return '关键同盟/守护者';
  if (motifs.secretive) return '暗线知情者/关键证人';
  if (motifs.commanding) return '局势主导者/硬派人物';
  if (motifs.observant) return '敏锐观察者/线索枢纽';
  return '关键事件当事者';
}

function extractAppearanceSnippet(ledger, emotions, role) {
  const pool = [
    ...(ledger.actions || []).map((a) => a.text),
    ...(ledger.knownFacts || [])
  ];
  for (const line of pool) {
    if (APPEARANCE_REGEX.test(line)) {
      return smartTruncate(line, 76);
    }
  }

  const topEmo = emotions[0] || '';
  if (topEmo.includes('冷漠') || topEmo.includes('冷静')) {
    return `作为${role}，身姿笔挺克制，目光清冷沉静，衣着打理得一丝不苟却透着不易亲近的距离感。`;
  }
  if (topEmo.includes('警惕') || topEmo.includes('隐忍')) {
    return `作为${role}，眼神时刻不动声色地扫过四周细节，衣领与袖口带着奔波风尘，神情始终留着三分警觉。`;
  }
  if (topEmo.includes('疲惫') || topEmo.includes('悲伤')) {
    return `作为${role}，眉宇间沉淀着难以掩饰的倦意与旧事阴霾，指节微凉，话少却目光深沉。`;
  }
  if (topEmo.includes('愤怒') || topEmo.includes('决绝')) {
    return `作为${role}，眉峰锐利、气场凌厉，站姿随时处于蓄势应对危机的状态，举手投足极具压迫感。`;
  }
  if (topEmo.includes('嘲讽') || topEmo.includes('好奇')) {
    return `作为${role}，唇角常噙着若有若无的玩味弧度，眼神亮而锐利，仿佛总在暗中拆解旁人的心思。`;
  }
  if (topEmo.includes('关切')) {
    return `作为${role}，眉目温和而沉稳，举止干练细致，总会在旁人察觉之前先一步注意到暗藏的险情。`;
  }
  return `作为${role}，气质鲜明而沉着，细节处透出久经风浪的履历感，令人一眼便觉其并不简单。`;
}

function selectInitialLocation(ledger, locations, idx) {
  const validLocs = Array.isArray(locations)
    ? locations.map((l) => cleanStr(l, '')).filter(Boolean)
    : [];
  if (validLocs.length === 0) return '事件起点区域';

  const haystack = [
    ...(ledger.actions || []).map((a) => a.text),
    ...(ledger.knownFacts || []),
    ...(ledger.quotes || []).map((q) => q.text)
  ].join(' ');

  for (const loc of validLocs) {
    if (haystack.includes(loc)) return loc;
    // Also check 2-4 char suffix/core token of location name
    if (loc.length >= 3 && haystack.includes(loc.slice(-2))) {
      return loc;
    }
  }

  return validLocs[idx % validLocs.length];
}

function selectDistinctiveSampleQuotes(quotes = [], maxQuotes = 4) {
  const cleaned = dedupeStrings(
    quotes.map((q) => (typeof q === 'string' ? q : q.text || '')),
    24
  );
  if (cleaned.length <= maxQuotes) return cleaned;

  // Score quotes for distinctiveness: prefer moderate length (10-75 chars), punctuation personality, and spread across arc
  const scored = cleaned.map((text, idx) => {
    let score = 0;
    if (text.length >= 8 && text.length <= 75) score += 3;
    else if (text.length >= 4 && text.length <= 105) score += 1.5;
    if (/[？?！!……]/.test(text)) score += 2;
    if (/绝不|记住|别|休想|其实|真相|秘密|代价|规矩|相信|背叛/.test(text)) score += 1.5;
    return { text, idx, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored
    .slice(0, maxQuotes)
    .sort((a, b) => a.idx - b.idx)
    .map((s) => s.text);
}

/**
 * Deterministic deep Chinese RP Persona Synthesizer (Offline / Fallback Reduce Engine).
 * Builds an individualized, data-driven NPC + rpProfile + behaviorLedger from the character's
 * full aggregated ledger across all novel segments.
 */
function synthesizeOfflineRpPersona(ledger, { worldSummary = '', locations = [], index = 0 } = {}) {
  const ling = analyzeQuoteLinguistics(ledger.quotes);
  const motifs = analyzeActionMotifs(ledger.actions);
  const emotions = ledger.emotions || [];
  const role = inferCharacterRole(ledger, index);
  const sampleQuotes = selectDistinctiveSampleQuotes(ledger.quotes, 4);

  // 1. Core Traits (3-5 individualized tags)
  const coreTraits = [];
  if (emotions.includes('冷漠/疏离') && (motifs.protective || emotions.includes('关切/守护'))) {
    coreTraits.push('外冷内热');
  } else if (emotions.includes('冷漠/疏离')) {
    coreTraits.push('疏离克制');
  }
  if (emotions.includes('警惕/多疑') || ling.questionRatio >= 0.35) {
    coreTraits.push('多疑试探');
  }
  if (emotions.includes('冷静/克制') || motifs.observant) {
    coreTraits.push('冷静敏锐');
  }
  if (emotions.includes('决绝/果断') || motifs.commanding) {
    coreTraits.push('果断强硬');
  }
  if (emotions.includes('嘲讽/玩味')) {
    coreTraits.push('锋芒玩味');
  }
  if (emotions.includes('关切/守护') || motifs.protective) {
    coreTraits.push('重情护短');
  }
  if (emotions.includes('隐忍/克己') || motifs.secretive) {
    coreTraits.push('深藏不露');
  }
  if (emotions.includes('焦虑/紧张') || emotions.includes('恐惧/惊骇')) {
    coreTraits.push('敏感紧绷');
  }
  if (emotions.includes('悲伤/压抑') || emotions.includes('疲惫/沧桑')) {
    coreTraits.push('背负旧伤');
  }
  if (motifs.combat) {
    coreTraits.push('实战决断');
  }
  if (ling.avgLen > 0 && ling.avgLen <= 13) {
    coreTraits.push('言简意赅');
  }

  const fallbackTraitsByIdx = [
    ['审时度势', '原则分明', '洞察人心'],
    ['防备谨慎', '实事求是', '不露底牌'],
    ['城府深沉', '话留三分', '暗中布局'],
    ['直率锐利', '行动派', '爱憎分明'],
    ['温润克制', '心思细腻', '守口如瓶'],
    ['沧桑老练', '随机应变', '利弊分明']
  ];
  const finalCoreTraits = dedupeStrings(
    [...coreTraits, ...fallbackTraitsByIdx[index % fallbackTraitsByIdx.length]],
    4
  );

  // 2. Surface vs Inner Psychology (grounded in observed emotions & arc span)
  const segSpan = ledger.segmentIndices || [];
  const hasLongArc = segSpan.length >= 2 && (segSpan[segSpan.length - 1] - segSpan[0]) >= 2;
  let surfaceVsInner = '';

  if (emotions.includes('冷漠/疏离') && (motifs.protective || emotions.includes('关切/守护'))) {
    surfaceVsInner = `表层维持着「${emotions[0]}」的冷硬外壳与距离感，实际内心极为看重同行者安危，往往嘴上拒绝却在关键时刻出手兜底。`;
  } else if (emotions.includes('嘲讽/玩味')) {
    surfaceVsInner = `表层常以漫不经心的调侃与试探掩饰真实情绪，内在却时刻在冷静权衡局势利弊与每个人的可信度。`;
  } else if (emotions.includes('焦虑/紧张') || emotions.includes('恐惧/惊骇')) {
    surfaceVsInner = `表层虽极力维持体面或镇定，内里却因知晓部分骇人真相而处于高度紧绷状态，一旦触及敏感话题便容易露出破绽。`;
  } else if (motifs.secretive || emotions.includes('隐忍/克己')) {
    surfaceVsInner = `表层显得「${finalCoreTraits[0]}」且配合克制，内在却死守着一段不愿轻易摊开的隐情与底线，只会向通过试探的人交底。`;
  } else if (motifs.commanding || emotions.includes('决绝/果断')) {
    surfaceVsInner = `表层强势果断、习惯掌控局面，内在则背负着不容有失的责任感与对失控后果的深层忌惮。`;
  } else {
    surfaceVsInner = `表层展现为「${finalCoreTraits.slice(0, 2).join('、')}」的姿态，实则内心有着清晰而固执的价值准绳${hasLongArc ? '，且随着局势推进态度会明显分化' : ''}。`;
  }

  // 3. Speech Pattern & Speech Style
  const speechPatternParts = [
    `节奏：${ling.cadenceLabel}`,
    `称呼与姿态：${ling.addressingStyle}`,
    `表达习惯：${ling.toneNotes.slice(0, 2).join('；')}`
  ];
  if (ling.particles.length > 0) {
    speechPatternParts.push(`显著语言特征：${ling.particles.join('、')}`);
  }
  const speechPattern = `${speechPatternParts.join('。')}。`;
  const speechStyle = `${ling.cadenceLabel}，${ling.addressingStyle}；${ling.toneNotes[0]}。`;

  // 4. Behavioral Patterns (combine concrete action evidence + inferred crisis habit)
  const behavioralPatterns = [];
  if (motifs.observant) {
    behavioralPatterns.push('进入陌生处境或面对新面孔时，先观察环境细节与对方微表情，再决定开口尺度。');
  }
  if (motifs.combat) {
    behavioralPatterns.push('察觉威胁逼近时会第一时间抢占先手或亮出防身手段，绝不把主动权交予旁人。');
  }
  if (motifs.protective) {
    behavioralPatterns.push('遇到突发险情时倾向先提醒或护住身旁之人，哪怕口头上并不承认这份关切。');
  }
  if (motifs.secretive) {
    behavioralPatterns.push('面对追问关键隐情时擅长顾左右而言他、停顿反问或仅抛出半句实话试探对方反应。');
  }
  if (motifs.commanding) {
    behavioralPatterns.push('局势陷入僵局或混乱时习惯直接拍板定调，用明确指令压住场内情绪。');
  }
  // Attach 1-2 real concrete action highlights from the ledger
  const notableActions = (ledger.actions || []).slice(0, 2);
  for (const act of notableActions) {
    behavioralPatterns.push(`原著实录（第${act.segment + 1}段）：${smartTruncate(act.text, 64)}`);
  }
  if (behavioralPatterns.length < 2) {
    behavioralPatterns.push('遇事习惯先衡量代价与线索真伪，不会因情绪冲动而轻易改变既有判断。');
  }

  // 5. Values & Taboos
  let valuesAndTaboos = '';
  if (motifs.protective) {
    valuesAndTaboos = '核心执念在于护住所珍视之人与底线秩序；绝对雷区是被人恶意利用善意、拿无辜者当筹码或背后捅刀。';
  } else if (motifs.observant) {
    valuesAndTaboos = '执着于还原被掩埋的事实与逻辑闭环；最忌讳敷衍隐瞒、破坏现场证据或用空洞承诺搪塞。';
  } else if (motifs.combat || motifs.commanding) {
    valuesAndTaboos = '信奉实力、契约与危机中的果断决断；绝对雷区是临阵退缩、背叛约定以及居高临下的虚伪说教。';
  } else if (motifs.secretive) {
    valuesAndTaboos = '将保守秘密与掌控主动权视作生存根基；一旦有人强行窥探其过往伤口或私自翻动隐秘物证，信任度会瞬间跌破冰点。';
  } else {
    valuesAndTaboos = '看重言行一致与等价交换的信任；极度反感空口试探、欺骗隐瞒以及无视风险的鲁莽行径。';
  }

  // 6. Relationships
  const relationships = (ledger.relations || [])
    .slice(0, 6)
    .map((r) => ({
      target: r.target,
      attitude: r.note || '存在重要剧情交集，保持审慎关注'
    }));

  // 7. Public Info, Secret & Known Facts (strict information isolation)
  const allFacts = dedupeStrings(ledger.knownFacts || [], 8);
  const firstAction = ledger.actions?.[0]?.text || '';
  const aliasNote = ledger.aliases?.length > 0 ? `（又称${ledger.aliases.slice(0, 2).join('、')}）` : '';

  const publicInfo = firstAction
    ? `${ledger.name}${aliasNote}，身份为${role}。在众人眼中，${smartTruncate(firstAction, 58)}`
    : `${ledger.name}${aliasNote}，作为${role}活跃在当前事件中，言行透出「${finalCoreTraits.slice(0, 2).join('、')}」的鲜明印记。`;

  const secret = allFacts.length >= 2
    ? `暗中掌握着并未轻易公开的隐情——${smartTruncate(allFacts[allFacts.length - 1], 70)}，不到确信对方可信绝不和盘托出。`
    : `表面按兵不动，实则对「${smartTruncate(worldSummary || '当前异变', 30)}」背后的关键环节知情甚深，一直暗中保留着最后的底牌与真实立场。`;

  const knownFacts = dedupeStrings(
    [
      ...allFacts.slice(0, 4),
      ...(ledger.actions || []).slice(0, 2).map((a) => `亲历过：${smartTruncate(a.text, 56)}`),
      relationships[0] ? `知晓自己与${relationships[0].target}之间的关系动态（${relationships[0].attitude}）` : ''
    ].filter(Boolean),
    6
  );

  if (knownFacts.length === 0) {
    knownFacts.push(
      `清楚自身作为${role}在当前局势中的处境`,
      '知晓事件表面之下潜藏着尚未公开的隐情，但并不掌握全部幕后真相'
    );
  }

  // 8. Initial Affection (varied by demeanor)
  let affection = 0;
  if (emotions.includes('愤怒/压抑怒火') || emotions.includes('冷漠/疏离')) affection = -10;
  else if (emotions.includes('警惕/多疑')) affection = -5;
  else if (emotions.includes('关切/守护')) affection = 15;
  else if (emotions.includes('好奇/探究') || emotions.includes('嘲讽/玩味')) affection = 5;

  // 9. Actionable RP Directives (DO / DON'T) for the Actor LLM
  const quoteExampleHint = sampleQuotes[0] ? `（参照其原话语感：“${smartTruncate(sampleQuotes[0], 36)}”）` : '';
  const rpDirectives = [
    `【DO 必须做到】全程以「${finalCoreTraits.slice(0, 3).join('、')}」为演技底色，保持「${ling.cadenceLabel}」的说话节奏与「${ling.addressingStyle}」${quoteExampleHint}；在对话中穿插符合其行为习惯的微动作与停顿；严格遵守已知事实边界（knownFacts），仅在玩家赢得信任或戳中关键证据时分阶段松口。`,
    `【DON'T 严禁违背】严禁脱离人设突然变得热情全知、长篇大论做背景播报员；严禁无视其雷区（${smartTruncate(valuesAndTaboos, 48)}）轻易原谅冒犯；禁止使用违背原著语境的现代AI客服式客套话。`
  ].join('\n');

  const initialLocation = selectInitialLocation(ledger, locations, index);

  return {
    id: `npc_rp_${index + 1}`,
    name: ledger.name,
    role,
    appearance: extractAppearanceSnippet(ledger, emotions, role),
    personality: `${finalCoreTraits.join('、')}。${surfaceVsInner}`,
    speechStyle,
    publicInfo,
    secret,
    knownFacts,
    initialLocation,
    affection,
    rpProfile: {
      coreTraits: finalCoreTraits,
      surfaceVsInner,
      speechPattern,
      sampleQuotes,
      behavioralPatterns: behavioralPatterns.slice(0, 5),
      valuesAndTaboos,
      relationships,
      rpDirectives
    },
    behaviorLedger: {
      appearances: ledger.appearances || 1,
      segmentIndices: [...(ledger.segmentIndices || [])],
      actions: (ledger.actions || []).slice(0, 20).map((a) => ({ segment: a.segment, text: a.text })),
      quotes: (ledger.quotes || []).slice(0, 16).map((q) => ({ segment: q.segment, text: q.text })),
      emotions: [...emotions]
    }
  };
}

/**
 * Normalizes LLM-synthesized persona JSON against the strict NPC + rpProfile + behaviorLedger contract,
 * filling any missing fields from the deterministic fallback so every field is guaranteed complete.
 */
function normalizeSynthesizedPersona(rawNpc, fallbackNpc, ledger, locations) {
  const src = rawNpc && typeof rawNpc === 'object' ? rawNpc : {};
  const rawRp = src.rpProfile && typeof src.rpProfile === 'object' ? src.rpProfile : {};

  // Ensure verbatim original quotes from the ledger are preserved first in sampleQuotes
  const llmQuotes = cleanStringArray(rawRp.sampleQuotes, []).map((q) =>
    q.replace(/^[“「『"]+|[”」』"]+$/g, '').trim()
  );
  const ledgerQuotes = selectDistinctiveSampleQuotes(ledger.quotes, 4);
  const mergedQuotes = dedupeStrings(
    ledgerQuotes.length > 0 ? [...ledgerQuotes, ...llmQuotes] : llmQuotes,
    5
  );

  const rawRels = Array.isArray(rawRp.relationships) ? rawRp.relationships : [];
  const relationships = rawRels
    .filter((r) => r && typeof r === 'object' && cleanStr(r.target, ''))
    .map((r) => ({
      target: cleanStr(r.target, ''),
      attitude: cleanStr(r.attitude || r.note, '关系微妙，尚待进一步互动验证')
    }))
    .filter((r) => r.target !== ledger.name);

  const validLocations = Array.isArray(locations) ? locations.map((l) => cleanStr(l, '')).filter(Boolean) : [];
  let initialLocation = cleanStr(src.initialLocation, fallbackNpc.initialLocation);
  if (validLocations.length > 0 && !validLocations.includes(initialLocation)) {
    // Keep LLM location if descriptive, or prefer validLocations when blank
    if (!initialLocation) initialLocation = fallbackNpc.initialLocation;
  }

  return {
    id: cleanStr(src.id, fallbackNpc.id),
    name: ledger.name,
    role: cleanStr(src.role, fallbackNpc.role),
    appearance: cleanStr(src.appearance, fallbackNpc.appearance),
    personality: cleanStr(src.personality, fallbackNpc.personality),
    speechStyle: cleanStr(src.speechStyle, fallbackNpc.speechStyle),
    publicInfo: cleanStr(src.publicInfo, fallbackNpc.publicInfo),
    secret: cleanStr(src.secret, fallbackNpc.secret),
    knownFacts: cleanStringArray(src.knownFacts, fallbackNpc.knownFacts).slice(0, 8),
    initialLocation,
    affection: clamp(src.affection, -100, 100, fallbackNpc.affection),
    rpProfile: {
      coreTraits: cleanStringArray(rawRp.coreTraits, fallbackNpc.rpProfile.coreTraits).slice(0, 6),
      surfaceVsInner: cleanStr(rawRp.surfaceVsInner, fallbackNpc.rpProfile.surfaceVsInner),
      speechPattern: cleanStr(rawRp.speechPattern, fallbackNpc.rpProfile.speechPattern),
      sampleQuotes: mergedQuotes.length > 0 ? mergedQuotes : fallbackNpc.rpProfile.sampleQuotes,
      behavioralPatterns: cleanStringArray(rawRp.behavioralPatterns, fallbackNpc.rpProfile.behavioralPatterns).slice(0, 6),
      valuesAndTaboos: cleanStr(rawRp.valuesAndTaboos, fallbackNpc.rpProfile.valuesAndTaboos),
      relationships: relationships.length > 0 ? relationships.slice(0, 8) : fallbackNpc.rpProfile.relationships,
      rpDirectives: cleanStr(rawRp.rpDirectives, fallbackNpc.rpProfile.rpDirectives)
    },
    behaviorLedger: {
      appearances: ledger.appearances || 1,
      segmentIndices: [...(ledger.segmentIndices || [])],
      actions: (ledger.actions || []).slice(0, 20).map((a) => ({ segment: a.segment, text: a.text })),
      quotes: (ledger.quotes || []).slice(0, 16).map((q) => ({ segment: q.segment, text: q.text })),
      emotions: [...(ledger.emotions || [])]
    }
  };
}

/**
 * REDUCE PHASE: After all segments are read and aggregated into `ledgers`, takes the top `maxCharacters`
 * characters and synthesizes each character's complete behavior & quote dossier into a deep, RP-ready NPC
 * compatible with `TrpgModule.npcs` plus rich `rpProfile` and `behaviorLedger`.
 *
 * @param {object} opts
 * @param {Array<object>} opts.ledgers
 * @param {string} [opts.worldSummary=""]
 * @param {string[]} [opts.locations=[]]
 * @param {object} [opts.bindings=null]
 * @param {number} [opts.maxCharacters=6]
 * @param {function} [opts.onCharProgress] - (done, total, detail) => void
 * @returns {Promise<{ npcs: Array<object>, usedMock: boolean }>}
 */
export async function synthesizeRpPersonasFromLedgers({
  ledgers = [],
  worldSummary = '',
  locations = [],
  bindings = null,
  maxCharacters = 6,
  onCharProgress
} = {}) {
  const limit = Math.max(1, Math.min(20, Math.round(Number(maxCharacters) || 6)));
  const rawList = Array.isArray(ledgers) ? ledgers.filter((l) => l && l.name) : [];

  if (rawList.length === 0) {
    return { npcs: [], usedMock: true };
  }

  // Ensure descending order by appearances + actions + quotes
  const sortedLedgers = [...rawList].sort((a, b) => {
    const scoreA = (a.appearances || 0) + (a.actions?.length || 0) + (a.quotes?.length || 0);
    const scoreB = (b.appearances || 0) + (b.actions?.length || 0) + (b.quotes?.length || 0);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return (b.quotes?.length || 0) - (a.quotes?.length || 0);
  });

  const topLedgers = sortedLedgers.slice(0, limit);
  const total = topLedgers.length;
  const forgeProfileId = cleanStr(bindings?.forge, '');
  const castNames = topLedgers.map((l) => l.name);
  let llmSuccessCount = 0;

  const reduceSystemPrompt = [
    '你是塔模拟（TowerSim）的顶级角色心理分析师与沉浸式 RP 导演（Reduce 阶段）。',
    '你会收到一位角色在整部小说所有分段中聚合后的完整【行为与台词总账（CharacterLedger）】。',
    '请基于这些跨章节的真实行动、原话台词、情绪变化、人际互动与已知事实，将该角色提炼为可直接驱动 🎭 演员模型的深度 RP 角色卡！',
    '严格只输出一个合法 JSON 对象，禁止输出任何 Markdown 说明或额外文字。',
    'JSON 结构必须严格包含：',
    '{',
    '  "role": "角色在故事中的核心身份定位",',
    '  "appearance": "富有画面感的外貌、衣着与气质描写（40-90字）",',
    '  "personality": "凝练而立体的性格综述（40-80字）",',
    '  "speechStyle": "简洁直观的说话风格摘要（25-55字）",',
    '  "publicInfo": "玩家初见即可获知的公开印象与表面身份",',
    '  "secret": "隐藏动机、不愿示人的过往或真正立场（用于信息隔离）",',
    '  "knownFacts": ["角色认知边界内的有限事实1", "事实2", "事实3"],',
    '  "initialLocation": "优先从提供的场景列表 locations 中选择最贴合的初始地点",',
    '  "affection": 0,',
    '  "rpProfile": {',
    '    "coreTraits": ["核心性格标签1", "核心性格标签2", "核心性格标签3", "核心性格标签4"],',
    '    "surfaceVsInner": "表层态度 vs 内在底色的心理反差解析",',
    '    "speechPattern": "精细的说话节奏、口癖、句式长短、停顿与称呼习惯",',
    '    "sampleQuotes": ["优先直接保留 ledger 中最具代表性的原著原话（3-5句）"],',
    '    "behavioralPatterns": ["典型行为习惯与危机反应模式1", "模式2", "模式3"],',
    '    "valuesAndTaboos": "核心执念、价值底线与绝对不能触碰的雷区",',
    '    "relationships": [{"target": "其他角色名", "attitude": "对该角色的真实态度与相处方式"}],',
    '    "rpDirectives": "明确给 🎭 演员模型的演技指令：包含【DO 必须做到】与【DON\'T 严禁违背】"',
    '  }',
    '}',
    '铁律：',
    '1. 必须忠实于 ledger 中的原著行为与原话，禁止套模板写出千篇一律的泛化人设。',
    '2. sampleQuotes 必须优先保留原文真实台词，让演员模型直接模仿其原著语感。',
    '3. affection 为 -30 到 30 之间的初始好感整数，需符合角色对陌生探索者的初始防备/友善度。'
  ].join('\n');

  const npcs = [];

  for (let i = 0; i < total; i++) {
    const ledger = topLedgers[i];
    safeCallback(
      onCharProgress,
      i,
      total,
      forgeProfileId
        ? `Reduce 阶段：正在深度提炼角色「${ledger.name}」（${i + 1}/${total}，汇总 ${ledger.actions?.length || 0} 条行为 / ${ledger.quotes?.length || 0} 句原话）...`
        : `Reduce 阶段（本地推演）：正在为「${ledger.name}」构建深度 RP 人设（${i + 1}/${total}）...`
    );

    const offlinePersona = synthesizeOfflineRpPersona(ledger, {
      worldSummary,
      locations,
      index: i
    });

    let finalNpc = offlinePersona;

    if (forgeProfileId) {
      try {
        const dossierPayload = {
          worldSummary: smartTruncate(worldSummary, 400) || '未提供额外世界摘要，请以角色总账语境为准',
          availableLocations: Array.isArray(locations) ? locations.slice(0, 10) : [],
          otherMainCharacters: castNames.filter((n) => n !== ledger.name),
          characterLedger: {
            name: ledger.name,
            aliases: ledger.aliases || [],
            appearances: ledger.appearances || 1,
            segmentIndices: ledger.segmentIndices || [],
            emotions: ledger.emotions || [],
            actions: (ledger.actions || []).slice(0, 20),
            quotes: (ledger.quotes || []).slice(0, 16),
            relations: (ledger.relations || []).slice(0, 8),
            knownFacts: (ledger.knownFacts || []).slice(0, 10)
          }
        };

        const res = await callLLM({
          profileId: forgeProfileId,
          systemPrompt: reduceSystemPrompt,
          messages: [
            {
              role: 'user',
              content: JSON.stringify(dossierPayload, null, 2)
            }
          ],
          jsonMode: true,
          temperature: 0.45
        });

        if (res && !res.usedMock && res.text) {
          const parsed = extractJsonObject(res.text);
          if (parsed && typeof parsed === 'object') {
            finalNpc = normalizeSynthesizedPersona(parsed, offlinePersona, ledger, locations);
            llmSuccessCount++;
          }
        }
      } catch (_) {
        // Keep deterministic offlinePersona on LLM failure
      }
    }

    npcs.push(finalNpc);

    safeCallback(
      onCharProgress,
      i + 1,
      total,
      `已完成角色「${finalNpc.name}」深度 RP 人设提炼（${i + 1}/${total}）`
    );
  }

  const usedMock = !forgeProfileId || llmSuccessCount === 0;
  return { npcs, usedMock };
}


// ============================================================================
// 5. Auto Online Character Verification (verifySingleNpcOnline & verifyCharacterPersonasOnline)
// ============================================================================

const VALID_VERIFICATION_STATUSES = ['verified', 'needs_review', 'not_found', 'applied'];

const CANON_TRAIT_CATALOG = [
  { trait: '外冷内热', pattern: /外冷内热|嘴硬心软|表面冷漠.*实则|冷面热心/ },
  { trait: '冷静理智', pattern: /冷静|理智|沉着|镇定|理性|波澜不惊|头脑清晰/ },
  { trait: '谨慎多疑', pattern: /谨慎|多疑|戒备|小心翼翼|警惕|疑心|步步为营/ },
  { trait: '足智多谋', pattern: /聪明|机智|足智多谋|精明|睿智|推理|谋略|布局|智囊/ },
  { trait: '重情重义', pattern: /重情|重义|忠诚|护短|守护|牺牲|善良|温柔|热心/ },
  { trait: '孤傲疏离', pattern: /孤傲|高冷|清冷|疏离|冷漠|淡漠|拒人千里|孤僻/ },
  { trait: '城府深沉', pattern: /城府|心机|腹黑|深不可测|老谋深算|圆滑|笑面虎|伪装/ },
  { trait: '果断狠辣', pattern: /果断|杀伐果断|狠辣|冷血|绝情|霸道|强硬|铁血/ },
  { trait: '幽默洒脱', pattern: /幽默|风趣|洒脱|乐观|爱开玩笑|调皮|活泼|毒舌|吐槽/ },
  { trait: '偏执隐忍', pattern: /偏执|执念|隐忍|克制|压抑|复仇|疯批|疯狂/ },
  { trait: '正直正义', pattern: /正直|正义|侠义|原则|嫉恶如仇|光明磊落|刚正/ },
  { trait: '神秘莫测', pattern: /神秘|莫测|诡秘|神出鬼没|来历不明|隐秘|古老/ }
];

const TIMELINE_SPOILER_CUES = [
  { keyword: '大结局', label: '大结局走向' },
  { keyword: '结局', label: '终局/结局信息' },
  { keyword: '最终', label: '最终命运/终战线索' },
  { keyword: '阵亡', label: '角色阵亡剧透' },
  { keyword: '死于', label: '角色死亡详情' },
  { keyword: '黑化', label: '角色后期黑化' },
  { keyword: '背叛', label: '角色后期背叛' },
  { keyword: '牺牲', label: '角色牺牲剧透' },
  { keyword: '幕后黑手', label: '幕后黑手真相' },
  { keyword: '后期', label: '后期剧情发展' },
  { keyword: '晚年', label: '后期/晚年命运' },
  { keyword: '实为反派', label: '反派身份反转' },
  { keyword: '结尾', label: '结尾走向剧透' }
];

const SPOILER_CUE_REGEX = /大结局|结局|最终|阵亡|死于|黑化|背叛|牺牲|幕后黑手|后期|晚年|实为反派|结尾/;

function splitIntoClauses(text) {
  return String(text || '')
    .split(/[。！？!?\n；;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Detects potential late-story spoiler clauses in online snippets when a timelineAnchor is set,
 * returning human-readable spoilerWarnings and a sanitized non-spoiler snippet projection
 * so future-plot spoilers are quarantined rather than injected into suggestedPatch.
 */
function detectAndQuarantineTimelineSpoilers(snippets, timelineAnchor = '') {
  const anchor = cleanStr(timelineAnchor, '');
  if (!anchor || !Array.isArray(snippets) || snippets.length === 0) {
    return {
      spoilerWarnings: [],
      safeSnippets: Array.isArray(snippets) ? snippets : [],
      quarantinedCount: 0
    };
  }

  const warnings = [];
  const safeSnippets = [];
  let quarantinedCount = 0;

  for (const item of snippets) {
    const title = cleanStr(item?.title, '');
    const rawSnippet = cleanStr(item?.snippet, '');
    const clauses = splitIntoClauses(rawSnippet);
    const safeClauses = [];

    // Check title itself for spoiler cues
    const titleHits = TIMELINE_SPOILER_CUES.filter((c) => title.includes(c.keyword));
    if (titleHits.length > 0) {
      quarantinedCount++;
      const kwList = dedupeStrings(titleHits.map((c) => c.keyword), 4).join('/');
      warnings.push(
        `⚠️ 时间线隔离（锚点：${smartTruncate(anchor, 28)}）：词条标题《${smartTruncate(title, 26)}》含潜在后期剧透词【${kwList}】，已隔离防剧透。`
      );
    }

    for (const clause of clauses) {
      const hits = TIMELINE_SPOILER_CUES.filter((c) => clause.includes(c.keyword));
      if (hits.length > 0) {
        quarantinedCount++;
        const kwList = dedupeStrings(hits.map((c) => c.keyword), 4).join('/');
        warnings.push(
          `⚠️ 时间线隔离（锚点：${smartTruncate(anchor, 28)}）：检测到潜在后期剧透词【${kwList}】——“${smartTruncate(clause, 42)}”，已隔离且不会写入人设补丁。`
        );
      } else {
        safeClauses.push(clause);
      }
    }

    safeSnippets.push({
      ...item,
      title,
      snippet: safeClauses.join('；')
    });
  }

  return {
    spoilerWarnings: dedupeStrings(warnings, 6),
    safeSnippets,
    quarantinedCount
  };
}

/**
 * Post-verification guardrail: strips any accidental spoiler clauses from patch strings
 * whenever timelineAnchor is active.
 */
function quarantinePatchText(text, timelineAnchor = '') {
  const raw = cleanStr(text, '');
  const anchor = cleanStr(timelineAnchor, '');
  if (!raw || !anchor) return raw;
  if (!SPOILER_CUE_REGEX.test(raw)) return raw;

  const safeClauses = splitIntoClauses(raw).filter((c) => !SPOILER_CUE_REGEX.test(c));
  return safeClauses.join('；').trim();
}

function buildNotFoundVerification(query, errorMsg = '', timelineAnchor = '') {
  return {
    checked: true,
    query: cleanStr(query, ''),
    matched: false,
    accuracyScore: null,
    onlineSummary: errorMsg
      ? `未检索到该角色的公开原著资料（${errorMsg}），当前人设完全依据导入文本提炼。`
      : '未检索到该角色的公开百科或原著资料（可能为原创/小众角色或处于离线环境），当前人设完全依据导入文本提炼。',
    sources: [],
    differences: [],
    spoilerWarnings: [],
    ...(cleanStr(timelineAnchor, '') ? { timelineAnchor: cleanStr(timelineAnchor, '') } : {}),
    suggestedEdits: '暂无外部公开资料可供比对，建议直接对照导入原文核查核心标签、秘密与口癖。',
    suggestedPatch: {
      coreTraitsAdd: [],
      publicInfoAppend: '',
      rpDirectivesAppend: ''
    },
    status: 'not_found'
  };
}

function extractBigramSet(text) {
  const cleaned = String(text || '').replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').toLowerCase();
  const set = new Set();
  for (let i = 0; i < cleaned.length - 1; i++) {
    set.add(cleaned.slice(i, i + 2));
  }
  return set;
}

function offlineVerifyNpcAgainstSnippets(npc, snippets, query, sources, workTitle = '', timelineAnchor = '') {
  const cleanAnchor = cleanStr(timelineAnchor, '');
  const { spoilerWarnings, safeSnippets, quarantinedCount } = detectAndQuarantineTimelineSpoilers(
    snippets,
    cleanAnchor
  );

  const combinedOnline = snippets
    .map((r) => `${r.title || ''} ${r.snippet || ''}`)
    .join('\n')
    .trim();

  // When timelineAnchor is set, evaluate traits & patches strictly from quarantined safeSnippets
  const safeCombinedOnline = cleanAnchor
    ? safeSnippets
        .map((r) => `${r.snippet || ''}`)
        .join('\n')
        .trim()
    : combinedOnline;

  const npcName = cleanStr(npc?.name, '');
  const lowerOnline = combinedOnline.toLowerCase();
  const lowerName = npcName.toLowerCase();
  const lowerWork = cleanStr(workTitle, '').toLowerCase();

  // Check if online results actually match this character
  const nameHit = lowerName.length > 0 && lowerOnline.includes(lowerName);
  const partialNameHit =
    !nameHit &&
    npcName.length >= 3 &&
    (lowerOnline.includes(npcName.slice(0, 2).toLowerCase()) ||
      lowerOnline.includes(npcName.slice(-2).toLowerCase()));
  const workHit = lowerWork.length >= 2 && lowerOnline.includes(lowerWork);

  const matched = nameHit || (partialNameHit && workHit);

  if (!matched) {
    return {
      checked: true,
      query,
      matched: false,
      accuracyScore: null,
      onlineSummary: '检索到的公开网页与当前角色名称/作品关联度不足，未能确认对应的原著百科词条。',
      sources,
      differences: ['检索结果未明确命中该角色全名，可能为重名条目或原创角色。'],
      spoilerWarnings,
      ...(cleanAnchor ? { timelineAnchor: cleanAnchor } : {}),
      suggestedEdits: '建议保留当前文本提取人设，或填写更准确的作品名后点击重新核验。',
      suggestedPatch: {
        coreTraitsAdd: [],
        publicInfoAppend: '',
        rpDirectivesAppend: ''
      },
      status: 'not_found'
    };
  }

  const localProfileText = [
    npc?.role || '',
    npc?.personality || '',
    npc?.publicInfo || '',
    npc?.speechStyle || '',
    ...(npc?.rpProfile?.coreTraits || []),
    npc?.rpProfile?.surfaceVsInner || '',
    npc?.rpProfile?.valuesAndTaboos || ''
  ].join(' ');

  // Extract canon traits from safe (non-spoiler) online snippets vs local profile
  const traitSourceText = safeCombinedOnline || combinedOnline;
  const onlineTraits = [];
  const localTraitsMatched = [];
  const missingCanonTraits = [];

  for (const item of CANON_TRAIT_CATALOG) {
    const inOnline = item.pattern.test(traitSourceText);
    const inLocal =
      item.pattern.test(localProfileText) ||
      (npc?.rpProfile?.coreTraits || []).some((t) => t.includes(item.trait.slice(0, 2)));
    if (inOnline) {
      onlineTraits.push(item.trait);
      if (inLocal) {
        localTraitsMatched.push(item.trait);
      } else {
        missingCanonTraits.push(item.trait);
      }
    }
  }

  // Check role keyword alignment
  const onlineRoles = [];
  for (const item of ROLE_KEYWORDS) {
    if (item.regex.test(traitSourceText)) {
      onlineRoles.push(item.role);
    }
  }

  // Compute bigram overlap score between online summary and extracted profile
  const onlineBigrams = extractBigramSet(traitSourceText);
  const localBigrams = extractBigramSet(localProfileText);
  let overlapCount = 0;
  for (const bg of onlineBigrams) {
    if (localBigrams.has(bg)) overlapCount++;
  }
  const lexicalRatio = onlineBigrams.size > 0 ? overlapCount / Math.min(onlineBigrams.size, 80) : 0;

  // Score calculation (0-100)
  let score = 68;
  if (nameHit) score += 8;
  if (workHit) score += 6;
  if (onlineTraits.length > 0) {
    const traitRecall = localTraitsMatched.length / onlineTraits.length;
    score = Math.round(52 + traitRecall * 32 + Math.min(12, lexicalRatio * 35) + (workHit ? 4 : 0));
  } else {
    score = Math.round(66 + Math.min(20, lexicalRatio * 45) + (workHit ? 6 : 0));
  }
  score = clamp(score, 35, 96, 72);

  // Build concise online summary strictly from safe (quarantined) snippets when timelineAnchor is active
  const safeTopSnippet = safeSnippets.map((s) => cleanStr(s.snippet, '')).filter(Boolean).join('；');
  const rawTopSnippet = snippets.map((s) => cleanStr(s.snippet, '')).filter(Boolean).join('；');
  const onlineSummary = cleanAnchor
    ? safeTopSnippet
      ? smartTruncate(safeTopSnippet, 150)
      : `已命中原著词条，但公开摘要高度涉及时间线锚点「${smartTruncate(cleanAnchor, 26)}」之后的后期剧情，已自动隔离防剧透。`
    : smartTruncate(rawTopSnippet || snippets[0]?.title || '已命中公开原著参考词条。', 150);

  // Identify differences
  const differences = [];
  if (missingCanonTraits.length > 0) {
    differences.push(`公开原著资料强调了「${missingCanonTraits.slice(0, 3).join('、')}」特质，当前提取卡尚未充分体现。`);
  }
  if (onlineRoles.length > 0 && npc?.role && !onlineRoles.some((r) => npc.role.includes(r.split('/')[0]))) {
    differences.push(`原著公开资料中该角色偏向「${onlineRoles[0]}」，与当前提取定位「${npc.role}」存在一定侧重差异。`);
  }
  if (differences.length === 0 && score < 80) {
    differences.push('当前人设与公开原著大方向一致，但部分背景细节可对照参考摘要进一步补强。');
  }

  const coreTraitsAdd = missingCanonTraits.slice(0, 3);
  const publicInfoAppend =
    safeTopSnippet && coreTraitsAdd.length > 0
      ? quarantinePatchText(`（原著考据补充：${smartTruncate(safeTopSnippet, 68)}）`, cleanAnchor)
      : '';
  const rpDirectivesAppend =
    coreTraitsAdd.length > 0
      ? quarantinePatchText(
          `【原著核验补强】演艺中需兼顾原著公认的「${coreTraitsAdd.join('、')}」底色，避免OOC。`,
          cleanAnchor
        )
      : '';

  const status = score >= 78 && differences.length === 0 ? 'verified' : 'needs_review';
  const spoilerQuarantineNote =
    quarantinedCount > 0
      ? `（🛡️ 已自动隔离 ${quarantinedCount} 处时间线锚点后的疑似后期剧透，不会注入补丁）`
      : '';
  const suggestedEdits =
    (status === 'verified'
      ? '与公开原著设定高度吻合，可直接用于沉浸式角色扮演。'
      : coreTraitsAdd.length > 0
        ? `建议补充原著核心特质「${coreTraitsAdd.join('、')}」，并可一键应用考据补丁强化演技指令。`
        : '整体还原度良好，建议抽查身份定位与公开背景摘要，按需微调。') + spoilerQuarantineNote;

  return {
    checked: true,
    query,
    matched: true,
    accuracyScore: score,
    onlineSummary,
    sources,
    differences,
    spoilerWarnings,
    ...(cleanAnchor ? { timelineAnchor: cleanAnchor } : {}),
    suggestedEdits,
    suggestedPatch: {
      coreTraitsAdd,
      publicInfoAppend,
      rpDirectivesAppend
    },
    status
  };
}

function normalizeWebVerification(rawObj, fallbackObj, query, sources, timelineAnchor = '') {
  const src = rawObj && typeof rawObj === 'object' ? rawObj : {};
  const cleanAnchor = cleanStr(timelineAnchor, '');
  const matched = typeof src.matched === 'boolean' ? src.matched : fallbackObj.matched;

  const accuracyScore = matched
    ? clamp(src.accuracyScore, 0, 100, fallbackObj.accuracyScore ?? 75)
    : null;

  const rawPatch = src.suggestedPatch && typeof src.suggestedPatch === 'object' ? src.suggestedPatch : {};
  const rawTraitsAdd = cleanStringArray(rawPatch.coreTraitsAdd, fallbackObj.suggestedPatch.coreTraitsAdd).slice(0, 4);
  const safeTraitsAdd = cleanAnchor
    ? rawTraitsAdd.filter((t) => !SPOILER_CUE_REGEX.test(t))
    : rawTraitsAdd;

  const suggestedPatch = {
    coreTraitsAdd: safeTraitsAdd,
    publicInfoAppend: quarantinePatchText(
      cleanStr(rawPatch.publicInfoAppend, fallbackObj.suggestedPatch.publicInfoAppend),
      cleanAnchor
    ),
    rpDirectivesAppend: quarantinePatchText(
      cleanStr(rawPatch.rpDirectivesAppend, fallbackObj.suggestedPatch.rpDirectivesAppend),
      cleanAnchor
    )
  };

  const mergedSpoilerWarnings = dedupeStrings(
    [
      ...cleanStringArray(src.spoilerWarnings, []),
      ...(Array.isArray(fallbackObj.spoilerWarnings) ? fallbackObj.spoilerWarnings : [])
    ],
    6
  );

  let status = cleanStr(src.status, '');
  if (!VALID_VERIFICATION_STATUSES.includes(status)) {
    if (!matched) status = 'not_found';
    else if (accuracyScore >= 80 && cleanStringArray(src.differences, []).length === 0) status = 'verified';
    else status = 'needs_review';
  }
  if (!matched) status = 'not_found';

  return {
    checked: true,
    query,
    matched,
    accuracyScore,
    onlineSummary: cleanAnchor
      ? quarantinePatchText(cleanStr(src.onlineSummary, fallbackObj.onlineSummary), cleanAnchor) ||
        fallbackObj.onlineSummary
      : cleanStr(src.onlineSummary, fallbackObj.onlineSummary),
    sources,
    differences: cleanStringArray(src.differences, fallbackObj.differences).slice(0, 5),
    spoilerWarnings: mergedSpoilerWarnings,
    ...(cleanAnchor ? { timelineAnchor: cleanAnchor } : {}),
    suggestedEdits: cleanStr(src.suggestedEdits, fallbackObj.suggestedEdits),
    suggestedPatch,
    status
  };
}

/**
 * Verifies a single NPC's extracted RP persona against live online web search snippets,
 * returning the updated NPC with `npc.webVerification` attached.
 * When `timelineAnchor` is provided, detects and quarantines potential post-anchor future spoilers.
 *
 * @param {object} opts
 * @param {object} opts.npc
 * @param {string} [opts.workTitle=""]
 * @param {string} [opts.timelineAnchor=""]
 * @param {object} [opts.bindings=null]
 * @returns {Promise<{ npc: object, webVerification: object, usedMock: boolean }>}
 */
export async function verifySingleNpcOnline({ npc, workTitle = '', timelineAnchor = '', bindings = null } = {}) {
  const cleanAnchor = cleanStr(timelineAnchor, '');
  if (!npc || typeof npc !== 'object' || !cleanStr(npc.name, '')) {
    const emptyVerification = buildNotFoundVerification('', '角色名称为空', cleanAnchor);
    return { npc: npc || null, webVerification: emptyVerification, usedMock: true };
  }

  const cleanWork = cleanStr(workTitle, '');
  const cleanName = cleanStr(npc.name, '');
  let usedQuery = cleanWork ? `${cleanWork} ${cleanName}` : cleanName;

  let searchRes = null;
  try {
    searchRes = await webSearch(usedQuery, 2);
  } catch (err) {
    searchRes = { ok: false, results: [], error: err?.message || '联网检索异常' };
  }

  // Fallback to searching just npc.name if `workTitle + name` yielded no snippets
  if ((!searchRes?.ok || !Array.isArray(searchRes.results) || searchRes.results.length === 0) && cleanWork) {
    try {
      const fallbackRes = await webSearch(cleanName, 2);
      if (fallbackRes?.ok && Array.isArray(fallbackRes.results) && fallbackRes.results.length > 0) {
        searchRes = fallbackRes;
        usedQuery = cleanName;
      }
    } catch (_) {
      // Keep original searchRes
    }
  }

  const snippets = Array.isArray(searchRes?.results) ? searchRes.results.filter((r) => r && (r.title || r.snippet)) : [];

  if (snippets.length === 0) {
    const notFound = buildNotFoundVerification(usedQuery, searchRes?.error || '', cleanAnchor);
    const updatedNpc = { ...npc, webVerification: notFound };
    return { npc: updatedNpc, webVerification: notFound, usedMock: true };
  }

  const sources = snippets
    .map((r) => ({
      title: cleanStr(r.title, '公开网页资料'),
      url: cleanStr(r.url, '')
    }))
    .filter((s) => s.title || s.url);

  const offlineResult = offlineVerifyNpcAgainstSnippets(
    npc,
    snippets,
    usedQuery,
    sources,
    cleanWork,
    cleanAnchor
  );
  const forgeProfileId = cleanStr(bindings?.forge, '');
  let finalVerification = offlineResult;
  let usedMock = true;

  if (forgeProfileId) {
    const timelineRuleLines = cleanAnchor
      ? [
          `【严格时间线防剧透铁律】当前模组锁定在时间线锚点：「${cleanAnchor}」。`,
          '请仔细筛查 onlineSnippets 中是否包含发生在该时间线之后的未来剧透（如：结局、大结局、最终命运、阵亡、死于、后期黑化、后期背叛、牺牲、幕后黑手真相、后期反转等）。',
          '一旦发现此类后期剧透，必须将其摘要警告写入 "spoilerWarnings" 数组，并且【严格隔离】——绝对禁止将任何锚点之后的未来剧情、死亡/黑化/背叛/结局真相写入 onlineSummary、coreTraitsAdd、publicInfoAppend 或 rpDirectivesAppend！'
        ]
      : [];

    const verifySystemPrompt = [
      '你是塔模拟（TowerSim）的原著角色人设考据与防 OOC 核验专家。',
      '你将收到某角色从文本中提取的 RP 人设卡（含 personality、publicInfo、rpProfile）以及联网检索到的公开原著资料片段。',
      '请客观比对两者的一致性与差异，判断提取人设是否准确还原原著，并给出精炼、非破坏性的中文修正建议与补丁。',
      ...timelineRuleLines,
      '严格只输出一个合法 JSON 对象，禁止输出任何 Markdown 说明或额外文字。',
      'JSON 格式：',
      '{',
      '  "matched": true,',
      '  "accuracyScore": 85,',
      '  "onlineSummary": "用 50-120 字概括联网资料中该角色在当前时间线锚点前的核心原著设定（禁止含后期剧透）",',
      '  "differences": ["关键差异或遗漏的原著经典特质1（若高度一致可为空数组）"],',
      '  "spoilerWarnings": ["若联网片段包含时间线锚点之后的后期剧透（结局/阵亡/黑化/背叛/幕后黑手等），在此列出防剧透隔离提示；无则为空数组"],',
      '  "suggestedEdits": "给创作者的简洁中文修改建议（说明是否需要修改及如何微调）",',
      '  "suggestedPatch": {',
      '    "coreTraitsAdd": ["建议补充的原著标签1（最多3个，严禁含后期剧透，无则空数组）"],',
      '    "publicInfoAppend": "建议追加到公开信息中的简洁原著考据补充（严禁含后期剧透，无则空字符串）",',
      '    "rpDirectivesAppend": "建议追加给演员模型的防OOC演技指令（严禁含后期剧透，无则空字符串）"',
      '  },',
      '  "status": "verified 或 needs_review 或 not_found"',
      '}',
      '注意：',
      '1. 如果联网片段明显不是同一作品的同一角色（张冠李戴），必须设 matched: false、accuracyScore: null、status: "not_found"。',
      '2. 若 matched: true 且还原度 >= 80 且无明显硬伤，status 设为 "verified"；否则设为 "needs_review"。'
    ].join('\n');

    try {
      const res = await callLLM({
        profileId: forgeProfileId,
        systemPrompt: verifySystemPrompt,
        messages: [
          {
            role: 'user',
            content: JSON.stringify({
              workTitle: cleanWork || '未指定',
              timelineAnchor: cleanAnchor || '未锁定时间线锚点',
              searchQuery: usedQuery,
              extractedNpc: {
                name: npc.name,
                role: npc.role,
                personality: npc.personality,
                speechStyle: npc.speechStyle,
                publicInfo: npc.publicInfo,
                rpProfile: npc.rpProfile || null
              },
              onlineSnippets: snippets.map((s) => ({
                title: s.title,
                url: s.url,
                snippet: s.snippet
              }))
            }, null, 2)
          }
        ],
        jsonMode: true,
        temperature: 0.25
      });

      if (res && !res.usedMock && res.text) {
        const parsed = extractJsonObject(res.text);
        if (parsed && typeof parsed === 'object') {
          finalVerification = normalizeWebVerification(
            parsed,
            offlineResult,
            usedQuery,
            sources,
            cleanAnchor
          );
          usedMock = false;
        }
      }
    } catch (_) {
      // Fall back cleanly to offlineResult
    }
  }

  const updatedNpc = { ...npc, webVerification: finalVerification };
  return { npc: updatedNpc, webVerification: finalVerification, usedMock };
}

/**
 * Verifies up to 6 extracted NPC personas online in sequence, attaching `npc.webVerification`
 * to each checked NPC and reporting progress via `onVerifyProgress(done, total, detail)`.
 * Supports optional `timelineAnchor` to quarantine post-anchor future plot spoilers.
 *
 * @param {object} opts
 * @param {Array<object>} opts.npcs
 * @param {string} [opts.workTitle=""]
 * @param {string} [opts.timelineAnchor=""]
 * @param {object} [opts.bindings=null]
 * @param {function} [opts.onVerifyProgress] - (done, total, detail) => void
 * @returns {Promise<{ npcs: Array<object>, verifiedCount: number, matchedCount: number, needsReviewCount: number, spoilerWarningCount: number, usedMock: boolean }>}
 */
export async function verifyCharacterPersonasOnline({
  npcs = [],
  workTitle = '',
  timelineAnchor = '',
  bindings = null,
  onVerifyProgress
} = {}) {
  const npcList = Array.isArray(npcs) ? npcs : [];
  const cleanAnchor = cleanStr(timelineAnchor, '');
  if (npcList.length === 0) {
    return {
      npcs: [],
      verifiedCount: 0,
      matchedCount: 0,
      needsReviewCount: 0,
      spoilerWarningCount: 0,
      usedMock: true
    };
  }

  const checkLimit = Math.min(6, npcList.length);
  const updatedNpcs = npcList.map((n) => ({ ...n }));
  let verifiedCount = 0;
  let matchedCount = 0;
  let needsReviewCount = 0;
  let spoilerWarningCount = 0;
  let llmUsedCount = 0;

  for (let i = 0; i < checkLimit; i++) {
    const npc = updatedNpcs[i];
    safeCallback(
      onVerifyProgress,
      i,
      checkLimit,
      `正在联网核验角色「${npc.name}」${cleanAnchor ? '（开启时间线防剧透隔离）' : ''}（${i + 1}/${checkLimit}）...`
    );

    const result = await verifySingleNpcOnline({
      npc,
      workTitle,
      timelineAnchor: cleanAnchor,
      bindings
    });

    updatedNpcs[i] = result.npc || npc;
    if (!result.usedMock) llmUsedCount++;

    const v = result.webVerification;
    if (v?.matched) matchedCount++;
    if (v?.status === 'verified') verifiedCount++;
    if (v?.status === 'needs_review') needsReviewCount++;
    if (Array.isArray(v?.spoilerWarnings) && v.spoilerWarnings.length > 0) {
      spoilerWarningCount += v.spoilerWarnings.length;
    }

    const spoilerTag =
      Array.isArray(v?.spoilerWarnings) && v.spoilerWarnings.length > 0
        ? ` · 🛡️隔离${v.spoilerWarnings.length}条后期剧透`
        : '';
    const statusLabel =
      v?.status === 'verified'
        ? `原著一致 (${v.accuracyScore}分)`
        : v?.status === 'needs_review'
          ? `建议核查 (${v.accuracyScore}分)`
          : '未命中公开资料';

    safeCallback(
      onVerifyProgress,
      i + 1,
      checkLimit,
      `角色「${npc.name}」联网核验完成：${statusLabel}${spoilerTag}（${i + 1}/${checkLimit}）`
    );
  }

  return {
    npcs: updatedNpcs,
    verifiedCount,
    matchedCount,
    needsReviewCount,
    spoilerWarningCount,
    usedMock: !cleanStr(bindings?.forge, '') || llmUsedCount === 0
  };
}
