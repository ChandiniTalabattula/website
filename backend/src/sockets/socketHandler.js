'use strict';

const { Server } = require('socket.io');
const { env } = require('../config/env');
const { ROLES, ACCOUNT_STATUS } = require('../config/constants');
const { verifyAuthToken, getSafeUserById } = require('../services/authService');

function parseCookieHeader(cookieHeader = '') {
  const result = {};
  if (!cookieHeader) return result;
  cookieHeader.split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch (_err) {
        result[key] = val;
      }
    }
  });
  return result;
}

function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigins.length > 0 ? env.corsOrigins : true,
      credentials: true
    }
  });

  // Track unique authenticated connected users by userId -> Set<socketId>
  const connectedParticipants = new Map();
  const connectedAdmins = new Map();

  function getConnectedStats() {
    return {
      connectedParticipants: connectedParticipants.size,
      connectedAdmins: connectedAdmins.size,
      totalSockets: io.engine ? io.engine.clientsCount : 0
    };
  }

  function broadcastConnectedStats() {
    io.to('admins').emit('monitoring:connectedCount', getConnectedStats());
  }

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookieHeader(socket.handshake.headers?.cookie || '');
      const token =
        cookies[env.cookieName] ||
        (socket.handshake.auth && socket.handshake.auth.token) ||
        null;

      if (!token) {
        socket.user = null;
        return next();
      }

      const decoded = verifyAuthToken(token);
      const user = await getSafeUserById(decoded.sub);
      if (!user || user.accountStatus !== ACCOUNT_STATUS.ACTIVE) {
        socket.user = null;
        return next();
      }

      socket.user = user;
      return next();
    } catch (_err) {
      socket.user = null;
      return next();
    }
  });

  io.on('connection', (socket) => {
    socket.join('public');

    const user = socket.user;
    if (user) {
      socket.join(`user:${user.id}`);

      if (user.role === ROLES.ADMIN) {
        socket.join('admins');
        if (!connectedAdmins.has(user.id)) connectedAdmins.set(user.id, new Set());
        connectedAdmins.get(user.id).add(socket.id);
      } else if (user.role === ROLES.PARTICIPANT) {
        socket.join('participants');
        if (!connectedParticipants.has(user.id)) connectedParticipants.set(user.id, new Set());
        connectedParticipants.get(user.id).add(socket.id);
      }

      broadcastConnectedStats();
      socket.emit('monitoring:connectedCount', getConnectedStats());
    }

    socket.on('disconnect', () => {
      if (!user) return;
      const targetMap = user.role === ROLES.ADMIN ? connectedAdmins : connectedParticipants;
      const set = targetMap.get(user.id);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          targetMap.delete(user.id);
        }
      }
      broadcastConnectedStats();
    });
  });

  io.getConnectedStats = getConnectedStats;
  return io;
}

module.exports = {
  initSocketServer
};
