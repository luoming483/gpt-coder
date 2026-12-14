#!/usr/bin/env node
/**
 * Cross-platform one-click installer for the Antigravity "GPT 通信透视" (gpt-coder-monitor)
 * native Side Pane UI plugin.
 *
 * Copies `monitor-plugin/dist` into `~/.gemini/config/plugins/gpt-coder-monitor`
 * and triggers a live MCP refresh if running inside an Antigravity terminal session.
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const distDir = path.resolve(__dirname, '..', 'monitor-plugin', 'dist');
const targetDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'gpt-coder-monitor');

if (!fs.existsSync(distDir)) {
  console.error(`[install_monitor_plugin] Prebuilt plugin directory not found at: ${distDir}`);
  process.exit(1);
}

fs.mkdirSync(targetDir, { recursive: true });
fs.cpSync(distDir, targetDir, { recursive: true, force: true });
console.log(`[install_monitor_plugin] Installed "GPT 通信透视" plugin to: ${targetDir}`);

// Attempt live hot-reload if running inside an Antigravity session
const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;

if (lsAddr && csrf) {
  const [host, portStr] = lsAddr.split(':');
  const body = JSON.stringify({ serverName: 'gpt-coder-monitor_gpt-coder-monitor' });
  const req = http.request(
    {
      hostname: host || 'localhost',
      port: Number(portStr) || 5387,
      path: '/exa.language_server_pb.LanguageServerService/RefreshMcpServers',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'x-codeium-csrf-token': csrf,
      },
      timeout: 3000,
    },
    (res) => {
      res.resume();
      console.log('[install_monitor_plugin] Triggered live Antigravity MCP server refresh.');
    }
  );
  req.on('error', () => {});
  req.write(body);
  req.end();
} else {
  console.log('Open Antigravity Side Pane "+" -> "GPT 通信透视" to view live prompt & response traces.');
}
