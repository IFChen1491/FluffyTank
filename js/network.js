/**
 * network.js — PeerJS CDN WebRTC P2P multiplayer manager (zero project backend).
 * Host-authoritative protocol with 5-char room codes, invite URLs, heartbeat,
 * idempotent event deduplication, snapshot sync, and graceful disconnect/rejoin.
 */

const PEERJS_CDNS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',
];

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'fluffytank-v1-';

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
  try {
    const params = new URLSearchParams(window.location.search);
    const opts = { debug: 1 };
    const host = params.get('peerHost');
    const port = params.get('peerPort');
    const path = params.get('peerPath');
    const secure = params.get('peerSecure');
    if (host) opts.host = host;
    if (port) opts.port = Number(port);
    if (path) opts.path = path;
    if (secure === '0' || secure === 'false') opts.secure = false;
    else if (secure === '1' || secure === 'true') opts.secure = true;
    return opts;
  } catch {
    return { debug: 1 };
  }
}

function isPeerOfflineSimulated() {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('simulatePeerOffline') === '1';
  } catch {
    return false;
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
  if (isPeerOfflineSimulated()) {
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
    this.destroyed = false;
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

  async createRoom(preferredCode = '') {
    this.disconnect(false);
    this.destroyed = false;
    this.role = 'host';
    this.roomCode = isValidRoomCode(preferredCode) ? preferredCode : generateRoomCode(5);
    this.setStatus('connecting', '正在連線 PeerJS 建立房間...');

    let PeerCtor;
    try {
      PeerCtor = await ensurePeerJsLoaded();
    } catch {
      this.emitError(
        'PEERJS_UNAVAILABLE',
        '無法載入 PeerJS CDN，請檢查網路狀態後重試（單人與本機雙人模式仍可正常遊玩）。'
      );
      return null;
    }

    const peerId = `${PEER_PREFIX}${this.roomCode}`;
    const opts = getPeerOptionsFromUrl();

    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          clearTimeout(this.connectTimeoutTimer);
          resolve(val);
        }
      };

      try {
        this.peer = new PeerCtor(peerId, opts);
      } catch {
        this.emitError('PEERJS_UNAVAILABLE', '無法初始化 PeerJS 連線，請稍後重試。');
        done(null);
        return;
      }

      this.connectTimeoutTimer = setTimeout(() => {
        if (this.status === 'connecting') {
          this.disconnect(false);
          this.emitError(
            'PEERJS_UNAVAILABLE',
            'PeerJS 伺服器連線逾時，請檢查網路或稍後重試。'
          );
          done(null);
        }
      }, 10000);

      this.peer.on('open', () => {
        if (this.destroyed) return;
        this.setStatus('waiting', `房間 ${this.roomCode} 已建立，等待對手加入...`);
        done(this.roomCode);
      });

      this.peer.on('connection', (incoming) => {
        if (this.destroyed) return;
        // Replace stale connection when guest rejoins!
        if (this.conn && this.conn !== incoming) {
          try {
            this.conn.close();
          } catch {
            // ignore
          }
        }
        this.bindConnection(incoming, true);
      });

      this.peer.on('disconnected', () => {
        if (this.destroyed) return;
        // Signaling disconnected; attempt soft reconnect if peer alive
        if (this.peer && !this.peer.destroyed) {
          try {
            this.peer.reconnect();
          } catch {
            // ignore
          }
        }
      });

      this.peer.on('error', (err) => {
        if (this.destroyed) return;
        const type = err?.type || 'unknown';
        if (type === 'unavailable-id' && !settled) {
          // Collision on room code — retry once with fresh random code
          this.disconnect(false);
          this.createRoom(generateRoomCode(5)).then(done);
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

  async joinRoom(rawCode, isRejoin = false) {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      this.emitError('INVALID_CODE', '房號格式錯誤：請輸入 5 碼英數字房號。');
      return false;
    }

    this.disconnect(false);
    this.destroyed = false;
    this.role = 'guest';
    this.roomCode = code;
    this.setStatus('connecting', isRejoin ? `正在重新連回房間 ${code}...` : `正在加入房間 ${code}...`);

    let PeerCtor;
    try {
      PeerCtor = await ensurePeerJsLoaded();
    } catch {
      this.emitError(
        'PEERJS_UNAVAILABLE',
        '無法載入 PeerJS CDN，請檢查網路狀態後重試（單人與本機雙人模式仍可正常遊玩）。'
      );
      return false;
    }

    const opts = getPeerOptionsFromUrl();
    const targetPeerId = `${PEER_PREFIX}${code}`;

    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => {
        if (!settled) {
          settled = true;
          clearTimeout(this.connectTimeoutTimer);
          resolve(ok);
        }
      };

      try {
        this.peer = new PeerCtor(undefined, opts);
      } catch {
        this.emitError('PEERJS_UNAVAILABLE', '無法初始化 PeerJS 連線，請稍後重試。');
        done(false);
        return;
      }

      this.connectTimeoutTimer = setTimeout(() => {
        if (!settled) {
          this.disconnect(false);
          this.emitError(
            'ROOM_NOT_FOUND',
            `連線房間 ${code} 逾時：請確認房號是否正確或房主仍在線上。`
          );
          done(false);
        }
      }, 10000);

      this.peer.on('open', () => {
        if (this.destroyed) return;
        const conn = this.peer.connect(targetPeerId, { reliable: true });
        this.bindConnection(conn, false, () => {
          this.send({
            type: isRejoin ? 'rejoin' : 'hello',
            eventId: this.nextEventId('join'),
            roomCode: code,
          });
          done(true);
        });
      });

      this.peer.on('error', (err) => {
        if (this.destroyed) return;
        const type = err?.type || 'unknown';
        if (type === 'peer-unavailable') {
          this.disconnect(false);
          this.emitError('ROOM_NOT_FOUND', `找不到房間「${code}」，請確認 5 碼房號是否輸入正確。`);
          done(false);
          return;
        }
        if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
          this.disconnect(false);
          this.emitError('PEERJS_UNAVAILABLE', '無法連線至 PeerJS 伺服器，請檢查網路後重試。');
          done(false);
          return;
        }
        this.emitError(type, `加入房間失敗 (${type})，請重新確認房號或重試。`);
        done(false);
      });
    });
  }

  bindConnection(conn, isHostSide, onOpenCb = null) {
    this.conn = conn;

    conn.on('open', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.setStatus('connected', `已連線（房間 ${this.roomCode}）`);
      this.startHeartbeat();
      if (onOpenCb) onOpenCb();
      if (this.callbacks.onPeerConnected) {
        this.callbacks.onPeerConnected({ role: this.role, isHostSide });
      }
    });

    conn.on('data', (payload) => {
      if (this.destroyed || this.conn !== conn) return;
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

      // Deduplicate idempotent game events (never deduplicate state_sync / hello / rejoin / lobby_state)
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
      if (this.destroyed || this.conn !== conn) return;
      this.handleConnectionClosed(
        this.role === 'host'
          ? '對手已斷線，等待對手重新連回房間...'
          : '與房主的連線已中斷，可點「重新連線」回房。'
      );
    });

    conn.on('error', () => {
      if (this.destroyed || this.conn !== conn) return;
      this.handleConnectionClosed('資料通道發生中斷，請重新連線或退出房間。');
    });
  }

  handleConnectionClosed(reason) {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    this.setStatus('disconnected', reason);
    if (this.callbacks.onPeerDisconnected) {
      this.callbacks.onPeerDisconnected({ role: this.role, reason });
    }
  }

  /**
   * Simulate or force drop of current DataConnection (useful for reconnect testing / retry).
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

  async retryConnection() {
    if (this.role === 'guest' && isValidRoomCode(this.roomCode)) {
      return this.joinRoom(this.roomCode, true);
    }
    if (this.role === 'host' && isValidRoomCode(this.roomCode)) {
      if (this.peer && !this.peer.destroyed && !this.peer.disconnected) {
        this.setStatus('waiting', `房間 ${this.roomCode} 保持開啟，等待對手重連...`);
        return this.roomCode;
      }
      return this.createRoom(this.roomCode);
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

  disconnect(notifyIdle = true) {
    this.destroyed = true;
    this.clearTimers();
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
    if (notifyIdle) {
      this.role = null;
      this.roomCode = '';
      this.setStatus('idle', '');
    }
  }
}
