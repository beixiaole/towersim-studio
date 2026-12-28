import { normalizeInventoryItem, getInventoryItemName } from "./storage.js";

export const BODY_PART_META = {
  head: {
    key: "head",
    label: "头部",
    maxHp: 10,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "视线微晃（感知与观察-1）",
        penalty: 1,
        affectedAttrs: ["perception", "will", "感知", "意志", "侦查", "聆听", "图书馆使用"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "脑震荡（感知与意志-2）",
        penalty: 2,
        affectedAttrs: ["perception", "will", "social", "感知", "意志", "社交", "侦查", "聆听", "心理学", "图书馆使用"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "意识濒临崩溃（昏迷风险，全检定-3）",
        penalty: 3,
        affectedAttrs: ["*"]
      }
    }
  },
  torso: {
    key: "torso",
    label: "躯干",
    maxHp: 16,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "气促疼痛（体魄-1，精力消耗加快）",
        penalty: 1,
        affectedAttrs: ["physique", "agility", "体魄", "敏捷", "力量", "格斗"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "内伤流血（全检定-1，持续失血风险）",
        penalty: 1,
        affectedAttrs: ["*"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "致命重创（濒死状态，全检定-3）",
        penalty: 3,
        affectedAttrs: ["*"]
      }
    }
  },
  leftArm: {
    key: "leftArm",
    label: "左臂",
    maxHp: 10,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "左臂握持不稳（专精与操作-1）",
        penalty: 1,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "左臂骨裂受创（双手动作受限，格斗与操作-2）",
        penalty: 2,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "左臂失能（无法持物与双手作业，相关检定-3）",
        penalty: 3,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      }
    }
  },
  rightArm: {
    key: "rightArm",
    label: "右臂",
    maxHp: 10,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "右臂发颤（攻防与精细操作-1）",
        penalty: 1,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "右臂骨裂受创（持械受阻，格斗与操作-2）",
        penalty: 2,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "右臂失能（无法挥械与施作，相关检定-3）",
        penalty: 3,
        affectedAttrs: ["craft", "physique", "专精", "体魄", "机械维修", "格斗", "急救"]
      }
    }
  },
  leftLeg: {
    key: "leftLeg",
    label: "左腿",
    maxHp: 12,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "左腿步履受阻（敏捷与潜行-1）",
        penalty: 1,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "左腿膝踝重创（无法奔跑，闪避与机动-2）",
        penalty: 2,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避", "格斗"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "左腿瘫痪（无法稳立与奔跑，机动检定-3）",
        penalty: 3,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避", "格斗"]
      }
    }
  },
  rightLeg: {
    key: "rightLeg",
    label: "右腿",
    maxHp: 12,
    tiers: {
      healthy: {
        status: "healthy",
        statusLabel: "完好",
        debuff: null,
        penalty: 0,
        affectedAttrs: []
      },
      bruised: {
        status: "bruised",
        statusLabel: "轻伤",
        debuff: "右腿步履受阻（敏捷与机动-1）",
        penalty: 1,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避"]
      },
      injured: {
        status: "injured",
        statusLabel: "重伤",
        debuff: "右腿膝踝重创（无法奔跑，闪避与机动-2）",
        penalty: 2,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避", "格斗"]
      },
      crippled: {
        status: "crippled",
        statusLabel: "濒毁",
        debuff: "右腿瘫痪（无法站立移动，机动检定-3）",
        penalty: 3,
        affectedAttrs: ["agility", "physique", "敏捷", "体魄", "潜行", "闪避", "格斗"]
      }
    }
  }
};

const STANDARD_BODY_PART_KEYS = ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"];

const BODY_PART_ALIASES = {
  head: "head",
  头: "head",
  头部: "head",
  脑: "head",
  脑袋: "head",
  torso: "torso",
  躯干: "torso",
  身体: "torso",
  胸: "torso",
  胸部: "torso",
  腹: "torso",
  腹部: "torso",
  背: "torso",
  leftarm: "leftArm",
  left_arm: "leftArm",
  左臂: "leftArm",
  左手: "leftArm",
  左腕: "leftArm",
  rightarm: "rightArm",
  right_arm: "rightArm",
  右臂: "rightArm",
  右手: "rightArm",
  右腕: "rightArm",
  手臂: "rightArm",
  胳膊: "rightArm",
  leftleg: "leftLeg",
  left_leg: "leftLeg",
  左腿: "leftLeg",
  左脚: "leftLeg",
  左膝: "leftLeg",
  rightleg: "rightLeg",
  right_leg: "rightLeg",
  右腿: "rightLeg",
  右脚: "rightLeg",
  右膝: "rightLeg",
  腿: "leftLeg",
  腿部: "leftLeg"
};

export function createDefaultBodyParts() {
  const parts = {};
  for (const key of STANDARD_BODY_PART_KEYS) {
    const meta = BODY_PART_META[key];
    parts[key] = {
      key: meta.key,
      label: meta.label,
      hp: meta.maxHp,
      maxHp: meta.maxHp,
      status: "healthy",
      debuffs: [],
      augments: []
    };
  }
  return parts;
}

export function evaluateBodyPartState(partObj) {
  if (!partObj || typeof partObj !== "object") {
    return { status: "healthy", statusLabel: "完好", debuffs: [], penalty: 0, affectedAttrs: [] };
  }

  const key = partObj.key && BODY_PART_META[partObj.key] ? partObj.key : "torso";
  const meta = BODY_PART_META[key] || BODY_PART_META.torso;

  const maxHp = Math.max(1, Math.round(Number(partObj.maxHp) || meta.maxHp));
  const rawHp = Number.isFinite(Number(partObj.hp)) ? Math.round(Number(partObj.hp)) : maxHp;
  const hp = Math.max(0, Math.min(maxHp, rawHp));

  partObj.key = partObj.key || meta.key;
  partObj.label = partObj.label || meta.label;
  partObj.maxHp = maxHp;
  partObj.hp = hp;
  if (!Array.isArray(partObj.augments)) {
    partObj.augments = [];
  }

  const ratio = hp / maxHp;
  let tierKey = "healthy";
  if (hp <= 0) {
    tierKey = "crippled";
  } else if (ratio >= 0.75) {
    tierKey = "healthy";
  } else if (ratio >= 0.4) {
    tierKey = "bruised";
  } else {
    tierKey = "injured";
  }

  const tierInfo = meta.tiers[tierKey];
  partObj.status = tierInfo.status;
  partObj.debuffs = tierInfo.debuff ? [tierInfo.debuff] : [];

  return {
    status: tierInfo.status,
    statusLabel: tierInfo.statusLabel,
    debuffs: [...partObj.debuffs],
    penalty: tierInfo.penalty,
    affectedAttrs: [...tierInfo.affectedAttrs]
  };
}

export function getActiveBodyDebuffs(bodyParts) {
  if (!bodyParts || typeof bodyParts !== "object") return [];
  const active = [];
  const keys = [...STANDARD_BODY_PART_KEYS, ...Object.keys(bodyParts).filter((k) => !STANDARD_BODY_PART_KEYS.includes(k))];

  for (const key of keys) {
    const part = bodyParts[key];
    if (!part || typeof part !== "object") continue;
    if (!part.key) part.key = key;
    const evalRes = evaluateBodyPartState(part);
    if (evalRes.status !== "healthy" && evalRes.debuffs.length > 0) {
      active.push({
        partKey: part.key,
        partLabel: part.label || BODY_PART_META[key]?.label || key,
        status: evalRes.status,
        statusLabel: evalRes.statusLabel,
        debuff: evalRes.debuffs[0],
        penalty: evalRes.penalty,
        affectedAttrs: evalRes.affectedAttrs
      });
    }
  }
  return active;
}

export function computeBodyPenaltyForCheck(bodyParts, attrKeyOrLabel = "") {
  const active = getActiveBodyDebuffs(bodyParts);
  if (active.length === 0) {
    return { penalty: 0, sources: [] };
  }
  const target = String(attrKeyOrLabel || "").trim().toLowerCase();
  let totalPenalty = 0;
  const sources = [];

  for (const item of active) {
    const attrs = Array.isArray(item.affectedAttrs) ? item.affectedAttrs : [];
    const matchesAll = attrs.includes("*");
    const matchesSpecific =
      target &&
      attrs.some((a) => {
        const al = String(a).toLowerCase();
        return al === target || target.includes(al) || al.includes(target);
      });

    if (matchesAll || matchesSpecific || !target) {
      totalPenalty += item.penalty;
      sources.push(`${item.partLabel}${item.statusLabel}(-${item.penalty})`);
    }
  }

  return {
    penalty: Math.min(5, totalPenalty),
    sources
  };
}

export function getActiveBodyAugments(bodyParts) {
  if (!bodyParts || typeof bodyParts !== "object") return [];
  const active = [];
  const keys = [...STANDARD_BODY_PART_KEYS, ...Object.keys(bodyParts).filter((k) => !STANDARD_BODY_PART_KEYS.includes(k))];

  for (const key of keys) {
    const part = bodyParts[key];
    if (!part || typeof part !== "object" || !Array.isArray(part.augments)) continue;
    const partKey = part.key || key;
    const partLabel = part.label || BODY_PART_META[key]?.label || key;
    part.augments.forEach((aug, idx) => {
      if (!aug || typeof aug !== "object") return;
      const name = String(aug.name || "").trim();
      if (!name) return;
      active.push({
        partKey,
        partLabel,
        id: String(aug.id || `aug_${partKey}_${idx + 1}`),
        name,
        effect: String(aug.effect || "").trim(),
        bonus: Number.isFinite(Number(aug.bonus)) ? Number(aug.bonus) : 0
      });
    });
  }
  return active;
}

export function computeBodyAugmentBonus(bodyParts) {
  const active = getActiveBodyAugments(bodyParts);
  if (active.length === 0) return 0;
  let total = 0;
  for (const aug of active) {
    total += Number.isFinite(Number(aug.bonus)) ? Number(aug.bonus) : 0;
  }
  return Math.max(-3, Math.min(4, Math.round(total)));
}

export const TOOL_DEFINITIONS = [
  {
    name: "roll_dice",
    description: "掷出指定骰子表达式（如 2d6+1、1d100、1d8-1）",
    parameters: { expr: "string (如 '2d6+1' 或 '1d100')" }
  },
  {
    name: "universal_check",
    description: "【塔模拟类跑团】执行 2d6+属性修正-部位伤势惩罚 的分层检定（大成功/成功/代价成功/失败/大失败）",
    parameters: {
      attrName: "string (属性键或中文名，如 '体魄'、'敏捷'、'感知'、'意志'、'社交'、'专精' 或当前世界自定义属性名)",
      bonus: "number (可选加值，如特质优势 +1 或环境劣势 -1)"
    }
  },
  {
    name: "skill_check",
    description: "【经典纯跑团】对调查员的指定技能执行 COC7 百分骰检定",
    parameters: {
      skillName: "string (如 '侦查'、'心理学'、'图书馆使用'、'聆听'、'说服'、'潜行'、'格斗')",
      difficulty: "'regular' | 'hard' | 'extreme' | 'auto'"
    }
  },
  {
    name: "damage_body_part",
    description: "对角色指定解剖部位造成伤害，并自动重新计算轻伤/重伤/濒毁状态与对应减益(Debuff)",
    parameters: {
      part: "'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'random'（也支持中文如 '头部'/'左腿'）",
      amount: "number (正整数伤害值)",
      reason: "string (受伤原因)"
    }
  },
  {
    name: "heal_body_part",
    description: "恢复角色指定解剖部位的耐久值，并自动解除已痊愈的伤势减益",
    parameters: {
      part: "'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'most_injured' | 'all'",
      amount: "number (正整数恢复值)",
      reason: "string (治疗/休息原因)"
    }
  },
  {
    name: "update_resource",
    description: "增减当前世界观的动态资源条（如 精力/stamina、塔压共鸣/resonance、理智/san、魔力/mp、灵力/spirit 等）",
    parameters: {
      resourceKey: "string (资源键名或中文标签，如 'stamina'、'精力'、'san'、'理智')",
      delta: "number (正数为增加/恢复，负数为扣除)",
      reason: "string (变更原因)"
    }
  },
  {
    name: "web_search",
    description: "当玩家提及不明确的现实考据、专业术语、原著设定或要求联网查询时，检索真实网页并转译为当前模组规则",
    parameters: {
      query: "string (简洁精准的搜索关键词)",
      purpose: "string (查询目的，说明希望如何融入当前规则)"
    }
  },
  {
    name: "update_stat",
    description: "（v1 兼容别名）增减 hp（自动映射到躯干/伤势部位）或 san/mp（自动映射到资源条）",
    parameters: {
      stat: "'hp' | 'san' | 'mp'",
      delta: "number (正数为恢复，负数为扣除)",
      part: "string (可选，当 stat='hp' 时指定部位)",
      reason: "string (可选原因)"
    }
  },
  {
    name: "add_clue",
    description: "将模组中已发现的线索录入线索板",
    parameters: {
      clueId: "string (线索ID)",
      title: "string (可选，线索标题)"
    }
  },
  {
    name: "update_npc_affection",
    description: "调整指定 NPC 对角色的好感度（-100 到 100）",
    parameters: {
      npcId: "string (NPC ID 或姓名)",
      delta: "number (正数为提升，负数为降低)",
      reason: "string (可选原因)"
    }
  },
  {
    name: "move_location",
    description: "移动角色当前所在场景位置",
    parameters: {
      location: "string (目标场景名称)"
    }
  },
  {
    name: "advance_chapter",
    description: "推进模组至下一章节并同步场景",
    parameters: {
      reason: "string (推进原因)"
    }
  },
  {
    name: "add_item",
    description: "向角色随身物品栏添加一件道具（兼容字符串或含简介/效果/分类的结构化对象）",
    parameters: {
      item: "string | { name, desc?, effect?, category? } (物品名称或结构化物品对象)",
      name: "string (可选，直接传入物品名称时使用)",
      desc: "string (可选，物品简介)",
      effect: "string (可选，物品机制效果)",
      category: "string (可选，分类如 '装备'|'道具'|'线索'|'强化'|'消耗品'|'杂物')"
    }
  },
  {
    name: "remove_item",
    description: "从角色随身物品栏移除一件道具（兼容字符串或结构化对象）",
    parameters: { item: "string | { name } (物品名称或结构化物品对象)" }
  },
  {
    name: "record_fact",
    description: "将关键已确认事件写入长期记忆事实表",
    parameters: { fact: "string (简洁的既定事实陈述)" }
  },
  {
    name: "equip_body_augment",
    description: "在角色指定解剖部位装备或附加护具、义体、铭刻、奇物等强化，提供持续效果与检定修正",
    parameters: {
      part: "'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg'（支持中文如 '躯干'/'右臂'）",
      name: "string (装备或强化名称，如 '护心玉符'、'义体螳螂刃'、'战术夹板')",
      effect: "string (简短中文效果说明)",
      bonus: "number (可选检定修正值，如 +1、+2 或 0)"
    }
  },
  {
    name: "remove_body_augment",
    description: "从角色指定解剖部位卸下或移除指定的装备、义体或附加强化",
    parameters: {
      part: "'head' | 'torso' | 'leftArm' | 'rightArm' | 'leftLeg' | 'rightLeg' | 'all'（可选）",
      name: "string (要移除的装备/强化名称或ID)"
    }
  },
  {
    name: "add_custom_resource",
    description: "为角色动态新增或更新一条当前世界观专属的自定义资源条（如灵力、污染度、机械过载、声望等）",
    parameters: {
      key: "string (资源唯一键名，如 'spirit'、'corruption')",
      label: "string (中文展示名称，如 '灵力'、'污染度')",
      max: "number (资源上限，正整数)",
      value: "number (当前初始值，默认等于 max)",
      color: "string (可选十六进制颜色，如 '#a855f7')"
    }
  },
  {
    name: "unlock_codex_entry",
    description: "在图鉴中动态解锁新遭遇或探明的世界观词条、人物、人物秘密、地点、线索或器物（迷雾模式解雾）",
    parameters: {
      category: "'world' | 'npcs' | 'npcSecrets' | 'locations' | 'clues' | 'items'",
      entryId: "string (词条ID或名称，如 NPC ID、地点名、线索ID、物品名或 'world_core')",
      label: "string (可选，用于在通知中展示的中文名称)"
    }
  },
  {
    name: "gain_exp",
    description: "【可选人物卡成长】仅当本局开启 enableCharacterGrowth 时，为角色发放经验值并自动处理升级与成长点",
    parameters: {
      amount: "number (正整数经验值，通常 10-80)",
      reason: "string (获取经验的原因，如 '击败阴影守卫'、'破解机关')"
    }
  }
];

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function rollExpression(rawExpr = "1d100") {
  const cleaned = String(rawExpr || "1d100")
    .replace(/\s+/g, "")
    .toLowerCase();

  const normalized = cleaned || "1d100";
  const termRegex = /([+-]?)(\d*d\d+|\d+)/g;
  const matches = [...normalized.matchAll(termRegex)];

  const reconstructed = matches.map((m) => m[0]).join("");
  if (matches.length === 0 || reconstructed !== normalized) {
    const fallbackRoll = randomInt(1, 100);
    return {
      expr: "1d100",
      rolls: [fallbackRoll],
      modifier: 0,
      total: fallbackRoll,
      text: `🎲 掷骰 1d100 = [${fallbackRoll}] → ${fallbackRoll}`
    };
  }

  const rolls = [];
  let diceTotal = 0;
  let modifier = 0;

  for (const match of matches) {
    const sign = match[1] === "-" ? -1 : 1;
    const token = match[2];

    if (token.includes("d")) {
      const [countStr, sidesStr] = token.split("d");
      const count = Math.min(100, Math.max(1, countStr ? parseInt(countStr, 10) : 1));
      const sides = Math.min(1000, Math.max(2, parseInt(sidesStr, 10) || 100));
      for (let i = 0; i < count; i++) {
        const val = randomInt(1, sides);
        rolls.push(sign * val);
        diceTotal += sign * val;
      }
    } else {
      modifier += sign * parseInt(token, 10);
    }
  }

  const total = diceTotal + modifier;
  const rollsDisplay = rolls.length > 0 ? `[${rolls.join(", ")}]` : "[]";
  const modDisplay = modifier > 0 ? ` + ${modifier}` : modifier < 0 ? ` - ${Math.abs(modifier)}` : "";
  const text = `🎲 掷骰 ${normalized} = ${rollsDisplay}${modDisplay} → ${total}`;

  return {
    expr: normalized,
    rolls,
    modifier,
    total,
    text
  };
}

export function universalCheck(attrLabel, attrValue = 5, bodyPenalty = 0, bonus = 0) {
  const label = String(attrLabel || "通用检定").trim();
  const rawVal = Number(attrValue);
  const safeVal = Number.isFinite(rawVal) ? rawVal : 5;
  // Normalize 1..10 TowerSim scale; gracefully scale down if a 11..100 stat is passed
  const scaledVal = safeVal > 12 ? Math.max(1, Math.min(10, Math.round(safeVal / 10))) : Math.max(1, Math.min(12, Math.round(safeVal)));
  const mod = Math.floor((scaledVal - 5) / 2);

  const pen = Math.max(0, Math.round(Number(bodyPenalty) || 0));
  const bon = Math.round(Number(bonus) || 0);

  const d1 = randomInt(1, 6);
  const d2 = randomInt(1, 6);
  const diceSum = d1 + d2;
  const total = diceSum + mod - pen + bon;

  let tier;
  let outcome;
  let passed;
  let partial = false;

  if ((d1 === 1 && d2 === 1) || total <= 3) {
    tier = "fumble";
    outcome = "大失败";
    passed = false;
  } else if (total <= 6) {
    tier = "fail";
    outcome = "失败";
    passed = false;
  } else if (total <= 9) {
    tier = "partial";
    outcome = "代价成功";
    passed = true;
    partial = true;
  } else if (total <= 11) {
    tier = "success";
    outcome = "成功";
    passed = true;
  } else {
    tier = "critical";
    outcome = "大成功";
    passed = true;
  }

  const modStr = mod > 0 ? ` + ${mod}(属性)` : mod < 0 ? ` - ${Math.abs(mod)}(属性)` : "";
  const penStr = pen > 0 ? ` - ${pen}(伤势减益)` : "";
  const bonStr = bon > 0 ? ` + ${bon}(修正)` : bon < 0 ? ` - ${Math.abs(bon)}(修正)` : "";
  const text = `🎲 【${label}】检定：2d6[${d1}, ${d2}]${modStr}${penStr}${bonStr} = ${total} → ${outcome}`;

  return {
    attrLabel: label,
    skillName: label,
    attrValue: scaledVal,
    mod,
    bodyPenalty: pen,
    bonus: bon,
    rolls: [d1, d2],
    diceSum,
    total,
    roll: total,
    target: 7,
    outcome,
    tier,
    passed,
    partial,
    text
  };
}

export function cocSkillCheck(skillName, skillValue, difficulty = "regular") {
  const name = String(skillName || "通用检定").trim();
  const value = Math.max(1, Math.min(99, Math.round(Number(skillValue) || 50)));
  const diff = ["regular", "hard", "extreme", "auto"].includes(difficulty) ? difficulty : "regular";

  if (diff === "auto") {
    return {
      skillName: name,
      skillValue: value,
      difficulty: diff,
      target: value,
      roll: 1,
      outcome: "自动成功",
      tier: "regular",
      passed: true,
      text: `🎲 【${name}】无需检定 → 自动成功`
    };
  }

  const regularTarget = value;
  const hardTarget = Math.max(1, Math.floor(value / 2));
  const extremeTarget = Math.max(1, Math.floor(value / 5));

  const target = diff === "extreme" ? extremeTarget : diff === "hard" ? hardTarget : regularTarget;
  const diffLabel = diff === "extreme" ? "极难" : diff === "hard" ? "困难" : "常规";
  const roll = randomInt(1, 100);

  let tier;
  let outcome;
  let passed;

  if (roll === 1) {
    tier = "critical";
    outcome = "大成功";
    passed = true;
  } else if (roll === 100 || (value < 50 && roll >= 96)) {
    tier = "fumble";
    outcome = "大失败";
    passed = false;
  } else if (roll > target) {
    tier = "fail";
    outcome = diff === "regular" ? "失败" : `失败（未达${diffLabel}阈值）`;
    passed = false;
  } else if (roll <= extremeTarget) {
    tier = "extreme";
    outcome = "极难成功";
    passed = true;
  } else if (roll <= hardTarget) {
    tier = "hard";
    outcome = "困难成功";
    passed = true;
  } else {
    tier = "regular";
    outcome = "成功";
    passed = true;
  }

  const text = `🎲 【${name}】检定（${diffLabel}，目标 ≤ ${target}）：掷出 ${roll} → ${outcome}`;

  return {
    skillName: name,
    skillValue: value,
    difficulty: diff,
    target,
    roll,
    outcome,
    tier,
    passed,
    text
  };
}

function resolveUniversalAttribute(session, moduleData, attrName) {
  const player = session?.player || {};
  const attrs = player.attributes || {};
  const skills = player.skills || {};
  const ruleAttrs = Array.isArray(moduleData?.ruleConfig?.attributes) ? moduleData.ruleConfig.attributes : [];
  const raw = String(attrName || "").trim();

  // 1. Match ruleConfig attributes by key or label
  for (const ra of ruleAttrs) {
    if (!ra) continue;
    if (
      ra.key === raw ||
      ra.label === raw ||
      (raw && ra.label && (ra.label.includes(raw) || raw.includes(ra.label))) ||
      (raw && ra.key && ra.key.toLowerCase() === raw.toLowerCase())
    ) {
      const val = Number.isFinite(Number(attrs[ra.key]))
        ? Number(attrs[ra.key])
        : Number.isFinite(Number(attrs[ra.label]))
          ? Number(attrs[ra.label])
          : Number(ra.defaultValue) || 5;
      return { key: ra.key, label: ra.label || ra.key, value: val };
    }
  }

  // 2. Direct match on player.attributes or player.skills
  if (raw in attrs) {
    return { key: raw, label: raw, value: Number(attrs[raw]) || 5 };
  }
  if (raw in skills) {
    return { key: raw, label: raw, value: Number(skills[raw]) || 5 };
  }
  for (const [sName, sVal] of Object.entries(skills)) {
    if (raw && (sName.includes(raw) || raw.includes(sName))) {
      return { key: sName, label: sName, value: Number(sVal) || 5 };
    }
  }

  // 3. Fallback Chinese aliases -> standard 6 TowerSim keys
  const fallbackMap = {
    体魄: "physique",
    力量: "physique",
    体质: "physique",
    格斗: "physique",
    敏捷: "agility",
    身法: "agility",
    潜行: "agility",
    闪避: "agility",
    感知: "perception",
    侦查: "perception",
    聆听: "perception",
    观察: "perception",
    意志: "will",
    理智: "will",
    定力: "will",
    社交: "social",
    说服: "social",
    心理学: "social",
    交涉: "social",
    专精: "craft",
    机械维修: "craft",
    图书馆使用: "craft",
    急救: "craft",
    考据: "craft"
  };

  const mappedKey = fallbackMap[raw];
  if (mappedKey) {
    const matchedRa = ruleAttrs.find((a) => a.key === mappedKey);
    const val = Number.isFinite(Number(attrs[mappedKey]))
      ? Number(attrs[mappedKey])
      : matchedRa
        ? Number(matchedRa.defaultValue) || 5
        : 5;
    return { key: mappedKey, label: matchedRa?.label || raw, value: val };
  }

  const firstAttr = ruleAttrs[0];
  if (firstAttr) {
    return {
      key: firstAttr.key,
      label: raw || firstAttr.label,
      value: Number(attrs[firstAttr.key]) || Number(firstAttr.defaultValue) || 5
    };
  }
  return { key: raw || "general", label: raw || "通用检定", value: 5 };
}

function resolveSkillValue(session, skillName) {
  const player = session?.player || {};
  const skills = player.skills || {};
  const attrs = player.attributes || {};
  const resources = player.resources || {};
  const key = String(skillName || "").trim();

  if (key in skills) {
    return { resolvedName: key, value: Number(skills[key]) || 50 };
  }

  for (const [sName, sVal] of Object.entries(skills)) {
    if (key && (sName.includes(key) || key.includes(sName))) {
      return { resolvedName: sName, value: Number(sVal) || 50 };
    }
  }

  const attrAliasMap = {
    力量: "STR",
    STR: "STR",
    敏捷: "DEX",
    DEX: "DEX",
    智力: "INT",
    灵感: "INT",
    INT: "INT",
    意志: "POW",
    POW: "POW",
    外貌: "APP",
    APP: "APP",
    教育: "EDU",
    知识: "EDU",
    EDU: "EDU"
  };

  if (key === "理智" || key.toUpperCase() === "SAN" || key === "理智检定") {
    const sanVal = Number(resources.san?.value ?? player.san) || 50;
    return { resolvedName: "理智(SAN)", value: sanVal };
  }

  const mappedAttr = attrAliasMap[key] || attrAliasMap[key.toUpperCase()];
  if (mappedAttr && mappedAttr in attrs) {
    return { resolvedName: `${key}(${mappedAttr})`, value: Number(attrs[mappedAttr]) || 50 };
  }

  return { resolvedName: key || "通用检定", value: 35 };
}

function resolveBodyPartKey(bodyParts, rawPart, mode = "damage") {
  const cleaned = String(rawPart || "").trim();
  const lowered = cleaned.toLowerCase();

  if (lowered === "all" || cleaned === "全部" || cleaned === "全身") {
    return "all";
  }

  if (lowered === "most_injured" || cleaned === "伤势最重" || (!cleaned && mode === "heal")) {
    let worstKey = "torso";
    let worstRatio = 2;
    for (const key of STANDARD_BODY_PART_KEYS) {
      const p = bodyParts[key];
      if (!p) continue;
      const r = (Number(p.hp) || 0) / Math.max(1, Number(p.maxHp) || 10);
      if (r < worstRatio) {
        worstRatio = r;
        worstKey = key;
      }
    }
    return worstKey;
  }

  if (lowered === "random" || cleaned === "随机") {
    return STANDARD_BODY_PART_KEYS[randomInt(0, STANDARD_BODY_PART_KEYS.length - 1)];
  }

  if (cleaned in bodyParts) return cleaned;
  if (lowered in BODY_PART_ALIASES) return BODY_PART_ALIASES[lowered];
  if (cleaned in BODY_PART_ALIASES) return BODY_PART_ALIASES[cleaned];

  for (const [alias, key] of Object.entries(BODY_PART_ALIASES)) {
    if (cleaned.includes(alias)) return key;
  }

  return "torso";
}

function resolveResourceEntry(session, rawKey) {
  const resources = session?.player?.resources;
  if (!resources || typeof resources !== "object") return null;
  const target = String(rawKey || "").trim();
  if (!target) return null;
  const lower = target.toLowerCase();

  if (target in resources) return { key: target, res: resources[target] };
  for (const [k, res] of Object.entries(resources)) {
    if (!res) continue;
    if (
      k.toLowerCase() === lower ||
      String(res.label || "").toLowerCase() === lower ||
      String(res.label || "").includes(target) ||
      target.includes(String(res.label || ""))
    ) {
      return { key: k, res };
    }
  }
  return null;
}

function findNpc(moduleData, npcRef) {
  const npcs = Array.isArray(moduleData?.npcs) ? moduleData.npcs : [];
  if (!npcRef) return null;
  const ref = String(npcRef).trim();
  return (
    npcs.find((n) => n.id === ref) ||
    npcs.find((n) => n.name === ref) ||
    npcs.find((n) => n.name && (n.name.includes(ref) || ref.includes(n.name))) ||
    null
  );
}

function findClue(moduleData, clueId, title) {
  const clues = Array.isArray(moduleData?.clues) ? moduleData.clues : [];
  if (clueId) {
    const byId = clues.find((c) => c.id === clueId);
    if (byId) return byId;
  }
  const ref = String(title || clueId || "").trim();
  if (!ref) return null;
  return (
    clues.find((c) => c.title === ref) ||
    clues.find((c) => c.title && (c.title.includes(ref) || ref.includes(c.title))) ||
    null
  );
}

function ensureSessionContainers(session) {
  if (!session.player) {
    session.player = {
      name: "登塔者",
      occupation: "探索者",
      traits: [],
      bodyParts: createDefaultBodyParts(),
      resources: {},
      attributes: {},
      skills: {},
      inventory: []
    };
  }
  if (!session.player.bodyParts || typeof session.player.bodyParts !== "object") {
    session.player.bodyParts = createDefaultBodyParts();
  } else {
    for (const part of Object.values(session.player.bodyParts)) {
      if (part && typeof part === "object" && !Array.isArray(part.augments)) {
        part.augments = [];
      }
    }
  }
  if (!session.player.resources || typeof session.player.resources !== "object") {
    session.player.resources = {};
  }
  if (!Array.isArray(session.player.traits)) session.player.traits = [];
  if (!Array.isArray(session.player.inventory)) session.player.inventory = [];
  if (!Array.isArray(session.discoveredClues)) session.discoveredClues = [];
  if (!session.npcStates || typeof session.npcStates !== "object") session.npcStates = {};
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
  }
  if (!Array.isArray(session.memory.turnSummaries)) session.memory.turnSummaries = [];
  if (typeof session.memory.longTermChronicle !== "string") session.memory.longTermChronicle = "";
  if (!Number.isFinite(Number(session.memory.lastLongTermSummaryTurn))) session.memory.lastLongTermSummaryTurn = 0;
  if (!Array.isArray(session.memory.longTermFacts)) session.memory.longTermFacts = [];
  if (!Array.isArray(session.memory.recentToolLogs)) session.memory.recentToolLogs = [];
  if (!Array.isArray(session.memory.webSearchLogs)) session.memory.webSearchLogs = [];
  if (!session.codexUnlocked || typeof session.codexUnlocked !== "object") {
    session.codexUnlocked = { world: [], npcs: [], npcSecrets: [], locations: [], clues: [], items: [] };
  }
  for (const cat of ["world", "npcs", "npcSecrets", "locations", "clues", "items"]) {
    if (!Array.isArray(session.codexUnlocked[cat])) {
      session.codexUnlocked[cat] = [];
    }
  }
  if (!session.growth || typeof session.growth !== "object") {
    session.growth = {
      level: 1,
      exp: 0,
      nextLevelExp: 100,
      skillPoints: 0,
      totalExp: 0,
      milestones: []
    };
  }
  if (!Array.isArray(session.growth.milestones)) {
    session.growth.milestones = [];
  }
}

const CLASSIC_PERCENTILE_ATTR_KEYS = new Set(["STR", "DEX", "CON", "SIZ", "APP", "INT", "POW", "EDU", "LUCK"]);

function ensureGrowthShape(session) {
  if (!session.growth || typeof session.growth !== "object") {
    session.growth = {
      level: 1,
      exp: 0,
      nextLevelExp: 100,
      skillPoints: 0,
      totalExp: 0,
      milestones: []
    };
  }
  const g = session.growth;
  g.level = Math.max(1, Math.round(Number(g.level) || 1));
  g.exp = Math.max(0, Math.round(Number(g.exp) || 0));
  g.nextLevelExp = Math.max(40, Math.round(Number(g.nextLevelExp) || 100 + (g.level - 1) * 40));
  g.skillPoints = Math.max(0, Math.round(Number(g.skillPoints) || 0));
  g.totalExp = Math.max(0, Math.round(Number(g.totalExp) || 0));
  if (!Array.isArray(g.milestones)) {
    g.milestones = [];
  }
  return g;
}

export function awardSessionExp(session, amount, reason = "") {
  if (!session || typeof session !== "object") {
    return { ok: false, gained: 0, leveledUp: false, message: "无效的会话对象" };
  }
  if (session.enableCharacterGrowth !== true) {
    return { ok: false, gained: 0, leveledUp: false, message: "本局未开启人物卡成长" };
  }
  const g = ensureGrowthShape(session);
  const gained = Math.max(0, Math.round(Number(amount) || 0));
  if (gained <= 0) {
    return {
      ok: false,
      gained: 0,
      leveledUp: false,
      level: g.level,
      exp: g.exp,
      nextLevelExp: g.nextLevelExp,
      skillPoints: g.skillPoints,
      message: "经验值须为正整数"
    };
  }

  g.exp += gained;
  g.totalExp += gained;

  let leveledUp = false;
  let levelsGained = 0;
  const turn = Math.max(0, Math.round(Number(session.turnCount) || 0));
  const cleanReason = String(reason || "").trim();

  while (g.exp >= g.nextLevelExp) {
    g.exp -= g.nextLevelExp;
    g.level += 1;
    g.skillPoints += 2;
    g.nextLevelExp = 100 + (g.level - 1) * 40;
    leveledUp = true;
    levelsGained += 1;
    g.milestones.push({
      turn,
      text: `升级至 Lv.${g.level}（获 +2 成长点）${cleanReason ? `｜契机：${cleanReason}` : ""}`
    });
  }

  if (g.milestones.length > 40) {
    g.milestones = g.milestones.slice(-40);
  }

  const reasonNote = cleanReason ? `（${cleanReason}）` : "";
  const message = leveledUp
    ? `✨ 获得 ${gained} 经验${reasonNote} → 连升 ${levelsGained} 级至 Lv.${g.level}！（+2×${levelsGained} 成长点，当前剩余 ${g.skillPoints} 点｜下级 ${g.exp}/${g.nextLevelExp}）`
    : `✨ 获得 ${gained} 经验${reasonNote}（Lv.${g.level} · ${g.exp}/${g.nextLevelExp}）`;

  return {
    ok: true,
    gained,
    leveledUp,
    level: g.level,
    exp: g.exp,
    nextLevelExp: g.nextLevelExp,
    skillPoints: g.skillPoints,
    message
  };
}

export function allocateGrowthPoint(session, attrKey) {
  if (!session || typeof session !== "object") {
    return { ok: false, attrKey: String(attrKey || ""), newValue: 0, remainingPoints: 0, message: "无效的会话对象" };
  }
  if (session.enableCharacterGrowth !== true) {
    return { ok: false, attrKey: String(attrKey || ""), newValue: 0, remainingPoints: 0, message: "本局未开启人物卡成长" };
  }
  const g = ensureGrowthShape(session);
  if (g.skillPoints <= 0) {
    return { ok: false, attrKey: String(attrKey || ""), newValue: 0, remainingPoints: 0, message: "当前没有可用的属性成长点" };
  }

  const attrs = session.player?.attributes;
  if (!attrs || typeof attrs !== "object") {
    return { ok: false, attrKey: String(attrKey || ""), newValue: 0, remainingPoints: g.skillPoints, message: "角色缺少属性栏数据" };
  }

  const rawKey = String(attrKey || "").trim();
  const matchedKey =
    rawKey in attrs
      ? rawKey
      : Object.keys(attrs).find((k) => k.toLowerCase() === rawKey.toLowerCase()) || null;

  if (!matchedKey) {
    return {
      ok: false,
      attrKey: rawKey,
      newValue: 0,
      remainingPoints: g.skillPoints,
      message: `未找到属性：${rawKey || "未知"}`
    };
  }

  const currentVal = Number(attrs[matchedKey]);
  const baseVal = Number.isFinite(currentVal) ? currentVal : 5;
  const isClassicScale = CLASSIC_PERCENTILE_ATTR_KEYS.has(matchedKey.toUpperCase()) || baseVal > 12;
  const cap = isClassicScale ? 90 : 10;
  const step = isClassicScale ? 5 : 1;

  if (baseVal >= cap) {
    return {
      ok: false,
      attrKey: matchedKey,
      newValue: baseVal,
      remainingPoints: g.skillPoints,
      message: `属性【${matchedKey}】已达成长上限（${cap}）`
    };
  }

  const newValue = Math.min(cap, Math.round(baseVal + step));
  attrs[matchedKey] = newValue;
  g.skillPoints -= 1;

  const turn = Math.max(0, Math.round(Number(session.turnCount) || 0));
  g.milestones.push({
    turn,
    text: `分配 1 点成长点：【${matchedKey}】${baseVal} → ${newValue}`
  });
  if (g.milestones.length > 40) {
    g.milestones = g.milestones.slice(-40);
  }

  return {
    ok: true,
    attrKey: matchedKey,
    newValue,
    remainingPoints: g.skillPoints,
    message: `✨ 属性成长：【${matchedKey}】${baseVal} → ${newValue}（剩余成长点：${g.skillPoints}）`
  };
}

export function executeToolCall(session, moduleData, toolName, args = {}) {
  if (!session || typeof session !== "object") {
    return { ok: false, summary: "无效的会话对象", mutated: false };
  }
  ensureSessionContainers(session);
  const safeArgs = args && typeof args === "object" ? args : {};

  switch (toolName) {
    case "roll_dice": {
      const expr = safeArgs.expr || safeArgs.expression || "2d6";
      const result = rollExpression(expr);
      return {
        ok: true,
        summary: result.text,
        mutated: false,
        detail: result
      };
    }

    case "universal_check": {
      const rawAttr = safeArgs.attrName || safeArgs.attr || safeArgs.skillName || "感知";
      const explicitBonus = Number(safeArgs.bonus) || 0;
      const augmentBonus = safeArgs.includeAugments === false ? 0 : computeBodyAugmentBonus(session.player.bodyParts);
      const totalBonus = explicitBonus + augmentBonus;
      const resolved = resolveUniversalAttribute(session, moduleData, rawAttr);
      const { penalty, sources } = computeBodyPenaltyForCheck(session.player.bodyParts, resolved.key || resolved.label);
      const result = universalCheck(resolved.label, resolved.value, penalty, totalBonus);
      const notes = [];
      if (sources.length > 0) notes.push(`受${sources.join("、")}影响`);
      if (augmentBonus !== 0) notes.push(`部位强化${augmentBonus > 0 ? "+" : ""}${augmentBonus}`);
      const sourceNote = notes.length > 0 ? `［${notes.join("；")}］` : "";
      return {
        ok: true,
        summary: `${result.text}${sourceNote}`,
        mutated: false,
        detail: { ...result, attrKey: resolved.key, penaltySources: sources, augmentBonus }
      };
    }

    case "skill_check": {
      const rawSkill = safeArgs.skillName || safeArgs.skill || "侦查";
      const difficulty = safeArgs.difficulty || "regular";
      const { resolvedName, value } = resolveSkillValue(session, rawSkill);
      // Apply severe anatomical debuff penalty gently into COC effective skill (-10 per penalty point) and augment bonus (+5 per point)
      const { penalty, sources } = computeBodyPenaltyForCheck(session.player.bodyParts, resolvedName);
      const augmentBonus = safeArgs.includeAugments === false ? 0 : computeBodyAugmentBonus(session.player.bodyParts);
      const adjustedVal = Math.max(5, Math.min(99, value - penalty * 10 + augmentBonus * 5));
      const result = cocSkillCheck(resolvedName, adjustedVal, difficulty);
      const notes = [];
      if (penalty > 0) notes.push(`受${sources.join("、")}影响，阈值-${penalty * 10}`);
      if (augmentBonus !== 0) notes.push(`部位强化，阈值${augmentBonus > 0 ? "+" : ""}${augmentBonus * 5}`);
      const sourceNote = notes.length > 0 ? `［${notes.join("；")}］` : "";
      return {
        ok: true,
        summary: `${result.text}${sourceNote}`,
        mutated: false,
        detail: { ...result, bodyPenalty: penalty, penaltySources: sources, augmentBonus }
      };
    }

    case "damage_body_part": {
      const bodyParts = session.player.bodyParts;
      const partKey = resolveBodyPartKey(bodyParts, safeArgs.part, "damage");
      const amount = Math.max(1, Math.round(Math.abs(Number(safeArgs.amount) || 2)));
      const reasonStr = safeArgs.reason ? `（${safeArgs.reason}）` : "";

      if (partKey === "all") {
        const summaries = [];
        let mutated = false;
        for (const k of STANDARD_BODY_PART_KEYS) {
          const part = bodyParts[k];
          if (!part) continue;
          const prev = Number(part.hp) || 0;
          part.hp = Math.max(0, prev - amount);
          const ev = evaluateBodyPartState(part);
          if (part.hp !== prev) mutated = true;
          summaries.push(`${part.label} ${prev}→${part.hp}(${ev.statusLabel})`);
        }
        return {
          ok: true,
          summary: `🩸 全身受创 -${amount}${reasonStr}：${summaries.join(" / ")}`,
          mutated,
          detail: { part: "all", amount }
        };
      }

      const part = bodyParts[partKey] || bodyParts.torso;
      const prevHp = Number(part.hp) || 0;
      const prevStatus = part.status || "healthy";
      part.hp = Math.max(0, prevHp - amount);
      const evalRes = evaluateBodyPartState(part);
      const debuffText = evalRes.debuffs.length > 0 ? `｜减益：${evalRes.debuffs[0]}` : "";
      return {
        ok: true,
        summary: `🩸 部位受创【${part.label}】${prevHp} → ${part.hp}/${part.maxHp}（-${prevHp - part.hp}）｜状态：${evalRes.statusLabel}${debuffText}${reasonStr}`,
        mutated: part.hp !== prevHp || evalRes.status !== prevStatus,
        detail: {
          part: part.key,
          label: part.label,
          prevHp,
          hp: part.hp,
          maxHp: part.maxHp,
          status: evalRes.status,
          statusLabel: evalRes.statusLabel,
          debuffs: evalRes.debuffs
        }
      };
    }

    case "heal_body_part": {
      const bodyParts = session.player.bodyParts;
      const partKey = resolveBodyPartKey(bodyParts, safeArgs.part || "most_injured", "heal");
      const amount = Math.max(1, Math.round(Math.abs(Number(safeArgs.amount) || 3)));
      const reasonStr = safeArgs.reason ? `（${safeArgs.reason}）` : "";

      if (partKey === "all") {
        const healedParts = [];
        let mutated = false;
        for (const k of STANDARD_BODY_PART_KEYS) {
          const part = bodyParts[k];
          if (!part) continue;
          const prev = Number(part.hp) || 0;
          part.hp = Math.min(part.maxHp, prev + amount);
          const ev = evaluateBodyPartState(part);
          if (part.hp !== prev) {
            mutated = true;
            healedParts.push(`${part.label} ${prev}→${part.hp}(${ev.statusLabel})`);
          }
        }
        return {
          ok: true,
          summary:
            healedParts.length > 0
              ? `💚 全身休整恢复${reasonStr}：${healedParts.join(" / ")}`
              : `💚 各部位当前均已完好${reasonStr}`,
          mutated,
          detail: { part: "all", amount }
        };
      }

      const part = bodyParts[partKey] || bodyParts.torso;
      const prevHp = Number(part.hp) || 0;
      const prevDebuffs = Array.isArray(part.debuffs) ? [...part.debuffs] : [];
      part.hp = Math.min(part.maxHp, prevHp + amount);
      const evalRes = evaluateBodyPartState(part);
      const clearedNote =
        prevDebuffs.length > 0 && evalRes.debuffs.length === 0
          ? "｜已解除伤势减益"
          : evalRes.debuffs.length > 0
            ? `｜当前：${evalRes.debuffs[0]}`
            : "";
      return {
        ok: true,
        summary: `💚 部位治疗【${part.label}】${prevHp} → ${part.hp}/${part.maxHp}（+${part.hp - prevHp}）｜状态：${evalRes.statusLabel}${clearedNote}${reasonStr}`,
        mutated: part.hp !== prevHp,
        detail: {
          part: part.key,
          label: part.label,
          prevHp,
          hp: part.hp,
          maxHp: part.maxHp,
          status: evalRes.status,
          statusLabel: evalRes.statusLabel,
          debuffs: evalRes.debuffs
        }
      };
    }

    case "update_resource": {
      const rawKey = safeArgs.resourceKey || safeArgs.key || safeArgs.resource || "";
      const delta = Math.round(Number(safeArgs.delta) || 0);
      const reasonStr = safeArgs.reason ? `（${safeArgs.reason}）` : "";

      const found = resolveResourceEntry(session, rawKey);
      if (!found) {
        return {
          ok: false,
          summary: `未找到对应资源条：${rawKey || "未知"}`,
          mutated: false
        };
      }

      const { key, res } = found;
      const prev = Number(res.value) || 0;
      const maxVal = Math.max(1, Number(res.max) || 100);
      const next = Math.max(0, Math.min(maxVal, prev + delta));
      res.value = next;

      // Sync legacy v1 fields if san/mp exist on player
      if (key === "san" && typeof session.player.san === "number") session.player.san = next;
      if (key === "mp" && typeof session.player.mp === "number") session.player.mp = next;

      const actualDelta = next - prev;
      const signStr = actualDelta >= 0 ? `+${actualDelta}` : `${actualDelta}`;
      return {
        ok: true,
        summary: `⚡ ${res.label || key} ${prev} → ${next}/${maxVal}（${signStr}）${reasonStr}`,
        mutated: actualDelta !== 0,
        detail: { resourceKey: key, label: res.label || key, prev, next, max: maxVal, delta: actualDelta }
      };
    }

    case "web_search": {
      return {
        ok: true,
        summary: `🌐 联网检索【${safeArgs.query || ""}】已交由引擎异步执行`,
        mutated: false,
        asyncRequired: true,
        detail: { query: safeArgs.query || "", purpose: safeArgs.purpose || "" }
      };
    }

    case "update_stat": {
      // Backward-compatible v1 alias: hp -> bodyPart, san/mp -> resources
      const rawStat = String(safeArgs.stat || "").trim().toLowerCase();
      const delta = Math.round(Number(safeArgs.delta) || 0);
      const reason = safeArgs.reason || "";

      if (["hp", "生命", "生命值", "体力"].includes(rawStat)) {
        if (delta < 0) {
          return executeToolCall(session, moduleData, "damage_body_part", {
            part: safeArgs.part || "torso",
            amount: Math.abs(delta),
            reason
          });
        }
        return executeToolCall(session, moduleData, "heal_body_part", {
          part: safeArgs.part || "most_injured",
          amount: Math.max(1, delta),
          reason
        });
      }

      const mappedResKey =
        ["san", "理智", "理智值"].includes(rawStat)
          ? "san"
          : ["mp", "魔法", "魔法值", "魔力"].includes(rawStat)
            ? "mp"
            : rawStat;

      const resCheck = resolveResourceEntry(session, mappedResKey);
      if (resCheck) {
        return executeToolCall(session, moduleData, "update_resource", {
          resourceKey: resCheck.key,
          delta,
          reason
        });
      }

      // If resource doesn't exist (e.g. SAN loss in a TowerSim module with stamina/resonance), map to first mental/secondary resource
      const resourceKeys = Object.keys(session.player.resources || {});
      if (resourceKeys.length > 0) {
        const fallbackKey = resourceKeys.includes("focus")
          ? "focus"
          : resourceKeys.includes("resonance")
            ? "resonance"
            : resourceKeys[0];
        return executeToolCall(session, moduleData, "update_resource", {
          resourceKey: fallbackKey,
          delta: fallbackKey === "resonance" ? -delta : delta,
          reason
        });
      }

      return { ok: false, summary: `未知属性或资源：${safeArgs.stat}`, mutated: false };
    }

    case "add_clue": {
      const clue = findClue(moduleData, safeArgs.clueId || safeArgs.id, safeArgs.title);
      if (!clue) {
        return {
          ok: false,
          summary: `未找到对应线索：${safeArgs.clueId || safeArgs.title || "未知"}`,
          mutated: false
        };
      }
      if (session.discoveredClues.includes(clue.id)) {
        return {
          ok: true,
          summary: `📌 线索【${clue.title}】已记录在案`,
          mutated: false,
          detail: { clueId: clue.id, title: clue.title, alreadyHad: true }
        };
      }
      session.discoveredClues.push(clue.id);
      return {
        ok: true,
        summary: `🔍 发现新线索：【${clue.title}】`,
        mutated: true,
        detail: { clueId: clue.id, title: clue.title }
      };
    }

    case "update_npc_affection": {
      const npc = findNpc(moduleData, safeArgs.npcId || safeArgs.npc || safeArgs.name);
      if (!npc) {
        return {
          ok: false,
          summary: `未找到目标 NPC：${safeArgs.npcId || safeArgs.name || "未知"}`,
          mutated: false
        };
      }
      if (!session.npcStates[npc.id]) {
        session.npcStates[npc.id] = {
          location: npc.initialLocation || session.currentLocation,
          affection: Number(npc.affection) || 0,
          knownFacts: Array.isArray(npc.knownFacts) ? [...npc.knownFacts] : [],
          alive: true
        };
      }
      const delta = Math.round(Number(safeArgs.delta) || 0);
      const prev = Number(session.npcStates[npc.id].affection) || 0;
      const next = Math.max(-100, Math.min(100, prev + delta));
      session.npcStates[npc.id].affection = next;
      const actualDelta = next - prev;
      const signStr = actualDelta >= 0 ? `+${actualDelta}` : `${actualDelta}`;
      const reasonStr = safeArgs.reason ? `（${safeArgs.reason}）` : "";
      return {
        ok: true,
        summary: `💬 ${npc.name} 好感度 ${prev} → ${next}（${signStr}）${reasonStr}`,
        mutated: actualDelta !== 0,
        detail: { npcId: npc.id, name: npc.name, prev, next, delta: actualDelta }
      };
    }

    case "move_location": {
      const rawLoc = String(safeArgs.location || "").trim();
      if (!rawLoc) {
        return { ok: false, summary: "未指定目标地点", mutated: false };
      }

      const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
      const matchedChapterIdx = chapters.findIndex(
        (ch) => ch.location === rawLoc || (ch.location && (ch.location.includes(rawLoc) || rawLoc.includes(ch.location)))
      );
      const targetLoc = matchedChapterIdx >= 0 ? chapters[matchedChapterIdx].location : rawLoc;
      const prevLoc = session.currentLocation;

      if (prevLoc === targetLoc) {
        return {
          ok: true,
          summary: `📍 当前已身处【${targetLoc}】`,
          mutated: false,
          detail: { prevLoc, location: targetLoc }
        };
      }

      session.currentLocation = targetLoc;
      if (matchedChapterIdx > session.currentChapterIndex) {
        session.currentChapterIndex = matchedChapterIdx;
      }
      return {
        ok: true,
        summary: `🧭 场景移动：【${prevLoc}】 → 【${targetLoc}】`,
        mutated: true,
        detail: { prevLoc, location: targetLoc }
      };
    }

    case "advance_chapter": {
      const chapters = Array.isArray(moduleData?.chapters) ? moduleData.chapters : [];
      if (chapters.length === 0) {
        return { ok: false, summary: "当前模组没有章节数据", mutated: false };
      }
      const nextIdx = Math.min(chapters.length - 1, (Number(session.currentChapterIndex) || 0) + 1);
      if (nextIdx === session.currentChapterIndex) {
        return {
          ok: true,
          summary: `📖 已处于最终章：${chapters[nextIdx].title}`,
          mutated: false,
          detail: { chapterIndex: nextIdx, title: chapters[nextIdx].title }
        };
      }
      session.currentChapterIndex = nextIdx;
      const nextChapter = chapters[nextIdx];
      if (nextChapter.location) {
        session.currentLocation = nextChapter.location;
      }
      const fact = `剧情推进至【${nextChapter.title}】（地点：${nextChapter.location}）`;
      if (!session.memory.longTermFacts.includes(fact)) {
        session.memory.longTermFacts.push(fact);
      }
      return {
        ok: true,
        summary: `📖 章节推进 → ${nextChapter.title}（${nextChapter.location}）`,
        mutated: true,
        detail: { chapterIndex: nextIdx, title: nextChapter.title, location: nextChapter.location }
      };
    }

    case "add_item": {
      let candidate = null;
      if (safeArgs.item && typeof safeArgs.item === "object") {
        candidate = {
          ...safeArgs.item,
          name: getInventoryItemName(safeArgs.item) || getInventoryItemName(safeArgs.name),
          desc: safeArgs.item.desc ?? safeArgs.item.description ?? safeArgs.desc ?? safeArgs.description,
          effect: safeArgs.item.effect ?? safeArgs.effect,
          category: safeArgs.item.category ?? safeArgs.category
        };
      } else {
        const rawName = getInventoryItemName(safeArgs.item ?? safeArgs.name ?? safeArgs.label ?? safeArgs.title);
        if (rawName) {
          candidate = {
            name: rawName,
            desc: safeArgs.desc ?? safeArgs.description,
            effect: safeArgs.effect,
            category: safeArgs.category
          };
        }
      }
      const normalizedItem = normalizeInventoryItem(candidate);
      if (!normalizedItem) {
        return { ok: false, summary: "物品名称不能为空", mutated: false };
      }

      const existingIdx = session.player.inventory.findIndex(
        (entry) => getInventoryItemName(entry) === normalizedItem.name
      );
      if (existingIdx >= 0) {
        const existingObj = normalizeInventoryItem(session.player.inventory[existingIdx]);
        const merged = existingObj
          ? {
              name: normalizedItem.name,
              desc:
                safeArgs.desc || safeArgs.description || (safeArgs.item && typeof safeArgs.item === "object" && (safeArgs.item.desc || safeArgs.item.description))
                  ? normalizedItem.desc
                  : existingObj.desc,
              effect:
                safeArgs.effect || (safeArgs.item && typeof safeArgs.item === "object" && safeArgs.item.effect)
                  ? normalizedItem.effect
                  : existingObj.effect,
              category:
                safeArgs.category || (safeArgs.item && typeof safeArgs.item === "object" && safeArgs.item.category)
                  ? normalizedItem.category
                  : existingObj.category
            }
          : normalizedItem;
        session.player.inventory[existingIdx] = merged;
        return {
          ok: true,
          summary: `🎒 物品栏中已有【${normalizedItem.name}】`,
          mutated: false,
          detail: { item: merged }
        };
      }

      session.player.inventory.push(normalizedItem);
      const catTag = normalizedItem.category ? `（${normalizedItem.category}）` : "";
      return {
        ok: true,
        summary: `🎒 获得物品：【${normalizedItem.name}】${catTag}`,
        mutated: true,
        detail: { item: normalizedItem }
      };
    }

    case "remove_item": {
      const targetName = getInventoryItemName(
        safeArgs.item ?? safeArgs.name ?? safeArgs.label ?? safeArgs.title
      );
      if (!targetName) {
        return { ok: false, summary: "未指定要移除的物品", mutated: false };
      }
      let idx = session.player.inventory.findIndex(
        (entry) => getInventoryItemName(entry) === targetName
      );
      if (idx < 0) {
        idx = session.player.inventory.findIndex((entry) => {
          const entryName = getInventoryItemName(entry);
          return entryName && (entryName.includes(targetName) || targetName.includes(entryName));
        });
      }
      if (idx < 0) {
        return { ok: false, summary: `物品栏中未找到【${targetName}】`, mutated: false };
      }
      const removed = session.player.inventory.splice(idx, 1)[0];
      const removedName = getInventoryItemName(removed) || targetName;
      return {
        ok: true,
        summary: `🎒 消耗/移除物品：【${removedName}】`,
        mutated: true,
        detail: { item: normalizeInventoryItem(removed) || removedName, name: removedName }
      };
    }

    case "record_fact": {
      const fact = String(safeArgs.fact || "").trim();
      if (!fact) {
        return { ok: false, summary: "空事实无法写入长期记忆", mutated: false };
      }
      if (session.memory.longTermFacts.includes(fact)) {
        return { ok: true, summary: `📝 长期记忆中已存在该记录`, mutated: false };
      }
      session.memory.longTermFacts.push(fact);
      return {
        ok: true,
        summary: `📝 记入长期记忆：${fact}`,
        mutated: true,
        detail: { fact }
      };
    }

    case "equip_body_augment": {
      const bodyParts = session.player.bodyParts;
      const rawPartKey = resolveBodyPartKey(bodyParts, safeArgs.part || "torso", "damage");
      const partKey = rawPartKey === "all" ? "torso" : rawPartKey;
      const part = bodyParts[partKey] || bodyParts.torso;
      const name = String(safeArgs.name || "").trim();
      if (!name) {
        return { ok: false, summary: "部位装备/强化名称不能为空", mutated: false };
      }
      if (!Array.isArray(part.augments)) part.augments = [];

      const effect = String(safeArgs.effect || "").trim();
      const bonus = Number.isFinite(Number(safeArgs.bonus))
        ? Math.max(-3, Math.min(4, Math.round(Number(safeArgs.bonus))))
        : 0;

      const existingIdx = part.augments.findIndex(
        (a) => a && (a.name === name || (safeArgs.id && a.id === safeArgs.id))
      );

      let augment;
      let isUpdate = false;
      if (existingIdx >= 0) {
        isUpdate = true;
        augment = {
          id: part.augments[existingIdx].id || `aug_${part.key}_${Date.now()}`,
          name,
          effect: effect || part.augments[existingIdx].effect || "",
          bonus
        };
        part.augments[existingIdx] = augment;
      } else {
        augment = {
          id: String(safeArgs.id || `aug_${part.key}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`),
          name,
          effect,
          bonus
        };
        part.augments.push(augment);
      }

      const bonusStr = bonus !== 0 ? `（检定 ${bonus > 0 ? "+" : ""}${bonus}）` : "";
      const effectStr = augment.effect ? `：${augment.effect}` : "";
      return {
        ok: true,
        summary: `🛡️ 部位【${part.label}】${isUpdate ? "更新" : "装备"}「${augment.name}」${bonusStr}${effectStr}`,
        mutated: true,
        detail: { part: part.key, partLabel: part.label, augment, isUpdate }
      };
    }

    case "remove_body_augment": {
      const bodyParts = session.player.bodyParts;
      const targetName = String(safeArgs.name || safeArgs.id || "").trim();
      if (!targetName) {
        return { ok: false, summary: "未指定要卸下的部位装备名称", mutated: false };
      }

      const candidateKeys = [];
      if (safeArgs.part && String(safeArgs.part).trim().toLowerCase() !== "all") {
        const resolvedKey = resolveBodyPartKey(bodyParts, safeArgs.part, "damage");
        if (resolvedKey && resolvedKey !== "all" && bodyParts[resolvedKey]) {
          candidateKeys.push(resolvedKey);
        }
      }
      for (const k of [...STANDARD_BODY_PART_KEYS, ...Object.keys(bodyParts)]) {
        if (!candidateKeys.includes(k) && bodyParts[k]) {
          candidateKeys.push(k);
        }
      }

      for (const k of candidateKeys) {
        const part = bodyParts[k];
        if (!part || !Array.isArray(part.augments)) continue;
        const idx = part.augments.findIndex(
          (a) =>
            a &&
            (a.id === targetName ||
              a.name === targetName ||
              (a.name && (a.name.includes(targetName) || targetName.includes(a.name))))
        );
        if (idx >= 0) {
          const [removed] = part.augments.splice(idx, 1);
          return {
            ok: true,
            summary: `🛡️ 已从部位【${part.label}】卸下「${removed.name}」`,
            mutated: true,
            detail: { part: part.key, partLabel: part.label, augment: removed }
          };
        }
      }

      return {
        ok: false,
        summary: `未在任何部位找到装备「${targetName}」`,
        mutated: false
      };
    }

    case "add_custom_resource": {
      const rawLabel = String(safeArgs.label || safeArgs.name || "").trim();
      const rawKey = String(safeArgs.key || "").trim();
      const key =
        rawKey ||
        (rawLabel
          ? `res_${rawLabel.replace(/[^\w\u4e00-\u9fa5]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24) || Date.now()}`
          : "");
      if (!key) {
        return { ok: false, summary: "自定义资源条缺少 key 或 label", mutated: false };
      }

      const label = rawLabel || key;
      const max = Math.max(1, Math.round(Number(safeArgs.max) || 10));
      const rawVal = Number.isFinite(Number(safeArgs.value)) ? Math.round(Number(safeArgs.value)) : max;
      const value = Math.max(0, Math.min(max, rawVal));
      const color = String(safeArgs.color || "#38bdf8").trim() || "#38bdf8";

      const existed = Boolean(session.player.resources[key]);
      session.player.resources[key] = {
        key,
        label,
        value,
        max,
        color
      };

      return {
        ok: true,
        summary: `✨ ${existed ? "更新" : "新增"}自定义资源条【${label}】${value}/${max}`,
        mutated: true,
        detail: { key, label, value, max, color, existed }
      };
    }

    case "unlock_codex_entry": {
      const rawCat = String(safeArgs.category || "").trim();
      const categoryAliasMap = {
        world: "world",
        lore: "world",
        npcs: "npcs",
        npc: "npcs",
        npcSecrets: "npcSecrets",
        npcsecrets: "npcSecrets",
        npc_secrets: "npcSecrets",
        secret: "npcSecrets",
        secrets: "npcSecrets",
        locations: "locations",
        location: "locations",
        clues: "clues",
        clue: "clues",
        items: "items",
        item: "items"
      };
      const category = categoryAliasMap[rawCat] || categoryAliasMap[rawCat.toLowerCase()] || null;
      if (!category) {
        return {
          ok: false,
          summary: `未知的图鉴分类：${rawCat || "空"}`,
          mutated: false
        };
      }

      const entryId = String(safeArgs.entryId || safeArgs.id || safeArgs.label || "").trim();
      if (!entryId) {
        return { ok: false, summary: "图鉴条目 ID 不能为空", mutated: false };
      }

      const label = String(safeArgs.label || entryId).trim();
      const bucket = session.codexUnlocked[category];
      if (bucket.includes(entryId)) {
        return {
          ok: true,
          summary: `📖 图鉴【${label}】已在收录中`,
          mutated: false,
          detail: { category, entryId, label, alreadyUnlocked: true }
        };
      }

      bucket.push(entryId);
      return {
        ok: true,
        summary: `📖 图鉴解锁：【${label}】`,
        mutated: true,
        detail: { category, entryId, label, newlyUnlocked: true }
      };
    }

    case "gain_exp": {
      const amount = Number(safeArgs.amount ?? safeArgs.exp ?? 0);
      const reason = String(safeArgs.reason || "").trim();
      const res = awardSessionExp(session, amount, reason);
      return {
        ok: res.ok,
        summary: res.message,
        mutated: Boolean(res.ok && res.gained > 0),
        detail: res
      };
    }

    default:
      return {
        ok: false,
        summary: `未知工具调用：${toolName}`,
        mutated: false
      };
  }
}
