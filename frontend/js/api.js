/* ==========================================================================
   API & SOCKET.IO CLIENT HELPER
   Dynamically resolves the backend URL from the current browser host so both
   Laptop (http://localhost:3000) and Mobile (http://LAPTOP-IP:3000) work
   seamlessly over Wi-Fi without hardcoded localhost URLs.
   ========================================================================== */

(function (global) {
  'use strict';

  function resolveApiOrigin() {
    const loc = global.location;
    // If served directly by Express (standard port or same origin), use same origin.
    // If opened via a separate dev server (e.g., Live Server on port 5500), target port 3000 on same hostname.
    if (loc.port === '5500' || loc.port === '5501') {
      return `${loc.protocol}//${loc.hostname}:3000`;
    }
    return loc.origin;
  }

  const API_ORIGIN =
  (global.location.hostname === 'localhost' ||
   global.location.hostname === '127.0.0.1')
    ? `${global.location.protocol}//${global.location.hostname}:3000`
    : 'https://virtual-game-backend-fdm3.onrender.com';

  async function apiRequest(path, options = {}) {
    const config = {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {})
    };

    const res = await global.fetch(`${API_ORIGIN}${path}`, config);
    let payload = null;
    try {
      payload = await res.json();
    } catch (_err) {
      payload = null;
    }

    if (!res.ok) {
      const errMsg = payload?.error?.message || `Request failed (${res.status})`;
      const err = new Error(errMsg);
      err.status = res.status;
      err.code = payload?.error?.code || 'HTTP_ERROR';
      err.details = payload?.error?.details || null;
      throw err;
    }

    return payload?.data ?? payload;
  }

  function connectSocket(handlers = {}) {
    if (typeof global.io !== 'function') {
      return null;
    }

    const socket = global.io(API_ORIGIN, {
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000
    });

    if (handlers.onConnect) socket.on('connect', handlers.onConnect);
    if (handlers.onDisconnect) socket.on('disconnect', handlers.onDisconnect);
    if (handlers.onReconnect) socket.io.on('reconnect', handlers.onReconnect);

    return socket;
  }

  global.AppAPI = {
    API_ORIGIN,
    apiRequest,
    connectSocket
  };
})(window);
