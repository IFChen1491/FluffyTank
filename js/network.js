/**
 * network.js — PeerJS CDN WebRTC P2P multiplayer manager (zero project backend).
 * Host-authoritative protocol with 5-char room codes, invite URLs, heartbeat,
 * idempotent event deduplication, snapshot sync, bounded-timeout reconnect,
 * attempt-id isolation (safe against double-click retry & mid-reconnect cancel),
 * and graceful disconnect/rejoin.
 */

const PEERJS_CDNS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'fluffytank-v1-';

const DEFAULT_ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

let peerLoadPromise = null;

export function generateRoomCode(len = 5) {
  let code = '';
  for (let i = 0; i < len; i++) {
    code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return code;
}

export function normalizeRoomCode(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
}

export function isValidRoomCode(code) {
  return /^[A-Z0-9]{5}$/.test(code);
}

export function buildInviteUrl(roomCode) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', roomCode);
  return url.toString();
}

export function getRoomCodeFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = normalizeRoomCode(params.get('room'));
    return isValidRoomCode(code) ? code : '';
  } catch {
    return '';
  }
}

function getPeerOptionsFromUrl() {
  const opts = {
    debug: 1,
    config: { iceServers: DEFAULT_ICE_SERVERS },
  };
  try {
    const params = new URLSearchParams(window.location.search);
    const host = params.get('peerHost');
    const port = params.get('peerPort');
    const path = params.get('peerPath');
    const secure = params.get('peerSecure');
    if (host) opts.host = host;
    if (port) opts.port = Number(port);
    if (path) opts.path = path;
    if (secure === '0' || secure === 'false') opts.secure = false;
    else if (secure === '1' || secure === 'true') opts.secure = true;
  } catch {
    // ignore
  }
  return opts;
}

function getSimulationFlags() {
  try {
    const params = new URLSearchParams(window.location.search);
    return {
      peerOffline: params.get('simulatePeerOffline') === '1',
      signalFail: params.get('simulateSignalFail') === '1',
    };
  } catch {
    return { peerOffline: false, signalFail: false };
  }
}

function loadScript(src, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error(`Timeout loading ${src}`));
    }, timeoutMs);
    script.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error(`Failed loading ${src}`));
    };
    document.head.appendChild(script);
  });
}

export async function ensurePeerJsLoaded() {
  if (getSimulationFlags().peerOffline) {
    throw new Error('PEERJS_UNAVAILABLE');
  }
  if (typeof window !== 'undefined' && typeof window.Peer === 'function') {
    return window.Peer;
  }
  if (!peerLoadPromise) {
    peerLoadPromise = (async () => {
      let lastErr = null;
      for (const cdn of PEERJS_CDNS) {
        try {
          await loadScript(cdn);
          if (typeof window.Peer === 'function') {
            return window.Peer;
          }
        } catch (err) {
          lastErr = err;
        }
      }
      peerLoadPromise = null;
      throw lastErr || new Error('PEERJS_UNAVAILABLE');
    })();
  }
  return peerLoadPromise;
}

export class NetworkManager {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.peer = null;
    this.conn = null;
    this.role = null; // 'host' | 'guest'
    this.roomCode = '';
    this.status = 'idle'; // idle | connecting | waiting | connected | disconnected | error
    this.eventCounter = 0;
    this.processedEventIds = new Set();
    this.heartbeatTimer = null;
    this.lastPongAt = 0;
    this.connectTimeoutTimer = null;
    this.hostWaitTimer = null;
    this.hostCheckInterval = null;
    this.destroyed = false;

    // Attempt / reconnect concurrency & stale-connection guards
    this.attemptId = 0;
    this._connSeq = 0;
    this._activeConnToken = 0;
    this.isReconnecting = false;
    this._activeResolve = null;
    this._simulateSignalFailRuntime = false;
  }

  setSimulateSignalFail(enabled) {
    this._simulateSignalFailRuntime = Boolean(enabled);
  }

  isSignalFailSimulated() {
    return this._simulateSignalFailRuntime || getSimulationFlags().signalFail;
  }

  nextEventId(prefix = 'evt') {
    this.eventCounter += 1;
    return `${this.role || 'peer'}_${Date.now().toString(36)}_${this.eventCounter}_${prefix}`;
  }

  resetDeduplication() {
    this.processedEventIds.clear();
  }

  markEventProcessed(eventId) {
    if (!eventId) return true;
    if (this.processedEventIds.has(eventId)) return false;
    this.processedEventIds.add(eventId);
    if (this.processedEventIds.size > 400) {
      const first = this.processedEventIds.values().next().value;
      this.processedEventIds.delete(first);
    }
    return true;
  }

  setStatus(status, message = '') {
    this.status = status;
    if (this.callbacks.onStatus) {
      this.callbacks.onStatus(status, message);
    }
  }

  emitError(code, message) {
    this.setStatus('error', message);
    if (this.callbacks.onError) {
      this.callbacks.onError({ code, message });
    }
  }

  clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.connectTimeoutTimer) {
      clearTimeout(this.connectTimeoutTimer);
      this.connectTimeoutTimer = null;
    }
    if (this.hostWaitTimer) {
      clearTimeout(this.hostWaitTimer);
      this.hostWaitTimer = null;
    }
    if (this.hostCheckInterval) {
      clearInterval(this.hostCheckInterval);
      this.hostCheckInterval = null;
    }
  }

  closeCurrentConnAndInvalidate() {
    this._activeConnToken = ++this._connSeq;
    if (this.conn) {
      const oldConn = this.conn;
      this.conn = null;
      try {
        oldConn.__fluffyAborted = true;
        oldConn.close();
      } catch {
        // ignore
      }
    }
  }

  abortPendingAttempt(returnVal = false) {
    this.attemptId += 1;
    this.clearTimers();
    this.isReconnecting = false;
    if (this._activeResolve) {
      const fn = this._activeResolve;
      this._activeResolve = null;
      try {
        fn(returnVal);
      } catch {
        // ignore
      }
    }
  }

  startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.lastPongAt = Date.now();
    this.heartbeatTimer = setInterval(() => {
      if (!this.conn || !this.conn.open) return;
      if (Date.now() - this.lastPongAt > 8500) {
        this.handleConnectionClosed('心跳逾時，連線已中斷');
        return;
      }
      try {
        this.conn.send({ type: 'ping', ts: Date.now() });
      } catch {
        this.handleConnectionClosed('傳送失敗，連線已中斷');
      }
    }, 2500);
  }

  async createRoom(preferredCode = '', { preserveCode = false } = {}) {
    this.disconnect(false);
    const myAttempt = ++this.attemptId;
    this.destroyed = false;
    this.role = 'host';
    this.roomCode = isValidRoomCode(preferredCode) ? preferredCode : generateRoomCode(5);
    this.setStatus('connecting', '正在連線 PeerJS 建立房間...');

    if (this.isSignalFailSimulated()) {
      this.emitError('PEERJS_UNAVAILABLE', '模擬信令連線失敗：無法連線至 PeerJS 伺服器，請重試或退出房間。');
      return null;
    }

    let PeerCtor;
    try {
      PeerCtor = await ensurePeerJsLoaded();
    } catch {
      if (myAttempt !== this.attemptId) return null;
      this.emitError(
        'PEERJS_UNAVAILABLE',
        '無法載入 PeerJS CDN，請檢查網路狀態後重試（單人與本機雙人模式仍可正常遊玩）。'
      );
      return null;
    }
    if (myAttempt !== this.attemptId) return null;

    const peerId = `${PEER_PREFIX}${this.roomCode}`;
    const opts = getPeerOptionsFromUrl();

    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(this.connectTimeoutTimer);
          this.connectTimeoutTimer = null;
          if (this._activeResolve === done) this._activeResolve = null;
          resolve(val);
        }
      };
      this._activeResolve = done;

      try {
        this.peer = new PeerCtor(peerId, opts);
      } catch {
        this.emitError('PEERJS_UNAVAILABLE', '無法初始化 PeerJS 連線，請稍後重試。');
        done(null);
        return;
      }

      const localPeer = this.peer;

      this.connectTimeoutTimer = setTimeout(() => {
        if (myAttempt !== this.attemptId || settled) return;
        this.destroyPeerOnly();
        this.emitError(
          'PEERJS_UNAVAILABLE',
          'PeerJS 伺服器連線逾時，請檢查網路或稍後重試。'
        );
        done(null);
      }, 9000);

      localPeer.on('open', () => {
        if (myAttempt !== this.attemptId || this.destroyed || this.peer !== localPeer) return;
        this.setStatus('waiting', `房間 ${this.roomCode} 已建立，等待對手加入...`);
        done(this.roomCode);
      });

      localPeer.on('connection', (incoming) => {
        if (this.destroyed || this.peer !== localPeer) {
          try { incoming.close(); } catch { /* ignore */ }
          return;
        }
        // IMPORTANT: Do NOT clear hostWaitTimer or isReconnecting here!
        // The Host reconnect deadline MUST cover the entire WebRTC negotiation
        // until DataChannel actually reaches 'open' inside bindConnection().
        if (this.conn && this.conn !== incoming) {
          this.closeCurrentConnAndInvalidate();
        }
        this.bindConnection(incoming, true);
      });

      localPeer.on('disconnected', () => {
        if (this.destroyed || this.peer !== localPeer) return;
        const softReconnect = () => {
          if (this.destroyed || this.peer !== localPeer || localPeer.destroyed || !localPeer.disconnected) return;
          try {
            localPeer.reconnect();
          } catch {
            // ignore
          }
        };
        softReconnect();
        setTimeout(softReconnect, 1200);
      });

      localPeer.on('error', (err) => {
        if (this.destroyed || this.peer !== localPeer) return;
        const type = err?.type || 'unknown';
        if (type === 'unavailable-id' && !settled) {
          if (preserveCode) {
            // NEVER mutate roomCode during reconnect!
            this.destroyPeerOnly();
            this.emitError('PEERJS_UNAVAILABLE', `房號 ${this.roomCode} 尚未釋放，請稍後再按「重新連線」或退出房間。`);
            done(null);
            return;
          }
          // Fresh room creation collision -> retry once with new random code
          this.destroyPeerOnly();
          this.createRoom(generateRoomCode(5)).then(done);
          return;
        }
        // Once Host room is open, trailing ICE/signaling errors from a dead/replaced
        // Guest PeerID (peer-unavailable / webrtc) are non-fatal to Host's room!
        if (settled && (type === 'peer-unavailable' || type === 'webrtc')) {
          return;
        }
        if (settled && (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed')) {
          if (this.isConnected()) {
            // Active WebRTC DataChannel stays alive; softly attempt signaling reconnect
            try { if (localPeer.disconnected) localPeer.reconnect(); } catch { /* ignore */ }
            return;
          }
          if (this.isReconnecting && this.hostWaitTimer) {
            // Keep bounded wait timer in control of UI recovery
            return;
          }
          this.setStatus('disconnected', '信令連線暫時中斷，請按「重新連線」或「退出房間」。');
          return;
        }
        if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
          this.emitError('PEERJS_UNAVAILABLE', '無法連線至 PeerJS 信令伺服器，請檢查網路後重試。');
          done(null);
          return;
        }
        this.emitError(type, `連線發生錯誤 (${type})，請重試或返回選單。`);
        done(null);
      });
    });
  }

  /**
   * Single bounded dial attempt for Guest connecting to Host room.
   * Reuses an open healthy Peer if available; otherwise creates a fresh Peer.
   */
  async _guestDialOnce(code, isRejoin, timeoutMs, myAttempt, forceFreshPeer = false) {
    if (myAttempt !== this.attemptId || this.destroyed) return { ok: false, reason: 'aborted' };

    if (this.isSignalFailSimulated()) {
      return {
        ok: false,
        code: 'PEERJS_UNAVAILABLE',
        message: '模擬信令失敗：無法連回房主，請點擊「重新連線」或「退出房間」。',
      };
    }

    let PeerCtor;
    try {
      PeerCtor = await ensurePeerJsLoaded();
    } catch {
      return {
        ok: false,
        code: 'PEERJS_UNAVAILABLE',
        message: '無法載入 PeerJS CDN，請檢查網路狀態後重試（單人與本機雙人模式仍可正常遊玩）。',
      };
    }
    if (myAttempt !== this.attemptId || this.destroyed) return { ok: false, reason: 'aborted' };

    // Close any stale data connection before dialing
    this.closeCurrentConnAndInvalidate();

    const canReusePeer =
      !forceFreshPeer &&
      this.peer &&
      !this.peer.destroyed &&
      this.peer.open &&
      !this.peer.disconnected;

    if (!canReusePeer) {
      this.destroyPeerOnly();
    }

    const opts = getPeerOptionsFromUrl();
    const targetPeerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve) => {
      let settled = false;
      let timer = null;
      let cleanup = null;
      const done = (result) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (cleanup) {
            try { cleanup(); } catch { /* ignore */ }
            cleanup = null;
          }
          if (this.connectTimeoutTimer === timer) this.connectTimeoutTimer = null;
          if (this._activeResolve === done) this._activeResolve = null;
          resolve(result);
        }
      };
      this._activeResolve = done;

      timer = setTimeout(() => {
        if (settled) return;
        if (this.conn && !this.conn.open) {
          this.closeCurrentConnAndInvalidate();
        }
        done({
          ok: false,
          code: 'TIMEOUT',
          message: `連線房間 ${code} 逾時，請確認房主仍在線上後按「重新連線」或退出房間。`,
        });
      }, timeoutMs);
      this.connectTimeoutTimer = timer;

      const startDataConn = (peerInstance) => {
        if (myAttempt !== this.attemptId || this.destroyed || settled || this.peer !== peerInstance) return;
        let conn;
        try {
          conn = peerInstance.connect(targetPeerId, { reliable: true, serialization: 'json' });
        } catch {
          done({
            ok: false,
            code: 'PEERJS_UNAVAILABLE',
            message: '建立點對點通道失敗，請重試。',
          });
          return;
        }

        // Watch underlying ICE failure if exposed so we fail fast instead of hanging!
        if (conn.peerConnection) {
          const pc = conn.peerConnection;
          const onIceChange = () => {
            if (settled || myAttempt !== this.attemptId) return;
            if (pc.iceConnectionState === 'failed' || pc.connectionState === 'failed') {
              done({ ok: false, code: 'ICE_FAILED', message: 'WebRTC 通道協商失敗，正在重試...' });
            }
          };
          pc.addEventListener('iceconnectionstatechange', onIceChange);
          pc.addEventListener('connectionstatechange', onIceChange);
        }

        this.bindConnection(conn, false, () => {
          if (settled || myAttempt !== this.attemptId) return;
          this.send({
            type: isRejoin ? 'rejoin' : 'hello',
            eventId: this.nextEventId('join'),
            roomCode: code,
          });
          done({ ok: true });
        });
      };

      if (canReusePeer) {
        const reusedPeer = this.peer;
        const onReusedError = (err) => {
          if (settled || myAttempt !== this.attemptId || this.peer !== reusedPeer) return;
          const type = err?.type || 'unknown';
          if (type === 'peer-unavailable') {
            done({ ok: false, code: 'ROOM_NOT_FOUND', message: `找不到房間「${code}」，請確認 5 碼房號是否輸入正確。` });
          } else {
            done({ ok: false, code: type, message: `重連發生錯誤 (${type})，正在重試...` });
          }
        };
        reusedPeer.on('error', onReusedError);
        cleanup = () => reusedPeer.off('error', onReusedError);
        startDataConn(reusedPeer);
        return;
      }

      // Create fresh Guest Peer
      try {
        this.peer = new PeerCtor(undefined, opts);
      } catch {
        done({ ok: false, code: 'PEERJS_UNAVAILABLE', message: '無法初始化 PeerJS 連線，請稍後重試。' });
        return;
      }
      const localPeer = this.peer;

      localPeer.on('open', () => {
        if (myAttempt !== this.attemptId || this.destroyed || this.peer !== localPeer) return;
        startDataConn(localPeer);
      });

      localPeer.on('error', (err) => {
        if (settled || myAttempt !== this.attemptId || this.peer !== localPeer) return;
        const type = err?.type || 'unknown';
        if (type === 'peer-unavailable') {
          done({ ok: false, code: 'ROOM_NOT_FOUND', message: `找不到房間「${code}」，請確認 5 碼房號是否輸入正確。` });
          return;
        }
        if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
          done({ ok: false, code: 'PEERJS_UNAVAILABLE', message: '無法連線至 PeerJS 伺服器，請檢查網路後重試。' });
          return;
        }
        done({ ok: false, code: type, message: `加入房間失敗 (${type})，請重新確認房號或重試。` });
      });
    });
  }

  async joinRoom(rawCode, isRejoin = false) {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      this.emitError('INVALID_CODE', '房號格式錯誤：請輸入 5 碼英數字房號。');
      return false;
    }

    // Cancel any prior in-flight attempt; preserve existing Peer on rejoin for fast dial!
    this.abortPendingAttempt(false);
    const myAttempt = ++this.attemptId;
    this.destroyed = false;
    this.role = 'guest';
    this.roomCode = code;
    this.isReconnecting = isRejoin;
    this.setStatus('connecting', isRejoin ? `正在重新連回房間 ${code}...` : `正在加入房間 ${code}...`);

    const hasReusablePeer = Boolean(
      isRejoin &&
      this.peer &&
      !this.peer.destroyed &&
      this.peer.open &&
      !this.peer.disconnected
    );

    let res;
    if (hasReusablePeer) {
      // Stage 1: fast dial reusing already-open signaling Peer (4.0s bounded)
      res = await this._guestDialOnce(code, true, 4000, myAttempt, false);
      if (myAttempt !== this.attemptId || this.destroyed) return false;

      // Stage 2: bounded fallback with fresh Peer (4.8s -> total <= 8.8s)
      if (!res.ok && res.code !== 'ROOM_NOT_FOUND' && !this.isSignalFailSimulated()) {
        this.setStatus('connecting', `重連房間 ${code} 中（重新建立信令通道）...`);
        this.destroyPeerOnly();
        res = await this._guestDialOnce(code, true, 4800, myAttempt, true);
        if (myAttempt !== this.attemptId || this.destroyed) return false;
      }
    } else {
      // Fresh Peer dial (initial join or retry after prior timeout): single uninterrupted 8.5s bounded attempt
      res = await this._guestDialOnce(code, isRejoin, 8500, myAttempt, true);
      if (myAttempt !== this.attemptId || this.destroyed) return false;
    }

    this.isReconnecting = false;

    if (res.ok) {
      return true;
    }

    // Clean bounded failure -> always return to operable disconnected/error state!
    if (!isRejoin) {
      this.destroyPeerOnly();
      this.emitError(res.code || 'ROOM_NOT_FOUND', res.message || `無法加入房間 ${code}`);
    } else {
      this.destroyPeerOnly();
      this.setStatus('disconnected', res.message || `重連房間 ${code} 逾時，請再按「重新連線」或「退出房間」。`);
      if (this.callbacks.onPeerDisconnected) {
        this.callbacks.onPeerDisconnected({
          role: 'guest',
          reason: res.message || `重連房間 ${code} 逾時，請再按「重新連線」或「退出房間」。`,
        });
      }
    }
    return false;
  }

  bindConnection(conn, isHostSide, onOpenCb = null) {
    const connToken = ++this._connSeq;
    this._activeConnToken = connToken;
    conn.__fluffyAborted = false;
    this.conn = conn;

    const isStale = () =>
      Boolean(conn.__fluffyAborted) ||
      this.destroyed ||
      this.conn !== conn ||
      this._activeConnToken !== connToken;

    conn.on('open', () => {
      if (isStale()) {
        // Late open from a timed-out, cancelled, or superseded attempt MUST NOT revive!
        try { conn.close(); } catch { /* ignore */ }
        return;
      }
      this.isReconnecting = false;
      if (this.hostWaitTimer) {
        clearTimeout(this.hostWaitTimer);
        this.hostWaitTimer = null;
      }
      if (this.hostCheckInterval) {
        clearInterval(this.hostCheckInterval);
        this.hostCheckInterval = null;
      }
      if (isHostSide && this._activeResolve) {
        const resolveHostWait = this._activeResolve;
        this._activeResolve = null;
        try { resolveHostWait(true); } catch { /* ignore */ }
      }
      this.setStatus('connected', `已連線（房間 ${this.roomCode}）`);
      this.startHeartbeat();
      if (onOpenCb) onOpenCb();
      if (this.callbacks.onPeerConnected) {
        this.callbacks.onPeerConnected({ role: this.role, isHostSide });
      }
    });

    conn.on('data', (payload) => {
      if (isStale()) return;
      if (!payload || typeof payload !== 'object') return;

      if (payload.type === 'ping') {
        this.lastPongAt = Date.now();
        try {
          conn.send({ type: 'pong', ts: payload.ts });
        } catch {
          // ignore
        }
        return;
      }
      if (payload.type === 'pong') {
        this.lastPongAt = Date.now();
        return;
      }

      const nonDedupTypes = new Set(['state_sync', 'hello', 'rejoin', 'lobby_state', 'aim_preview']);
      if (payload.eventId && !nonDedupTypes.has(payload.type)) {
        if (!this.markEventProcessed(payload.eventId)) {
          return;
        }
      }

      if (this.callbacks.onMessage) {
        this.callbacks.onMessage(payload);
      }
    });

    conn.on('close', () => {
      if (isStale()) return;
      this.handleConnectionClosed(
        this.role === 'host'
          ? '對手已斷線，等待對手重新連回房間...'
          : '與房主的連線已中斷，可點「重新連線」回房。'
      );
    });

    conn.on('error', () => {
      if (isStale()) return;
      this.handleConnectionClosed('資料通道發生中斷，請重新連線或退出房間。');
    });
  }

  handleConnectionClosed(reason) {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.closeCurrentConnAndInvalidate();
    // If Host is actively waiting within its bounded reconnect window,
    // a failed negotiating incoming conn should NOT prematurely end the wait timer
    // unless already connected before; keep status clean if not reconnecting.
    if (this.role === 'host' && this.isReconnecting && this.hostWaitTimer) {
      return;
    }
    this.isReconnecting = false;
    this.setStatus('disconnected', reason);
    if (this.callbacks.onPeerDisconnected) {
      this.callbacks.onPeerDisconnected({ role: this.role, reason });
    }
  }

  /**
   * Close current DataConnection (used for disconnect/reconnect verification).
   */
  dropDataConnection() {
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
    }
  }

  /**
   * Bounded, idempotent reconnect safe for guest-only click, host+guest simultaneous
   * click, rapid double-click, and mid-reconnect cancel!
   */
  async retryConnection() {
    if (this.isConnected()) {
      this.isReconnecting = false;
      this.setStatus('connected', `已連線（房間 ${this.roomCode}）`);
      return true;
    }
    if (this.isReconnecting) {
      // Idempotent guard: ignore duplicate clicks while an attempt is already active
      return false;
    }

    if (this.role === 'guest' && isValidRoomCode(this.roomCode)) {
      return this.joinRoom(this.roomCode, true);
    }

    if (this.role === 'host' && isValidRoomCode(this.roomCode)) {
      if (this.isSignalFailSimulated()) {
        this.setStatus('disconnected', '模擬信令失敗：無法重新連接信令伺服器，請重試或退出房間。');
        return false;
      }

      this.isReconnecting = true;
      const myAttempt = ++this.attemptId;

      // Keep existing PeerID intact! Only soft-reconnect signaling if disconnected.
      if (this.peer && !this.peer.destroyed) {
        if (this.peer.disconnected) {
          this.setStatus('connecting', `正在恢復房主信令連線（房號 ${this.roomCode}）...`);
          try {
            this.peer.reconnect();
          } catch {
            // fallback below
          }
        } else {
          this.setStatus('waiting', `房間 ${this.roomCode} 保持開啟，等待對手重連（最多等待 9 秒）...`);
        }

        // Bounded wait covering FULL negotiation until DataChannel reaches 'open'!
        return new Promise((resolve) => {
          let settled = false;
          const finish = (ok) => {
            if (settled) return;
            settled = true;
            if (this.hostWaitTimer) {
              clearTimeout(this.hostWaitTimer);
              this.hostWaitTimer = null;
            }
            if (this.hostCheckInterval) {
              clearInterval(this.hostCheckInterval);
              this.hostCheckInterval = null;
            }
            this.isReconnecting = false;
            if (this._activeResolve === finish) this._activeResolve = null;
            resolve(ok);
          };
          this._activeResolve = finish;

          this.hostCheckInterval = setInterval(() => {
            if (myAttempt !== this.attemptId || this.destroyed) {
              finish(false);
              return;
            }
            if (this.isConnected()) {
              finish(true);
            }
          }, 120);

          this.hostWaitTimer = setTimeout(() => {
            if (myAttempt !== this.attemptId || this.destroyed) {
              finish(false);
              return;
            }
            if (this.isConnected()) {
              finish(true);
              return;
            }
            // Deadline exceeded before DataChannel opened!
            // Abort & invalidate any stalled half-open incoming DataConnection
            // so a late 'open' event can NEVER resurrect it!
            if (this.conn && !this.conn.open) {
              this.closeCurrentConnAndInvalidate();
            }
            this.isReconnecting = false;
            const timeoutMsg = `房間 ${this.roomCode} 仍保持開啟，但 9 秒內未完成通道建立；可再按「重新連線」或「退出房間」。`;
            this.setStatus('disconnected', timeoutMsg);
            if (this.callbacks.onPeerDisconnected) {
              this.callbacks.onPeerDisconnected({ role: 'host', reason: timeoutMsg });
            }
            finish(false);
          }, 9000);
        });
      }

      // Host peer was destroyed: re-register SAME room code (preserveCode: true)
      const code = await this.createRoom(this.roomCode, { preserveCode: true });
      this.isReconnecting = false;
      return Boolean(code);
    }

    return false;
  }

  send(msg) {
    if (!this.conn || !this.conn.open) return false;
    try {
      this.conn.send(msg);
      return true;
    } catch {
      return false;
    }
  }

  isConnected() {
    return Boolean(this.conn && this.conn.open);
  }

  getActiveConnToken() {
    return this._activeConnToken || 0;
  }

  destroyPeerOnly() {
    this.closeCurrentConnAndInvalidate();
    if (this.peer) {
      const oldPeer = this.peer;
      this.peer = null;
      try { oldPeer.destroy(); } catch { /* ignore */ }
    }
  }

  disconnect(notifyIdle = true) {
    this.destroyed = true;
    this.abortPendingAttempt(false);
    this.destroyPeerOnly();
    if (notifyIdle) {
      this.role = null;
      this.roomCode = '';
      this.setStatus('idle', '');
    }
  }
}
