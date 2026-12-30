/**
 * main.js — Fluffy Tank (毛球戰車大作戰) main application controller.
 * Manages screens, mobile touch aiming & pointer capture, all 4 character skills,
 * awakening/cooldown rules, 5 PVE stages, Hotseat, Online P2P host-authoritative sync,
 * Suneo 5-tap secret unlock, emotes, mute, stats export/reset, and fixed-step loop.
 */

import {
  CHARACTERS,
  CHARACTER_ORDER,
  EMOTES,
  PVE_STAGES,
  isAwakeningThresholdMet,
  clampHp,
  getCharacter,
  createTankState,
} from './characters.js?v=1.0.7';
import {
  WORLD_W,
  WORLD_H,
  FIXED_DT,
  TANK_RADIUS,
  PRECISION_PREDICT_STEPS,
  generateTerrain,
  getTerrainY,
  carveCrater,
  serializeTerrain,
  deserializeTerrain,
  buildBlocksForStage,
  defaultArenaBlocks,
  getMuzzlePosition,
  computeLaunchVelocity,
  stepProjectile,
  pointHitsBlock,
  pointHitsTank,
  predictTrajectory,
  predictTrajectoryDetailed,
  settleBlocksOnTerrain,
  clampTankPosition,
  dragDeltaToAim,
  computeAiShot,
} from './physics.js?v=1.0.7';
import { GameRenderer, renderCharacterPortrait } from './renderer.js?v=1.0.7';
import { AudioEngine } from './audio.js?v=1.0.7';
import {
  loadSave,
  setSuneoUnlocked,
  setMutedPreference,
  setPrecisionAimPreference,
  recordMatchResult,
  getMostUsedCharacter,
  exportSaveJson,
  resetSave,
  saveOnlineSession,
  loadOnlineSession,
} from './storage.js?v=1.0.7';
import {
  NetworkManager,
  normalizeRoomCode,
  isValidRoomCode,
  buildInviteUrl,
  getRoomCodeFromUrl,
} from './network.js?v=1.0.7';

export const APP_VERSION = '1.0.7';
export const AIM_PREVIEW_TTL_MS = 1600;
export const AIM_PREVIEW_HOLD_REFRESH_MS = 450;

class FluffyTankApp {
  constructor() {
    this.save = loadSave();
    this.audio = new AudioEngine(this.save.muted);
    this.precisionAim = this.save.precisionAim !== false;
    this.screen = 'title'; // title | stageSelect | charSelect | onlineLobby | battle | result
    this.mode = 'pve'; // pve | hotseat | online
    this.selectedStageId = 1;
    this.selectedChars = { p1: 'penguin', p2: 'orange' };
    this.charSelectSlot = 'p1'; // For hotseat P1 then P2 selection
    this.onlineReady = { host: false, guest: false };

    // Secret Suneo 5-tap counter on Char Select title logo
    this.logoTapCount = 0;
    this.logoLastTapAt = 0;

    // Portrait orientation hint dismissed state
    this.portraitHintDismissed = false;

    // Battle state
    this.battle = null;
    this.selectedSkill = 'basic'; // basic | signature | awakening
    this._aimPreviewSeq = 0;
    this._lastAimSync = 0;
    this._lastAimSentPower = -1;
    this._lastAimSentAngle = 0;
    this.drag = {
      active: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      curX: 0,
      curY: 0,
      angle: -0.45,
      power: 0.5,
      angleDeg: 26,
    };

    // Fixed-timestep loop state
    this.rafId = null;
    this.lastFrameTs = 0;
    this.dtAccum = 0;
    this.aiTimer = null;

    // Network manager
    this.network = new NetworkManager({
      onStatus: (status, msg) => this.handleNetworkStatus(status, msg),
      onError: (err) => this.handleNetworkError(err),
      onPeerConnected: (info) => this.handlePeerConnected(info),
      onPeerDisconnected: (info) => this.handlePeerDisconnected(info),
      onMessage: (msg) => this.handleNetworkMessage(msg),
    });

    this.dom = {};
    this.renderer = null;

    this.init();
  }

  init() {
    this.cacheDom();
    this.renderer = new GameRenderer(this.dom.battleCanvas);
    this.bindEvents();
    this.updateMuteButtons();
    this.updatePrecisionAimButton();
    this.checkPortraitHint();
    this.showScreen('title');

    // Auto-open Online lobby if invite URL has ?room=XXXXX
    const urlRoom = getRoomCodeFromUrl();
    if (urlRoom) {
      this.openOnlineLobby(urlRoom);
    }

    // Start render/physics loop
    this.lastFrameTs = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0, (now - this.lastFrameTs) / 1000));
      this.lastFrameTs = now;
      this.update(dt);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);

    // Expose safe verification handle for automated testing & inspection
    window.__FLUFFY_TANK__ = this;
  }

  cacheDom() {
    const $ = (id) => document.getElementById(id);
    this.dom = {
      app: $('app'),
      portraitOverlay: $('portrait-overlay'),
      btnDismissPortrait: $('btn-dismiss-portrait'),
      toast: $('toast'),

      // Screens
      screens: {
        title: $('screen-title'),
        stageSelect: $('screen-stage-select'),
        charSelect: $('screen-char-select'),
        onlineLobby: $('screen-online-lobby'),
        battle: $('screen-battle'),
      },

      // Title
      titleLogo: $('title-logo'),
      btnModePve: $('btn-mode-pve'),
      btnModeHotseat: $('btn-mode-hotseat'),
      btnModeOnline: $('btn-mode-online'),
      btnOpenStats: $('btn-open-stats'),
      btnTitleMute: $('btn-title-mute'),

      // Stage Select
      stageList: $('stage-list'),
      btnStageBack: $('btn-stage-back'),

      // Char Select
      charSelectLogo: $('char-select-logo'),
      charSelectSubtitle: $('char-select-subtitle'),
      charGrid: $('char-grid'),
      charDetailPanel: $('char-detail-panel'),
      btnCharConfirm: $('btn-char-confirm'),
      btnCharBack: $('btn-char-back'),

      // Online Lobby
      onlineLogo: $('online-logo'),
      onlinePanel: document.querySelector('#screen-online-lobby .online-panel'),
      btnCreateRoom: $('btn-create-room'),
      btnJoinRoom: $('btn-join-room'),
      inputRoomCode: $('input-room-code'),
      onlineStatusBox: $('online-status-box'),
      onlineRoomInfo: $('online-room-info'),
      displayRoomCode: $('display-room-code'),
      btnCopyInvite: $('btn-copy-invite'),
      onlineCharPicker: $('online-char-picker'),
      onlinePeerSummary: $('online-peer-summary'),
      btnOnlineStart: $('btn-online-start'),
      btnOnlineBack: $('btn-online-back'),

      // Battle HUD
      battleCanvas: $('battle-canvas'),
      hudP1Name: $('hud-p1-name'),
      hudP1HpBar: $('hud-p1-hp-bar'),
      hudP1HpText: $('hud-p1-hp-text'),
      hudP1Badges: $('hud-p1-badges'),
      hudP2Name: $('hud-p2-name'),
      hudP2HpBar: $('hud-p2-hp-bar'),
      hudP2HpText: $('hud-p2-hp-text'),
      hudP2Badges: $('hud-p2-badges'),
      hudTurnText: $('hud-turn-text'),
      hudWindText: $('hud-wind-text'),
      hudStageTag: $('hud-stage-tag'),
      btnBattleAim: $('btn-battle-aim'),
      btnBattleMute: $('btn-battle-mute'),
      btnBattleMenu: $('btn-battle-menu'),
      splitHintBanner: $('split-hint-banner'),
      btnSkillBasic: $('btn-skill-basic'),
      btnSkillSignature: $('btn-skill-signature'),
      btnSkillAwakening: $('btn-skill-awakening'),
      emoteBar: $('emote-bar'),

      // Disconnect overlay in battle
      disconnectOverlay: $('disconnect-overlay'),
      disconnectMessage: $('disconnect-message'),
      btnReconnectRetry: $('btn-reconnect-retry'),
      btnReconnectExit: $('btn-reconnect-exit'),

      // Result modal
      modalResult: $('modal-result'),
      resultTitle: $('result-title'),
      resultStars: $('result-stars'),
      resultSummary: $('result-summary'),
      btnResultRetry: $('btn-result-retry'),
      btnResultNext: $('btn-result-next'),
      btnResultHome: $('btn-result-home'),

      // Secret password modal
      modalPassword: $('modal-password'),
      inputSecretPwd: $('input-secret-pwd'),
      pwdFeedback: $('pwd-feedback'),
      btnPwdSubmit: $('btn-pwd-submit'),
      btnPwdCancel: $('btn-pwd-cancel'),

      // Stats modal
      modalStats: $('modal-stats'),
      statsSummaryGrid: $('stats-summary-grid'),
      statsStagesList: $('stats-stages-list'),
      statsRecentList: $('stats-recent-list'),
      btnStatsExport: $('btn-stats-export'),
      btnStatsReset: $('btn-stats-reset'),
      btnStatsClose: $('btn-stats-close'),
      statsExportBox: $('stats-export-box'),

      // Reset confirmation modal
      modalResetConfirm: $('modal-reset-confirm'),
      btnResetConfirmYes: $('btn-reset-confirm-yes'),
      btnResetConfirmNo: $('btn-reset-confirm-no'),
    };
  }

  bindEvents() {
    // Portrait orientation hint dismiss
    this.dom.btnDismissPortrait.addEventListener('click', () => {
      this.portraitHintDismissed = true;
      this.dom.portraitOverlay.classList.add('hidden');
      this.audio.playDing();
    });

    const handleViewportChange = () => {
      this.cancelActiveDrag();
      this.checkPortraitHint();
      if (this.renderer) this.renderer.resize();
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);
    window.addEventListener('blur', () => this.cancelActiveDrag());

    // Mute buttons
    const toggleMute = () => {
      const next = !this.audio.isMuted();
      this.audio.setMuted(next);
      this.save = setMutedPreference(next);
      this.updateMuteButtons();
      if (!next) this.audio.playDing();
      this.showToast(next ? '🔇 已靜音' : '🔊 音效已開啟');
    };
    this.dom.btnTitleMute.addEventListener('click', toggleMute);
    this.dom.btnBattleMute.addEventListener('click', toggleMute);

    // Title actions
    this.dom.btnModePve.addEventListener('click', () => {
      this.audio.playDing();
      this.mode = 'pve';
      this.renderStageList();
      this.showScreen('stageSelect');
    });

    this.dom.btnModeHotseat.addEventListener('click', () => {
      this.audio.playDing();
      this.mode = 'hotseat';
      this.charSelectSlot = 'p1';
      this.openCharSelect();
    });

    this.dom.btnModeOnline.addEventListener('click', () => {
      this.audio.playDing();
      this.openOnlineLobby();
    });

    this.dom.btnOpenStats.addEventListener('click', () => {
      this.audio.playDing();
      this.openStatsModal();
    });

    // Stage Select
    this.dom.btnStageBack.addEventListener('click', () => {
      this.audio.playDing();
      this.showScreen('title');
    });

    // Char Select, Title & Online Logo Secret 5-tap trigger
    this.dom.charSelectLogo.addEventListener('click', () => {
      this.handleSecretLogoTap(this.dom.charSelectLogo);
    });
    if (this.dom.titleLogo) {
      this.dom.titleLogo.addEventListener('click', () => {
        this.handleSecretLogoTap(this.dom.titleLogo);
      });
    }
    if (this.dom.onlineLogo) {
      this.dom.onlineLogo.addEventListener('click', () => {
        this.handleSecretLogoTap(this.dom.onlineLogo);
      });
    }

    this.dom.btnCharBack.addEventListener('click', () => {
      this.audio.playDing();
      if (this.mode === 'hotseat' && this.charSelectSlot === 'p2') {
        this.charSelectSlot = 'p1';
        this.renderCharSelect();
      } else if (this.mode === 'pve') {
        this.showScreen('stageSelect');
      } else {
        this.showScreen('title');
      }
    });

    this.dom.btnCharConfirm.addEventListener('click', () => {
      this.audio.playDing();
      if (this.mode === 'hotseat' && this.charSelectSlot === 'p1') {
        this.charSelectSlot = 'p2';
        this.renderCharSelect();
        return;
      }
      if (this.mode === 'pve') {
        this.startPveStage(this.selectedStageId);
      } else if (this.mode === 'hotseat') {
        this.startHotseatMatch();
      }
    });

    // Password modal
    this.dom.btnPwdSubmit.addEventListener('click', () => this.submitSecretPassword());
    this.dom.inputSecretPwd.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.submitSecretPassword();
    });
    this.dom.btnPwdCancel.addEventListener('click', () => {
      this.dom.modalPassword.classList.add('hidden');
      this.logoTapCount = 0;
    });

    // Online lobby
    this.dom.btnCreateRoom.addEventListener('click', () => this.handleCreateRoom());
    this.dom.btnJoinRoom.addEventListener('click', () => this.handleJoinRoom());
    this.dom.inputRoomCode.addEventListener('input', (e) => {
      e.target.value = normalizeRoomCode(e.target.value);
    });
    this.dom.inputRoomCode.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.handleJoinRoom();
    });
    this.dom.btnCopyInvite.addEventListener('click', () => this.copyInviteUrl());
    this.dom.btnOnlineStart.addEventListener('click', () => this.handleOnlineStartClick());
    this.dom.btnOnlineBack.addEventListener('click', () => {
      this.audio.playDing();
      this.leaveOnlineMode();
      this.showScreen('title');
    });

    // Battle top menu & precision aim toggle
    if (this.dom.btnBattleAim) {
      this.dom.btnBattleAim.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.dom.btnBattleAim.addEventListener('click', (e) => {
        e.stopPropagation();
        this.precisionAim = !this.precisionAim;
        this.save = setPrecisionAimPreference(this.precisionAim);
        this.updatePrecisionAimButton();
        this.audio.playDing();
        this.showToast(
          this.precisionAim
            ? '🎯 精準瞄準：開（顯示完整彈道、落點準星與爆炸範圍）'
            : '🎯 精準瞄準：關（經典短預測線）'
        );
      });
    }
    this.dom.btnBattleMenu.addEventListener('click', () => {
      this.audio.playDing();
      this.exitBattleToHome();
    });

    // Skill buttons (stopPropagation on pointerdown so canvas never hijacks touch!)
    const bindSkillBtn = (btn, skillId) => {
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectSkill(skillId);
      });
    };
    bindSkillBtn(this.dom.btnSkillBasic, 'basic');
    bindSkillBtn(this.dom.btnSkillSignature, 'signature');
    bindSkillBtn(this.dom.btnSkillAwakening, 'awakening');

    // Emotes bar
    this.dom.emoteBar.innerHTML = '';
    for (const em of EMOTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-emote';
      btn.dataset.emote = em.id;
      btn.setAttribute('aria-label', em.label);
      btn.title = em.label;
      btn.innerHTML = `<span class="emote-emoji">${em.emoji}</span>`;
      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.triggerEmote(em.id);
      });
      this.dom.emoteBar.appendChild(btn);
    }

    // Disconnect overlay
    this.dom.btnReconnectRetry.addEventListener('click', () => this.handleReconnectRetry());
    this.dom.btnReconnectExit.addEventListener('click', () => {
      this.leaveOnlineMode();
      this.exitBattleToHome();
    });

    // Result modal
    this.dom.btnResultRetry.addEventListener('click', () => {
      this.audio.playDing();
      this.dom.modalResult.classList.add('hidden');
      if (this.mode === 'pve') this.startPveStage(this.selectedStageId);
      else if (this.mode === 'hotseat') this.startHotseatMatch();
      else if (this.mode === 'online') {
        if (this.network.role === 'host') {
          this.startOnlineMatchAsHost();
        } else {
          this.showToast('等待房主重新開局...');
        }
      }
    });
    this.dom.btnResultNext.addEventListener('click', () => {
      this.audio.playDing();
      this.dom.modalResult.classList.add('hidden');
      if (this.mode === 'pve' && this.selectedStageId < 5) {
        this.selectedStageId += 1;
        this.startPveStage(this.selectedStageId);
      }
    });
    this.dom.btnResultHome.addEventListener('click', () => {
      this.audio.playDing();
      this.dom.modalResult.classList.add('hidden');
      this.exitBattleToHome();
    });

    // Stats modal
    this.dom.btnStatsClose.addEventListener('click', () => {
      this.dom.modalStats.classList.add('hidden');
    });
    this.dom.btnStatsExport.addEventListener('click', () => this.handleExportStats());
    this.dom.btnStatsReset.addEventListener('click', () => {
      this.dom.modalResetConfirm.classList.remove('hidden');
    });
    this.dom.btnResetConfirmNo.addEventListener('click', () => {
      this.dom.modalResetConfirm.classList.add('hidden');
    });
    this.dom.btnResetConfirmYes.addEventListener('click', () => {
      this.save = resetSave();
      this.audio.setMuted(this.save.muted);
      this.precisionAim = this.save.precisionAim !== false;
      this.updateMuteButtons();
      this.updatePrecisionAimButton();
      this.dom.modalResetConfirm.classList.add('hidden');
      this.renderStatsModal();
      this.showToast('已重置所有戰績與解鎖資料');
    });

    // Full-screen battle canvas touch/pointer aiming + mid-air split
    const canvas = this.dom.battleCanvas;
    canvas.addEventListener('pointerdown', (e) => this.onCanvasPointerDown(e));
    canvas.addEventListener('pointermove', (e) => this.onCanvasPointerMove(e));
    canvas.addEventListener('pointerup', (e) => this.onCanvasPointerUp(e));
    canvas.addEventListener('pointercancel', () => this.cancelActiveDrag());
  }

  showScreen(name) {
    this.screen = name;
    for (const [k, el] of Object.entries(this.dom.screens)) {
      if (k === name) el.classList.remove('hidden');
      else el.classList.add('hidden');
    }
    this.checkPortraitHint();
  }

  checkPortraitHint() {
    const isNarrowPortrait = window.innerWidth < 768 && window.innerHeight > window.innerWidth;
    if (isNarrowPortrait && !this.portraitHintDismissed) {
      this.dom.portraitOverlay.classList.remove('hidden');
    } else {
      this.dom.portraitOverlay.classList.add('hidden');
    }
  }

  updateMuteButtons() {
    const muted = this.audio.isMuted();
    for (const btn of [this.dom.btnTitleMute, this.dom.btnBattleMute]) {
      if (!btn) continue;
      btn.textContent = muted ? '🔇' : '🔊';
      btn.setAttribute('aria-pressed', String(muted));
      btn.title = muted ? '解除靜音' : '靜音';
    }
  }

  updatePrecisionAimButton() {
    const btn = this.dom.btnBattleAim;
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(this.precisionAim));
    btn.title = this.precisionAim
      ? '精準瞄準：開（點擊切換經典短預測線）'
      : '精準瞄準：關（點擊開啟完整落點準星）';
  }

  showToast(msg, duration = 2600) {
    const el = this.dom.toast;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, duration);
  }

  /* ==================== STAGE SELECT ==================== */

  renderStageList() {
    this.save = loadSave();
    const wrap = this.dom.stageList;
    wrap.innerHTML = '';
    for (const st of PVE_STAGES) {
      const rec = this.save.stages[st.id] || { cleared: false, stars: 0, bestTurns: null };
      const enemy = getCharacter(st.enemyChar);
      const starsStr = '★'.repeat(rec.stars) + '☆'.repeat(3 - rec.stars);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `stage-card${rec.cleared ? ' cleared' : ''}`;
      card.dataset.stageId = String(st.id);
      card.innerHTML = `
        <div class="stage-card-head">
          <span class="stage-name">${st.name}</span>
          <span class="stage-stars" aria-label="${rec.stars} 星">${starsStr}</span>
        </div>
        <div class="stage-card-meta">
          <span>${st.subtitle}</span>
          <span>對手：${enemy.name}</span>
          <span>${rec.bestTurns ? `最佳 ${rec.bestTurns} 回合` : '尚未通關'}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        this.audio.playDing();
        this.selectedStageId = st.id;
        this.charSelectSlot = 'p1';
        this.openCharSelect();
      });
      wrap.appendChild(card);
    }
  }

  /* ==================== CHAR SELECT & SECRET SUNEO ==================== */

  openCharSelect() {
    this.logoTapCount = 0;
    this.renderCharSelect();
    this.showScreen('charSelect');
  }

  handleSecretLogoTap(targetEl = null) {
    // Once Suneo is already unlocked, suppress secret tap resonance & password prompt
    if (this.save && this.save.suneoUnlocked) {
      return;
    }
    const now = Date.now();
    if (now - this.logoLastTapAt > 4000) {
      this.logoTapCount = 0;
    }
    this.logoLastTapAt = now;
    this.logoTapCount += 1;

    if (targetEl) {
      targetEl.classList.remove('logo-tap-pop');
      void targetEl.offsetWidth;
      targetEl.classList.add('logo-tap-pop');
      setTimeout(() => targetEl.classList.remove('logo-tap-pop'), 110);
    }

    if (this.logoTapCount < 5) {
      this.audio.playChirp(0.85 + this.logoTapCount * 0.08);
      this.showToast(`✨ 神秘共鳴 (${this.logoTapCount}/5)... 再連點開啟密碼認證`, 1800);
      return;
    }

    // 5th consecutive tap opens secret password modal!
    this.logoTapCount = 0;
    this.audio.playDing();
    this.dom.inputSecretPwd.value = '';
    this.dom.pwdFeedback.textContent = '';
    this.dom.pwdFeedback.className = 'pwd-feedback';
    this.dom.modalPassword.classList.remove('hidden');
    setTimeout(() => this.dom.inputSecretPwd.focus(), 50);
  }

  handleCharSelectLogoTap() {
    this.handleSecretLogoTap(this.dom.charSelectLogo);
  }

  submitSecretPassword() {
    const val = (this.dom.inputSecretPwd.value || '').trim();
    if (val === '1234') {
      this.save = setSuneoUnlocked(true);
      this.audio.playVictory();
      this.dom.pwdFeedback.textContent = '✨ 密碼正確！隱藏角色「小夫」已解鎖！';
      this.dom.pwdFeedback.className = 'pwd-feedback success';
      this.dom.modalPassword.classList.add('golden-flash');
      setTimeout(() => {
        this.dom.modalPassword.classList.remove('golden-flash');
        this.dom.modalPassword.classList.add('hidden');
        if (this.screen === 'onlineLobby') {
          const mySide = this.network.role === 'guest' ? 'p2' : 'p1';
          this.selectedChars[mySide] = 'suneo';
          this.renderOnlineCharPicker();
          this.syncOnlineLobbyState();
        } else {
          this.selectedChars[this.charSelectSlot] = 'suneo';
          if (this.screen === 'charSelect') {
            this.renderCharSelect();
          }
        }
        this.showToast('👑 金光降臨！隱藏角色「小夫」已永久解鎖！', 3400);
      }, 650);
    } else {
      this.audio.playError();
      this.dom.pwdFeedback.textContent = '❌ 密碼錯誤，請再試一次！';
      this.dom.pwdFeedback.className = 'pwd-feedback error';
      this.dom.modalPassword.classList.remove('shake');
      void this.dom.modalPassword.offsetWidth;
      this.dom.modalPassword.classList.add('shake');
    }
  }

  renderCharSelect() {
    this.save = loadSave();
    const slot = this.charSelectSlot;
    if (this.mode === 'hotseat') {
      this.dom.charSelectSubtitle.textContent =
        slot === 'p1' ? '本機雙人對戰 — 請選擇【玩家 1】角色' : '本機雙人對戰 — 請選擇【玩家 2】角色';
      this.dom.btnCharConfirm.textContent = slot === 'p1' ? '下一步：選擇玩家 2 →' : '開始雙人對戰！';
    } else {
      const st = PVE_STAGES.find((s) => s.id === this.selectedStageId) || PVE_STAGES[0];
      this.dom.charSelectSubtitle.textContent = `${st.name} — 自由選擇已解鎖角色出戰`;
      this.dom.btnCharConfirm.textContent = '出擊！開始關卡';
    }

    // Ensure selected character is unlocked
    if (this.selectedChars[slot] === 'suneo' && !this.save.suneoUnlocked) {
      this.selectedChars[slot] = 'penguin';
    }

    const grid = this.dom.charGrid;
    grid.innerHTML = '';

    for (const charId of CHARACTER_ORDER) {
      const def = CHARACTERS[charId];
      const locked = def.secret && !this.save.suneoUnlocked;
      const selected = !locked && this.selectedChars[slot] === charId;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `char-card${selected ? ' selected' : ''}${locked ? ' locked' : ''}`;
      card.dataset.charId = charId;
      card.setAttribute('aria-disabled', String(locked));
      if (locked) card.title = '連點 5 下開啟隱藏認證';
      card.innerHTML = `
        <canvas class="char-portrait" width="96" height="96"></canvas>
        <div class="char-card-name">${locked ? '？？？' : def.name}</div>
        <div class="char-card-hp">${locked ? '隱藏角色' : `HP ${def.maxHp}`}</div>
      `;

      const portrait = card.querySelector('canvas');
      requestAnimationFrame(() => renderCharacterPortrait(portrait, charId, locked));

      card.addEventListener('click', () => {
        if (locked) {
          this.handleSecretLogoTap(card);
          return;
        }
        this.audio.playDing();
        this.selectedChars[slot] = charId;
        this.renderCharSelect();
      });
      grid.appendChild(card);
    }

    // Render detail panel for current selection
    const curDef = getCharacter(this.selectedChars[slot]);
    this.dom.charDetailPanel.innerHTML = `
      <div class="detail-head">
        <strong>${curDef.name}</strong>
        <span class="detail-title">${curDef.title}</span>
        <span class="detail-hp">HP ${curDef.maxHp}</span>
      </div>
      <div class="detail-passive">被動：${curDef.passiveDesc}</div>
      <div class="detail-skills">
        <div><span>${curDef.skills.basic.icon} ${curDef.skills.basic.name}</span>：${curDef.skills.basic.desc}</div>
        <div><span>${curDef.skills.signature.icon} ${curDef.skills.signature.name} (CD 2回合)</span>：${curDef.skills.signature.desc}</div>
        <div><span>${curDef.skills.awakening.icon} ${curDef.skills.awakening.name} (覺醒)</span>：${curDef.skills.awakening.desc}</div>
      </div>
    `;
  }

  /* ==================== ONLINE LOBBY & P2P SYNC ==================== */

  openOnlineLobby(prefillRoom = '') {
    this.mode = 'online';
    this.dom.inputRoomCode.value = prefillRoom || '';
    if (this.dom.onlinePanel) this.dom.onlinePanel.classList.remove('in-room');
    this.dom.onlineRoomInfo.classList.add('hidden');
    this.dom.onlineCharPicker.classList.add('hidden');
    this.dom.btnOnlineStart.classList.add('hidden');
    this.dom.onlineStatusBox.textContent = '請建立 5 碼房間，或輸入好友的 5 碼房號加入對戰。';
    this.dom.onlineStatusBox.className = 'online-status-box';
    this.renderOnlineCharPicker();
    this.showScreen('onlineLobby');

    // Check if there's an existing session to rejoin
    const prev = loadOnlineSession();
    if (!prefillRoom && prev && prev.roomCode && prev.role === 'guest') {
      this.dom.inputRoomCode.value = prev.roomCode;
    }
  }

  renderOnlineCharPicker() {
    this.save = loadSave();
    const picker = this.dom.onlineCharPicker;
    const mySide = this.network.role === 'guest' ? 'p2' : 'p1';
    if (this.selectedChars[mySide] === 'suneo' && !this.save.suneoUnlocked) {
      this.selectedChars[mySide] = 'penguin';
    }

    picker.innerHTML = `<div class="online-picker-label">選擇你的出戰角色（${mySide === 'p1' ? '房主 P1' : '挑戰者 P2'}）：</div><div class="online-picker-row"></div>`;
    const row = picker.querySelector('.online-picker-row');

    for (const charId of CHARACTER_ORDER) {
      const def = CHARACTERS[charId];
      const locked = def.secret && !this.save.suneoUnlocked;
      const isSelected = !locked && this.selectedChars[mySide] === charId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `online-char-btn${isSelected ? ' selected' : ''}${locked ? ' locked' : ''}`;
      btn.dataset.charId = charId;
      btn.setAttribute('aria-disabled', String(locked));
      if (locked) btn.title = '連點 5 下開啟隱藏認證';
      btn.textContent = locked ? '？？？' : `${def.skills.basic.icon} ${def.name}`;
      btn.addEventListener('click', () => {
        if (locked) {
          this.handleSecretLogoTap(btn);
          return;
        }
        this.audio.playDing();
        this.selectedChars[mySide] = charId;
        this.renderOnlineCharPicker();
        this.syncOnlineLobbyState();
      });
      row.appendChild(btn);
    }
    this.updateOnlinePeerSummary();
  }

  updateOnlinePeerSummary() {
    const p1Name = getCharacter(this.selectedChars.p1).name;
    const p2Name = getCharacter(this.selectedChars.p2).name;
    const connected = this.network.isConnected();
    this.dom.onlinePeerSummary.textContent = connected
      ? `已連線｜房主 P1：${p1Name} vs 挑戰者 P2：${p2Name}`
      : `等待對手連線｜房主 P1：${p1Name}`;

    if (this.network.role === 'host' && connected) {
      this.dom.btnOnlineStart.classList.remove('hidden');
      this.dom.btnOnlineStart.disabled = false;
      this.dom.btnOnlineStart.textContent = '🚀 房主開始對戰！';
    } else if (this.network.role === 'guest' && connected) {
      this.dom.btnOnlineStart.classList.remove('hidden');
      this.dom.btnOnlineStart.disabled = true;
      this.dom.btnOnlineStart.textContent = '等待房主按下開始對戰...';
    } else {
      this.dom.btnOnlineStart.classList.add('hidden');
    }
  }

  async handleCreateRoom() {
    this.audio.playDing();
    this.dom.btnCreateRoom.disabled = true;
    this.dom.btnJoinRoom.disabled = true;
    const code = await this.network.createRoom();
    this.dom.btnCreateRoom.disabled = false;
    this.dom.btnJoinRoom.disabled = false;

    if (!code) return;

    saveOnlineSession({ roomCode: code, role: 'host' });
    this.dom.displayRoomCode.textContent = code;
    if (this.dom.onlinePanel) this.dom.onlinePanel.classList.add('in-room');
    this.dom.onlineRoomInfo.classList.remove('hidden');
    this.dom.onlineCharPicker.classList.remove('hidden');
    this.renderOnlineCharPicker();
    if (this.dom.screens.onlineLobby) this.dom.screens.onlineLobby.scrollTop = 0;
  }

  async handleJoinRoom() {
    this.audio.playDing();
    const raw = this.dom.inputRoomCode.value;
    const code = normalizeRoomCode(raw);
    if (!isValidRoomCode(code)) {
      this.handleNetworkError({
        code: 'INVALID_CODE',
        message: '房號格式錯誤：請輸入 5 碼英數字房號。',
      });
      return;
    }

    this.dom.btnCreateRoom.disabled = true;
    this.dom.btnJoinRoom.disabled = true;
    const prevSession = loadOnlineSession();
    const isRejoin = Boolean(prevSession && prevSession.roomCode === code);
    const ok = await this.network.joinRoom(code, isRejoin);
    this.dom.btnCreateRoom.disabled = false;
    this.dom.btnJoinRoom.disabled = false;

    if (ok) {
      saveOnlineSession({ roomCode: code, role: 'guest' });
      this.dom.displayRoomCode.textContent = code;
      if (this.dom.onlinePanel) this.dom.onlinePanel.classList.add('in-room');
      this.dom.onlineRoomInfo.classList.remove('hidden');
      this.dom.onlineCharPicker.classList.remove('hidden');
      this.renderOnlineCharPicker();
      if (this.dom.screens.onlineLobby) this.dom.screens.onlineLobby.scrollTop = 0;
    }
  }

  async copyInviteUrl() {
    if (!this.network.roomCode) return;
    const invite = buildInviteUrl(this.network.roomCode);
    try {
      await navigator.clipboard.writeText(invite);
      this.showToast(`📋 已複製邀請網址（房號 ${this.network.roomCode}）`);
    } catch {
      // Fallback copy
      const ta = document.createElement('textarea');
      ta.value = invite;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        this.showToast(`📋 已複製邀請網址（房號 ${this.network.roomCode}）`);
      } catch {
        this.showToast(`邀請網址：${invite}`, 4500);
      }
      ta.remove();
    }
  }

  syncOnlineLobbyState() {
    if (!this.network.isConnected()) return;
    const mySide = this.network.role === 'host' ? 'p1' : 'p2';
    this.network.send({
      type: 'lobby_state',
      side: mySide,
      charId: this.selectedChars[mySide],
      p1Char: this.selectedChars.p1,
      p2Char: this.selectedChars.p2,
    });
  }

  handleOnlineStartClick() {
    if (this.network.role !== 'host' || !this.network.isConnected()) return;
    this.audio.playDing();
    this.startOnlineMatchAsHost();
  }

  handleNetworkStatus(status, message) {
    if (this.dom.onlineStatusBox) {
      this.dom.onlineStatusBox.textContent = message || status;
      this.dom.onlineStatusBox.className = `online-status-box status-${status}`;
    }
    if (this.screen === 'onlineLobby') {
      this.updateOnlinePeerSummary();
    }
    if (this.screen === 'battle' && this.mode === 'online') {
      if (status === 'connected') {
        this.dom.disconnectOverlay.classList.add('hidden');
        this.dom.btnReconnectRetry.disabled = false;
        this.dom.btnReconnectRetry.textContent = '重新連線';
      } else if (status === 'connecting' || status === 'waiting') {
        this.dom.disconnectMessage.textContent = message || '正在嘗試重新連線...';
        this.dom.disconnectOverlay.classList.remove('hidden');
        this.dom.btnReconnectRetry.disabled = true;
        this.dom.btnReconnectRetry.textContent = '重連中...';
        this.dom.btnReconnectExit.disabled = false;
      } else if (status === 'disconnected' || status === 'error') {
        this.dom.disconnectMessage.textContent = message || '連線中斷，請重新連線或退出房間。';
        this.dom.disconnectOverlay.classList.remove('hidden');
        this.dom.btnReconnectRetry.disabled = false;
        this.dom.btnReconnectRetry.textContent = '重新連線';
        this.dom.btnReconnectExit.disabled = false;
      }
    }
  }

  handleNetworkError(err) {
    this.audio.playError();
    this.showToast(err.message, 4000);
    if (this.dom.onlineStatusBox) {
      this.dom.onlineStatusBox.textContent = `⚠️ ${err.message}`;
      this.dom.onlineStatusBox.className = 'online-status-box status-error';
    }
    // Keep Online Lobby completely operable!
    this.dom.btnCreateRoom.disabled = false;
    this.dom.btnJoinRoom.disabled = false;
  }

  handlePeerConnected() {
    this.audio.playDing();
    this.dom.disconnectOverlay.classList.add('hidden');
    if (this.screen === 'onlineLobby') {
      this.syncOnlineLobbyState();
      this.updateOnlinePeerSummary();
    } else if (this.screen === 'battle' && this.mode === 'online' && this.network.role === 'host' && this.battle) {
      // Advance connection aimEpoch once per new DataConnection so both peers
      // immediately align preview sequence baselines on same-turn reconnect!
      this.advanceAimEpochForCurrentConnection();
      this.broadcastAuthoritativeSnapshot('reconnect_sync');
      this.showToast('🔗 對手已重新連線，狀態已同步！');
    }
  }

  handlePeerDisconnected({ reason }) {
    this.cancelActiveDrag();
    this.clearAimPreviews();
    if (this.screen === 'battle' && this.mode === 'online') {
      this.dom.disconnectMessage.textContent = reason || '對方已斷線，請等待重連或退出房間。';
      this.dom.disconnectOverlay.classList.remove('hidden');
      this.dom.btnReconnectRetry.disabled = false;
      this.dom.btnReconnectRetry.textContent = '重新連線';
      this.dom.btnReconnectExit.disabled = false;
    } else if (this.screen === 'onlineLobby') {
      this.updateOnlinePeerSummary();
    }
  }

  async handleReconnectRetry() {
    if (this.network.isReconnecting) return;
    this.audio.playDing();
    this.dom.btnReconnectRetry.disabled = true;
    this.dom.btnReconnectRetry.textContent = '重連中...';
    this.dom.disconnectMessage.textContent = '正在嘗試重新連線...';
    await this.network.retryConnection();
    if (!this.network.isConnected() && this.screen === 'battle' && this.mode === 'online') {
      this.dom.btnReconnectRetry.disabled = false;
      this.dom.btnReconnectRetry.textContent = '重新連線';
    }
  }

  leaveOnlineMode() {
    this.network.disconnect(true);
    saveOnlineSession(null);
    if (this.dom.onlinePanel) this.dom.onlinePanel.classList.remove('in-room');
    this.dom.disconnectOverlay.classList.add('hidden');
    this.dom.btnReconnectRetry.disabled = false;
    this.dom.btnReconnectRetry.textContent = '重新連線';
  }

  /* ==================== MATCH INITIALIZATION ==================== */

  createBattleState({ mode, stageId = null, p1Char, p2Char, terrainPreset = 'arena', theme = 'meadow', blocksSpec = null, windMax = 7 }) {
    const terrain = generateTerrain(terrainPreset);
    const blocks = blocksSpec ? buildBlocksForStage(blocksSpec, terrain) : defaultArenaBlocks(terrain);
    const p1X = 165;
    const p2X = WORLD_W - 165;
    const p1 = createTankState('p1', p1Char, p1X, getTerrainY(terrain, p1X));
    const p2 = createTankState('p2', p2Char, p2X, getTerrainY(terrain, p2X));
    clampTankPosition(p1, terrain, blocks);
    clampTankPosition(p2, terrain, blocks);

    const wind = this.rollWind(windMax);
    const matchId = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    return {
      matchId,
      mode,
      stageId,
      theme,
      windMax,
      wind,
      turnSeq: 1,
      stateVersion: 1,
      turnCount: 1,
      activeSide: 'p1',
      phase: 'aiming', // aiming | firing | resolving | gameover
      tanks: { p1, p2 },
      terrain,
      blocks,
      projectiles: [],
      pendingSpawns: [],
      beams: [],
      particles: [],
      floatingTexts: [],
      blizzardTimer: 0,
      shakeTimer: 0,
      shakeIntensity: 0,
      resolveDelay: 0,
      time: 0,
      winner: null,
      aimPreview: null,
      remoteAimPreview: null,
      remoteAimSeq: 0,
      aimEpoch: 1,
      _lastSyncedConnToken: this.network ? this.network.getActiveConnToken() : 0,
      awaitingHostResolution: false,
      currentShot: null, // tracks active shot metadata
      lastActionSkill: 'basic',
    };
  }

  rollWind(maxAbs = 7) {
    // Random wind in [-maxAbs, +maxAbs] rounded to 0.5 step
    const raw = (Math.random() * 2 - 1) * maxAbs;
    return Math.round(raw * 2) / 2;
  }

  startPveStage(stageId) {
    const st = PVE_STAGES.find((s) => s.id === stageId) || PVE_STAGES[0];
    this.mode = 'pve';
    this.selectedStageId = st.id;
    this.selectedSkill = 'basic';
    this.battle = this.createBattleState({
      mode: 'pve',
      stageId: st.id,
      p1Char: this.selectedChars.p1,
      p2Char: st.enemyChar,
      terrainPreset: st.terrainPreset,
      theme: st.theme,
      blocksSpec: st.blocks,
      windMax: st.windMax,
    });
    this.dom.modalResult.classList.add('hidden');
    this.dom.disconnectOverlay.classList.add('hidden');
    this.showScreen('battle');
    this.onTurnStart('p1', true);
    this.updateBattleHud();
  }

  startHotseatMatch() {
    this.mode = 'hotseat';
    this.selectedSkill = 'basic';
    this.battle = this.createBattleState({
      mode: 'hotseat',
      p1Char: this.selectedChars.p1,
      p2Char: this.selectedChars.p2,
      terrainPreset: 'arena',
      theme: 'meadow',
      windMax: 7,
    });
    this.dom.modalResult.classList.add('hidden');
    this.dom.disconnectOverlay.classList.add('hidden');
    this.showScreen('battle');
    this.onTurnStart('p1', true);
    this.updateBattleHud();
  }

  startOnlineMatchAsHost() {
    this.mode = 'online';
    this.selectedSkill = 'basic';
    this.network.resetDeduplication();
    this.battle = this.createBattleState({
      mode: 'online',
      p1Char: this.selectedChars.p1,
      p2Char: this.selectedChars.p2,
      terrainPreset: 'arena',
      theme: 'meadow',
      windMax: 7,
    });
    this.dom.modalResult.classList.add('hidden');
    this.dom.disconnectOverlay.classList.add('hidden');
    this.showScreen('battle');
    this.onTurnStart('p1', true);
    this.updateBattleHud();
    this.broadcastAuthoritativeSnapshot('match_start');
  }

  exitBattleToHome() {
    clearTimeout(this.aiTimer);
    this.cancelActiveDrag();
    if (this.mode === 'online') {
      this.leaveOnlineMode();
    }
    this.battle = null;
    this.dom.modalResult.classList.add('hidden');
    this.dom.disconnectOverlay.classList.add('hidden');
    this.showScreen('title');
  }

  /* ==================== ONLINE SNAPSHOT SERIALIZATION ==================== */

  exportBattleSnapshot() {
    const b = this.battle;
    if (!b) return null;
    const cloneTank = (t) => ({
      side: t.side,
      charId: t.charId,
      x: Math.round(t.x * 10) / 10,
      y: Math.round(t.y * 10) / 10,
      facing: t.facing,
      aimAngle: t.aimAngle,
      hp: t.hp,
      maxHp: t.maxHp,
      sigCooldown: t.sigCooldown,
      awakeningUnlocked: t.awakeningUnlocked,
      awakeningUsed: t.awakeningUsed,
      frozen: t.frozen,
      iceShield: t.iceShield,
    });
    const cloneProj = (p) => ({
      id: p.id,
      ownerSide: p.ownerSide,
      charId: p.charId,
      skillId: p.skillId,
      kind: p.kind,
      color: p.color,
      trailColor: p.trailColor,
      x: Math.round(p.x * 100) / 100,
      y: Math.round(p.y * 100) / 100,
      vx: Math.round(p.vx * 100) / 100,
      vy: Math.round(p.vy * 100) / 100,
      windFactor: p.windFactor,
      gravityScale: p.gravityScale,
      radius: p.radius,
      damage: p.damage,
      aoeRadius: p.aoeRadius,
      crater: p.crater,
      coverMultiplier: p.coverMultiplier,
      knockback: p.knockback,
      appliesFreeze: Boolean(p.appliesFreeze),
      splittable: Boolean(p.splittable),
      splitDamage: p.splitDamage || 14,
      hasSplit: Boolean(p.hasSplit),
      beaconLaser: Boolean(p.beaconLaser),
      piercesAllCover: Boolean(p.piercesAllCover),
      homing: Boolean(p.homing),
      homingTargetSide: p.homingTargetSide || null,
      homingCurveBias: p.homingCurveBias || 0,
      phaseGraceTicks: p.phaseGraceTicks || 0,
      age: p.age || 0,
    });
    return {
      matchId: b.matchId,
      turnSeq: b.turnSeq,
      stateVersion: b.stateVersion,
      aimEpoch: b.aimEpoch || 1,
      turnCount: b.turnCount,
      theme: b.theme,
      windMax: b.windMax,
      wind: b.wind,
      activeSide: b.activeSide,
      phase: b.phase,
      lastActionSkill: b.lastActionSkill || 'basic',
      winner: b.winner,
      tanks: {
        p1: cloneTank(b.tanks.p1),
        p2: cloneTank(b.tanks.p2),
      },
      terrain: serializeTerrain(b.terrain),
      blocks: b.blocks.map((blk) => ({
        id: blk.id,
        type: blk.type,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
        hp: blk.hp,
        maxHp: blk.maxHp,
      })),
      projectiles: b.projectiles.map(cloneProj),
      pendingSpawnsCount: b.pendingSpawns.length,
      beams: b.beams.map((bm) => ({ ...bm })),
      blizzardTimer: b.blizzardTimer || 0,
    };
  }

  applyAuthoritativeSnapshot(snap, { forceSync = false } = {}) {
    if (!snap || !snap.matchId) return;
    if (
      this.battle &&
      this.battle.matchId === snap.matchId &&
      snap.stateVersion === this.battle.stateVersion &&
      (snap.aimEpoch || 1) === (this.battle.aimEpoch || 1) &&
      snap.turnSeq === this.battle.turnSeq &&
      snap.phase === this.battle.phase
    ) {
      // Identical snapshot already applied (e.g. rejoin_sync immediately after reconnect_sync)
      this.dom.disconnectOverlay.classList.add('hidden');
      return;
    }
    if (
      !forceSync &&
      this.battle &&
      this.battle.matchId === snap.matchId &&
      snap.stateVersion < this.battle.stateVersion
    ) {
      return; // Ignore stale snapshot!
    }

    const terrain = deserializeTerrain(snap.terrain);
    const makeTank = (raw) => ({
      ...createTankState(raw.side, raw.charId, raw.x, raw.y),
      ...raw,
      recoilTimer: 0,
      hitTimer: 0,
      charging: false,
      emote: this.battle?.tanks?.[raw.side]?.emote || null,
    });

    const prevTime = this.battle?.time || 0;
    const prevParticles = this.battle?.particles || [];
    const prevTexts = this.battle?.floatingTexts || [];
    const isInFlightOrResolving = snap.phase === 'firing' || snap.phase === 'resolving';
    const restoredProjectiles = Array.isArray(snap.projectiles)
      ? snap.projectiles.map((p) => ({ ...p, trail: [{ x: p.x, y: p.y }] }))
      : [];
    const restoredBeams = Array.isArray(snap.beams) ? snap.beams.map((bm) => ({ ...bm })) : [];

    this.battle = {
      matchId: snap.matchId,
      mode: 'online',
      stageId: null,
      theme: snap.theme || 'meadow',
      windMax: snap.windMax || 7,
      wind: snap.wind,
      turnSeq: snap.turnSeq,
      stateVersion: snap.stateVersion,
      turnCount: snap.turnCount,
      activeSide: snap.activeSide,
      phase: snap.phase,
      winner: snap.winner,
      tanks: {
        p1: makeTank(snap.tanks.p1),
        p2: makeTank(snap.tanks.p2),
      },
      terrain,
      blocks: snap.blocks.map((blk) => ({ ...blk })),
      projectiles: restoredProjectiles,
      pendingSpawns: [],
      beams: restoredBeams,
      particles: prevParticles,
      floatingTexts: prevTexts,
      blizzardTimer: snap.blizzardTimer || 0,
      shakeTimer: 0,
      shakeIntensity: 0,
      resolveDelay: snap.phase === 'resolving' ? 0.55 : 0,
      time: prevTime,
      aimPreview: null,
      remoteAimPreview: null,
      remoteAimSeq: 0,
      aimEpoch: Number.isFinite(snap.aimEpoch) ? snap.aimEpoch : 1,
      _lastSyncedConnToken: this.network ? this.network.getActiveConnToken() : 0,
      awaitingHostResolution: isInFlightOrResolving,
      currentShot: null,
      lastActionSkill: snap.lastActionSkill || 'basic',
    };

    this._aimPreviewSeq = 0;
    this._lastAimSentPower = -1;
    this.selectedChars.p1 = snap.tanks.p1.charId;
    this.selectedChars.p2 = snap.tanks.p2.charId;
    this.selectedSkill = 'basic';
    this.cancelActiveDrag(false);

    if (this.screen !== 'battle') {
      this.showScreen('battle');
    }
    this.dom.disconnectOverlay.classList.add('hidden');
    this.dom.btnReconnectRetry.disabled = false;
    this.dom.btnReconnectRetry.textContent = '重新連線';
    this.updateBattleHud();

    if (snap.phase === 'gameover' && snap.winner) {
      this.showMatchResult(snap.winner);
    }
  }

  broadcastAuthoritativeSnapshot(reason = 'state_sync') {
    if (this.mode !== 'online' || this.network.role !== 'host' || !this.battle) return;
    const snap = this.exportBattleSnapshot();
    this.network.send({
      type: 'state_sync',
      reason,
      matchId: snap.matchId,
      turnSeq: snap.turnSeq,
      stateVersion: snap.stateVersion,
      snapshot: snap,
    });
  }

  handleNetworkMessage(msg) {
    if (!msg || !msg.type) return;

    if (msg.type === 'hello' || msg.type === 'rejoin') {
      if (this.network.role === 'host') {
        if (this.screen === 'battle' && this.battle) {
          this.dom.disconnectOverlay.classList.add('hidden');
          this.advanceAimEpochForCurrentConnection();
          this.broadcastAuthoritativeSnapshot('rejoin_sync');
          this.showToast('🔗 對手已重連，已發送最新對局快照！');
        } else {
          this.syncOnlineLobbyState();
          this.updateOnlinePeerSummary();
        }
      }
      return;
    }

    if (msg.type === 'lobby_state') {
      if (msg.side === 'p1' && msg.charId) this.selectedChars.p1 = msg.charId;
      if (msg.side === 'p2' && msg.charId) this.selectedChars.p2 = msg.charId;
      if (this.network.role === 'guest' && msg.p1Char) this.selectedChars.p1 = msg.p1Char;
      if (this.screen === 'onlineLobby') {
        this.renderOnlineCharPicker();
      }
      return;
    }

    if (msg.type === 'state_sync') {
      if (this.network.role === 'guest') {
        const forceSync =
          msg.reason === 'rejoin_sync' ||
          msg.reason === 'reconnect_sync' ||
          msg.reason === 'match_start';
        this.applyAuthoritativeSnapshot(msg.snapshot, { forceSync });
      }
      return;
    }

    if (msg.type === 'emote') {
      if (this.battle && msg.matchId === this.battle.matchId) {
        this.applyEmoteVisual(msg.side, msg.emoteId);
      }
      return;
    }

    if (msg.type === 'aim_preview') {
      this.applyRemoteAimPreview(msg);
      return;
    }

    if (msg.type === 'shot_intent') {
      // Guest -> Host authoritative validation
      if (this.network.role !== 'host' || !this.battle) return;
      if (msg.matchId !== this.battle.matchId) return;
      if (msg.turnSeq !== this.battle.turnSeq) return;
      if (this.battle.phase !== 'aiming' || this.battle.activeSide !== 'p2') return;

      const tank = this.battle.tanks.p2;
      const skillId = this.validateSkillChoice(tank, msg.skillId);
      const frozenJitter = tank.frozen ? (Math.random() * 2 - 1) * ((10 * Math.PI) / 180) : 0;
      const execMsg = {
        type: 'shot_execute',
        eventId: this.network.nextEventId('exec'),
        matchId: this.battle.matchId,
        turnSeq: this.battle.turnSeq,
        side: 'p2',
        angle: msg.angle,
        power: msg.power,
        skillId,
        frozenJitter,
      };
      this.network.send(execMsg);
      this.executeShot(execMsg);
      return;
    }

    if (msg.type === 'shot_execute') {
      if (this.network.role !== 'guest' || !this.battle) return;
      if (msg.matchId !== this.battle.matchId || msg.turnSeq !== this.battle.turnSeq) return;
      if (this.battle.phase !== 'aiming') return;
      this.executeShot(msg);
      return;
    }

    if (msg.type === 'split_trigger') {
      if (!this.battle || msg.matchId !== this.battle.matchId || msg.turnSeq !== this.battle.turnSeq) return;
      if (this.network.role === 'host') {
        // Host validates and echoes split execution
        const didSplit = this.performMidAirSplit();
        if (didSplit) {
          this.network.send({
            type: 'split_execute',
            eventId: this.network.nextEventId('split'),
            matchId: this.battle.matchId,
            turnSeq: this.battle.turnSeq,
          });
        }
      }
      return;
    }

    if (msg.type === 'split_execute') {
      if (this.network.role === 'guest' && this.battle && msg.matchId === this.battle.matchId) {
        this.performMidAirSplit();
      }
    }
  }

  /* ==================== TURN CONTROL, SKILLS & POINTER AIMING ==================== */

  getLocalControlledSide() {
    if (!this.battle) return null;
    if (this.mode === 'pve') return 'p1';
    if (this.mode === 'hotseat') return this.battle.activeSide;
    if (this.mode === 'online') return this.network.role === 'host' ? 'p1' : 'p2';
    return null;
  }

  canLocalActNow() {
    if (!this.battle || this.battle.phase !== 'aiming') return false;
    if (this.battle.awaitingHostResolution) return false;
    if (this.mode === 'online' && !this.network.isConnected()) return false;
    return this.getLocalControlledSide() === this.battle.activeSide;
  }

  clearAimPreviews() {
    if (!this.battle) return;
    this.battle.aimPreview = null;
    this.battle.remoteAimPreview = null;
    if (this.battle.tanks.p1) this.battle.tanks.p1.charging = false;
    if (this.battle.tanks.p2) this.battle.tanks.p2.charging = false;
  }

  advanceAimEpochForCurrentConnection() {
    const b = this.battle;
    if (!b || this.mode !== 'online' || this.network.role !== 'host') return;
    const connToken = this.network.getActiveConnToken();
    if (connToken && b._lastSyncedConnToken === connToken) return;
    b._lastSyncedConnToken = connToken;
    b.aimEpoch = (b.aimEpoch || 1) + 1;
    b.stateVersion += 1;
    b.remoteAimSeq = 0;
    b.remoteAimPreview = null;
    if (b.aimPreview && b.aimPreview.remote) {
      b.aimPreview = null;
    }
    if (b.tanks.p1) b.tanks.p1.charging = false;
    if (b.tanks.p2) b.tanks.p2.charging = false;
    this._aimPreviewSeq = 0;
    this._lastAimSentPower = -1;
  }

  sendAimPreview(active, tank, angle = 0, power = 0) {
    if (this.mode !== 'online' || !this.network.isConnected() || !this.battle) return;
    if (this.battle.phase !== 'aiming') return;
    const side = tank ? tank.side : this.getLocalControlledSide();
    if (!side || side !== this.battle.activeSide) return;
    this._aimPreviewSeq += 1;
    this._lastAimSync = performance.now();
    this._lastAimSentAngle = angle;
    this._lastAimSentPower = active ? power : -1;
    this.network.send({
      type: 'aim_preview',
      matchId: this.battle.matchId,
      turnSeq: this.battle.turnSeq,
      aimEpoch: this.battle.aimEpoch || 1,
      previewSeq: this._aimPreviewSeq,
      side,
      active: Boolean(active),
      angle: active ? angle : 0,
      power: active ? power : 0,
      skillId: this.selectedSkill,
    });
  }

  applyRemoteAimPreview(msg) {
    const b = this.battle;
    if (!b || !msg) return;
    // Host-authoritative turn & connection-epoch validation:
    // reject mismatched matchId, stale turnSeq, retired aimEpoch, wrong phase or wrong side!
    if (msg.matchId !== b.matchId) return;
    if (msg.turnSeq !== b.turnSeq) return;
    const expectedEpoch = b.aimEpoch || 1;
    if (!Number.isFinite(msg.aimEpoch) || msg.aimEpoch !== expectedEpoch) return;
    if (b.phase !== 'aiming' || b.awaitingHostResolution) return;
    if (msg.side !== b.activeSide) return;

    // Monotonic preview sequence guard within current (turnSeq, aimEpoch):
    // ignore stale or out-of-order packets!
    if (!Number.isFinite(msg.previewSeq) || msg.previewSeq <= (b.remoteAimSeq || 0)) {
      return;
    }
    b.remoteAimSeq = msg.previewSeq;

    const tank = b.tanks[msg.side];
    if (!tank) return;

    if (!msg.active) {
      b.remoteAimPreview = null;
      if (b.aimPreview && b.aimPreview.remote) {
        b.aimPreview = null;
      }
      tank.charging = false;
      return;
    }

    if (!Number.isFinite(msg.angle) || !Number.isFinite(msg.power)) return;
    const clampedPower = Math.max(0, Math.min(1, msg.power));
    const charDef = getCharacter(tank.charId);

    tank.aimAngle = msg.angle;
    tank.facing = Math.cos(msg.angle) >= 0 ? 1 : -1;
    tank.charging = true;

    const points = predictTrajectory({
      tank,
      charDef,
      aimAngle: msg.angle,
      power: clampedPower,
      wind: b.wind,
      terrain: b.terrain,
      blocks: b.blocks,
    });

    const now = performance.now();
    b.remoteAimPreview = {
      matchId: msg.matchId,
      turnSeq: msg.turnSeq,
      aimEpoch: msg.aimEpoch,
      previewSeq: msg.previewSeq,
      side: msg.side,
      active: true,
      angle: msg.angle,
      power: clampedPower,
      skillId: msg.skillId || 'basic',
      receivedAt: now,
      expiresAt: now + AIM_PREVIEW_TTL_MS,
    };
    b.aimPreview = {
      charId: tank.charId,
      side: msg.side,
      angle: msg.angle,
      power: clampedPower,
      remote: true,
      points,
    };
  }

  expireRemoteAimPreview() {
    const b = this.battle;
    if (!b || !b.remoteAimPreview) return;
    const expiredSide = b.remoteAimPreview.side;
    b.remoteAimPreview = null;
    if (b.aimPreview && b.aimPreview.remote) {
      b.aimPreview = null;
    }
    if (expiredSide && b.tanks[expiredSide]) {
      b.tanks[expiredSide].charging = false;
    }
    // Intentionally preserve b.remoteAimSeq so delayed/replayed stale packets
    // with <= previewSeq or old turnSeq CANNOT resurrect the expired preview!
  }

  validateSkillChoice(tank, desiredSkill) {
    if (desiredSkill === 'signature' && tank.sigCooldown === 0) return 'signature';
    if (desiredSkill === 'awakening' && tank.awakeningUnlocked && !tank.awakeningUsed) return 'awakening';
    return 'basic';
  }

  selectSkill(skillId) {
    if (!this.canLocalActNow()) return;
    const tank = this.battle.tanks[this.battle.activeSide];
    const valid = this.validateSkillChoice(tank, skillId);
    if (valid !== skillId) {
      this.audio.playError();
      if (skillId === 'signature') {
        this.showToast(`招牌技冷卻中（還需 ${tank.sigCooldown} 個自己回合）`);
      } else if (skillId === 'awakening') {
        this.showToast(tank.awakeningUsed ? '覺醒技每場僅可使用 1 次' : 'HP 嚴格低於 40% 時才會解鎖覺醒技！');
      }
      return;
    }
    this.audio.playDing();
    this.selectedSkill = skillId;
    this.updateBattleHud();
  }

  triggerEmote(emoteId) {
    if (!this.battle || this.battle.phase === 'gameover') return;
    const side = this.mode === 'online'
      ? (this.network.role === 'host' ? 'p1' : 'p2')
      : this.mode === 'hotseat'
        ? this.battle.activeSide
        : 'p1';

    this.applyEmoteVisual(side, emoteId);
    if (this.mode === 'online' && this.network.isConnected()) {
      this.network.send({
        type: 'emote',
        eventId: this.network.nextEventId('emote'),
        matchId: this.battle.matchId,
        side,
        emoteId,
      });
    }
  }

  applyEmoteVisual(side, emoteId) {
    if (!this.battle || !this.battle.tanks[side]) return;
    this.battle.tanks[side].emote = {
      id: emoteId,
      timer: 2.3,
      maxTimer: 2.3,
    };
    this.audio.playEmote(emoteId);
  }

  onCanvasPointerDown(e) {
    if (!this.battle || this.screen !== 'battle') return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;

    // 1) Check mid-air Tuxedo Cat triple-split tap!
    if (this.battle.phase === 'firing' && this.hasLocalSplittableProjectile()) {
      e.preventDefault();
      this.requestMidAirSplit();
      return;
    }

    // 2) Otherwise start drag-to-aim anywhere on open battle canvas
    if (!this.canLocalActNow()) return;
    e.preventDefault();

    try {
      this.dom.battleCanvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }

    const rect = this.dom.battleCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    this.drag = {
      active: true,
      pointerId: e.pointerId,
      startX: sx,
      startY: sy,
      curX: sx,
      curY: sy,
      angle: this.battle.tanks[this.battle.activeSide].aimAngle,
      power: 0.35,
      angleDeg: 0,
    };
    this.battle.tanks[this.battle.activeSide].charging = true;
    this.audio.ensureContext();
  }

  getMaxDragPx(rect) {
    return Math.max(150, Math.min(230, Math.min(rect.width, rect.height) * 0.36));
  }

  onCanvasPointerMove(e) {
    if (!this.drag.active || e.pointerId !== this.drag.pointerId || !this.battle) return;
    e.preventDefault();
    const rect = this.dom.battleCanvas.getBoundingClientRect();
    this.drag.curX = e.clientX - rect.left;
    this.drag.curY = e.clientY - rect.top;

    const dx = this.drag.curX - this.drag.startX;
    const dy = this.drag.curY - this.drag.startY;
    const maxDragPx = this.getMaxDragPx(rect);
    const aim = dragDeltaToAim(dx, dy, maxDragPx);

    const tank = this.battle.tanks[this.battle.activeSide];
    const charDef = getCharacter(tank.charId);

    if (!aim) {
      this.battle.aimPreview = null;
      if (this._lastAimSentPower >= 0) {
        this.sendAimPreview(false, tank);
      }
      return;
    }

    this.drag.angle = aim.angle;
    this.drag.power = aim.power;
    this.drag.angleDeg = ((-aim.angle * 180) / Math.PI + 360) % 360;

    tank.aimAngle = aim.angle;
    tank.facing = Math.cos(aim.angle) >= 0 ? 1 : -1;

    const pred = predictTrajectoryDetailed({
      tank,
      charDef,
      aimAngle: aim.angle,
      power: aim.power,
      wind: this.battle.wind,
      terrain: this.battle.terrain,
      blocks: this.battle.blocks,
      tanks: this.battle.tanks,
      skillId: this.selectedSkill,
      precision: this.precisionAim,
    });

    this.battle.aimPreview = {
      charId: tank.charId,
      side: tank.side,
      angle: aim.angle,
      power: aim.power,
      remote: false,
      precision: this.precisionAim,
      points: pred.points,
      impact: pred.impact,
      hitsEnemy: pred.hitsEnemy,
      splashHitsEnemy: pred.splashHitsEnemy,
      aoeRadius: pred.aoeRadius,
      beamXs: pred.beamXs,
      frozen: pred.frozen,
    };

    if (this.mode === 'online' && this.network.isConnected()) {
      const now = performance.now();
      const powerMoved = Math.abs(aim.power - this._lastAimSentPower) >= 0.015;
      const angleMoved = Math.abs(aim.angle - this._lastAimSentAngle) >= 0.015;
      if (this._lastAimSentPower < 0 || now - this._lastAimSync >= 45 || (now - this._lastAimSync >= 20 && (powerMoved || angleMoved))) {
        this.sendAimPreview(true, tank, aim.angle, aim.power);
      }
    }
  }

  onCanvasPointerUp(e) {
    if (!this.drag.active || e.pointerId !== this.drag.pointerId || !this.battle) return;
    e.preventDefault();

    try {
      if (this.dom.battleCanvas.hasPointerCapture(e.pointerId)) {
        this.dom.battleCanvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    const dx = this.drag.curX - this.drag.startX;
    const dy = this.drag.curY - this.drag.startY;
    const rect = this.dom.battleCanvas.getBoundingClientRect();
    const maxDragPx = this.getMaxDragPx(rect);
    const aim = dragDeltaToAim(dx, dy, maxDragPx);

    const activeSide = this.battle.activeSide;
    const tank = this.battle.tanks[activeSide];
    tank.charging = false;
    this.drag.active = false;
    this.drag.pointerId = null;
    this.battle.aimPreview = null;

    if (!aim || aim.dist < 14) {
      this.sendAimPreview(false, tank);
      return; // Tiny accidental tap cancels without misfiring!
    }

    this.submitPlayerShot(activeSide, aim.angle, aim.power, this.selectedSkill);
  }

  cancelActiveDrag(notifyRemote = true) {
    const wasActive = this.drag.active;
    if (this.drag.active && this.drag.pointerId !== null) {
      try {
        if (this.dom.battleCanvas.hasPointerCapture(this.drag.pointerId)) {
          this.dom.battleCanvas.releasePointerCapture(this.drag.pointerId);
        }
      } catch {
        // ignore
      }
    }
    this.drag.active = false;
    this.drag.pointerId = null;
    if (this.battle) {
      const tank = this.battle.tanks[this.battle.activeSide];
      if (notifyRemote && (wasActive || this._lastAimSentPower >= 0)) {
        this.sendAimPreview(false, tank);
      }
      if (this.battle.aimPreview && !this.battle.aimPreview.remote) {
        this.battle.aimPreview = null;
      }
      if (this.battle.tanks.p1 && (!this.battle.remoteAimPreview || this.battle.remoteAimPreview.side !== 'p1')) {
        this.battle.tanks.p1.charging = false;
      }
      if (this.battle.tanks.p2 && (!this.battle.remoteAimPreview || this.battle.remoteAimPreview.side !== 'p2')) {
        this.battle.tanks.p2.charging = false;
      }
    }
  }

  submitPlayerShot(side, angle, power, skillId) {
    if (!this.battle || this.battle.phase !== 'aiming' || this.battle.activeSide !== side) return;
    const tank = this.battle.tanks[side];
    const validSkill = this.validateSkillChoice(tank, skillId);

    if (this.mode === 'online') {
      if (this.network.role === 'guest') {
        // Send shot intent to Host; wait for Host's canonical shot_execute
        this.network.send({
          type: 'shot_intent',
          eventId: this.network.nextEventId('shot'),
          matchId: this.battle.matchId,
          turnSeq: this.battle.turnSeq,
          side,
          angle,
          power,
          skillId: validSkill,
        });
        return;
      }
      // Host computes canonical frozenJitter & broadcasts shot_execute
      const frozenJitter = tank.frozen ? (Math.random() * 2 - 1) * ((10 * Math.PI) / 180) : 0;
      const execMsg = {
        type: 'shot_execute',
        eventId: this.network.nextEventId('exec'),
        matchId: this.battle.matchId,
        turnSeq: this.battle.turnSeq,
        side,
        angle,
        power,
        skillId: validSkill,
        frozenJitter,
      };
      this.network.send(execMsg);
      this.executeShot(execMsg);
      return;
    }

    // Local PVE / Hotseat
    const frozenJitter = tank.frozen ? (Math.random() * 2 - 1) * ((10 * Math.PI) / 180) : 0;
    this.executeShot({
      side,
      angle,
      power,
      skillId: validSkill,
      frozenJitter,
    });
  }

  /* ==================== SHOT EXECUTION & SKILL IMPLEMENTATIONS ==================== */

  executeShot({ side, angle, power, skillId, frozenJitter = 0 }) {
    const b = this.battle;
    if (!b || b.phase !== 'aiming') return;

    const tank = b.tanks[side];
    const enemySide = side === 'p1' ? 'p2' : 'p1';
    const enemy = b.tanks[enemySide];
    const charDef = getCharacter(tank.charId);
    const skillDef = charDef.skills[skillId] || charDef.skills.basic;

    b.phase = 'firing';
    b.stateVersion += 1;
    b.lastActionSkill = skillId;
    b.aimPreview = null;
    b.remoteAimPreview = null;
    b.remoteAimSeq = 0;
    this._aimPreviewSeq = 0;
    this._lastAimSentPower = -1;
    if (this.mode === 'online' && this.network.role === 'guest') {
      b.awaitingHostResolution = true;
    }
    tank.charging = false;

    const finalAngle = angle + (tank.frozen ? frozenJitter : 0);
    tank.aimAngle = finalAngle;
    tank.facing = Math.cos(finalAngle) >= 0 ? 1 : -1;
    tank.recoilTimer = 0.35;

    // Apply skill resource usage immediately
    if (skillId === 'signature') {
      tank.sigCooldown = skillDef.cooldown || 2;
    } else if (skillId === 'awakening') {
      tank.awakeningUsed = true;
      tank.awakeningUnlocked = false;
      this.audio.playAwakening();
      this.spawnConfetti(tank.x, tank.y - 36, 18);
      this.addFloatingText(tank.x, tank.y - 76, `✨ ${skillDef.name}！`, '#ffe156', 24);
    }

    // Consume frozen debuff once this frozen shot is fired
    const wasFrozen = tank.frozen;
    if (wasFrozen) {
      tank.frozen = false;
    }

    // 1) Penguin Awakening: 絕對零度暴風雪 (Full screen hit + 50% Ice Shield!)
    if (tank.charId === 'penguin' && skillId === 'awakening') {
      this.audio.playFreeze();
      b.blizzardTimer = 1.25;
      this.addShake(0.45, 10);
      tank.iceShield = true;
      this.addFloatingText(tank.x, tank.y - 68, '🛡️ 冰盾啟動 (減傷50%)', '#7ce6ff', 20);
      this.applyDamageToTank(enemy, skillDef.damage, tank.x < enemy.x ? 1 : -1, 1.0, false);
      carveCrater(b.terrain, enemy.x, enemy.y, skillDef.crater || 18);
      this.spawnExplosionParticles(enemy.x, enemy.y - 16, '#9ae8ff', 22);
      this.beginResolveTurn(1.1);
      this.updateBattleHud();
      return;
    }

    // 2) Tuxedo Cat Awakening: 暗夜七連影 (5 high-speed homing slight-offset light orbs!)
    if (tank.charId === 'tuxedo' && skillId === 'awakening') {
      this.audio.playChirp(1.3);
      const count = skillDef.orbCount || 5;
      for (let i = 0; i < count; i++) {
        b.pendingSpawns.push({
          delay: i * 0.095,
          spawn: () => {
            const muzzle = getMuzzlePosition(tank, finalAngle);
            const spreadOffset = (i - 2) * 0.14;
            const launchA = finalAngle + spreadOffset;
            const spd = 610 + i * 24;
            this.audio.playChirp(1.25 + i * 0.08);
            b.projectiles.push({
              id: `orb_${i}_${Date.now()}`,
              ownerSide: side,
              charId: tank.charId,
              skillId,
              kind: 'homingOrb',
              x: muzzle.x,
              y: muzzle.y,
              vx: Math.cos(launchA) * spd,
              vy: Math.sin(launchA) * spd - 95,
              windFactor: 0,
              gravityScale: 0.28,
              radius: 9,
              damage: skillDef.damage,
              aoeRadius: skillDef.radius,
              crater: skillDef.crater,
              coverMultiplier: 0.8,
              knockback: 0.55,
              homing: true,
              homingTargetSide: enemySide,
              homingCurveBias: (i % 2 === 0 ? -1 : 1) * 0.12,
              phaseGraceTicks: 30, // Curves & bypasses partial cover!
              trailColor: '#b388ff',
              trail: [],
              age: 0,
            });
          },
        });
      }
      this.updateBattleHud();
      return;
    }

    // 3) Orange Cat Awakening: 暴食大橘砸地 (Sky-drop colossal can + deep crater + heal 25!)
    if (tank.charId === 'orange' && skillId === 'awakening') {
      this.healTank(tank, skillDef.healSelf || 25);
      // Compute target X from player's aim vector (matches precision reticle 100%)
      const pred = predictTrajectoryDetailed({
        tank,
        charDef,
        aimAngle: finalAngle,
        power,
        wind: b.wind,
        terrain: b.terrain,
        blocks: b.blocks,
        skillId: 'awakening',
        precision: true,
        steps: PRECISION_PREDICT_STEPS,
      });
      const lastPt = pred.impact || pred.points[pred.points.length - 1] || { x: enemy.x };
      const dropX = Math.max(70, Math.min(WORLD_W - 70, lastPt.x));

      this.audio.playChirp(0.65);
      this.addFloatingText(dropX, 90, '🥫 巨罐從天而降！', '#ffb84d', 24);
      b.projectiles.push({
        id: `skycan_${Date.now()}`,
        ownerSide: side,
        charId: tank.charId,
        skillId,
        kind: 'skyCan',
        x: dropX,
        y: -40,
        vx: 0,
        vy: 520,
        windFactor: 0,
        gravityScale: 1.5,
        radius: 18,
        damage: skillDef.damage,
        aoeRadius: skillDef.radius,
        crater: skillDef.crater,
        coverMultiplier: skillDef.coverMultiplier || 2.2,
        knockback: skillDef.knockback || 2.8,
        trailColor: '#ff9f43',
        trail: [],
        age: 0,
      });
      this.updateBattleHud();
      return;
    }

    // 4) Suneo Awakening: 皇者領域・雙星天罰 (Twin golden orbital lasers + heal 30!)
    if (tank.charId === 'suneo' && skillId === 'awakening') {
      this.healTank(tank, skillDef.healSelf || 30);
      const pred = predictTrajectoryDetailed({
        tank,
        charDef,
        aimAngle: finalAngle,
        power,
        wind: 0,
        terrain: b.terrain,
        blocks: b.blocks,
        skillId: 'awakening',
        precision: true,
        steps: PRECISION_PREDICT_STEPS,
      });
      const lastPt = pred.impact || pred.points[pred.points.length - 1];
      const centerX = Math.max(100, Math.min(WORLD_W - 100, (lastPt?.x) ?? enemy.x));
      const beamXs = [
        Math.max(60, centerX - 42),
        Math.min(WORLD_W - 60, centerX + 42),
      ];

      this.audio.playLaser();
      this.addShake(0.6, 14);
      for (const bx of beamXs) {
        this.fireVerticalOrbitalBeam(bx, side, {
          damage: skillDef.damage,
          radius: skillDef.radius,
          crater: skillDef.crater,
          coverMultiplier: skillDef.coverMultiplier || 3.0,
          knockback: skillDef.knockback || 1.5,
          width: 48,
        });
      }
      this.spawnConfetti(centerX, 180, 20);
      this.beginResolveTurn(1.0);
      this.updateBattleHud();
      return;
    }

    // 5) Standard ballistic projectile (Basic attacks + Signature skills for all 4 chars!)
    const muzzle = getMuzzlePosition(tank, finalAngle);
    const vel = computeLaunchVelocity(charDef, finalAngle, power, wasFrozen);

    if (tank.charId === 'orange' && skillId === 'signature') {
      // 超大罐頭泰山壓頂 heals self 15 HP!
      this.healTank(tank, skillDef.healSelf || 15);
    }

    const kindMap = {
      penguin_basic: { kind: 'snowball', color: '#eefaff', trailColor: '#a6e4ff' },
      penguin_signature: { kind: 'iceMissile', color: '#7ce0ff', trailColor: '#66d2ff' },
      tuxedo_basic: { kind: 'shell', color: '#393d49', trailColor: '#cfd5e6' },
      tuxedo_signature: { kind: 'splitBlack', color: '#262933', trailColor: '#e8435b' },
      orange_basic: { kind: 'shell', color: '#f5a642', trailColor: '#ffd48a' },
      orange_signature: { kind: 'can', color: '#f25c54', trailColor: '#ffba6b' },
      suneo_basic: { kind: 'lightning', color: '#ffe14d', trailColor: '#fff08a' },
      suneo_signature: { kind: 'beacon', color: '#ffd54a', trailColor: '#ffea7a' },
    };
    const visual = kindMap[`${tank.charId}_${skillId}`] || kindMap.penguin_basic;

    this.audio.playChirp(tank.charId === 'tuxedo' ? 1.25 : tank.charId === 'orange' ? 0.78 : 1.0);
    this.spawnExplosionParticles(muzzle.x, muzzle.y, visual.trailColor, 8);

    const proj = {
      id: `p_${Date.now()}`,
      ownerSide: side,
      charId: tank.charId,
      skillId,
      kind: visual.kind,
      color: visual.color,
      trailColor: visual.trailColor,
      x: muzzle.x,
      y: muzzle.y,
      vx: vel.vx,
      vy: vel.vy,
      windFactor: charDef.windFactor,
      gravityScale: 1.0,
      radius: visual.kind === 'can' ? 14 : 8.5,
      damage: skillDef.damage,
      aoeRadius: skillDef.radius,
      crater: skillDef.crater,
      coverMultiplier: skillDef.coverMultiplier || 1.0,
      knockback: skillDef.knockback || 1.0,
      appliesFreeze: Boolean(skillDef.appliesFreeze),
      splittable: Boolean(skillDef.splittable),
      splitDamage: skillDef.splitDamage || 14,
      beaconLaser: Boolean(skillDef.beaconLaser),
      piercesAllCover: Boolean(skillDef.piercesAllCover),
      hasSplit: false,
      trail: [{ x: muzzle.x, y: muzzle.y }],
      age: 0,
    };

    b.projectiles.push(proj);
    this.updateBattleHud();
  }

  hasLocalSplittableProjectile() {
    if (!this.battle) return false;
    const localSide = this.getLocalControlledSide();
    return this.battle.projectiles.some(
      (p) => p.splittable && !p.hasSplit && p.ownerSide === localSide && p.age >= 4
    );
  }

  requestMidAirSplit() {
    if (!this.battle || !this.hasLocalSplittableProjectile()) return false;
    if (this.mode === 'online') {
      if (this.network.role === 'guest') {
        this.network.send({
          type: 'split_trigger',
          eventId: this.network.nextEventId('split_req'),
          matchId: this.battle.matchId,
          turnSeq: this.battle.turnSeq,
        });
        return true;
      }
      const ok = this.performMidAirSplit();
      if (ok) {
        this.network.send({
          type: 'split_execute',
          eventId: this.network.nextEventId('split_exec'),
          matchId: this.battle.matchId,
          turnSeq: this.battle.turnSeq,
        });
      }
      return ok;
    }
    return this.performMidAirSplit();
  }

  performMidAirSplit() {
    const b = this.battle;
    if (!b) return false;
    const idx = b.projectiles.findIndex((p) => p.splittable && !p.hasSplit);
    if (idx === -1) return false;

    const parent = b.projectiles[idx];
    b.projectiles.splice(idx, 1);

    this.audio.playSplit();
    b.stateVersion += 1;
    this.spawnExplosionParticles(parent.x, parent.y, '#ffffff', 14);
    this.addFloatingText(parent.x, parent.y - 24, '🐾 黑白三連分裂！', '#ffffff', 20);

    // 2 Black + 1 White diving bombs (兩黑一白，俯衝覆蓋轟炸)
    const variants = [
      { kind: 'splitBlack', vxMul: 0.78, vyAdd: 170, dx: -12, trailColor: '#262933' },
      { kind: 'splitWhite', vxMul: 1.0, vyAdd: 215, dx: 0, trailColor: '#ffffff' },
      { kind: 'splitBlack', vxMul: 1.24, vyAdd: 170, dx: 12, trailColor: '#262933' },
    ];

    variants.forEach((v, i) => {
      b.projectiles.push({
        ...parent,
        id: `${parent.id}_sub_${i}`,
        kind: v.kind,
        trailColor: v.trailColor,
        x: parent.x + v.dx,
        y: parent.y,
        vx: parent.vx * v.vxMul,
        vy: Math.max(parent.vy, 30) + v.vyAdd,
        damage: parent.splitDamage || 14,
        aoeRadius: 46,
        crater: 32,
        splittable: false,
        hasSplit: true,
        trail: [{ x: parent.x + v.dx, y: parent.y }],
        age: 10,
      });
    });

    this.updateSplitHintBanner();
    return true;
  }

  /* ==================== FIXED-STEP SIMULATION & EXPLOSIONS ==================== */

  update(frameDt) {
    if (!this.battle || this.screen !== 'battle') return;

    const b = this.battle;
    b.time += frameDt;

    // Update non-gameplay visual timers
    if (b.shakeTimer > 0) b.shakeTimer = Math.max(0, b.shakeTimer - frameDt);
    if (b.blizzardTimer > 0) b.blizzardTimer = Math.max(0, b.blizzardTimer - frameDt);

    // Online remote aim_preview bounded TTL expiration & local hold-refresh heartbeat
    if (this.mode === 'online' && b.phase === 'aiming') {
      const nowMs = performance.now();
      if (b.remoteAimPreview && nowMs >= b.remoteAimPreview.expiresAt) {
        this.expireRemoteAimPreview();
      }
      if (
        this.drag.active &&
        b.aimPreview &&
        !b.aimPreview.remote &&
        this.network.isConnected() &&
        nowMs - this._lastAimSync >= AIM_PREVIEW_HOLD_REFRESH_MS
      ) {
        this.sendAimPreview(true, b.tanks[b.activeSide], this.drag.angle, this.drag.power);
      }
    }

    for (const side of ['p1', 'p2']) {
      const t = b.tanks[side];
      if (!t) continue;
      if (t.recoilTimer > 0) t.recoilTimer = Math.max(0, t.recoilTimer - frameDt);
      if (t.hitTimer > 0) t.hitTimer = Math.max(0, t.hitTimer - frameDt);
      if (t.awakeningFlashTimer > 0) t.awakeningFlashTimer = Math.max(0, t.awakeningFlashTimer - frameDt);
      if (t.emote && t.emote.timer > 0) {
        t.emote.timer = Math.max(0, t.emote.timer - frameDt);
        if (t.emote.timer === 0) t.emote = null;
      }
    }

    for (let i = b.beams.length - 1; i >= 0; i--) {
      b.beams[i].timer -= frameDt;
      if (b.beams[i].timer <= 0) b.beams.splice(i, 1);
    }

    for (let i = b.particles.length - 1; i >= 0; i--) {
      const p = b.particles[i];
      p.life -= frameDt;
      if (p.life <= 0) {
        b.particles.splice(i, 1);
        continue;
      }
      p.vy += (p.gravity ?? 260) * frameDt;
      p.x += p.vx * frameDt;
      p.y += p.vy * frameDt;
      p.rot = (p.rot || 0) + (p.vrot || 0) * frameDt;
    }

    for (let i = b.floatingTexts.length - 1; i >= 0; i--) {
      const ft = b.floatingTexts[i];
      ft.life -= frameDt;
      ft.y -= 34 * frameDt;
      if (ft.life <= 0) b.floatingTexts.splice(i, 1);
    }

    // Fixed-timestep physics accumulator (matches predictTrajectory exactly!)
    this.dtAccum += frameDt;
    let steps = 0;
    while (this.dtAccum >= FIXED_DT && steps < 6) {
      this.stepFixed(FIXED_DT);
      this.dtAccum -= FIXED_DT;
      steps += 1;
    }

    this.updateSplitHintBanner();
    this.renderer.render({
      ...b,
      drag: this.drag,
    });
  }

  stepFixed(dt) {
    const b = this.battle;
    if (!b) return;

    // Spawn delayed multi-shot projectiles (e.g. Tuxedo Cat 5 homing orbs)
    if (b.pendingSpawns.length > 0) {
      for (let i = b.pendingSpawns.length - 1; i >= 0; i--) {
        b.pendingSpawns[i].delay -= dt;
        if (b.pendingSpawns[i].delay <= 0) {
          const item = b.pendingSpawns.splice(i, 1)[0];
          item.spawn();
        }
      }
    }

    // Step active projectiles
    if (b.phase === 'firing') {
      for (let i = b.projectiles.length - 1; i >= 0; i--) {
        const proj = b.projectiles[i];

        // Homing steering for Tuxedo Cat's 暗夜七連影
        if (proj.homing && proj.homingTargetSide) {
          const target = b.tanks[proj.homingTargetSide];
          if (target && target.hp > 0) {
            const dx = target.x - proj.x;
            const dy = target.y - 20 - proj.y;
            const desired = Math.atan2(dy, dx) + (proj.age < 26 ? proj.homingCurveBias : 0);
            const cur = Math.atan2(proj.vy, proj.vx);
            let diff = desired - cur;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxTurn = 0.085;
            const nextA = cur + Math.max(-maxTurn, Math.min(maxTurn, diff));
            const speed = Math.max(540, Math.hypot(proj.vx, proj.vy));
            proj.vx = Math.cos(nextA) * speed;
            proj.vy = Math.sin(nextA) * speed;
          }
        }

        // Exact shared ballistic step!
        stepProjectile(proj, b.wind, dt);
        proj.trail.push({ x: proj.x, y: proj.y });
        if (proj.trail.length > 14) proj.trail.shift();

        // AI auto-split for Tuxedo Cat signature skill
        if (
          this.mode === 'pve' &&
          proj.ownerSide === 'p2' &&
          proj.splittable &&
          !proj.hasSplit &&
          proj.age > 18
        ) {
          const p1 = b.tanks.p1;
          if (Math.abs(proj.x - p1.x) < 120 && proj.vy > -40) {
            this.performMidAirSplit();
            break;
          }
        }

        // Check out of bounds
        if (proj.x < -120 || proj.x > WORLD_W + 120 || proj.y > WORLD_H + 120) {
          b.projectiles.splice(i, 1);
          continue;
        }

        // Check collision with tanks, blocks, terrain
        const hitResult = this.detectProjectileCollision(proj);
        if (hitResult) {
          b.projectiles.splice(i, 1);
          this.resolveProjectileImpact(proj, hitResult);
        }
      }

      if (b.projectiles.length === 0 && b.pendingSpawns.length === 0) {
        this.beginResolveTurn(0.55);
      }
    } else if (b.phase === 'resolving') {
      b.resolveDelay -= dt;
      if (b.resolveDelay <= 0) {
        this.finishTurnTransition();
      }
    }
  }

  detectProjectileCollision(proj) {
    const b = this.battle;
    // Tank collision (grace ticks so projectile doesn't clip shooter barrel)
    for (const side of ['p1', 'p2']) {
      const tank = b.tanks[side];
      if (!tank || tank.hp <= 0) continue;
      if (side === proj.ownerSide && proj.age < 14) continue;
      if (pointHitsTank(proj.x, proj.y, tank, proj.radius > 12 ? 10 : 4)) {
        return { kind: 'tank', side, x: proj.x, y: proj.y };
      }
    }

    // Block collision (homing orbs can phase past partial cover during grace window!)
    const canBypassBlock = Boolean(proj.homing && proj.age < (proj.phaseGraceTicks || 28));
    if (!canBypassBlock) {
      for (const blk of b.blocks) {
        if (pointHitsBlock(proj.x, proj.y, blk, 3)) {
          return { kind: 'block', block: blk, x: proj.x, y: proj.y };
        }
      }
    }

    // Terrain collision
    if (proj.x >= 0 && proj.x <= WORLD_W && proj.y >= getTerrainY(b.terrain, proj.x)) {
      return { kind: 'terrain', x: proj.x, y: getTerrainY(b.terrain, proj.x) };
    }

    return null;
  }

  resolveProjectileImpact(proj, hit) {
    const b = this.battle;
    const cx = hit.x;
    const cy = hit.y;

    // Special: Suneo Signature — 黃金軌道衛星砲 beacon triggers vertical piercing orbital laser!
    if (proj.beaconLaser) {
      this.audio.playLaser();
      this.addShake(0.55, 13);
      this.addFloatingText(cx, Math.max(80, cy - 110), '🛰️ 黃金軌道衛星砲！', '#ffe156', 24);
      this.fireVerticalOrbitalBeam(cx, proj.ownerSide, {
        damage: proj.damage,
        radius: proj.aoeRadius,
        crater: proj.crater,
        coverMultiplier: proj.coverMultiplier || 3.0,
        knockback: proj.knockback || 1.4,
        width: 54,
      });
      return;
    }

    // Standard explosion impact
    this.audio.playBoom(proj.crater > 50 ? 1.35 : 0.95);
    this.addShake(proj.crater > 50 ? 0.42 : 0.25, proj.crater > 50 ? 12 : 6);
    this.spawnExplosionParticles(cx, cy, proj.trailColor || '#ffbe55', proj.crater > 50 ? 28 : 16);

    // 1) Carve terrain crater
    carveCrater(b.terrain, cx, cy, proj.crater || 32);

    // 2) Damage blocks in AoE radius
    const coverMul = proj.coverMultiplier || 1.0;
    for (const blk of b.blocks) {
      if (blk.hp <= 0) continue;
      const bx = blk.x + blk.w * 0.5;
      const by = blk.y + blk.h * 0.5;
      const dist = Math.hypot(bx - cx, by - cy);
      const hitReach = (proj.aoeRadius || 44) + Math.max(blk.w, blk.h) * 0.5;
      if (dist <= hitReach) {
        const falloff = Math.max(0.45, 1 - (dist / hitReach) * 0.55);
        const dmg = Math.round((proj.damage || 18) * falloff * coverMul);
        blk.hp = Math.max(0, blk.hp - dmg);
        if (blk.hp === 0) {
          this.spawnBlockDebris(blk);
        }
      }
    }
    settleBlocksOnTerrain(b.blocks, b.terrain);

    // 3) Damage & knockback tanks in AoE radius
    for (const side of ['p1', 'p2']) {
      const tank = b.tanks[side];
      if (!tank || tank.hp <= 0) continue;
      const dist = Math.hypot(tank.x - cx, tank.y - 18 - cy);
      const reach = (proj.aoeRadius || 44) + TANK_RADIUS;
      if (dist <= reach) {
        const falloff = dist < TANK_RADIUS + 8 ? 1.0 : Math.max(0.45, 1 - ((dist - TANK_RADIUS) / reach) * 0.55);
        const rawDmg = Math.max(1, Math.round((proj.damage || 18) * falloff));
        const kbDir = tank.x >= cx ? 1 : -1;
        this.applyDamageToTank(tank, rawDmg, kbDir, proj.knockback || 1.0, proj.appliesFreeze && side !== proj.ownerSide);
      }
    }

    // Re-settle tanks onto carved ground
    clampTankPosition(b.tanks.p1, b.terrain, b.blocks);
    clampTankPosition(b.tanks.p2, b.terrain, b.blocks);
    this.updateBattleHud();
  }

  fireVerticalOrbitalBeam(beamX, ownerSide, spec) {
    const b = this.battle;
    const impactY = getTerrainY(b.terrain, beamX);
    b.beams.push({
      x: beamX,
      impactY,
      width: spec.width || 52,
      timer: 0.72,
      maxTimer: 0.72,
    });

    // Pierces ALL cover blocks along vertical beam column!
    const halfW = spec.radius || 90;
    for (const blk of b.blocks) {
      if (blk.hp <= 0) continue;
      const bx = blk.x + blk.w * 0.5;
      if (Math.abs(bx - beamX) <= halfW * 0.7 + blk.w * 0.5) {
        blk.hp = Math.max(0, blk.hp - Math.round(spec.damage * (spec.coverMultiplier || 3.0)));
        if (blk.hp === 0) this.spawnBlockDebris(blk);
      }
    }

    // Carve deep golden crater
    carveCrater(b.terrain, beamX, impactY, spec.crater || 60);
    settleBlocksOnTerrain(b.blocks, b.terrain);

    // Damage any tank within beam horizontal AoE (pierces all cover above them!)
    for (const side of ['p1', 'p2']) {
      const tank = b.tanks[side];
      if (!tank || tank.hp <= 0) continue;
      const hDist = Math.abs(tank.x - beamX);
      if (hDist <= halfW) {
        const falloff = hDist <= 34 ? 1.0 : Math.max(0.55, 1 - (hDist / halfW) * 0.45);
        const dmg = Math.max(1, Math.round(spec.damage * falloff));
        const kbDir = tank.x >= beamX ? 1 : -1;
        this.applyDamageToTank(tank, dmg, kbDir, spec.knockback || 1.4, false);
      }
    }

    this.spawnExplosionParticles(beamX, impactY, '#ffe156', 26);
    clampTankPosition(b.tanks.p1, b.terrain, b.blocks);
    clampTankPosition(b.tanks.p2, b.terrain, b.blocks);
    this.updateBattleHud();
  }

  applyDamageToTank(tank, rawDamage, kbDir = 1, knockbackScale = 1.0, applyFreeze = false) {
    const b = this.battle;
    const def = getCharacter(tank.charId);
    let finalDmg = rawDamage;

    // Penguin Awakening Ice Shield absorbs 50% of one hit!
    if (tank.iceShield && finalDmg > 0) {
      finalDmg = Math.max(1, Math.round(finalDmg * 0.5));
      tank.iceShield = false;
      this.addFloatingText(tank.x, tank.y - 84, '🛡️ 冰盾減傷 50%！', '#7ce6ff', 18);
    }

    tank.hp = clampHp(tank.hp - finalDmg, tank.maxHp);
    tank.hitTimer = 0.85;
    this.audio.playHit();
    this.addFloatingText(tank.x, tank.y - 54, `-${finalDmg}`, '#ff5c5c', 26);

    // Knockback displacement scaled by character knockback resistance (Orange Cat resists 65%!)
    const kbShift = kbDir * 24 * knockbackScale * (def.knockbackResist ?? 1.0);
    tank.x += kbShift;
    clampTankPosition(tank, b.terrain, b.blocks);

    // Freeze status from Penguin Signature Skill
    if (applyFreeze && tank.hp > 0) {
      tank.frozen = true;
      this.audio.playFreeze();
      this.addFloatingText(tank.x, tank.y - 82, '❄️ 結冰！下回合力道準度下降', '#7ce6ff', 18);
    }

    // Check Awakening threshold (STRICTLY < 40% maxHp, once per match!)
    this.checkAwakeningUnlock(tank);
  }

  healTank(tank, amount) {
    if (!tank || tank.hp <= 0 || amount <= 0) return 0;
    const before = tank.hp;
    tank.hp = clampHp(tank.hp + amount, tank.maxHp);
    const actual = tank.hp - before;
    if (actual > 0) {
      this.audio.playHeal();
      this.addFloatingText(tank.x, tank.y - 64, `+${actual} HP`, '#54e37f', 22);
    } else {
      this.addFloatingText(tank.x, tank.y - 64, 'HP 已滿', '#9be8b2', 17);
    }
    return actual;
  }

  checkAwakeningUnlock(tank) {
    if (!tank || tank.awakeningUsed || tank.awakeningUnlocked) return false;
    if (isAwakeningThresholdMet(tank.hp, tank.maxHp)) {
      tank.awakeningUnlocked = true;
      tank.awakeningFlashTimer = 1.6;
      this.audio.playAwakening();
      this.spawnConfetti(tank.x, tank.y - 36, 16);
      this.addFloatingText(tank.x, tank.y - 96, '🔥 覺醒解鎖！', '#ffe047', 24);
      return true;
    }
    return false;
  }

  beginResolveTurn(delaySec = 0.55) {
    if (!this.battle || this.battle.phase === 'resolving' || this.battle.phase === 'gameover') return;
    this.battle.phase = 'resolving';
    this.battle.resolveDelay = delaySec;
  }

  finishTurnTransition() {
    const b = this.battle;
    if (!b || b.phase === 'gameover') return;

    // In Online mode, Guest ALWAYS waits for Host's authoritative turn_end / gameover snapshot!
    if (this.mode === 'online' && this.network.role === 'guest') {
      b.awaitingHostResolution = true;
      this.updateBattleHud();
      return;
    }

    // 1) Check win/loss
    const p1Dead = b.tanks.p1.hp <= 0;
    const p2Dead = b.tanks.p2.hp <= 0;
    if (p1Dead || p2Dead) {
      const winner = p2Dead && !p1Dead ? 'p1' : p1Dead && !p2Dead ? 'p2' : b.activeSide;
      b.phase = 'gameover';
      b.winner = winner;
      b.awaitingHostResolution = false;
      b.stateVersion += 1;
      this.updateBattleHud();

      if (this.mode === 'online' && this.network.role === 'host') {
        this.broadcastAuthoritativeSnapshot('gameover');
      }
      this.showMatchResult(winner);
      return;
    }

    // 2) Decrement active player's signature cooldown ONLY if they didn't just fire signature this turn
    const actingTank = b.tanks[b.activeSide];
    if (b.lastActionSkill !== 'signature' && actingTank.sigCooldown > 0) {
      actingTank.sigCooldown = Math.max(0, actingTank.sigCooldown - 1);
    }

    // 3) Switch active side, advance turnSeq & roll new random wind
    const nextSide = b.activeSide === 'p1' ? 'p2' : 'p1';
    b.activeSide = nextSide;
    b.turnSeq += 1;
    b.stateVersion += 1;
    if (nextSide === 'p1') b.turnCount += 1;
    b.wind = this.rollWind(b.windMax);
    b.phase = 'aiming';
    b.awaitingHostResolution = false;
    b.aimPreview = null;
    b.remoteAimPreview = null;
    b.remoteAimSeq = 0;
    this._aimPreviewSeq = 0;
    this._lastAimSentPower = -1;
    this.selectedSkill = 'basic';

    this.onTurnStart(nextSide, false);
    this.updateBattleHud();

    if (this.mode === 'online' && this.network.role === 'host') {
      this.broadcastAuthoritativeSnapshot('turn_end');
    }
  }

  onTurnStart(side, isFirstTurn = false) {
    const b = this.battle;
    if (!b) return;
    const tank = b.tanks[side];
    const def = getCharacter(tank.charId);

    if (!isFirstTurn) {
      this.audio.playDing();
    }

    // Suneo passive: heals +5 HP at the start of every one of Suneo's own turns (capped at maxHp)
    if (!isFirstTurn && def.regenPerTurn > 0 && tank.hp > 0) {
      this.healTank(tank, def.regenPerTurn);
    }

    // Schedule AI turn in PVE mode
    clearTimeout(this.aiTimer);
    if (this.mode === 'pve' && side === 'p2' && b.phase === 'aiming') {
      this.aiTimer = setTimeout(() => this.runPveAiTurn(), 950);
    }
  }

  runPveAiTurn() {
    const b = this.battle;
    if (!b || this.mode !== 'pve' || b.phase !== 'aiming' || b.activeSide !== 'p2') return;

    const aiTank = b.tanks.p2;
    const targetTank = b.tanks.p1;
    const charDef = getCharacter(aiTank.charId);
    const stage = PVE_STAGES.find((s) => s.id === b.stageId) || PVE_STAGES[0];
    const aiCfg = stage.aiSkill;

    // Choose skill tactically
    let chosenSkill = 'basic';
    if (aiTank.awakeningUnlocked && !aiTank.awakeningUsed && Math.random() < aiCfg.useAwakeningChance) {
      chosenSkill = 'awakening';
    } else if (aiTank.sigCooldown === 0 && Math.random() < aiCfg.useSignatureChance) {
      chosenSkill = 'signature';
    }

    const plan = computeAiShot({
      aiTank,
      targetTank,
      charDef,
      wind: b.wind,
      terrain: b.terrain,
      blocks: b.blocks,
      aiSkill: aiCfg,
      skillId: chosenSkill,
    });

    this.submitPlayerShot('p2', plan.angle, plan.power, chosenSkill);
  }

  /* ==================== RESULT, STARS & STATS ==================== */

  showMatchResult(winner) {
    const b = this.battle;
    if (!b) return;

    const p1Def = getCharacter(b.tanks.p1.charId);
    const p2Def = getCharacter(b.tanks.p2.charId);
    const localSide = this.mode === 'online' ? (this.network.role === 'host' ? 'p1' : 'p2') : 'p1';
    const localWon = winner === localSide;

    let stars = 0;
    if (this.mode === 'pve' && localWon) {
      const hpRatio = b.tanks.p1.hp / b.tanks.p1.maxHp;
      stars = hpRatio >= 0.6 ? 3 : hpRatio >= 0.3 ? 2 : 1;
    }

    // Record match result once per match
    if (!b._recordedResult) {
      b._recordedResult = true;
      this.save = recordMatchResult({
        mode: this.mode,
        stageId: b.stageId,
        playerChar: localSide === 'p1' ? b.tanks.p1.charId : b.tanks.p2.charId,
        enemyChar: localSide === 'p1' ? b.tanks.p2.charId : b.tanks.p1.charId,
        won: localWon,
        stars,
        turns: b.turnCount,
      });
    }

    if (localWon || this.mode === 'hotseat') {
      this.audio.playVictory();
      this.spawnConfetti(WORLD_W * 0.5, WORLD_H * 0.3, 45);
    } else {
      this.audio.playError();
    }

    if (this.mode === 'hotseat') {
      this.dom.resultTitle.textContent =
        winner === 'p1' ? `🏆 玩家 1 (${p1Def.name}) 獲勝！` : `🏆 玩家 2 (${p2Def.name}) 獲勝！`;
      this.dom.resultStars.textContent = '🎉 本機對戰精彩結束！';
    } else if (this.mode === 'pve') {
      this.dom.resultTitle.textContent = localWon ? '🏆 關卡挑戰成功！' : '💥 挑戰失敗，再試一次！';
      this.dom.resultStars.textContent = localWon
        ? `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)}（${stars} 星評價）`
        : '☆☆☆';
    } else {
      this.dom.resultTitle.textContent = localWon ? '🏆 線上對戰勝利！' : '💥 惜敗對手！';
      this.dom.resultStars.textContent = localWon ? '🎉 精彩狙擊！' : '下次一定贏回來！';
    }

    this.dom.resultSummary.textContent =
      `P1 ${p1Def.name} (HP ${b.tanks.p1.hp}/${b.tanks.p1.maxHp}) vs P2 ${p2Def.name} (HP ${b.tanks.p2.hp}/${b.tanks.p2.maxHp}) · 共 ${b.turnCount} 回合`;

    if (this.mode === 'pve' && localWon && this.selectedStageId < 5) {
      this.dom.btnResultNext.classList.remove('hidden');
    } else {
      this.dom.btnResultNext.classList.add('hidden');
    }

    this.dom.modalResult.classList.remove('hidden');
  }

  openStatsModal() {
    this.save = loadSave();
    this.dom.statsExportBox.classList.add('hidden');
    this.renderStatsModal();
    this.dom.modalStats.classList.remove('hidden');
  }

  renderStatsModal() {
    const d = this.save;
    const mostUsed = getMostUsedCharacter(d);
    const mostLabel = mostUsed.id ? `${getCharacter(mostUsed.id).name} (${mostUsed.count} 場)` : '尚無紀錄';
    const totalStars = Object.values(d.stages).reduce((s, st) => s + (st.stars || 0), 0);

    this.dom.statsSummaryGrid.innerHTML = `
      <div class="stat-pill"><div class="stat-val">${d.totalWins}</div><div class="stat-lbl">總勝場</div></div>
      <div class="stat-pill"><div class="stat-val">${d.totalLosses}</div><div class="stat-lbl">總敗場</div></div>
      <div class="stat-pill"><div class="stat-val">${totalStars}/15 ★</div><div class="stat-lbl">關卡總星數</div></div>
      <div class="stat-pill"><div class="stat-val">${mostLabel}</div><div class="stat-lbl">最常用角色</div></div>
      <div class="stat-pill"><div class="stat-val">${d.suneoUnlocked ? '👑 已解鎖' : '🔒 未解鎖'}</div><div class="stat-lbl">隱藏角色小夫</div></div>
    `;

    this.dom.statsStagesList.innerHTML = PVE_STAGES.map((st) => {
      const r = d.stages[st.id] || { stars: 0, bestTurns: null, wins: 0 };
      return `<div class="stats-stage-row">
        <span>${st.name}</span>
        <span class="stage-stars">${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}</span>
        <span>${r.bestTurns ? `最佳 ${r.bestTurns} 回合` : '未通關'}</span>
      </div>`;
    }).join('');

    if (!d.recentMatches.length) {
      this.dom.statsRecentList.innerHTML = '<div class="empty-note">尚無最近對戰紀錄</div>';
    } else {
      const modeName = { pve: 'PVE', hotseat: '雙人', online: '線上' };
      this.dom.statsRecentList.innerHTML = d.recentMatches
        .map((m) => {
          const pName = getCharacter(m.playerChar).name;
          const eName = getCharacter(m.enemyChar).name;
          const badge = m.result === 'win' ? '勝' : '敗';
          const stageLabel = m.stageId ? `第${m.stageId}關` : modeName[m.mode] || m.mode;
          return `<div class="recent-row ${m.result}">
            <span class="recent-badge">${badge}</span>
            <span>${stageLabel}｜${pName} vs ${eName}</span>
            <span>${m.turns}回合${m.stars ? ` · ${'★'.repeat(m.stars)}` : ''}</span>
          </div>`;
        })
        .join('');
    }
  }

  handleExportStats() {
    const json = exportSaveJson();
    this.dom.statsExportBox.value = json;
    this.dom.statsExportBox.classList.remove('hidden');

    // Trigger JSON download
    try {
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fluffy-tank-stats-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      // Fallback: textarea is already visible
    }
    this.showToast('📤 已匯出戰績 JSON！');
  }

  /* ==================== HUD & VISUAL EFFECTS HELPERS ==================== */

  updateSplitHintBanner() {
    if (!this.dom.splitHintBanner) return;
    if (this.battle && this.battle.phase === 'firing' && this.hasLocalSplittableProjectile()) {
      this.dom.splitHintBanner.classList.remove('hidden');
    } else {
      this.dom.splitHintBanner.classList.add('hidden');
    }
  }

  updateBattleHud() {
    const b = this.battle;
    if (!b) return;

    const p1 = b.tanks.p1;
    const p2 = b.tanks.p2;
    const p1Def = getCharacter(p1.charId);
    const p2Def = getCharacter(p2.charId);

    this.dom.hudP1Name.textContent = `P1 ${p1Def.name}`;
    this.dom.hudP1HpText.textContent = `${p1.hp}/${p1.maxHp}`;
    this.dom.hudP1HpBar.style.width = `${Math.max(0, (p1.hp / p1.maxHp) * 100)}%`;
    this.dom.hudP1HpBar.classList.toggle('low-hp', p1.hp < p1.maxHp * 0.4);
    this.dom.hudP1Badges.textContent = [
      p1.frozen ? '❄️結冰' : '',
      p1.iceShield ? '🛡️冰盾' : '',
      p1.awakeningUnlocked && !p1.awakeningUsed ? '🔥覺醒' : '',
    ].filter(Boolean).join(' ');

    this.dom.hudP2Name.textContent = `${this.mode === 'pve' ? 'CPU' : 'P2'} ${p2Def.name}`;
    this.dom.hudP2HpText.textContent = `${p2.hp}/${p2.maxHp}`;
    this.dom.hudP2HpBar.style.width = `${Math.max(0, (p2.hp / p2.maxHp) * 100)}%`;
    this.dom.hudP2HpBar.classList.toggle('low-hp', p2.hp < p2.maxHp * 0.4);
    this.dom.hudP2Badges.textContent = [
      p2.frozen ? '❄️結冰' : '',
      p2.iceShield ? '🛡️冰盾' : '',
      p2.awakeningUnlocked && !p2.awakeningUsed ? '🔥覺醒' : '',
    ].filter(Boolean).join(' ');

    const activeDef = getCharacter(b.tanks[b.activeSide].charId);
    const activeLabel =
      b.activeSide === 'p1'
        ? `P1 ${activeDef.name} 回合`
        : `${this.mode === 'pve' ? 'CPU' : 'P2'} ${activeDef.name} 回合`;
    if (b.awaitingHostResolution || (this.mode === 'online' && (b.phase === 'firing' || b.phase === 'resolving'))) {
      this.dom.hudTurnText.textContent =
        b.phase === 'firing' ? '⏳ 彈道飛行中・等待房主結算' : '⏳ 結算同步中...';
    } else {
      this.dom.hudTurnText.textContent = b.tanks[b.activeSide].frozen
        ? `${activeLabel} (❄️結冰減弱)`
        : activeLabel;
    }

    const windArrow = b.wind > 0.2 ? '→' : b.wind < -0.2 ? '←' : '·';
    this.dom.hudWindText.textContent = `風速 ${windArrow} ${Math.abs(b.wind).toFixed(1)}`;

    if (this.mode === 'pve') {
      const st = PVE_STAGES.find((s) => s.id === b.stageId);
      this.dom.hudStageTag.textContent = st ? `第 ${st.id} 關 · 回合 ${b.turnCount}` : `回合 ${b.turnCount}`;
    } else if (this.mode === 'online') {
      this.dom.hudStageTag.textContent = `房號 ${this.network.roomCode} · 回合 ${b.turnCount}`;
    } else {
      this.dom.hudStageTag.textContent = `雙人對戰 · 回合 ${b.turnCount}`;
    }

    // Update bottom-left skill buttons for the locally controlled tank (or active tank in hotseat)
    const ctrlSide = this.getLocalControlledSide() || 'p1';
    const myTank = b.tanks[ctrlSide];
    const myDef = getCharacter(myTank.charId);
    const canAct = this.canLocalActNow();

    this.dom.btnSkillBasic.innerHTML = `<span class="sk-icon">${myDef.skills.basic.icon}</span><span class="sk-name">${myDef.skills.basic.shortName}</span><span class="sk-meta">無限</span>`;
    this.dom.btnSkillBasic.classList.toggle('active', this.selectedSkill === 'basic');
    this.dom.btnSkillBasic.disabled = !canAct;

    const sigReady = myTank.sigCooldown === 0;
    this.dom.btnSkillSignature.innerHTML = `<span class="sk-icon">${myDef.skills.signature.icon}</span><span class="sk-name">${myDef.skills.signature.shortName}</span><span class="sk-meta">${sigReady ? '就緒' : `冷卻 ${myTank.sigCooldown}`}</span>`;
    this.dom.btnSkillSignature.classList.toggle('active', this.selectedSkill === 'signature');
    this.dom.btnSkillSignature.classList.toggle('on-cooldown', !sigReady);
    this.dom.btnSkillSignature.disabled = !canAct || !sigReady;

    const awkReady = myTank.awakeningUnlocked && !myTank.awakeningUsed;
    const awkMeta = myTank.awakeningUsed ? '已使用' : awkReady ? '✨就緒' : '<40%HP';
    this.dom.btnSkillAwakening.innerHTML = `<span class="sk-icon">${myDef.skills.awakening.icon}</span><span class="sk-name">${myDef.skills.awakening.shortName}</span><span class="sk-meta">${awkMeta}</span>`;
    this.dom.btnSkillAwakening.classList.toggle('active', this.selectedSkill === 'awakening');
    this.dom.btnSkillAwakening.classList.toggle('awakening-ready', awkReady);
    this.dom.btnSkillAwakening.disabled = !canAct || !awkReady;
  }

  addShake(duration, intensity) {
    if (!this.battle) return;
    this.battle.shakeTimer = Math.max(this.battle.shakeTimer, duration);
    this.battle.shakeIntensity = Math.max(this.battle.shakeIntensity, intensity);
  }

  addFloatingText(x, y, text, color = '#ffe156', size = 22) {
    if (!this.battle) return;
    this.battle.floatingTexts.push({
      x,
      y,
      text,
      color,
      size,
      life: 1.35,
      maxLife: 1.35,
    });
  }

  spawnExplosionParticles(x, y, color = '#ffbe55', count = 16) {
    if (!this.battle) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 190;
      this.battle.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 45,
        size: 3.5 + Math.random() * 5.5,
        color: i % 3 === 0 ? '#fff7d6' : color,
        shape: 'circle',
        gravity: 240,
        life: 0.45 + Math.random() * 0.4,
        maxLife: 0.85,
      });
    }
  }

  spawnBlockDebris(blk) {
    if (!this.battle) return;
    const color = blk.type === 'cookie' ? '#f0b86e' : blk.type === 'wood' ? '#c88c52' : '#8a9eb5';
    const cx = blk.x + blk.w * 0.5;
    const cy = blk.y + blk.h * 0.5;
    for (let i = 0; i < 10; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 160;
      this.battle.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 90,
        size: 7 + Math.random() * 5,
        color,
        shape: 'square',
        rot: Math.random() * 6,
        vrot: (Math.random() - 0.5) * 12,
        gravity: 420,
        life: 0.7 + Math.random() * 0.35,
        maxLife: 1.05,
      });
    }
  }

  spawnConfetti(x, y, count = 24) {
    if (!this.battle) return;
    const colors = ['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#ff9ff3', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const a = -Math.PI * 0.1 - Math.random() * Math.PI * 0.8;
      const spd = 90 + Math.random() * 220;
      this.battle.particles.push({
        x: x + (Math.random() - 0.5) * 40,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60,
        size: 7 + Math.random() * 5,
        color: colors[i % colors.length],
        shape: 'confetti',
        rot: Math.random() * 6,
        vrot: (Math.random() - 0.5) * 14,
        gravity: 210,
        life: 1.1 + Math.random() * 0.65,
        maxLife: 1.75,
      });
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new FluffyTankApp();
});
