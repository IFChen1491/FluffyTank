/**
 * physics.js — 2D ballistics, wind, terrain heightmap, destructible blocks,
 * trajectory prediction (exact same integrator as live flight), and AI solver.
 */

export const WORLD_W = 1200;
export const WORLD_H = 680;
export const TERRAIN_STEP = 4;
export const TERRAIN_SAMPLES = Math.floor(WORLD_W / TERRAIN_STEP) + 1; // 301

export const FIXED_DT = 1 / 60;
export const GRAVITY = 420;
export const WIND_ACCEL = 26;
export const BASE_LAUNCH_SPEED = 740;
export const MIN_POWER = 0.16;
export const MAX_POWER = 1.0;

export const TANK_RADIUS = 28;
export const MUZZLE_OFFSET_Y = -20;
export const MUZZLE_LENGTH = 36;

export const BLOCK_TYPES = {
  cookie: {
    type: 'cookie',
    name: '餅乾牆',
    maxHp: 18,
    fill: '#f0b86e',
    border: '#7a4424',
  },
  wood: {
    type: 'wood',
    name: '木積木',
    maxHp: 32,
    fill: '#c88c52',
    border: '#5e381f',
  },
  steel: {
    type: 'steel',
    name: '鋼鐵方塊',
    maxHp: 76,
    fill: '#8a9eb5',
    border: '#354354',
  },
};

export function generateTerrain(preset = 'gentle') {
  const arr = new Float32Array(TERRAIN_SAMPLES);
  for (let i = 0; i < TERRAIN_SAMPLES; i++) {
    const x = i * TERRAIN_STEP;
    const nx = x / WORLD_W;
    let y = 500;

    if (preset === 'gentle') {
      y = 505 - Math.sin(nx * Math.PI) * 58 + Math.sin(nx * Math.PI * 3) * 14;
    } else if (preset === 'valley') {
      y = 470 + Math.sin(nx * Math.PI) * 62 - Math.cos(nx * Math.PI * 4) * 16;
    } else if (preset === 'twinPeaks') {
      const p1 = Math.exp(-Math.pow((nx - 0.28) / 0.15, 2)) * 85;
      const p2 = Math.exp(-Math.pow((nx - 0.72) / 0.15, 2)) * 92;
      y = 530 - p1 - p2 + Math.sin(nx * Math.PI * 2) * 12;
    } else if (preset === 'fortress') {
      const plateau = nx > 0.35 && nx < 0.65 ? 55 : 0;
      y = 515 - plateau - Math.sin(nx * Math.PI) * 32 + Math.sin(nx * Math.PI * 6) * 8;
    } else if (preset === 'citadel') {
      const mid = Math.exp(-Math.pow((nx - 0.5) / 0.18, 2)) * 105;
      const leftPad = Math.exp(-Math.pow((nx - 0.16) / 0.12, 2)) * 38;
      const rightPad = Math.exp(-Math.pow((nx - 0.84) / 0.12, 2)) * 46;
      y = 540 - mid - leftPad - rightPad;
    } else {
      // Hotseat / Online balanced arena
      y = 508 - Math.sin(nx * Math.PI) * 48 + Math.sin(nx * Math.PI * 5) * 12;
    }

    arr[i] = Math.round(Math.max(260, Math.min(WORLD_H - 50, y)));
  }
  return arr;
}

export function getTerrainY(terrain, x) {
  const clampedX = Math.max(0, Math.min(WORLD_W, x));
  const idx = clampedX / TERRAIN_STEP;
  const i0 = Math.floor(idx);
  const i1 = Math.min(terrain.length - 1, i0 + 1);
  const t = idx - i0;
  return terrain[i0] * (1 - t) + terrain[i1] * t;
}

export function carveCrater(terrain, cx, cy, radius) {
  if (radius <= 0) return;
  const startI = Math.max(0, Math.floor((cx - radius) / TERRAIN_STEP));
  const endI = Math.min(terrain.length - 1, Math.ceil((cx + radius) / TERRAIN_STEP));
  for (let i = startI; i <= endI; i++) {
    const x = i * TERRAIN_STEP;
    const dx = x - cx;
    const distSq = radius * radius - dx * dx;
    if (distSq <= 0) continue;
    const bottomY = cy + Math.sqrt(distSq);
    if (bottomY > terrain[i]) {
      terrain[i] = Math.min(WORLD_H - 20, bottomY);
    }
  }
}

export function serializeTerrain(terrain) {
  const out = new Array(terrain.length);
  for (let i = 0; i < terrain.length; i++) {
    out[i] = Math.round(terrain[i]);
  }
  return out;
}

export function deserializeTerrain(arr) {
  const out = new Float32Array(TERRAIN_SAMPLES);
  for (let i = 0; i < TERRAIN_SAMPLES; i++) {
    out[i] = Number.isFinite(arr?.[i]) ? arr[i] : 500;
  }
  return out;
}

export function buildBlocksForStage(blockSpecs, terrain) {
  const blocks = [];
  let seq = 1;
  // Sort so lower offset (ground blocks with y=0) place before stacked blocks (y < 0)
  const sorted = [...blockSpecs].sort((a, b) => (b.y || 0) - (a.y || 0));
  for (const spec of sorted) {
    const def = BLOCK_TYPES[spec.type] || BLOCK_TYPES.wood;
    const w = spec.w || 48;
    const h = spec.h || 48;
    const x = spec.x;
    const centerGround = getTerrainY(terrain, x + w * 0.5);
    const baseY = centerGround - h + (spec.y || 0);
    blocks.push({
      id: `blk_${seq++}`,
      type: def.type,
      x: Math.round(x),
      y: Math.round(baseY),
      w,
      h,
      hp: def.maxHp,
      maxHp: def.maxHp,
    });
  }
  return blocks;
}

export function defaultArenaBlocks(terrain) {
  return buildBlocksForStage(
    [
      { type: 'cookie', x: 430, y: 0, w: 46, h: 46 },
      { type: 'wood', x: 550, y: 0, w: 50, h: 50 },
      { type: 'steel', x: 602, y: 0, w: 50, h: 50 },
      { type: 'wood', x: 576, y: -50, w: 50, h: 50 },
      { type: 'cookie', x: 740, y: 0, w: 46, h: 46 },
    ],
    terrain
  );
}

/**
 * Exact muzzle spawn position — shared by prediction AND live fire.
 */
export function getMuzzlePosition(tank, aimAngle) {
  const pivotX = tank.x;
  const pivotY = tank.y + MUZZLE_OFFSET_Y;
  return {
    x: pivotX + Math.cos(aimAngle) * MUZZLE_LENGTH,
    y: pivotY + Math.sin(aimAngle) * MUZZLE_LENGTH,
  };
}

/**
 * Exact launch velocity — shared by prediction AND live fire.
 */
export function computeLaunchVelocity(charDef, aimAngle, power, frozen = false) {
  const clampedPower = Math.max(MIN_POWER, Math.min(MAX_POWER, power));
  const frozenPowerScale = frozen ? 0.58 : 1.0;
  const speed = BASE_LAUNCH_SPEED * clampedPower * charDef.speedMultiplier * frozenPowerScale;
  return {
    vx: Math.cos(aimAngle) * speed,
    vy: Math.sin(aimAngle) * speed,
    speed,
  };
}

/**
 * Single authoritative physics step for a projectile.
 * BOTH predictTrajectory() and the live game loop call this exact function.
 */
export function stepProjectile(proj, wind, dt = FIXED_DT) {
  const windFactor = proj.windFactor ?? 1.0;
  const gravScale = proj.gravityScale ?? 1.0;
  proj.vx += wind * WIND_ACCEL * windFactor * dt;
  proj.vy += GRAVITY * gravScale * dt;
  proj.x += proj.vx * dt;
  proj.y += proj.vy * dt;
  proj.age = (proj.age || 0) + 1;
  return proj;
}

export function pointHitsBlock(x, y, block, pad = 4) {
  return (
    block.hp > 0 &&
    x >= block.x - pad &&
    x <= block.x + block.w + pad &&
    y >= block.y - pad &&
    y <= block.y + block.h + pad
  );
}

export function pointHitsTank(x, y, tank, pad = 6) {
  const dx = x - tank.x;
  const dy = y - (tank.y - 16);
  const r = TANK_RADIUS + pad;
  return dx * dx + dy * dy <= r * r;
}

export const PRECISION_PREDICT_STEPS = 240;

/**
 * Computes predicted trajectory AND exact impact/hit metadata using the exact
 * same launch, physics integrator, and collision padding as live projectiles,
 * ensuring 0-divergence parity between aim reticle and live shots.
 */
export function predictTrajectoryDetailed({
  tank,
  charDef,
  aimAngle,
  power,
  wind,
  terrain,
  blocks,
  tanks = null,
  skillId = 'basic',
  precision = true,
  steps = null,
}) {
  const skillDef = charDef.skills?.[skillId] || charDef.skills?.basic || {};
  const isAwkTwinLaser = charDef.id === 'suneo' && skillId === 'awakening';
  const isAwkSkyDrop = charDef.id === 'orange' && skillId === 'awakening';
  const isBeaconLaser = Boolean(skillDef.beaconLaser);
  const isFullScreen = Boolean(skillDef.fullScreen);
  const isHomingOrbs = Boolean(skillDef.homingOrbs);

  const muzzle = getMuzzlePosition(tank, aimAngle);
  const vel = computeLaunchVelocity(charDef, aimAngle, power, tank.frozen);
  const effectiveWind = isAwkTwinLaser ? 0 : wind;
  const maxSteps = steps ?? (precision ? PRECISION_PREDICT_STEPS : charDef.predictSteps);

  const projRadius = charDef.id === 'orange' && skillId === 'signature' ? 14 : 8.5;
  const tankPad = projRadius > 12 ? 10 : 4;
  const enemySide = tank.side === 'p1' ? 'p2' : 'p1';
  const enemyTank = tanks?.[enemySide] || null;
  const aoeRadius = skillDef.radius || 46;

  const sim = {
    x: muzzle.x,
    y: muzzle.y,
    vx: vel.vx,
    vy: vel.vy,
    windFactor: charDef.windFactor,
    gravityScale: 1.0,
    age: 0,
  };

  const sampleStride = maxSteps > 100 ? 3 : 2;
  const points = [{ x: sim.x, y: sim.y, tick: 0 }];
  let impact = null;

  for (let i = 1; i <= maxSteps; i++) {
    stepProjectile(sim, effectiveWind, FIXED_DT);
    if (i % sampleStride === 0 || i === maxSteps) {
      points.push({ x: sim.x, y: sim.y, tick: i });
    }

    if (sim.x < -120 || sim.x > WORLD_W + 120 || sim.y > WORLD_H + 120) {
      impact = { kind: 'oob', x: sim.x, y: sim.y, tick: i };
      break;
    }

    // 1) Tank collision (exact same order & padding as detectProjectileCollision)
    if (tanks && !isAwkSkyDrop && !isAwkTwinLaser) {
      let hitTankSide = null;
      for (const side of ['p1', 'p2']) {
        const target = tanks[side];
        if (!target || target.hp <= 0) continue;
        if (side === tank.side && sim.age < 14) continue;
        if (pointHitsTank(sim.x, sim.y, target, tankPad)) {
          hitTankSide = side;
          break;
        }
      }
      if (hitTankSide) {
        impact = { kind: 'tank', side: hitTankSide, x: sim.x, y: sim.y, tick: i };
        break;
      }
    }

    // 2) Block collision (exact pad = 3 as detectProjectileCollision)
    let hitBlock = null;
    for (const blk of blocks) {
      if (pointHitsBlock(sim.x, sim.y, blk, 3)) {
        hitBlock = blk;
        break;
      }
    }
    if (hitBlock) {
      impact = { kind: 'block', blockType: hitBlock.type, x: sim.x, y: sim.y, tick: i };
      break;
    }

    // 3) Terrain collision
    if (sim.x >= 0 && sim.x <= WORLD_W && sim.y >= getTerrainY(terrain, sim.x)) {
      const ty = getTerrainY(terrain, sim.x);
      impact = { kind: 'terrain', x: sim.x, y: ty, tick: i };
      break;
    }
  }

  // Ensure exact impact coordinate is the final point
  if (impact && impact.kind !== 'oob') {
    const last = points[points.length - 1];
    if (!last || Math.hypot(last.x - impact.x, last.y - impact.y) > 0.5) {
      points.push({ x: impact.x, y: impact.y, tick: impact.tick });
    }
  }

  // Evaluate whether enemy tank will be directly hit or caught in blast/beam radius
  let hitsEnemy = false;
  let splashHitsEnemy = false;
  let beamXs = null;

  if (impact && impact.kind !== 'oob' && enemyTank && enemyTank.hp > 0) {
    if (isFullScreen) {
      hitsEnemy = true;
      splashHitsEnemy = true;
    } else if (isAwkTwinLaser) {
      const cx = Math.max(100, Math.min(WORLD_W - 100, impact.x));
      beamXs = [Math.max(60, cx - 42), Math.min(WORLD_W - 60, cx + 42)];
      for (const bx of beamXs) {
        const hDist = Math.abs(enemyTank.x - bx);
        if (hDist <= 34) hitsEnemy = true;
        if (hDist <= aoeRadius) splashHitsEnemy = true;
      }
    } else if (isBeaconLaser) {
      beamXs = [impact.x];
      const hDist = Math.abs(enemyTank.x - impact.x);
      if (hDist <= 34) hitsEnemy = true;
      if (hDist <= aoeRadius) splashHitsEnemy = true;
    } else if (isAwkSkyDrop) {
      const dropX = Math.max(70, Math.min(WORLD_W - 70, impact.x));
      const dropY = getTerrainY(terrain, dropX);
      impact = { ...impact, x: dropX, y: dropY };
      const dist = Math.hypot(enemyTank.x - dropX, enemyTank.y - 18 - dropY);
      if (dist <= TANK_RADIUS + 10) hitsEnemy = true;
      if (dist <= aoeRadius + TANK_RADIUS) splashHitsEnemy = true;
    } else {
      if (impact.kind === 'tank' && impact.side === enemySide) {
        hitsEnemy = true;
        splashHitsEnemy = true;
      } else {
        const dist = Math.hypot(enemyTank.x - impact.x, enemyTank.y - 18 - impact.y);
        if (dist <= aoeRadius + TANK_RADIUS) {
          splashHitsEnemy = true;
        }
      }
    }
  } else if (impact && impact.kind !== 'oob') {
    if (isAwkTwinLaser) {
      const cx = Math.max(100, Math.min(WORLD_W - 100, impact.x));
      beamXs = [Math.max(60, cx - 42), Math.min(WORLD_W - 60, cx + 42)];
    } else if (isBeaconLaser) {
      beamXs = [impact.x];
    }
  }

  return {
    points,
    impact: impact && impact.kind !== 'oob' ? impact : null,
    hitsEnemy,
    splashHitsEnemy,
    aoeRadius,
    beamXs,
    isFullScreen,
    isHomingOrbs,
    frozen: Boolean(tank.frozen),
  };
}

/**
 * Computes predicted dotted trajectory using the exact same launch and step
 * math as live projectiles, ensuring 0-divergence parity.
 */
export function predictTrajectory(opts) {
  return predictTrajectoryDetailed({ ...opts, precision: false }).points;
}

/**
 * Settle tanks and surviving blocks onto terrain after craters or knockback.
 */
export function settleEntityY(x, terrain, blocks, width = 34) {
  const terrainY = getTerrainY(terrain, x);
  let bestY = terrainY;
  for (const blk of blocks) {
    if (blk.hp <= 0) continue;
    if (x + width * 0.35 > blk.x && x - width * 0.35 < blk.x + blk.w) {
      if (blk.y < bestY) {
        bestY = blk.y;
      }
    }
  }
  return Math.min(WORLD_H - 18, bestY);
}

export function settleBlocksOnTerrain(blocks, terrain) {
  // Sort from lowest y (bottom-most) up so upper blocks rest cleanly on lower ones
  const alive = blocks.filter((b) => b.hp > 0).sort((a, b) => b.y - a.y);
  const settled = [];
  for (const blk of alive) {
    const cx = blk.x + blk.w * 0.5;
    let supportY = getTerrainY(terrain, cx);
    for (const other of settled) {
      if (blk.x + blk.w - 4 > other.x && blk.x + 4 < other.x + other.w) {
        if (other.y < supportY) {
          supportY = other.y;
        }
      }
    }
    blk.y = Math.round(supportY - blk.h);
    settled.push(blk);
  }
}

export function clampTankPosition(tank, terrain, blocks) {
  tank.x = Math.max(54, Math.min(WORLD_W - 54, tank.x));
  tank.y = settleEntityY(tank.x, terrain, blocks, 36);
}

/**
 * Calculate drag-to-aim angle and power from screen delta (pull back to launch forward).
 */
export function dragDeltaToAim(dx, dy, maxDragPx = 150) {
  // Pull-back slingshot: launch vector is opposite to pull vector (-dx, -dy)
  const lx = -dx;
  const ly = -dy;
  const dist = Math.hypot(lx, ly);
  if (dist < 10) return null;
  const power = Math.max(MIN_POWER, Math.min(MAX_POWER, dist / maxDragPx));
  const angle = Math.atan2(ly, lx);
  return { angle, power, dist };
}

/**
 * Compute AI firing parameters for PVE stages.
 */
export function computeAiShot({
  aiTank,
  targetTank,
  charDef,
  wind,
  terrain,
  blocks,
  aiSkill,
  skillId = 'basic',
}) {
  const toLeft = targetTank.x < aiTank.x;
  let best = {
    angle: toLeft ? -Math.PI * 0.72 : -Math.PI * 0.28,
    power: 0.65,
    dist: Infinity,
  };

  // Search angle/power grid using the exact same projectile integrator
  const angleSteps = 18;
  const powerSteps = 14;
  for (let a = 0; a < angleSteps; a++) {
    const fracA = a / (angleSteps - 1);
    const angle = toLeft
      ? -Math.PI * (0.56 + fracA * 0.36)
      : -Math.PI * (0.08 + fracA * 0.36);

    for (let p = 0; p < powerSteps; p++) {
      const power = 0.28 + (p / (powerSteps - 1)) * 0.72;
      const muzzle = getMuzzlePosition(aiTank, angle);
      const vel = computeLaunchVelocity(charDef, angle, power, aiTank.frozen);
      const sim = {
        x: muzzle.x,
        y: muzzle.y,
        vx: vel.vx,
        vy: vel.vy,
        windFactor: charDef.windFactor,
        gravityScale: 1.0,
        age: 0,
      };

      let minDist = Infinity;
      for (let tick = 0; tick < 210; tick++) {
        stepProjectile(sim, wind, FIXED_DT);
        const d = Math.hypot(sim.x - targetTank.x, sim.y - (targetTank.y - 18));
        if (d < minDist) minDist = d;
        if (d < TANK_RADIUS) {
          minDist = 0;
          break;
        }
        if (sim.x < -20 || sim.x > WORLD_W + 20 || sim.y > WORLD_H) break;
        if (sim.x >= 0 && sim.x <= WORLD_W && sim.y >= getTerrainY(terrain, sim.x)) {
          // Final impact distance matters most for beacon/AoE skills
          const impactDist = Math.hypot(sim.x - targetTank.x, sim.y - (targetTank.y - 18));
          minDist = Math.min(minDist, impactDist);
          break;
        }
        let hitBlk = false;
        for (const blk of blocks) {
          if (pointHitsBlock(sim.x, sim.y, blk, 2)) {
            hitBlk = true;
            break;
          }
        }
        if (hitBlk) {
          // Slight penalty if hitting block far from target unless piercing
          if (skillId !== 'signature' || charDef.id !== 'suneo') {
            minDist += 25;
          }
          break;
        }
      }

      if (minDist < best.dist) {
        best = { angle, power, dist: minDist };
      }
    }
  }

  const jitterA = (Math.random() * 2 - 1) * (aiSkill?.angleJitter ?? 0.06);
  const jitterP = (Math.random() * 2 - 1) * (aiSkill?.powerJitter ?? 0.06);

  return {
    angle: best.angle + jitterA,
    power: Math.max(MIN_POWER, Math.min(MAX_POWER, best.power + jitterP)),
    skillId,
  };
}
