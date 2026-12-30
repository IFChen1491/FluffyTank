/**
 * storage.js — localStorage persistence for Fluffy Tank (毛球戰車大作戰)
 * Handles stage stars/records, total W/L, character usage, Suneo unlock,
 * mute preference, recent 10 matches, JSON export, and full reset.
 */

export const STORAGE_KEY = 'fluffy_tank_save_v1';
export const SESSION_ROOM_KEY = 'fluffy_tank_online_session_v1';

export function createDefaultSave() {
  return {
    version: 1,
    suneoUnlocked: false,
    muted: false,
    precisionAim: true,
    totalWins: 0,
    totalLosses: 0,
    charUsage: {
      penguin: 0,
      tuxedo: 0,
      orange: 0,
      suneo: 0,
    },
    stages: {
      1: { cleared: false, stars: 0, bestTurns: null, wins: 0 },
      2: { cleared: false, stars: 0, bestTurns: null, wins: 0 },
      3: { cleared: false, stars: 0, bestTurns: null, wins: 0 },
      4: { cleared: false, stars: 0, bestTurns: null, wins: 0 },
      5: { cleared: false, stars: 0, bestTurns: null, wins: 0 },
    },
    recentMatches: [],
  };
}

function mergeSave(raw) {
  const base = createDefaultSave();
  if (!raw || typeof raw !== 'object') return base;

  base.suneoUnlocked = Boolean(raw.suneoUnlocked);
  base.muted = Boolean(raw.muted);
  base.precisionAim = raw.precisionAim === undefined ? true : Boolean(raw.precisionAim);
  base.totalWins = Number.isFinite(raw.totalWins) ? Math.max(0, Math.floor(raw.totalWins)) : 0;
  base.totalLosses = Number.isFinite(raw.totalLosses) ? Math.max(0, Math.floor(raw.totalLosses)) : 0;

  if (raw.charUsage && typeof raw.charUsage === 'object') {
    for (const key of Object.keys(base.charUsage)) {
      const val = raw.charUsage[key];
      base.charUsage[key] = Number.isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
    }
  }

  if (raw.stages && typeof raw.stages === 'object') {
    for (let i = 1; i <= 5; i++) {
      const st = raw.stages[i] || raw.stages[String(i)];
      if (st && typeof st === 'object') {
        base.stages[i] = {
          cleared: Boolean(st.cleared),
          stars: Number.isFinite(st.stars) ? Math.max(0, Math.min(3, Math.floor(st.stars))) : 0,
          bestTurns: Number.isFinite(st.bestTurns) ? Math.max(1, Math.floor(st.bestTurns)) : null,
          wins: Number.isFinite(st.wins) ? Math.max(0, Math.floor(st.wins)) : 0,
        };
      }
    }
  }

  if (Array.isArray(raw.recentMatches)) {
    base.recentMatches = raw.recentMatches.slice(0, 10).map((m) => ({
      id: String(m.id || Date.now()),
      mode: String(m.mode || 'pve'),
      stageId: m.stageId ?? null,
      playerChar: String(m.playerChar || 'penguin'),
      enemyChar: String(m.enemyChar || 'penguin'),
      result: String(m.result || 'win'),
      stars: Number.isFinite(m.stars) ? m.stars : 0,
      turns: Number.isFinite(m.turns) ? m.turns : 1,
      timestamp: String(m.timestamp || new Date().toISOString()),
    }));
  }

  return base;
}

export function loadSave() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSave();
    return mergeSave(JSON.parse(raw));
  } catch {
    return createDefaultSave();
  }
}

export function saveData(data) {
  const merged = mergeSave(data);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // Ignore storage quota / private-mode errors gracefully
  }
  return merged;
}

export function setSuneoUnlocked(unlocked = true) {
  const data = loadSave();
  data.suneoUnlocked = Boolean(unlocked);
  return saveData(data);
}

export function setMutedPreference(muted) {
  const data = loadSave();
  data.muted = Boolean(muted);
  return saveData(data);
}

export function setPrecisionAimPreference(enabled) {
  const data = loadSave();
  data.precisionAim = Boolean(enabled);
  return saveData(data);
}

export function recordMatchResult({
  mode,
  stageId = null,
  playerChar,
  enemyChar,
  won,
  stars = 0,
  turns = 1,
}) {
  const data = loadSave();

  if (mode === 'pve' || mode === 'online') {
    if (won) data.totalWins += 1;
    else data.totalLosses += 1;
  } else if (mode === 'hotseat') {
    // Track match completion as P1 win / loss for overall stats
    if (won) data.totalWins += 1;
    else data.totalLosses += 1;
  }

  if (playerChar && Object.prototype.hasOwnProperty.call(data.charUsage, playerChar)) {
    data.charUsage[playerChar] += 1;
  }
  if (mode === 'hotseat' && enemyChar && Object.prototype.hasOwnProperty.call(data.charUsage, enemyChar)) {
    data.charUsage[enemyChar] += 1;
  }

  if (mode === 'pve' && stageId >= 1 && stageId <= 5 && won) {
    const st = data.stages[stageId];
    st.cleared = true;
    st.wins += 1;
    st.stars = Math.max(st.stars, Math.min(3, Math.max(1, stars)));
    if (st.bestTurns === null || turns < st.bestTurns) {
      st.bestTurns = turns;
    }
  }

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    mode,
    stageId,
    playerChar,
    enemyChar,
    result: won ? 'win' : 'loss',
    stars: mode === 'pve' && won ? stars : 0,
    turns,
    timestamp: new Date().toISOString(),
  };

  data.recentMatches = [entry, ...data.recentMatches].slice(0, 10);
  return saveData(data);
}

export function getMostUsedCharacter(data) {
  const usage = data?.charUsage || {};
  let bestId = null;
  let bestCount = 0;
  for (const [id, count] of Object.entries(usage)) {
    if (count > bestCount) {
      bestCount = count;
      bestId = id;
    }
  }
  return { id: bestId, count: bestCount };
}

export function exportSaveJson() {
  const data = loadSave();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      game: '毛球戰車大作戰 (Fluffy Tank)',
      data,
    },
    null,
    2
  );
}

export function resetSave() {
  const fresh = createDefaultSave();
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage errors
  }
  return fresh;
}

export function saveOnlineSession(session) {
  try {
    if (!session) {
      window.sessionStorage.removeItem(SESSION_ROOM_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_ROOM_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export function loadOnlineSession() {
  try {
    const raw = window.sessionStorage.getItem(SESSION_ROOM_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
