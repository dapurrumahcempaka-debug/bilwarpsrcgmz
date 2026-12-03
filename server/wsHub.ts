import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  type AdminTokenPayload,
  authenticateBridgeCredentials,
  hasAnyPermission,
  resolveLiveAdminSession,
} from './auth.ts';
import {
  ackCommand,
  getMasterDelta,
  getPendingCommands,
  getStoreBridgeSummary,
  listStoreUnitsWithState,
  markCommandDispatched,
  processBridgeEvents,
  reconcileSnapshot,
  upsertBridgePresence,
} from './syncService.ts';
import type { BridgeSnapshotUnit, BridgeSyncEvent, CommandRow } from './types.ts';

interface BridgeSocket extends WebSocket {
  isAlive?: boolean;
  storeId?: number;
  storeUuid?: string;
  bridgeUuid?: string;
}

interface AdminSocket extends WebSocket {
  isAlive?: boolean;
  storeId?: number;
  admin?: AdminTokenPayload;
  watchUnitUuid?: string | null;
  watchWidth?: number;
}

const bridgeWss = new WebSocketServer({ noServer: true, maxPayload: 5 * 1024 * 1024 });
const adminWss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

const bridgesByStore = new Map<number, Set<BridgeSocket>>();
const adminsByStore = new Map<number, Set<AdminSocket>>();

function addToStoreMap<T extends WebSocket>(map: Map<number, Set<T>>, storeId: number, ws: T) {
  let set = map.get(storeId);
  if (!set) {
    set = new Set<T>();
    map.set(storeId, set);
  }
  set.add(ws);
}

function removeFromStoreMap<T extends WebSocket>(map: Map<number, Set<T>>, storeId: number | undefined, ws: T) {
  if (!storeId) return;
  const set = map.get(storeId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) map.delete(storeId);
}

export function broadcastAdminTick(storeId: number) {
  const admins = adminsByStore.get(storeId);
  if (!admins || admins.size === 0) return;

  const units = listStoreUnitsWithState(storeId);
  const bridge = getStoreBridgeSummary(storeId);
  const withUnits = JSON.stringify({
    type: 'store:tick',
    serverTime: Date.now(),
    units,
    bridge,
  });
  const bridgeOnly = JSON.stringify({
    type: 'store:tick',
    serverTime: Date.now(),
    units: [],
    bridge,
  });

  for (const ws of admins) {
    if (ws.readyState === WebSocket.OPEN) {
      const canSeeUnits = hasAnyPermission(ws.admin, ['rental', 'active', 'media']);
      ws.send(canSeeUnits ? withUnits : bridgeOnly);
    }
  }
}

export function dispatchCommandToBridge(storeId: number, cmd: CommandRow): boolean {
  const bridges = bridgesByStore.get(storeId);
  if (!bridges || bridges.size === 0) return false;

  const msg = JSON.stringify({
    type: 'command:dispatch',
    command_id: cmd.command_id,
    unitUuid: cmd.unit_uuid,
    action: cmd.action,
    payload: (() => {
      try {
        return JSON.parse(cmd.payload);
      } catch {
        return {};
      }
    })(),
    createdAt: cmd.created_at,
    expiresAt: cmd.expires_at,
  });

  let sent = false;
  for (const ws of bridges) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
      sent = true;
    }
  }
  if (sent) {
    markCommandDispatched(cmd.command_id);
  }
  return sent;
}

export function pushMasterDeltaToBridge(storeId: number, sinceTs = 0) {
  const bridges = bridgesByStore.get(storeId);
  if (!bridges || bridges.size === 0) return;

  const delta = getMasterDelta(storeId, sinceTs);
  const msg = JSON.stringify({
    type: 'master:delta',
    ...delta,
  });
  for (const ws of bridges) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  }
}

function sendPendingCommandsToBridge(storeId: number) {
  const pending = getPendingCommands(storeId);
  for (const cmd of pending) {
    dispatchCommandToBridge(storeId, cmd);
  }
}

bridgeWss.on('connection', (ws: BridgeSocket, req: IncomingMessage) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Allow header-based authentication immediately on upgrade
  const hdrStore = typeof req.headers['x-store-id'] === 'string' ? req.headers['x-store-id'] : '';
  const hdrAuth = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const hdrToken = hdrAuth.replace(/^Bearer\s+/i, '').trim();

  if (hdrStore && hdrToken) {
    const store = authenticateBridgeCredentials(hdrStore, hdrToken);
    if (store) {
      ws.storeId = store.id;
      ws.storeUuid = store.uuid;
      addToStoreMap(bridgesByStore, store.id, ws);
    } else {
      ws.close(4001, 'Unauthorized bridge credentials');
      return;
    }
  }

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'bridge:hello') {
      if (!ws.storeId) {
        const storeIdInput = String(msg.storeId || '');
        const tokenInput = String(msg.bridgeToken || '');
        const store = authenticateBridgeCredentials(storeIdInput, tokenInput);
        if (!store) {
          ws.close(4001, 'Unauthorized bridge credentials');
          return;
        }
        ws.storeId = store.id;
        ws.storeUuid = store.uuid;
        addToStoreMap(bridgesByStore, store.id, ws);
      }

      const bridgeUuid = String(msg.bridgeUuid || `bridge-${ws.storeId}`);
      ws.bridgeUuid = bridgeUuid;

      upsertBridgePresence(ws.storeId, bridgeUuid, {
        name: String(msg.name || 'Local Bridge'),
        localIps: Array.isArray(msg.localIps) ? msg.localIps.map(String) : [],
        localPort: Number(msg.localPort || 3000),
        appVersion: String(msg.version || '4.0.0'),
        status: 'online',
      });

      ws.send(
        JSON.stringify({
          type: 'bridge:hello_ack',
          serverTime: Date.now(),
          storeId: ws.storeId,
          storeUuid: ws.storeUuid,
        })
      );

      // Push any master delta since last sync & pending commands
      const lastMasterSyncAt = Number(msg.lastMasterSyncAt || 0);
      const delta = getMasterDelta(ws.storeId, lastMasterSyncAt);
      ws.send(JSON.stringify({ type: 'master:delta', ...delta }));
      sendPendingCommandsToBridge(ws.storeId);
      broadcastAdminTick(ws.storeId);
      return;
    }

    if (!ws.storeId) {
      ws.close(4001, 'Bridge must authenticate first');
      return;
    }

    if (msg.type === 'bridge:ping') {
      upsertBridgePresence(ws.storeId, ws.bridgeUuid || `bridge-${ws.storeId}`, { status: 'online' });
      ws.send(JSON.stringify({ type: 'bridge:pong', serverTime: Date.now() }));
      return;
    }

    if (msg.type === 'bridge:state_snapshot') {
      const units = Array.isArray(msg.units) ? (msg.units as BridgeSnapshotUnit[]) : [];
      reconcileSnapshot(
        ws.storeId,
        ws.bridgeUuid || '',
        units,
        Number(msg.sentAt || Date.now())
      );
      broadcastAdminTick(ws.storeId);
      return;
    }

    if (msg.type === 'unit:telemetry') {
      const units = Array.isArray(msg.units) ? (msg.units as BridgeSnapshotUnit[]) : [];
      reconcileSnapshot(ws.storeId, ws.bridgeUuid || '', units, Number(msg.ts || Date.now()));
      broadcastAdminTick(ws.storeId);
      return;
    }

    if (msg.type === 'event:push') {
      const events = Array.isArray(msg.events) ? (msg.events as BridgeSyncEvent[]) : [];
      const ackedEventUuids = processBridgeEvents(ws.storeId, events);
      ws.send(JSON.stringify({ type: 'event:ack', ackedEventUuids }));
      broadcastAdminTick(ws.storeId);
      return;
    }

    if (msg.type === 'command:ack') {
      const commandId = String(msg.command_id || '');
      const status = msg.status === 'rejected' ? 'rejected' : 'acked';
      const reason = String(msg.reason || '');
      const unitState = msg.unitState as BridgeSnapshotUnit | undefined;
      if (commandId) {
        ackCommand(ws.storeId, commandId, status, reason, unitState);
        broadcastAdminTick(ws.storeId);
      }
      return;
    }

    if (msg.type === 'screen:frame') {
      const unitUuid = String(msg.unitUuid || '');
      const admins = adminsByStore.get(ws.storeId);
      if (!admins || !unitUuid || typeof msg.data !== 'string') return;
      const out = JSON.stringify({
        type: 'screen:frame',
        unitUuid,
        data: msg.data,
        w: Number(msg.w || 0),
        h: Number(msg.h || 0),
      });
      for (const a of admins) {
        if (a.readyState === WebSocket.OPEN && a.watchUnitUuid === unitUuid) {
          a.send(out);
        }
      }
    }
  });

  ws.on('close', () => {
    if (ws.storeId && ws.bridgeUuid) {
      upsertBridgePresence(ws.storeId, ws.bridgeUuid, { status: 'offline' });
    }
    const sid = ws.storeId;
    removeFromStoreMap(bridgesByStore, sid, ws);
    if (sid) broadcastAdminTick(sid);
  });
});

adminWss.on('connection', (ws: AdminSocket) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'admin:hello') {
      const payload = resolveLiveAdminSession(String(msg.token || ''));
      if (!payload) {
        ws.close(4001, 'Unauthorized admin token');
        return;
      }
      ws.storeId = payload.storeId;
      ws.admin = payload;
      addToStoreMap(adminsByStore, payload.storeId, ws);
      const canSeeUnits = hasAnyPermission(payload, ['rental', 'active', 'media']);
      ws.send(
        JSON.stringify({
          type: 'store:tick',
          serverTime: Date.now(),
          units: canSeeUnits ? listStoreUnitsWithState(payload.storeId) : [],
          bridge: getStoreBridgeSummary(payload.storeId),
        })
      );
      return;
    }

    if (!ws.storeId) return;

    if (msg.type === 'admin:watch') {
      if (!hasAnyPermission(ws.admin, ['rental'])) return;
      ws.watchUnitUuid = msg.unitUuid ? String(msg.unitUuid) : null;
      ws.watchWidth = Math.min(1920, Math.max(480, Number(msg.width || 960)));
      const bridges = bridgesByStore.get(ws.storeId);
      if (bridges) {
        const out = JSON.stringify({
          type: 'screen:watch',
          unitUuid: ws.watchUnitUuid,
          width: ws.watchWidth,
        });
        for (const b of bridges) {
          if (b.readyState === WebSocket.OPEN) b.send(out);
        }
      }
      return;
    }

    if (msg.type === 'admin:unwatch') {
      ws.watchUnitUuid = null;
      const bridges = bridgesByStore.get(ws.storeId);
      if (bridges) {
        const out = JSON.stringify({ type: 'screen:unwatch' });
        for (const b of bridges) {
          if (b.readyState === WebSocket.OPEN) b.send(out);
        }
      }
    }
  });

  ws.on('close', () => {
    removeFromStoreMap(adminsByStore, ws.storeId, ws);
  });
});

// Keepalive ping & admin real-time timer tick (1s)
let tickTimer: NodeJS.Timeout | null = null;
let pingTimer: NodeJS.Timeout | null = null;

export function attachWebSocketHub(httpServer: {
  on: (event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void) => void;
}) {
  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/bridge') {
      bridgeWss.handleUpgrade(req, socket, head, (ws) => {
        bridgeWss.emit('connection', ws, req);
      });
    } else if (pathname === '/ws/admin') {
      adminWss.handleUpgrade(req, socket, head, (ws) => {
        adminWss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  if (!tickTimer) {
    tickTimer = setInterval(() => {
      for (const storeId of adminsByStore.keys()) {
        broadcastAdminTick(storeId);
      }
    }, 1000);
  }

  if (!pingTimer) {
    pingTimer = setInterval(() => {
      for (const ws of bridgeWss.clients as Set<BridgeSocket>) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
      for (const ws of adminWss.clients as Set<AdminSocket>) {
        if (!ws.isAlive) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        ws.ping();
      }
    }, 15000);
  }
}
