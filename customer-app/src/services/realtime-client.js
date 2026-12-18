/**
 * Customer Realtime WebSocket Client
 * Connects to PondFish /api/v1/realtime (`customer:<customerId>`) when hosted on a WebSocket-capable
 * server, and gracefully stops reconnecting on serverless hosts (e.g., Vercel) where WS is disabled.
 */

const { useEffect, useRef } = require('react');
const { AppState } = require('react-native');
const { getAuthTokens } = require('./auth-storage');

function buildRealtimeWsUrl(httpBaseUrl) {
  if (!httpBaseUrl || typeof httpBaseUrl !== 'string') return null;
  const trimmed = httpBaseUrl.trim().replace(/\/+$/, '');
  if (trimmed.startsWith('https://')) {
    return `wss://${trimmed.slice('https://'.length)}/api/v1/realtime`;
  }
  if (trimmed.startsWith('http://')) {
    return `ws://${trimmed.slice('http://'.length)}/api/v1/realtime`;
  }
  return null;
}

function useCustomerRealtime({ enabled, baseUrl, customerId, isLoggingOut, onEvent }) {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!enabled || !baseUrl || typeof WebSocket !== 'function') {
      return undefined;
    }

    const wsUrl = buildRealtimeWsUrl(baseUrl);
    if (!wsUrl) return undefined;

    let closedByCaller = false;
    let ws = null;
    let reconnectTimer = null;
    let pingTimer = null;
    let consecutiveFailures = 0;
    let serverlessUnsupported = false;

    const cleanupSocket = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (ws) {
        try {
          ws.onopen = null;
          ws.onmessage = null;
          ws.onerror = null;
          ws.onclose = null;
          ws.close();
        } catch (_) {}
        ws = null;
      }
    };

    const scheduleReconnect = () => {
      if (closedByCaller || serverlessUnsupported || reconnectTimer) return;
      if (consecutiveFailures >= 2) {
        // Serverless hosts (e.g., Vercel) do not support persistent WebSockets; degrade quietly to polling/FCM.
        serverlessUnsupported = true;
        return;
      }
      const delayMs = 3000 * Math.pow(2, consecutiveFailures);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!closedByCaller && AppState.currentState === 'active') {
          connect();
        }
      }, delayMs);
    };

    async function connect() {
      if (closedByCaller || serverlessUnsupported || isLoggingOut?.current) return;
      if (AppState.currentState && AppState.currentState !== 'active') return;

      let token = null;
      try {
        const stored = await getAuthTokens();
        token = stored?.token || null;
      } catch (_) {}
      if (!token || closedByCaller || isLoggingOut?.current) return;

      cleanupSocket();
      let opened = false;

      try {
        ws = new WebSocket(wsUrl);
      } catch (_) {
        consecutiveFailures += 1;
        scheduleReconnect();
        return;
      }

      ws.onopen = () => {
        if (closedByCaller) {
          cleanupSocket();
          return;
        }
        opened = true;
        consecutiveFailures = 0;
        try {
          ws.send(JSON.stringify({ type: 'auth', token }));
          if (customerId) {
            ws.send(JSON.stringify({ type: 'subscribe', channel: `customer:${customerId}` }));
          }
        } catch (_) {}

        pingTimer = setInterval(() => {
          if (ws && ws.readyState === 1) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch (_) {}
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt?.data || '{}');
          if (msg?.type === 'pong') return;
          if (msg?.event && typeof onEventRef.current === 'function') {
            onEventRef.current(msg);
          }
        } catch (_) {}
      };

      ws.onerror = () => {
        if (!opened) {
          consecutiveFailures += 1;
        }
      };

      ws.onclose = () => {
        if (!opened) {
          consecutiveFailures += 1;
        }
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        scheduleReconnect();
      };
    }

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        if (!ws && !serverlessUnsupported && !closedByCaller) {
          connect();
        }
      } else if (nextState && nextState.match(/inactive|background/)) {
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        cleanupSocket();
      }
    });

    connect();

    return () => {
      closedByCaller = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (appStateSub && typeof appStateSub.remove === 'function') {
        appStateSub.remove();
      }
      cleanupSocket();
    };
  }, [enabled, baseUrl, customerId, isLoggingOut]);
}

module.exports = {
  buildRealtimeWsUrl,
  useCustomerRealtime,
};
