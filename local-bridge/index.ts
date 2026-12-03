import { createBridgeBilling } from './billing.ts';
import { createCloudSync } from './cloudSync.ts';
import { loadBridgeConfig } from './config.ts';
import { createBridgeDb } from './db.ts';
import { createLanServer } from './lanServer.ts';

const cfg = loadBridgeConfig();
const ctx = createBridgeDb(cfg.dataDir);
const billing = createBridgeBilling(ctx);
const lan = createLanServer(cfg, ctx, billing);
const cloudSync = createCloudSync(cfg, ctx, billing, lan);

lan.start();
cloudSync.start();

process.on('SIGINT', () => {
  cloudSync.stop();
  process.exit(0);
});

process.on('SIGTERM', () => {
  cloudSync.stop();
  process.exit(0);
});
