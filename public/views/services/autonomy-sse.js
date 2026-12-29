// ── 「自驱中心 v3.0」SSE 实时遥测连接器 (public/views/autonomy-sse.js) ──────
(function initAutonomyV3Sse() {
  'use strict';

  const ns = (window.__AYL_AUTONOMY__ = window.__AYL_AUTONOMY__ || {});

  let es = null;
  let reconnectTimer = null;
  let retryDelayMs = 1500;
  let closedManually = false;
  let rafPending = false;
  let latestSnapshot = null;

  function clearReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function disconnect() {
    closedManually = true;
    clearReconnect();
    if (es) {
      try { es.close(); } catch {}
      es = null;
    }
  }

  function connect({ onSnapshot, onEvent, onStatus } = {}) {
    disconnect();
    closedManually = false;
    retryDelayMs = 1500;

    if (window.__CAT_MCP_APP__ || typeof window.EventSource !== 'function') {
      onStatus?.('unsupported');
      return;
    }

    function readAuthToken() {
      if (typeof window.getConsoleToken === 'function') {
        const t = window.getConsoleToken();
        if (t) return String(t);
      }
      const sc = window.__CAT_SIDECAR__;
      if (sc && sc.consoleToken && sc.consoleToken !== 'mcp-app-managed') return String(sc.consoleToken);
      try {
        return localStorage.getItem('consoleToken') || localStorage.getItem('qq_bridge_console_token') || '';
      } catch {
        return '';
      }
    }

    function open() {
      if (closedManually) return;
      onStatus?.('connecting');
      const token = readAuthToken();
      const url = token
        ? `/api/v3/autonomy/stream?token=${encodeURIComponent(token)}`
        : '/api/v3/autonomy/stream';

      try {
        es = new window.EventSource(url);
      } catch {
        onStatus?.('error');
        scheduleRetry();
        return;
      }

      const dispatchSnap = (data) => {
        latestSnapshot = data;
        if (rafPending) return;
        rafPending = true;
        window.requestAnimationFrame(() => {
          rafPending = false;
          if (latestSnapshot) onSnapshot?.(latestSnapshot);
        });
      };

      es.addEventListener('open', () => {
        retryDelayMs = 1500;
        onStatus?.('connected');
      });

      es.addEventListener('init', (ev) => {
        try {
          const data = JSON.parse(ev.data);
          onStatus?.('connected');
          dispatchSnap(data);
        } catch {}
      });

      es.addEventListener('heartbeat', (ev) => {
        try {
          dispatchSnap(JSON.parse(ev.data));
        } catch {}
      });

      es.addEventListener('outbox_delta', (ev) => {
        try { onEvent?.('outbox_delta', JSON.parse(ev.data)); } catch {}
      });

      es.addEventListener('notebook_delta', (ev) => {
        try { onEvent?.('notebook_delta', JSON.parse(ev.data)); } catch {}
      });

      es.addEventListener('audit_event', (ev) => {
        try { onEvent?.('audit_event', JSON.parse(ev.data)); } catch {}
      });

      es.addEventListener('error', () => {
        if (es) { try { es.close(); } catch {} es = null; }
        onStatus?.('reconnecting');
        scheduleRetry();
      });
    }

    function scheduleRetry() {
      if (closedManually) return;
      clearReconnect();
      reconnectTimer = setTimeout(() => {
        retryDelayMs = Math.min(15_000, Math.round(retryDelayMs * 1.6));
        open();
      }, retryDelayMs);
    }

    open();
  }

  ns.sse = {
    connect,
    disconnect,
  };
})();
if (typeof window !== 'undefined' && window.AYL && typeof window.AYL.define === 'function') {
  window.AYL.define('services/autonomy-sse', () => ({ registered: true }));
}
