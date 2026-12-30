/**
 * characters.js — Character definitions, skill parameters, emotes, and 5 PVE stages.
 */

export const CHARACTER_ORDER = ['penguin', 'tuxedo', 'orange', 'suneo'];

export const CHARACTERS = {
  penguin: {
    id: 'penguin',
    name: '小企鵝',
    title: '極地小軍師',
    maxHp: 105,
    windFactor: 0.5,        // 風影響減半
    speedMultiplier: 1.0,
    knockbackResist: 1.0,
    predictSteps: 58,       // 常駐角色中最長預測線
    regenPerTurn: 0,
    secret: false,
    palette: {
      primary: '#7cc7f7',
      secondary: '#f4fbff',
      accent: '#ff6b6b',
      tankBody: '#6ab7eb',
      tankTrim: '#d9f2ff',
      badgeBg: '#e4f5ff',
    },
    passiveDesc: '風阻減半、常駐角色最長預測線',
    skills: {
      basic: {
        id: 'basic',
        name: '雪球砲',
        shortName: '普攻',
        icon: '❄️',
        desc: '無限使用，穩定的雪球砲彈。',
        damage: 18,
        radius: 46,
        crater: 34,
        coverMultiplier: 1.0,
        knockback: 1.0,
      },
      signature: {
        id: 'signature',
        name: '極地冰晶飛彈',
        shortName: '冰晶飛彈',
        icon: '🧊',
        cooldown: 2,
        desc: '範圍冰凍傷害，凍結敵方下一回合並大幅降低準度與力道。',
        damage: 24,
        radius: 74,
        crater: 42,
        coverMultiplier: 1.0,
        knockback: 1.1,
        appliesFreeze: true,
      },
      awakening: {
        id: 'awakening',
        name: '絕對零度暴風雪',
        shortName: '暴風雪',
        icon: '🌨️',
        desc: 'HP 嚴格低於 40% 解鎖（每場 1 次）：全畫面暴風雪傷敵，並獲得一次吸收 50% 傷害的冰盾。',
        damage: 30,
        radius: 0,
        crater: 18,
        fullScreen: true,
        grantsIceShield: true,
      },
    },
  },

  tuxedo: {
    id: 'tuxedo',
    name: '賓士貓',
    title: '暗夜快槍俠',
    maxHp: 90,
    windFactor: 1.0,
    speedMultiplier: 1.28,  // 最快砲速
    knockbackResist: 1.0,
    predictSteps: 34,
    regenPerTurn: 0,
    secret: false,
    palette: {
      primary: '#2f323b',
      secondary: '#fcfcfc',
      accent: '#e8435b',
      tankBody: '#393d49',
      tankTrim: '#f2f4f8',
      badgeBg: '#eef0f6',
    },
    passiveDesc: '全場最快砲彈速度',
    skills: {
      basic: {
        id: 'basic',
        name: '紳士快彈',
        shortName: '普攻',
        icon: '🎩',
        desc: '無限使用，高速直射砲彈。',
        damage: 17,
        radius: 42,
        crater: 30,
        coverMultiplier: 1.0,
        knockback: 0.95,
      },
      signature: {
        id: 'signature',
        name: '黑白雙煞三連彈',
        shortName: '三連分裂',
        icon: '🐾',
        cooldown: 2,
        desc: '飛行途中點擊戰鬥畫面，分裂為兩黑一白三連俯衝覆蓋轟炸！',
        damage: 20,          // 未分裂時傷害
        splitDamage: 14,     // 分裂後每顆傷害 (x3)
        radius: 48,
        crater: 34,
        coverMultiplier: 1.0,
        knockback: 0.85,
        splittable: true,
      },
      awakening: {
        id: 'awakening',
        name: '暗夜七連影',
        shortName: '七連影',
        icon: '🌙',
        desc: 'HP 嚴格低於 40% 解鎖（每場 1 次）：發射 5 顆高速追蹤微偏光球，可繞過部分掩體！',
        damage: 8,           // 每顆光球傷害 (x5 = 40)
        orbCount: 5,
        radius: 36,
        crater: 20,
        homingOrbs: true,
      },
    },
  },

  orange: {
    id: 'orange',
    name: '橘貓',
    title: '重裝大胃王',
    maxHp: 125,
    windFactor: 1.0,
    speedMultiplier: 0.94,
    knockbackResist: 0.35,  // 抗擊退（僅受 35% 擊退位移）
    predictSteps: 34,
    regenPerTurn: 0,
    secret: false,
    palette: {
      primary: '#f59e42',
      secondary: '#fff2d9',
      accent: '#d96b27',
      tankBody: '#ef8f32',
      tankTrim: '#ffe0a8',
      badgeBg: '#fff3df',
    },
    passiveDesc: '超高血量 125、強效抗擊退',
    skills: {
      basic: {
        id: 'basic',
        name: '魚乾砲彈',
        shortName: '普攻',
        icon: '🐟',
        desc: '無限使用，厚實沉重的魚乾砲彈。',
        damage: 19,
        radius: 48,
        crater: 38,
        coverMultiplier: 1.1,
        knockback: 1.25,
      },
      signature: {
        id: 'signature',
        name: '超大罐頭泰山壓頂',
        shortName: '超大罐頭',
        icon: '🥫',
        cooldown: 2,
        desc: '巨型罐頭對掩體雙倍破壞、強力震飛敵方，並恢復自身 15 HP。',
        damage: 24,
        radius: 70,
        crater: 54,
        coverMultiplier: 2.0,
        knockback: 2.4,
        healSelf: 15,
      },
      awakening: {
        id: 'awakening',
        name: '暴食大橘砸地',
        shortName: '大橘砸地',
        icon: '💥',
        desc: 'HP 嚴格低於 40% 解鎖（每場 1 次）：天降巨罐造成深坑與高額傷害，並恢復 25 HP。',
        damage: 36,
        radius: 88,
        crater: 78,
        coverMultiplier: 2.2,
        knockback: 2.8,
        healSelf: 25,
        skyDrop: true,
      },
    },
  },

  suneo: {
    id: 'suneo',
    name: '小夫',
    title: '黃金科技皇者',
    maxHp: 120,             // 40% = 48.0 整數門檻
    windFactor: 0,          // 完全無視風
    speedMultiplier: 1.18,
    knockbackResist: 0.85,
    predictSteps: 95,       // 全場超長預測線
    regenPerTurn: 5,        // 每自己回合恢復 5 HP
    secret: true,
    palette: {
      primary: '#f6c945',
      secondary: '#1f232c',
      accent: '#fff1a8',
      tankBody: '#242933',
      tankTrim: '#f3c642',
      badgeBg: '#fff8db',
    },
    passiveDesc: '無視風向、超長預測線、每回合自動回血 +5 HP',
    skills: {
      basic: {
        id: 'basic',
        name: '黃金閃電砲',
        shortName: '普攻',
        icon: '⚡',
        desc: '無限使用，黑金科技戰車發射的金色閃電彈。',
        damage: 20,
        radius: 48,
        crater: 36,
        coverMultiplier: 1.15,
        knockback: 1.0,
        lightning: true,
      },
      signature: {
        id: 'signature',
        name: '黃金軌道衛星砲',
        shortName: '軌道衛星砲',
        icon: '🛰️',
        cooldown: 2,
        desc: '定位信標落地觸發垂直雷射，貫穿全部掩體！招牌技傷害與範圍最高。',
        damage: 34,         // 全角招牌技最高傷害
        radius: 96,         // 全角招牌技最大範圍
        crater: 66,
        coverMultiplier: 3.0,
        knockback: 1.4,
        beaconLaser: true,
        piercesAllCover: true,
      },
      awakening: {
        id: 'awakening',
        name: '皇者領域・雙星天罰',
        shortName: '雙星天罰',
        icon: '👑',
        desc: 'HP 嚴格低於 40% 解鎖（每場 1 次）：降下雙束黃金雷射貫穿掩體，並恢復 30 HP。',
        damage: 22,         // 每束 22 (雙束最高 44)
        beamCount: 2,
        radius: 82,
        crater: 60,
        coverMultiplier: 3.0,
        knockback: 1.5,
        healSelf: 30,
        twinLaser: true,
        piercesAllCover: true,
      },
    },
  },
};

export const EMOTES = [
  { id: 'taunt', label: '挑釁眨眼', emoji: '😜', text: '略略略~' },
  { id: 'cry', label: '哭哭', emoji: '😭', text: '嗚嗚嗚...' },
  { id: 'thumbs', label: '比讚', emoji: '👍', text: '水啦！' },
  { id: 'shock', label: '驚呆', emoji: '😱', text: '蛤！？' },
];

export const PVE_STAGES = [
  {
    id: 1,
    name: '第一關：奶油餅乾丘',
    subtitle: '新手暖身・微風草坡',
    enemyChar: 'penguin',
    theme: 'meadow',
    terrainPreset: 'gentle',
    windMax: 3,
    aiSkill: {
      angleJitter: 0.12,
      powerJitter: 0.11,
      useSignatureChance: 0.35,
      useAwakeningChance: 0.6,
    },
    blocks: [
      { type: 'cookie', x: 560, y: 0, w: 46, h: 46 },
      { type: 'cookie', x: 608, y: 0, w: 46, h: 46 },
      { type: 'cookie', x: 584, y: -46, w: 46, h: 46 },
      { type: 'wood', x: 840, y: 0, w: 48, h: 48 },
    ],
  },
  {
    id: 2,
    name: '第二關：積木玩具堡',
    subtitle: '掩體攻防・木塊堡壘',
    enemyChar: 'orange',
    theme: 'sunset',
    terrainPreset: 'valley',
    windMax: 5,
    aiSkill: {
      angleJitter: 0.085,
      powerJitter: 0.08,
      useSignatureChance: 0.55,
      useAwakeningChance: 0.75,
    },
    blocks: [
      { type: 'wood', x: 430, y: 0, w: 48, h: 48 },
      { type: 'cookie', x: 430, y: -48, w: 48, h: 48 },
      { type: 'wood', x: 580, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 632, y: 0, w: 50, h: 50 },
      { type: 'cookie', x: 606, y: -50, w: 50, h: 50 },
      { type: 'wood', x: 770, y: 0, w: 48, h: 48 },
      { type: 'wood', x: 770, y: -48, w: 48, h: 48 },
    ],
  },
  {
    id: 3,
    name: '第三關：月夜屋頂巷',
    subtitle: '高地對決・三連突襲',
    enemyChar: 'tuxedo',
    theme: 'twilight',
    terrainPreset: 'twinPeaks',
    windMax: 6,
    aiSkill: {
      angleJitter: 0.06,
      powerJitter: 0.06,
      useSignatureChance: 0.7,
      useAwakeningChance: 0.85,
    },
    blocks: [
      { type: 'wood', x: 480, y: 0, w: 48, h: 48 },
      { type: 'steel', x: 560, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 560, y: -50, w: 50, h: 50 },
      { type: 'cookie', x: 612, y: 0, w: 48, h: 48 },
      { type: 'steel', x: 760, y: 0, w: 48, h: 48 },
      { type: 'cookie', x: 760, y: -48, w: 48, h: 48 },
    ],
  },
  {
    id: 4,
    name: '第四關：極地鋼鐵要塞',
    subtitle: '強風冰原・鋼塊防線',
    enemyChar: 'penguin',
    theme: 'frost',
    terrainPreset: 'fortress',
    windMax: 8,
    aiSkill: {
      angleJitter: 0.04,
      powerJitter: 0.045,
      useSignatureChance: 0.82,
      useAwakeningChance: 0.95,
    },
    blocks: [
      { type: 'steel', x: 500, y: 0, w: 50, h: 50 },
      { type: 'steel', x: 552, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 526, y: -50, w: 50, h: 50 },
      { type: 'steel', x: 660, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 660, y: -50, w: 50, h: 50 },
      { type: 'steel', x: 810, y: 0, w: 48, h: 48 },
      { type: 'steel', x: 810, y: -48, w: 48, h: 48 },
    ],
  },
  {
    id: 5,
    name: '第五關：黃金星耀終局',
    subtitle: '皇者試煉・軌道衛星降臨',
    enemyChar: 'suneo',
    theme: 'royal',
    terrainPreset: 'citadel',
    windMax: 8,
    aiSkill: {
      angleJitter: 0.025,
      powerJitter: 0.03,
      useSignatureChance: 0.9,
      useAwakeningChance: 1.0,
    },
    blocks: [
      { type: 'steel', x: 460, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 460, y: -50, w: 50, h: 50 },
      { type: 'steel', x: 575, y: 0, w: 52, h: 52 },
      { type: 'steel', x: 629, y: 0, w: 52, h: 52 },
      { type: 'steel', x: 602, y: -52, w: 52, h: 52 },
      { type: 'cookie', x: 602, y: -104, w: 52, h: 46 },
      { type: 'steel', x: 800, y: 0, w: 50, h: 50 },
      { type: 'steel', x: 800, y: -50, w: 50, h: 50 },
    ],
  },
];

export function isAwakeningThresholdMet(hp, maxHp) {
  return hp > 0 && hp < maxHp * 0.4;
}

export function clampHp(hp, maxHp) {
  return Math.max(0, Math.min(maxHp, Math.round(hp)));
}

export function getCharacter(charId) {
  return CHARACTERS[charId] || CHARACTERS.penguin;
}

export function createTankState(side, charId, x, y) {
  const def = getCharacter(charId);
  return {
    side, // 'p1' | 'p2'
    charId: def.id,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: side === 'p1' ? 1 : -1,
    aimAngle: side === 'p1' ? -Math.PI * 0.25 : -Math.PI * 0.75,
    hp: def.maxHp,
    maxHp: def.maxHp,
    sigCooldown: 0,
    awakeningUnlocked: false,
    awakeningUsed: false,
    awakeningFlashTimer: 0,
    frozen: false,
    iceShield: false,
    recoilTimer: 0,
    hitTimer: 0,
    charging: false,
    emote: null, // { id, timer }
  };
}
