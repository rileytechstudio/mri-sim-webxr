// Lightweight WebRTC (PeerJS) room sync for iPad CCLS Controller <-> Meta Quest Headset.
// Zero backend required — works on static GitHub Pages.

import { Peer } from 'https://esm.sh/peerjs@1.5.4?bundle';

const PEER_PREFIX = 'riley-xr-ctrl-';

export function getSavedRoomCode() {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get('room');
  if (fromUrl && /^\d{4}$/.test(fromUrl)) {
    localStorage.setItem('xr_room_code', fromUrl);
    return fromUrl;
  }
  return localStorage.getItem('xr_room_code') || '';
}

export class HeadsetClient {
  constructor(roomCode, { onStatus, onCommand } = {}) {
    this.roomCode = roomCode;
    this.onStatus = onStatus;
    this.onCommand = onCommand;
    this.peer = null;
    this.conn = null;
    this._reconnectTimer = null;
  }

  start() {
    if (!/^\d{4}$/.test(this.roomCode)) return;
    this.stop();
    this.onStatus?.('connecting', `Pairing with room ${this.roomCode}...`);
    this.peer = new Peer({ debug: 0 });

    this.peer.on('open', () => {
      this._connect();
    });

    this.peer.on('error', () => {
      this.onStatus?.('waiting', `Searching for iPad (${this.roomCode})...`);
      this._scheduleReconnect();
    });
  }

  _connect() {
    if (!this.peer || this.peer.destroyed) return;
    const conn = this.peer.connect(PEER_PREFIX + this.roomCode, { reliable: true });
    this.conn = conn;

    conn.on('open', () => {
      clearTimeout(this._reconnectTimer);
      this.onStatus?.('connected', `Paired with iPad (${this.roomCode})`);
    });

    conn.on('data', (msg) => {
      if (msg) this.onCommand?.(msg);
    });

    conn.on('close', () => {
      this.onStatus?.('waiting', 'iPad disconnected — retrying...');
      this._scheduleReconnect();
    });
  }

  _scheduleReconnect() {
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = setTimeout(() => {
      if (this.peer && !this.peer.destroyed) this._connect();
    }, 3000);
  }

  sendTelemetry(data) {
    if (this.conn && this.conn.open) {
      this.conn.send({ type: 'telemetry', ...data });
    }
  }

  stop() {
    clearTimeout(this._reconnectTimer);
    if (this.conn) {
      try { this.conn.close(); } catch (_) {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
  }
}
