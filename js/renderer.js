/**
 * renderer.js — 100% Canvas vector renderer with cute deep-brown rounded outlines,
 * animated characters (idle breathing, charge squint + sweat, spring recoil,
 * hit dizzy mosquito-coil eyes), destructible blocks/terrain, effects, confetti,
 * orbital lasers, blizzard overlay, and portrait rendering.
 */

import { WORLD_W, WORLD_H, TERRAIN_STEP, MUZZLE_OFFSET_Y, MUZZLE_LENGTH } from './physics.js?v=1.0.8';
import { getCharacter } from './characters.js?v=1.0.8';

const OUTLINE = '#3d251e';

const STAGE_THEMES = {
  meadow: {
    skyTop: '#a9e4ff',
    skyBottom: '#fff4d6',
    hillFar: '#b8e3b5',
    hillNear: '#92d198',
    soilTop: '#7ac76c',
    soilBody: '#d9a46c',
    soilDeep: '#b8804a',
  },
  sunset: {
    skyTop: '#ffb88c',
    skyBottom: '#fff0c7',
    hillFar: '#e8a890',
    hillNear: '#d68f78',
    soilTop: '#d7a257',
    soilBody: '#c4814e',
    soilDeep: '#995c34',
  },
  twilight: {
    skyTop: '#56649c',
    skyBottom: '#d8b4e2',
    hillFar: '#7b78a8',
    hillNear: '#625f8c',
    soilTop: '#7788a8',
    soilBody: '#5b5370',
    soilDeep: '#433c54',
  },
  frost: {
    skyTop: '#9bd4f5',
    skyBottom: '#eefaff',
    hillFar: '#c8e9fa',
    hillNear: '#a7d7f0',
    soilTop: '#f5fcff',
    soilBody: '#9ac6df',
    soilDeep: '#74a3c2',
  },
  royal: {
    skyTop: '#2c2f48',
    skyBottom: '#7e688f',
    hillFar: '#4c4669',
    hillNear: '#3c3654',
    soilTop: '#f2c957',
    soilBody: '#685978',
    soilDeep: '#473c57',
  },
};

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawStar(ctx, cx, cy, outerR, innerR, points = 4) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (i * Math.PI) / points - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/**
 * Draw spiral mosquito-coil eyes (蚊香眼) when hit.
 */
function drawSpiralEye(ctx, cx, cy, r, phase) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(phase * 8);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  for (let a = 0; a < Math.PI * 4.2; a += 0.35) {
    const rad = (a / (Math.PI * 4.2)) * r;
    const x = Math.cos(a) * rad;
    const y = Math.sin(a) * rad;
    if (a === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawSquintEye(ctx, cx, cy, dir) {
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  if (dir >= 0) {
    ctx.moveTo(cx - 4, cy - 3);
    ctx.lineTo(cx + 3, cy);
    ctx.lineTo(cx - 4, cy + 3);
  } else {
    ctx.moveTo(cx + 4, cy - 3);
    ctx.lineTo(cx - 3, cy);
    ctx.lineTo(cx + 4, cy + 3);
  }
  ctx.stroke();
}

function drawSweatDrop(ctx, x, y, t) {
  const bob = Math.sin(t * 10) * 2.5;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.fillStyle = '#7ad7ff';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(0, -7);
  ctx.quadraticCurveTo(5.5, 1, 0, 6);
  ctx.quadraticCurveTo(-5.5, 1, 0, -7);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * Shared cute character vector renderer used both on the battlefield and in
 * Character Select portrait cards!
 */
export function drawCharacterVector(ctx, charId, opts = {}) {
  const {
    facing = 1,
    aimAngle = facing >= 0 ? -0.45 : -Math.PI + 0.45,
    time = 0,
    charging = false,
    recoilTimer = 0,
    hitTimer = 0,
    frozen = false,
    iceShield = false,
    awakeningUnlocked = false,
    awakeningUsed = false,
    lockedSilhouette = false,
    scale = 1,
  } = opts;

  const def = getCharacter(charId);

  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Idle breathing + spring recoil squash/stretch
  const breathe = Math.sin(time * 3.2) * 0.032;
  let sx = 1 + breathe;
  let sy = 1 - breathe;
  if (recoilTimer > 0) {
    const k = Math.sin(recoilTimer * 28) * recoilTimer * 0.35;
    sx += k;
    sy -= k;
  }
  if (charging) {
    sx += 0.05;
    sy -= 0.05;
  }
  ctx.scale(sx, sy);

  if (lockedSilhouette) {
    // Mystery silhouette for locked Suneo
    ctx.fillStyle = '#3b3342';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.2;
    roundRectPath(ctx, -30, -16, 60, 20, 10);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, -28, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffd966';
    ctx.font = 'bold 28px "Nunito", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, -27);
    ctx.restore();
    return;
  }

  // Awakening ready golden aura behind tank
  if (awakeningUnlocked && !awakeningUsed) {
    const pulse = 0.72 + Math.sin(time * 7) * 0.25;
    ctx.save();
    const grad = ctx.createRadialGradient(0, -22, 10, 0, -22, 52);
    grad.addColorStop(0, `rgba(255, 224, 92, ${0.55 * pulse})`);
    grad.addColorStop(1, 'rgba(255, 190, 40, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, -22, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 1) Cannon barrel (rotates to exact aimAngle)
  ctx.save();
  ctx.translate(0, MUZZLE_OFFSET_Y);
  ctx.rotate(aimAngle);
  const recoilShift = recoilTimer > 0 ? -Math.min(9, recoilTimer * 28) : 0;
  ctx.translate(recoilShift, 0);

  if (charId === 'suneo') {
    // Sleek black-gold tech rail cannon
    ctx.fillStyle = '#242933';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    roundRectPath(ctx, 4, -6.5, MUZZLE_LENGTH - 2, 13, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f6c945';
    roundRectPath(ctx, 12, -2.5, 18, 5, 2.5);
    ctx.fill();
    ctx.fillStyle = '#fff5be';
    ctx.beginPath();
    ctx.arc(MUZZLE_LENGTH - 1, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillStyle = def.palette.tankBody;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    roundRectPath(ctx, 2, -6, MUZZLE_LENGTH - 3, 12, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = def.palette.tankTrim;
    roundRectPath(ctx, MUZZLE_LENGTH - 8, -7.5, 8, 15, 3);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();

  // 2) Tank Chassis & Treads
  ctx.save();
  if (charId === 'suneo') {
    // Black-gold / platinum-gold tech hover-tank body
    ctx.fillStyle = '#232834';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.2;
    roundRectPath(ctx, -32, -17, 64, 18, 9);
    ctx.fill();
    ctx.stroke();

    // Platinum-gold trim stripe
    ctx.fillStyle = '#f7cf54';
    roundRectPath(ctx, -26, -12, 52, 6, 3);
    ctx.fill();

    // Glowing hover pods
    ctx.fillStyle = '#e7edf7';
    roundRectPath(ctx, -30, -3, 60, 9, 4.5);
    ctx.fill();
    ctx.stroke();
    for (let i = -20; i <= 20; i += 10) {
      ctx.fillStyle = '#ffd84d';
      ctx.beginPath();
      ctx.arc(i, 1.5, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else {
    // Cute rounded chassis
    ctx.fillStyle = def.palette.tankBody;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.2;
    roundRectPath(ctx, -30, -18, 60, 18, 9);
    ctx.fill();
    ctx.stroke();

    // Treads
    ctx.fillStyle = '#5c4640';
    roundRectPath(ctx, -32, -5, 64, 11, 5.5);
    ctx.fill();
    ctx.stroke();

    // Wheels
    for (let wx = -21; wx <= 21; wx += 14) {
      ctx.fillStyle = def.palette.tankTrim;
      ctx.beginPath();
      ctx.arc(wx, 0.5, 4.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();

  // 3) Pilot Character sitting proudly on top of the tank
  ctx.save();
  ctx.scale(facing, 1);

  if (charId === 'penguin') {
    // Ice-blue & white chubby penguin with scarf & tactician glasses
    ctx.fillStyle = '#73c2f5';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, -30, 19, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // White belly/face patch
    ctx.fillStyle = '#f8fdff';
    ctx.beginPath();
    ctx.ellipse(3, -27, 13, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cozy red scarf with fluttering tail
    ctx.fillStyle = '#ff6b6b';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.6;
    roundRectPath(ctx, -16, -21, 32, 7.5, 4);
    ctx.fill();
    ctx.stroke();
    const flutter = Math.sin(time * 5.5) * 3;
    ctx.beginPath();
    ctx.moveTo(-13, -17);
    ctx.quadraticCurveTo(-24, -15 + flutter, -28, -9 + flutter);
    ctx.lineTo(-22, -6 + flutter);
    ctx.quadraticCurveTo(-18, -11 + flutter, -11, -14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Eyes + tactician round glasses
    if (hitTimer > 0) {
      drawSpiralEye(ctx, 1, -33, 4.5, time);
      drawSpiralEye(ctx, 11, -33, 4.5, -time);
    } else if (charging) {
      drawSquintEye(ctx, 1, -33, 1);
      drawSquintEye(ctx, 11, -33, -1);
      drawSweatDrop(ctx, -12, -41, time);
    } else {
      ctx.fillStyle = OUTLINE;
      ctx.beginPath();
      ctx.arc(1, -33, 2.7, 0, Math.PI * 2);
      ctx.arc(11, -33, 2.7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(1.8, -34, 1, 0, Math.PI * 2);
      ctx.arc(11.8, -34, 1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Round tactician glasses frame
    ctx.strokeStyle = '#3d251e';
    ctx.lineWidth = 2;
    ctx.fillStyle = 'rgba(210, 245, 255, 0.32)';
    ctx.beginPath();
    ctx.arc(1, -33, 5.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(11, -33, 5.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(6.2, -33);
    ctx.lineTo(6.0, -33);
    ctx.stroke();

    // Cute orange beak
    ctx.fillStyle = '#ffaa3b';
    ctx.beginPath();
    ctx.moveTo(5, -29);
    ctx.lineTo(13, -27);
    ctx.lineTo(5, -25);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (charId === 'tuxedo') {
    // Sleek black-and-white tuxedo cat with red bow tie
    // Pointed cat ears
    ctx.fillStyle = '#2d303a';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-14, -40);
    ctx.lineTo(-10, -54);
    ctx.lineTo(-1, -44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(14, -40);
    ctx.lineTo(12, -54);
    ctx.lineTo(2, -44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Head
    ctx.beginPath();
    ctx.ellipse(0, -32, 18, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // White tuxedo chin / muzzle mask
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(4, -36);
    ctx.quadraticCurveTo(17, -30, 14, -20);
    ctx.quadraticCurveTo(3, -16, -9, -20);
    ctx.quadraticCurveTo(-8, -28, 4, -36);
    ctx.closePath();
    ctx.fill();

    // Eyes
    if (hitTimer > 0) {
      drawSpiralEye(ctx, -2, -34, 4.4, time);
      drawSpiralEye(ctx, 10, -34, 4.4, -time);
    } else if (charging) {
      drawSquintEye(ctx, -2, -34, 1);
      drawSquintEye(ctx, 10, -34, -1);
      drawSweatDrop(ctx, -14, -42, time);
    } else {
      ctx.fillStyle = '#ffe052';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(-2, -34, 4.2, 0, Math.PI * 2);
      ctx.arc(10, -34, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = OUTLINE;
      ctx.beginPath();
      ctx.ellipse(-1.5, -34, 1.5, 3, 0, 0, Math.PI * 2);
      ctx.ellipse(10.5, -34, 1.5, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pink nose & cat smile
    ctx.fillStyle = '#ff8ba0';
    ctx.beginPath();
    ctx.arc(5, -28.5, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Red bow tie (領結)
    ctx.fillStyle = '#e8435b';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(4, -19);
    ctx.lineTo(-5, -23);
    ctx.lineTo(-5, -15);
    ctx.closePath();
    ctx.moveTo(4, -19);
    ctx.lineTo(13, -23);
    ctx.lineTo(13, -15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(4, -19, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (charId === 'orange') {
    // Chubby round tabby orange cat (圓滾虎斑)
    ctx.fillStyle = '#f59c3d';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;

    // Ears
    ctx.beginPath();
    ctx.moveTo(-16, -40);
    ctx.lineTo(-14, -52);
    ctx.lineTo(-4, -44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(16, -40);
    ctx.lineTo(14, -52);
    ctx.lineTo(4, -44);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Extra round chubby body/head
    ctx.beginPath();
    ctx.ellipse(0, -31, 22, 18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cream tummy / cheeks
    ctx.fillStyle = '#fff0d1';
    ctx.beginPath();
    ctx.ellipse(4, -24, 13, 9, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tabby forehead stripes
    ctx.strokeStyle = '#c45b18';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-4, -47);
    ctx.lineTo(-3, -41);
    ctx.moveTo(2, -48);
    ctx.lineTo(2, -41);
    ctx.moveTo(8, -47);
    ctx.lineTo(7, -41);
    ctx.stroke();

    // Blush cheeks
    ctx.fillStyle = 'rgba(255, 118, 118, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-6, -27, 4, 2.5, 0, 0, Math.PI * 2);
    ctx.ellipse(15, -27, 4, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    if (hitTimer > 0) {
      drawSpiralEye(ctx, -2, -33, 4.5, time);
      drawSpiralEye(ctx, 11, -33, 4.5, -time);
    } else if (charging) {
      drawSquintEye(ctx, -2, -33, 1);
      drawSquintEye(ctx, 11, -33, -1);
      drawSweatDrop(ctx, -16, -42, time);
    } else {
      ctx.fillStyle = OUTLINE;
      ctx.beginPath();
      ctx.arc(-2, -33, 3, 0, Math.PI * 2);
      ctx.arc(11, -33, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-1, -34, 1.1, 0, Math.PI * 2);
      ctx.arc(12, -34, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }

    // Happy ":3" mouth
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(2.5, -27, 2.8, 0, Math.PI);
    ctx.arc(8, -27, 2.8, 0, Math.PI);
    ctx.stroke();
  } else if (charId === 'suneo') {
    // Original Q-version human character with cool sunglasses & floating crown sparkles!
    // Stylish jacket collar
    ctx.fillStyle = '#1f232c';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.8;
    roundRectPath(ctx, -14, -24, 28, 10, 4);
    ctx.fill();
    ctx.stroke();
    // Gold tie/trim
    ctx.fillStyle = '#f6c945';
    ctx.beginPath();
    ctx.moveTo(0, -23);
    ctx.lineTo(4, -15);
    ctx.lineTo(-4, -15);
    ctx.closePath();
    ctx.fill();

    // Q-version round head
    ctx.fillStyle = '#ffe0c2';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, -35, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Stylized spiky swept hair
    ctx.fillStyle = '#262430';
    ctx.beginPath();
    ctx.moveTo(-16, -37);
    ctx.quadraticCurveTo(-17, -53, -2, -52);
    ctx.lineTo(6, -56);
    ctx.lineTo(10, -49);
    ctx.lineTo(20, -47);
    ctx.quadraticCurveTo(15, -39, 13, -38);
    ctx.quadraticCurveTo(2, -45, -16, -37);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cool dark sunglasses (or spiral eyes if hit)
    if (hitTimer > 0) {
      drawSpiralEye(ctx, -2, -34, 4.3, time);
      drawSpiralEye(ctx, 10, -34, 4.3, -time);
    } else {
      ctx.fillStyle = '#141720';
      ctx.strokeStyle = '#f6c945';
      ctx.lineWidth = 2;
      roundRectPath(ctx, -9, -39, 12, 8.5, 3);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, 5, -39, 12, 8.5, 3);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(3, -35.5);
      ctx.lineTo(5, -35.5);
      ctx.stroke();

      // Glint on sunglasses
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-6, -37);
      ctx.lineTo(-2, -33);
      ctx.moveTo(8, -37);
      ctx.lineTo(12, -33);
      ctx.stroke();

      if (charging) {
        drawSweatDrop(ctx, -16, -42, time);
      }
    }

    // Confident smirk
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(1, -26.5);
    ctx.quadraticCurveTo(6, -24.5, 10, -27.5);
    ctx.stroke();

    // Floating golden crown + star glints (皇冠星芒)
    const crownBob = Math.sin(time * 4.2) * 2.5;
    ctx.save();
    ctx.translate(0, -58 + crownBob);
    ctx.fillStyle = '#ffd54a';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-10, 4);
    ctx.lineTo(-12, -7);
    ctx.lineTo(-4, -1);
    ctx.lineTo(0, -10);
    ctx.lineTo(4, -1);
    ctx.lineTo(12, -7);
    ctx.lineTo(10, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Star sparkles around crown
    const sp = 0.75 + Math.sin(time * 8) * 0.3;
    ctx.fillStyle = '#fff6b0';
    drawStar(ctx, -18, -6, 6 * sp, 2.2 * sp, 4);
    ctx.fill();
    drawStar(ctx, 18, -8, 5 * sp, 2 * sp, 4);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore(); // end facing

  // 4) Status Overlays: Frozen Ice Crystal & Ice Shield
  if (frozen) {
    ctx.save();
    ctx.fillStyle = 'rgba(135, 224, 255, 0.42)';
    ctx.strokeStyle = '#3896cc';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-36, 6);
    ctx.lineTo(-32, -44);
    ctx.lineTo(-8, -58);
    ctx.lineTo(24, -50);
    ctx.lineTo(36, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Ice highlight lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-18, -36);
    ctx.lineTo(-4, -46);
    ctx.moveTo(8, -38);
    ctx.lineTo(20, -20);
    ctx.stroke();
    ctx.restore();
  }

  if (iceShield) {
    ctx.save();
    const pulse = 0.8 + Math.sin(time * 6) * 0.15;
    ctx.strokeStyle = `rgba(115, 225, 255, ${0.9 * pulse})`;
    ctx.fillStyle = 'rgba(165, 240, 255, 0.22)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, -24, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

export function renderCharacterPortrait(canvas, charId, locked = false) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 88;
  const h = canvas.clientHeight || 88;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);
  ctx.translate(w * 0.5, h * 0.8);
  drawCharacterVector(ctx, charId, {
    facing: 1,
    aimAngle: -0.38,
    time: 0.4,
    lockedSilhouette: locked,
    scale: Math.min(w, h) / 96,
  });
  ctx.restore();
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.view = {
      width: 800,
      height: 500,
      dpr: 1,
      scale: 0.66,
      offsetX: 0,
      offsetY: 0,
    };
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(200, Math.round(rect.width));
    const cssH = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (this.canvas.width !== Math.round(cssW * dpr) || this.canvas.height !== Math.round(cssH * dpr)) {
      this.canvas.width = Math.round(cssW * dpr);
      this.canvas.height = Math.round(cssH * dpr);
    }

    // Fit full WORLD_W x WORLD_H comfortably inside viewport with subtle breathing room
    const scaleX = cssW / WORLD_W;
    const scaleY = cssH / WORLD_H;
    const scale = Math.min(scaleX, scaleY);
    const offsetX = (cssW - WORLD_W * scale) * 0.5;
    const offsetY = (cssH - WORLD_H * scale) * 0.52;

    this.view = { width: cssW, height: cssH, dpr, scale, offsetX, offsetY };
  }

  worldToScreen(wx, wy) {
    return {
      x: this.view.offsetX + wx * this.view.scale,
      y: this.view.offsetY + wy * this.view.scale,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.view.offsetX) / this.view.scale,
      y: (sy - this.view.offsetY) / this.view.scale,
    };
  }

  render(state) {
    this.resize();
    const ctx = this.ctx;
    const { width, height, dpr, scale, offsetX, offsetY } = this.view;
    const theme = STAGE_THEMES[state.theme] || STAGE_THEMES.meadow;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Fill entire viewport sky gradient (no black letterbox bars!)
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, theme.skyTop);
    sky.addColorStop(1, theme.skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    // Camera shake
    let shakeX = 0;
    let shakeY = 0;
    if (state.shakeTimer > 0) {
      const mag = state.shakeIntensity * state.shakeTimer;
      shakeX = (Math.random() * 2 - 1) * mag;
      shakeY = (Math.random() * 2 - 1) * mag;
    }

    ctx.save();
    ctx.translate(offsetX + shakeX, offsetY + shakeY);
    ctx.scale(scale, scale);

    this.drawBackdrop(ctx, state, theme);
    this.drawWindStreaks(ctx, state);
    this.drawTerrain(ctx, state.terrain, theme);
    this.drawBlocks(ctx, state.blocks);

    // Draw prediction dotted line during active aiming (local or synced remote)
    if (state.aimPreview && ((state.aimPreview.points && state.aimPreview.points.length > 1) || (state.aimPreview.homingPaths && state.aimPreview.homingPaths.length > 0))) {
      this.drawPredictionLine(ctx, state.aimPreview, state.time);
      if (state.aimPreview.remote && state.aimPreview.side && state.tanks[state.aimPreview.side]) {
        this.drawRemoteAimBadge(ctx, state.tanks[state.aimPreview.side], state.aimPreview);
      }
    }

    // Draw pulsing violet lock-on ring on enemy when Tuxedo Cat selects/fires 暗夜七連影!
    const activeHomingProj = state.projectiles.find((p) => p.homing && p.homingTargetSide);
    const activeTank = state.tanks[state.activeSide];
    const aimingHomingSkill =
      state.phase === 'aiming' &&
      activeTank &&
      activeTank.charId === 'tuxedo' &&
      state.selectedSkill === 'awakening';
    const lockTargetSide = activeHomingProj
      ? activeHomingProj.homingTargetSide
      : aimingHomingSkill
        ? (state.activeSide === 'p1' ? 'p2' : 'p1')
        : null;
    if (lockTargetSide && state.tanks[lockTargetSide] && state.tanks[lockTargetSide].hp > 0) {
      this.drawHomingLockRing(ctx, state.tanks[lockTargetSide], state.time, Boolean(activeHomingProj));
    }

    // Draw tanks
    for (const side of ['p1', 'p2']) {
      const tank = state.tanks[side];
      if (!tank) continue;
      this.drawTankWithHud(ctx, tank, state.activeSide === side && state.phase === 'aiming', state.time);
    }

    // Draw projectiles
    for (const proj of state.projectiles) {
      this.drawProjectile(ctx, proj, state.time);
    }

    // Draw orbital lasers & sky effects
    for (const beam of state.beams) {
      this.drawOrbitalBeam(ctx, beam);
    }

    // Draw particles & confetti
    this.drawParticles(ctx, state.particles);

    // Blizzard full-screen visual overlay
    if (state.blizzardTimer > 0) {
      this.drawBlizzardOverlay(ctx, state.blizzardTimer, state.time);
    }

    // Floating combat text (+HP / -DMG / FROZEN!)
    this.drawFloatingTexts(ctx, state.floatingTexts);

    // Emote speech bubbles above tank heads
    for (const side of ['p1', 'p2']) {
      const tank = state.tanks[side];
      if (tank && tank.emote && tank.emote.timer > 0) {
        this.drawEmoteBubble(ctx, tank, tank.emote);
      }
    }

    ctx.restore(); // end world transform

    // Screen-space slingshot drag helper (where the user touches!)
    if (state.drag && state.drag.active) {
      this.drawDragIndicator(ctx, state.drag);
    }

    ctx.restore();
  }

  drawBackdrop(ctx, state, theme) {
    const t = state.time;
    const worldLeft = Math.min(-200, -this.view.offsetX / this.view.scale - 80);
    const worldRight = Math.max(WORLD_W + 200, (this.view.width - this.view.offsetX) / this.view.scale + 80);
    const worldBottom = Math.max(WORLD_H + 100, (this.view.height - this.view.offsetY) / this.view.scale + 120);

    // Soft sun / moon
    ctx.save();
    ctx.fillStyle = state.theme === 'twilight' || state.theme === 'royal' ? '#fff7d1' : '#ffe985';
    ctx.beginPath();
    ctx.arc(WORLD_W * 0.82, 110, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Cute drifting clouds
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (let i = 0; i < 4; i++) {
      const cx = ((i * 330 + t * (10 + i * 3)) % (WORLD_W + 220)) - 110;
      const cy = 90 + (i % 2) * 58;
      ctx.beginPath();
      ctx.arc(cx, cy, 28, 0, Math.PI * 2);
      ctx.arc(cx + 26, cy - 8, 34, 0, Math.PI * 2);
      ctx.arc(cx + 56, cy, 26, 0, Math.PI * 2);
      ctx.fill();
    }

    // Far cute pastel hills
    ctx.fillStyle = theme.hillFar;
    ctx.beginPath();
    ctx.moveTo(worldLeft, worldBottom);
    for (let x = worldLeft; x <= worldRight; x += 40) {
      const y = 390 + Math.sin(x * 0.0045) * 46 + Math.cos(x * 0.009) * 18;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(worldRight, worldBottom);
    ctx.closePath();
    ctx.fill();

    // Near hills
    ctx.fillStyle = theme.hillNear;
    ctx.beginPath();
    ctx.moveTo(worldLeft, worldBottom);
    for (let x = worldLeft; x <= worldRight; x += 40) {
      const y = 450 + Math.cos(x * 0.0055 + 1.2) * 38;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(worldRight, worldBottom);
    ctx.closePath();
    ctx.fill();
  }

  drawWindStreaks(ctx, state) {
    const w = state.wind || 0;
    if (Math.abs(w) < 0.4) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.lineWidth = 2.2;
    const dir = Math.sign(w);
    const speed = 28 + Math.abs(w) * 18;
    for (let i = 0; i < 8; i++) {
      const rawX = (i * 190 + state.time * speed * dir) % (WORLD_W + 160);
      const x = rawX < -80 ? rawX + WORLD_W + 160 : rawX;
      const y = 70 + ((i * 63) % 280);
      const len = 26 + Math.abs(w) * 5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len * dir, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawTerrain(ctx, terrain, theme) {
    if (!terrain || terrain.length === 0) return;

    const worldLeft = Math.min(-200, -this.view.offsetX / this.view.scale - 80);
    const worldRight = Math.max(WORLD_W + 200, (this.view.width - this.view.offsetX) / this.view.scale + 80);
    const worldBottom = Math.max(WORLD_H + 220, (this.view.height - this.view.offsetY) / this.view.scale + 120);

    // Main soil polygon extending seamlessly to bottom of any viewport (including tall portrait!)
    ctx.save();
    const grad = ctx.createLinearGradient(0, 360, 0, worldBottom);
    grad.addColorStop(0, theme.soilBody);
    grad.addColorStop(1, theme.soilDeep);
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.moveTo(worldLeft, worldBottom);
    ctx.lineTo(worldLeft, terrain[0]);
    for (let i = 0; i < terrain.length; i++) {
      ctx.lineTo(i * TERRAIN_STEP, terrain[i]);
    }
    ctx.lineTo(worldRight, terrain[terrain.length - 1]);
    ctx.lineTo(worldRight, worldBottom);
    ctx.closePath();
    ctx.fill();

    // Top grass/frost crust ribbon
    ctx.strokeStyle = theme.soilTop;
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(worldLeft, terrain[0] + 4);
    for (let i = 0; i < terrain.length; i++) {
      ctx.lineTo(i * TERRAIN_STEP, terrain[i] + 4);
    }
    ctx.lineTo(worldRight, terrain[terrain.length - 1] + 4);
    ctx.stroke();

    // Deep brown storybook outline along surface
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(worldLeft, terrain[0]);
    for (let i = 0; i < terrain.length; i++) {
      ctx.lineTo(i * TERRAIN_STEP, terrain[i]);
    }
    ctx.lineTo(worldRight, terrain[terrain.length - 1]);
    ctx.stroke();
    ctx.restore();
  }

  drawBlocks(ctx, blocks) {
    for (const blk of blocks) {
      if (blk.hp <= 0) continue;
      ctx.save();
      const { x, y, w, h, type, hp, maxHp } = blk;
      const ratio = hp / maxHp;

      if (type === 'cookie') {
        ctx.fillStyle = '#f2ba72';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 3;
        roundRectPath(ctx, x, y, w, h, 9);
        ctx.fill();
        ctx.stroke();
        // Chocolate chips
        ctx.fillStyle = '#6b3a22';
        const chips = [
          [0.28, 0.3],
          [0.7, 0.28],
          [0.48, 0.56],
          [0.26, 0.74],
          [0.74, 0.72],
        ];
        for (const [cx, cy] of chips) {
          ctx.beginPath();
          ctx.arc(x + w * cx, y + h * cy, 3.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (type === 'wood') {
        ctx.fillStyle = '#cb8f54';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 3;
        roundRectPath(ctx, x, y, w, h, 6);
        ctx.fill();
        ctx.stroke();
        // Wood grain planks
        ctx.strokeStyle = '#8b572d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + 4, y + h * 0.35);
        ctx.lineTo(x + w - 4, y + h * 0.35);
        ctx.moveTo(x + 4, y + h * 0.68);
        ctx.lineTo(x + w - 4, y + h * 0.68);
        ctx.stroke();
      } else {
        // Steel block
        ctx.fillStyle = '#8fa4bc';
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 3.2;
        roundRectPath(ctx, x, y, w, h, 5);
        ctx.fill();
        ctx.stroke();
        // Metallic sheen
        ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
        roundRectPath(ctx, x + 5, y + 5, w - 10, 8, 3);
        ctx.fill();
        // Corner rivets
        ctx.fillStyle = '#47596e';
        for (const rx of [x + 8, x + w - 8]) {
          for (const ry of [y + 8, y + h - 8]) {
            ctx.beginPath();
            ctx.arc(rx, ry, 2.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Damage cracks when HP < 70%
      if (ratio < 0.7) {
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x + w * 0.3, y + 4);
        ctx.lineTo(x + w * 0.48, y + h * 0.46);
        ctx.lineTo(x + w * 0.36, y + h * 0.8);
        if (ratio < 0.4) {
          ctx.moveTo(x + w * 0.48, y + h * 0.46);
          ctx.lineTo(x + w * 0.8, y + h * 0.62);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawTankWithHud(ctx, tank, isActive, time) {
    ctx.save();
    ctx.translate(tank.x, tank.y);

    // Active turn arrow bobbing above tank
    if (isActive) {
      const bob = Math.sin(time * 6) * 5;
      ctx.save();
      ctx.translate(0, -82 + bob);
      ctx.fillStyle = '#ffda47';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, 10);
      ctx.lineTo(-9, -4);
      ctx.lineTo(9, -4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    drawCharacterVector(ctx, tank.charId, {
      facing: tank.facing,
      aimAngle: tank.aimAngle,
      time,
      charging: tank.charging,
      recoilTimer: tank.recoilTimer,
      hitTimer: tank.hitTimer,
      frozen: tank.frozen,
      iceShield: tank.iceShield,
      awakeningUnlocked: tank.awakeningUnlocked,
      awakeningUsed: tank.awakeningUsed,
      scale: 1,
    });

    // Mini in-world HP pill under tank treads
    const bw = 64;
    const bh = 9;
    const ratio = Math.max(0, Math.min(1, tank.hp / tank.maxHp));
    ctx.fillStyle = '#3d251e';
    roundRectPath(ctx, -bw * 0.5 - 2, 13, bw + 4, bh + 4, 6);
    ctx.fill();
    ctx.fillStyle = '#fff3e0';
    roundRectPath(ctx, -bw * 0.5, 15, bw, bh, 4);
    ctx.fill();
    ctx.fillStyle = ratio < 0.4 ? '#ff5a5f' : ratio < 0.7 ? '#ffb703' : '#58c96b';
    if (ratio > 0) {
      roundRectPath(ctx, -bw * 0.5, 15, Math.max(6, bw * ratio), bh, 4);
      ctx.fill();
    }

    ctx.restore();
  }

  drawHomingLockRing(ctx, target, time, firing = false) {
    ctx.save();
    ctx.translate(target.x, target.y - 20);
    const pulse = 1 + Math.sin(time * 10) * 0.09;
    ctx.scale(pulse, pulse);
    ctx.rotate(time * (firing ? 3.5 : 1.6));
    ctx.strokeStyle = '#9c6bff';
    ctx.lineWidth = 3.2;
    ctx.setLineDash([10, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, 38, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 30, Math.sin(a) * 30);
      ctx.lineTo(Math.cos(a) * 46, Math.sin(a) * 46);
      ctx.stroke();
    }
    ctx.restore();

    if (!firing) {
      const label = '🌙 暗夜鎖定・拖曳即自動追蹤！';
      ctx.save();
      ctx.font = '900 13px "Nunito", "Noto Sans TC", sans-serif';
      const tw = ctx.measureText(label).width + 20;
      const bx = Math.max(12, Math.min(WORLD_W - tw - 12, target.x - tw * 0.5));
      const by = Math.max(20, target.y - 90);
      ctx.fillStyle = 'rgba(72, 34, 138, 0.92)';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2.4;
      roundRectPath(ctx, bx, by, tw, 26, 13);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f3e8ff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + tw * 0.5, by + 13);
      ctx.restore();
    }
  }

  drawPredictionLine(ctx, aimPreview, time = 0) {
    const points = Array.isArray(aimPreview) ? aimPreview : aimPreview.points;
    const charId = Array.isArray(aimPreview) ? 'penguin' : aimPreview.charId;
    const precision = !Array.isArray(aimPreview) && Boolean(aimPreview.precision) && !aimPreview.remote;
    const impact = !Array.isArray(aimPreview) ? aimPreview.impact : null;
    const hitsEnemy = !Array.isArray(aimPreview) && Boolean(aimPreview.hitsEnemy);
    const splashHitsEnemy = !Array.isArray(aimPreview) && Boolean(aimPreview.splashHitsEnemy);
    const aoeRadius = !Array.isArray(aimPreview) ? (aimPreview.aoeRadius || 46) : 46;
    const beamXs = !Array.isArray(aimPreview) ? aimPreview.beamXs : null;
    const frozen = !Array.isArray(aimPreview) && Boolean(aimPreview.frozen);
    const isHomingOrbs = !Array.isArray(aimPreview) && Boolean(aimPreview.isHomingOrbs);
    const homingPaths = !Array.isArray(aimPreview) ? aimPreview.homingPaths : null;

    // Special 5-arc violet tracking preview for Tuxedo Cat's 暗夜七連影!
    if (isHomingOrbs && Array.isArray(homingPaths) && homingPaths.length > 0) {
      ctx.save();
      for (let pIdx = 0; pIdx < homingPaths.length; pIdx++) {
        const path = homingPaths[pIdx];
        if (!path || path.length < 2) continue;
        ctx.strokeStyle = pIdx % 2 === 0 ? 'rgba(156, 107, 255, 0.85)' : 'rgba(235, 220, 255, 0.9)';
        ctx.lineWidth = pIdx === 2 ? 3.2 : 2.2;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -time * 48;
        ctx.beginPath();
        ctx.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i++) {
          ctx.lineTo(path[i].x, path[i].y);
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
      return;
    }

    ctx.save();
    let color = charId === 'suneo' ? '#ffd23f' : charId === 'penguin' ? '#49b6ff' : '#ffffff';
    if (precision && hitsEnemy) color = '#ff595e';
    else if (precision && splashHitsEnemy) color = '#ffbe3d';

    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      const frac = i / points.length;
      const alpha = precision
        ? Math.max(0.58, 0.96 - frac * 0.34)
        : Math.max(0.18, 1 - i / (points.length + 4));
      const r = precision
        ? Math.max(3.0, 4.8 - frac * 1.4)
        : Math.max(2.4, 5.2 - frac * 2.4);
      ctx.fillStyle = color;
      ctx.strokeStyle = OUTLINE;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Precision landing reticle, AoE blast ring, orbital beam preview & hit lock badge
    if (precision && impact) {
      ctx.globalAlpha = 1;
      const pulse = 1 + Math.sin(time * 9) * 0.08;
      const reticleColor = hitsEnemy ? '#ff3b30' : splashHitsEnemy ? '#ff9f1c' : '#2ec4b6';

      // Vertical orbital laser preview columns for Suneo's beacon / twin laser
      if (Array.isArray(beamXs) && beamXs.length > 0) {
        for (const bx of beamXs) {
          ctx.save();
          ctx.fillStyle = hitsEnemy || splashHitsEnemy
            ? 'rgba(255, 210, 63, 0.24)'
            : 'rgba(255, 224, 102, 0.14)';
          ctx.fillRect(bx - 24, -40, 48, WORLD_H + 80);
          ctx.strokeStyle = 'rgba(255, 210, 63, 0.8)';
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 6]);
          ctx.beginPath();
          ctx.moveTo(bx, -40);
          ctx.lineTo(bx, impact.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }
      }

      // Translucent blast radius circle
      if (aoeRadius > 0) {
        ctx.save();
        ctx.fillStyle = hitsEnemy
          ? 'rgba(255, 59, 48, 0.18)'
          : splashHitsEnemy
            ? 'rgba(255, 159, 28, 0.16)'
            : 'rgba(255, 255, 255, 0.14)';
        ctx.strokeStyle = reticleColor;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.arc(impact.x, impact.y, aoeRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Crosshair target ring at exact impact coordinate
      ctx.save();
      ctx.translate(impact.x, impact.y);
      ctx.scale(pulse, pulse);

      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 5.5;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = reticleColor;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 15, 0, Math.PI * 2);
      ctx.stroke();

      // Crosshair ticks
      const tickIn = 7;
      const tickOut = 22;
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(-tickOut, 0); ctx.lineTo(-tickIn, 0);
      ctx.moveTo(tickIn, 0); ctx.lineTo(tickOut, 0);
      ctx.moveTo(0, -tickOut); ctx.lineTo(0, -tickIn);
      ctx.moveTo(0, tickIn); ctx.lineTo(0, tickOut);
      ctx.stroke();

      ctx.strokeStyle = reticleColor;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-tickOut, 0); ctx.lineTo(-tickIn, 0);
      ctx.moveTo(tickIn, 0); ctx.lineTo(tickOut, 0);
      ctx.moveTo(0, -tickOut); ctx.lineTo(0, -tickIn);
      ctx.moveTo(0, tickIn); ctx.lineTo(0, tickOut);
      ctx.stroke();

      // Center dot
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      // Compact lock-on status label above reticle
      let badgeText = null;
      let badgeBg = 'rgba(61, 37, 30, 0.88)';
      let badgeFg = '#fff8dc';
      if (frozen) {
        badgeText = hitsEnemy || splashHitsEnemy ? '❄️ 結冰偏移・近敵' : '❄️ 結冰偏移';
        badgeBg = 'rgba(34, 96, 138, 0.92)';
        badgeFg = '#dff6ff';
      } else if (hitsEnemy) {
        badgeText = '🎯 鎖定命中！';
        badgeBg = 'rgba(208, 36, 44, 0.94)';
        badgeFg = '#fff6c2';
      } else if (splashHitsEnemy) {
        badgeText = '💥 波及命中';
        badgeBg = 'rgba(196, 108, 12, 0.92)';
        badgeFg = '#fff9df';
      }

      if (badgeText) {
        ctx.save();
        ctx.font = '900 13px "Nunito", "Noto Sans TC", sans-serif';
        const tw = ctx.measureText(badgeText).width + 18;
        const bx = Math.max(12, Math.min(WORLD_W - tw - 12, impact.x - tw * 0.5));
        const by = Math.max(24, impact.y - 52);
        ctx.fillStyle = badgeBg;
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 2.4;
        roundRectPath(ctx, bx, by, tw, 24, 12);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = badgeFg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + tw * 0.5, by + 12);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  drawRemoteAimBadge(ctx, tank, aimPreview) {
    if (!Number.isFinite(aimPreview.power) || !Number.isFinite(aimPreview.angle)) return;
    const pct = Math.round(aimPreview.power * 100);
    const deg = Math.round(((-aimPreview.angle * 180) / Math.PI + 360) % 360);
    const label = `對手蓄力 ${pct}% · ${deg}°`;
    ctx.save();
    ctx.font = 'bold 14px "Nunito", "Noto Sans TC", sans-serif';
    const tw = ctx.measureText(label).width + 20;
    const bx = Math.max(16, Math.min(WORLD_W - tw - 16, tank.x - tw * 0.5));
    const by = Math.max(18, tank.y - 114);
    ctx.fillStyle = 'rgba(61, 37, 30, 0.88)';
    roundRectPath(ctx, bx, by, tw, 28, 14);
    ctx.fill();
    ctx.fillStyle = '#ffeb85';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + tw * 0.5, by + 14);
    ctx.restore();
  }

  drawProjectile(ctx, proj, time) {
    ctx.save();
    // Trail
    if (proj.trail && proj.trail.length > 1) {
      for (let i = 0; i < proj.trail.length; i++) {
        const pt = proj.trail[i];
        const frac = (i + 1) / proj.trail.length;
        ctx.globalAlpha = frac * 0.55;
        ctx.fillStyle = proj.trailColor || '#ffffff';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, Math.max(2, (proj.radius || 8) * frac * 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.translate(proj.x, proj.y);

    const rot = Math.atan2(proj.vy, proj.vx);
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 2.6;

    if (proj.kind === 'can' || proj.kind === 'skyCan') {
      // Giant tuna/cat food can!
      ctx.rotate(time * 9);
      const cw = proj.kind === 'skyCan' ? 42 : 30;
      const ch = proj.kind === 'skyCan' ? 30 : 22;
      ctx.fillStyle = '#f25c54';
      roundRectPath(ctx, -cw / 2, -ch / 2, cw, ch, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffe599';
      roundRectPath(ctx, -cw / 2 + 4, -ch / 2 + 5, cw - 8, ch - 10, 3);
      ctx.fill();
      // Cute fish mark
      ctx.fillStyle = '#e07a24';
      ctx.beginPath();
      ctx.ellipse(0, 0, cw * 0.18, ch * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (proj.kind === 'iceMissile') {
      ctx.rotate(rot);
      ctx.fillStyle = '#7ce0ff';
      ctx.beginPath();
      ctx.moveTo(15, 0);
      ctx.lineTo(-4, -9);
      ctx.lineTo(-14, 0);
      ctx.lineTo(-4, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (proj.kind === 'lightning') {
      ctx.rotate(rot);
      ctx.fillStyle = '#ffe14d';
      ctx.beginPath();
      ctx.moveTo(14, -2);
      ctx.lineTo(0, -8);
      ctx.lineTo(2, -1);
      ctx.lineTo(-14, 2);
      ctx.lineTo(0, 8);
      ctx.lineTo(-2, 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (proj.kind === 'beacon') {
      ctx.rotate(time * 7);
      ctx.fillStyle = '#ffd54a';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff4d4d';
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fill();
    } else if (proj.kind === 'homingOrb') {
      // Glowing violet-silver shadow comet orb
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 18);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      glow.addColorStop(0.45, 'rgba(156, 107, 255, 0.85)');
      glow.addColorStop(1, 'rgba(124, 77, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#7c4dff';
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      drawStar(ctx, 0, 0, 6, 2.5, 4);
      ctx.fill();
    } else if (proj.kind === 'splitBlack' || proj.kind === 'splitWhite') {
      ctx.fillStyle = proj.kind === 'splitWhite' ? '#ffffff' : '#262933';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#e8435b';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Standard fluffy shell
      ctx.fillStyle = proj.color || '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, proj.radius || 8.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  drawOrbitalBeam(ctx, beam) {
    const alpha = Math.max(0, Math.min(1, beam.timer / beam.maxTimer));
    const width = beam.width * (0.65 + alpha * 0.6);
    ctx.save();

    // Outer golden glow
    const grad = ctx.createLinearGradient(beam.x - width, 0, beam.x + width, 0);
    grad.addColorStop(0, 'rgba(255, 200, 40, 0)');
    grad.addColorStop(0.25, `rgba(255, 215, 64, ${0.55 * alpha})`);
    grad.addColorStop(0.5, `rgba(255, 255, 230, ${0.95 * alpha})`);
    grad.addColorStop(0.75, `rgba(255, 215, 64, ${0.55 * alpha})`);
    grad.addColorStop(1, 'rgba(255, 200, 40, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(beam.x - width, -120, width * 2, WORLD_H + 220);

    // Core beam
    ctx.fillStyle = `rgba(255, 255, 245, ${0.9 * alpha})`;
    ctx.fillRect(beam.x - width * 0.24, -120, width * 0.48, WORLD_H + 220);

    // Ground flash ring
    ctx.fillStyle = `rgba(255, 224, 90, ${0.65 * alpha})`;
    ctx.beginPath();
    ctx.ellipse(beam.x, beam.impactY, width * 1.15, 22 * alpha + 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawParticles(ctx, particles) {
    for (const p of particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot || 0);
      if (p.shape === 'confetti') {
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.7, -p.size * 0.35, p.size * 1.4, p.size * 0.7);
      } else if (p.shape === 'square') {
        ctx.fillStyle = p.color;
        ctx.strokeStyle = OUTLINE;
        ctx.lineWidth = 1.5;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
        ctx.strokeRect(-p.size * 0.5, -p.size * 0.5, p.size, p.size);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawBlizzardOverlay(ctx, timer, time) {
    const alpha = Math.min(1, timer * 1.4);
    ctx.save();
    ctx.fillStyle = `rgba(170, 232, 255, ${0.32 * alpha})`;
    ctx.fillRect(-200, -100, WORLD_W + 400, WORLD_H + 200);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.9 * alpha})`;
    for (let i = 0; i < 42; i++) {
      const sx = ((i * 89 + time * 420) % (WORLD_W + 100)) - 50;
      const sy = ((i * 67 + time * 260) % (WORLD_H + 60)) - 30;
      ctx.beginPath();
      ctx.arc(sx, sy, 3 + (i % 4), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawFloatingTexts(ctx, texts) {
    for (const ft of texts) {
      const alpha = Math.max(0, Math.min(1, ft.life / ft.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${ft.size || 24}px "Nunito", "Noto Sans TC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = OUTLINE;
      ctx.lineWidth = 5;
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color || '#ffec70';
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }
  }

  drawEmoteBubble(ctx, tank, emote) {
    const progress = 1 - emote.timer / emote.maxTimer;
    const popScale = progress < 0.12 ? 0.4 + (progress / 0.12) * 0.7 : 1.0 + Math.sin(progress * Math.PI * 5) * 0.06;
    const alpha = emote.timer < 0.35 ? emote.timer / 0.35 : 1;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(tank.x, tank.y - 98);
    ctx.scale(popScale, popScale);

    // Speech bubble
    ctx.fillStyle = '#fffdf8';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    roundRectPath(ctx, -44, -30, 88, 44, 16);
    ctx.fill();
    ctx.stroke();

    // Pointer tail
    ctx.beginPath();
    ctx.moveTo(-7, 14);
    ctx.lineTo(0, 24);
    ctx.lineTo(7, 14);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    const map = {
      taunt: { icon: '😜', text: '略略~' },
      cry: { icon: '😭', text: '嗚嗚' },
      thumbs: { icon: '👍', text: '讚啦' },
      shock: { icon: '😱', text: '蛤!?' },
    };
    const item = map[emote.id] || map.taunt;
    ctx.font = '22px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.icon, -18, -8);

    ctx.fillStyle = OUTLINE;
    ctx.font = 'bold 14px "Noto Sans TC", sans-serif';
    ctx.fillText(item.text, 16, -8);

    ctx.restore();
  }

  drawDragIndicator(ctx, drag) {
    ctx.save();
    const { startX, startY, curX, curY, power, angleDeg } = drag;

    // Anchor circle where finger touched
    ctx.strokeStyle = 'rgba(61, 37, 30, 0.55)';
    ctx.fillStyle = 'rgba(255, 252, 240, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(startX, startY, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Pull line
    ctx.strokeStyle = '#ff7b54';
    ctx.lineWidth = 4;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(curX, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Finger knob
    ctx.fillStyle = '#ffda47';
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(curX, curY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Power & angle floating badge
    const label = `${Math.round(power * 100)}% · ${angleDeg.toFixed(1)}°`;
    ctx.font = 'bold 13px "Nunito", "Noto Sans TC", sans-serif';
    const tw = ctx.measureText(label).width + 18;
    const bx = startX - tw * 0.5;
    const by = startY - 48;
    ctx.fillStyle = 'rgba(61, 37, 30, 0.88)';
    roundRectPath(ctx, bx, by, tw, 26, 13);
    ctx.fill();
    ctx.fillStyle = '#fff8dc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, startX, by + 13);

    ctx.restore();
  }
}
