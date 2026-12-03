import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

export interface BridgeConfig {
  onlineServerUrl: string;
  storeId: string;
  bridgeToken: string;
  bridgeName: string;
  localHost: string;
  localPort: number;
  discoveryPort: number;
  localAdminPin: string;
  dataDir: string;
}

export function loadBridgeConfig(): BridgeConfig {
  const cwd = process.cwd();
  const candidates = [
    process.env.BRIDGE_CONFIG_PATH || '',
    path.join(cwd, 'local-bridge', 'bridge-config.json'),
    path.join(cwd, 'bridge-config.json'),
  ].filter(Boolean);

  let fileCfg: Partial<BridgeConfig> = {};
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        fileCfg = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<BridgeConfig>;
        break;
      } catch (err) {
        console.warn(`[LocalBridge] Gagal membaca ${filePath}:`, err instanceof Error ? err.message : err);
      }
    }
  }

  const dataDir = path.resolve(
    process.env.BRIDGE_DATA_DIR ||
      fileCfg.dataDir ||
      path.join(cwd, 'data', 'bridge')
  );

  return {
    onlineServerUrl: String(process.env.ONLINE_SERVER_URL || fileCfg.onlineServerUrl || '').replace(/\/+$/, ''),
    storeId: String(process.env.BRIDGE_STORE_ID || fileCfg.storeId || '').trim(),
    bridgeToken: String(process.env.BRIDGE_TOKEN || fileCfg.bridgeToken || '').trim(),
    bridgeName: String(process.env.BRIDGE_NAME || fileCfg.bridgeName || 'Local Bridge').trim(),
    localHost: String(process.env.BRIDGE_LOCAL_HOST || fileCfg.localHost || '0.0.0.0').trim(),
    localPort: parseInt(String(process.env.BRIDGE_LOCAL_PORT || fileCfg.localPort || 3000), 10) || 3000,
    discoveryPort: parseInt(String(process.env.BRIDGE_DISCOVERY_PORT || fileCfg.discoveryPort || 41234), 10) || 41234,
    localAdminPin: String(process.env.BRIDGE_LOCAL_PIN || fileCfg.localAdminPin || '1234'),
    dataDir,
  };
}
