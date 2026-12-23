// Hybrid Sync: Local WebRTC P2P (PeerJS) first, automatic fallback to Google Cloud WSS Relay.
// Cloud Relay: wss://xr-relay.136-66-81-196.sslip.io (dead-reckoning-vm)

import { Peer } from 'https://esm.sh/peerjs@1.5.4?bundle';

const PEER_PREFIX = 'riley-xr-ctrl-';
const CLOUD_WSS_URL = 'wss://xr-relay.136-66-81-196.sslip.io';
const FALLBACK_DELAY_MS = 4000;

export function getSavedRoomCode() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('room');
  if (fromUrl && /^\d{4}$/.test(fromUrl)) {
    localStorage.setItem('xr_room_code', fromUrl);
    return fromUrl;
  }
  return localStorage.getItem('xr_room_code') || '';
}

export function saveRoomCode(code) {
  if (/^\d{4}$/.test(code)) {
    localStorage.setItem('xr_room_code', code);
  }
}

export function getSyncMode() {
  const params = new URLSearchParams(window.location.search);
  const m = params.get('sync');
  if (m === 'cloud' || m === 'auto') {
    localStorage.setItem('xr_sync_mode', m);
    return m;
  }
  return localStorage.getItem('xr_sync_mode') || 'auto';
}

export function saveSyncMode(mode) {
  localStorage.setItem('xr_sync_mode', mode === 'cloud' ? 'cloud' : 'auto');
}

export function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

// iPad CCLS Host: tries Local P2P first, falls back to Cloud VM Relay
export class ControllerHost {
  constructor(roomCode, { mode = 'auto', onStatus, onTelemetry } = {}) {
    this.roomCode = roomCode;
    this.mode = mode;
    this.onStatus = onStatus;
    this.onTelemetry = onTelemetry;
    this.peer = null;
    this.conns = new Set();
    this.ws = null;
    this._fallbackTimer = null;
    this._transport = null; // 'local' | 'cloud'
  }

  start() {
    this.stop();
    if (this.mode === 'cloud') {
      this._startCloud();
      return;
    }

    this.onStatus?.('waiting', `Room ${this.roomCode} (Local P2P ready)...`);
    this.peer = new Peer(PEER_PREFIX + this.roomCode, { debug: 0 });

    this.peer.on('open', () => {
      this.onStatus?.('waiting', `Room ${this.roomCode} — waiting (Local P2P)...`);
      // If no local peer connects within 4s, keep Cloud Relay ready as fallback
      this._fallbackTimer = setTimeout(() => {
        if (this.conns.size === 0) {
          this._startCloud();
        }
      }, FALLBACK_DELAY_MS);
    });

    this.peer.on('connection', (conn) => {
      conn.on('open', () => {
        clearTimeout(this._fallbackTimer);
        this._transport = 'local';
        this.conns.add(conn);
        this.onStatus?.('connected', `Headset connected via Local P2P (${this.conns.size})`);
      });
      conn.on('data', (msg) => {
        if (msg && msg.type === 'telemetry') this.onTelemetry?.(msg);
      });
      conn.on('close', () => {
        this.conns.delete(conn);
        if (this.conns.size === 0 && !this.ws) {
          this.onStatus?.('waiting', 'Headset disconnected — waiting...');
        }
      });
    });

    this.peer.on('error', () => {
      this._startCloud();
    });
  }

  _startCloud() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.onStatus?.('waiting', `Room ${this.roomCode} — Cloud Relay standby...`);
    const ws = new WebSocket(`${CLOUD_WSS_URL}/?room=${this.roomCode}&role=host`);
    this.ws = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === '__presence') {
          if (msg.headsets > 0) {
            this._transport = 'cloud';
            this.onStatus?.('connected', `Headset connected via Cloud Relay (${msg.headsets})`);
          } else if (this.conns.size === 0) {
            this.onStatus?.('waiting', `Room ${this.roomCode} — waiting (Cloud Relay)...`);
          }
          return;
        }
        if (msg.type === 'telemetry') {
          this.onTelemetry?.(msg);
        }
      } catch (_) {}
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
    };
  }

  send(payload) {
    let sentLocal = false;
    for (const conn of this.conns) {
      if (conn.open) {
        conn.send(payload);
        sentLocal = true;
      }
    }
    if (!sentLocal && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  stop() {
    clearTimeout(this._fallbackTimer);
    for (const c of this.conns) {
      try { c.close(); } catch (_) {}
    }
    this.conns.clear();
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
  }
}

// Quest Headset Client: tries Local P2P first, falls back to Cloud VM Relay
export class HeadsetClient {
  constructor(roomCode, { mode = 'auto', onStatus, onCommand } = {}) {
    this.roomCode = roomCode;
    this.mode = mode;
    this.onStatus = onStatus;
    this.onCommand = onCommand;
    this.peer = null;
    this.conn = null;
    this.ws = null;
    this._fallbackTimer = null;
    this._reconnectTimer = null;
  }

  start() {
    if (!/^\d{4}$/.test(this.roomCode)) return;
    this.stop();

    if (this.mode === 'cloud') {
      this._startCloud();
      return;
    }

    this.onStatus?.('connecting', `Pairing ${this.roomCode} (Local P2P)...`);
    this.peer = new Peer({ debug: 0 });

    this.peer.on('open', () => {
      this._connectLocal();
      this._fallbackTimer = setTimeout(() => {
        if (!this.conn || !this.conn.open) {
          this._startCloud();
        }
      }, FALLBACK_DELAY_MS);
    });

    this.peer.on('error', () => {
      this._startCloud();
    });
  }

  _connectLocal() {
    if (!this.peer || this.peer.destroyed) return;
    const conn = this.peer.connect(PEER_PREFIX + this.roomCode, { reliable: true });
    this.conn = conn;

    conn.on('open', () => {
      clearTimeout(this._fallbackTimer);
      clearTimeout(this._reconnectTimer);
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
      this.onStatus?.('connected', `Paired Local (${this.roomCode})`);
    });

    conn.on('data', (msg) => {
      if (msg) this.onCommand?.(msg);
    });

    conn.on('close', () => {
      this._startCloud();
    });
  }

  _startCloud() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.onStatus?.('connecting', `Connecting Cloud Relay (${this.roomCode})...`);
    const ws = new WebSocket(`${CLOUD_WSS_URL}/?room=${this.roomCode}&role=headset`);
    this.ws = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === '__presence') {
          if (msg.hosts > 0) {
            this.onStatus?.('connected', `Paired Cloud (${this.roomCode})`);
          } else {
            this.onStatus?.('waiting', `Cloud Relay (${this.roomCode}) — waiting for iPad`);
          }
          return;
        }
        this.onCommand?.(msg);
      } catch (_) {}
    };

    ws.onclose = () => {
      if (this.ws === ws) {
        this.ws = null;
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = setTimeout(() => this._startCloud(), 3000);
      }
    };
  }

  sendTelemetry(data) {
    const payload = { type: 'telemetry', ...data };
    if (this.conn && this.conn.open) {
      this.conn.send(payload);
    } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  stop() {
    clearTimeout(this._fallbackTimer);
    clearTimeout(this._reconnectTimer);
    if (this.conn) {
      try { this.conn.close(); } catch (_) {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
      this.ws = null;
    }
  }
}
