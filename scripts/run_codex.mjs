#!/usr/bin/env node
/**
 * Safe, cross-platform non-interactive wrapper for OpenAI Codex CLI under Antigravity / agentic runners.
 *
 * Solves three real-world agent-runner + OS pitfalls:
 * 1. Closes stdin (`stdio: 'ignore'` or immediate EOF after piping `--prompt-file`)
 *    so `codex exec` never hangs waiting on open runner stdin pipes ("Reading additional input from stdin...").
 * 2. Invokes `@openai/codex/bin/codex.js` directly with `process.execPath` (`shell: false`) when discoverable,
 *    avoiding Windows `cmd.exe` batch-file quote and UTF-8 CJK/multiline mangling.
 * 3. Automatically injects `--ignore-user-config` on `exec` / `review` subcommands (unless
 *    `--keep-user-config` is passed) so Codex Desktop App settings in `~/.codex/config.toml`
 *    (such as desktop-only model names or computer-use named-pipe MCP servers) do not conflict
 *    with headless CLI runs, while preserving `~/.codex` ChatGPT OAuth authentication.
 *
 * Usage examples:
 *   node run_codex.mjs login status
 *   node run_codex.mjs exec -C "/path/to/proj" -s workspace-write --approve-for-me -o "/path/to/proj/.agents/specs/out.md" --prompt-file "/path/to/proj/.agents/specs/task.md" "Implement the spec."
 *   node run_codex.mjs exec -s read-only --skip-git-repo-check "Explain main.py"
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rawArgs = process.argv.slice(2);
const forwardArgs = [];
let promptFile = null;
let keepUserConfig = false;

for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--prompt-file' && i + 1 < rawArgs.length) {
    promptFile = rawArgs[i + 1];
    i++;
  } else if (rawArgs[i] === '--keep-user-config') {
    keepUserConfig = true;
  } else {
    forwardArgs.push(rawArgs[i]);
  }
}

// Automatically add --ignore-user-config right after `exec` or `review` subcommand
// unless already specified or opted out via --keep-user-config.
if (!keepUserConfig && !forwardArgs.includes('--ignore-user-config')) {
  const subIdx = forwardArgs.findIndex((a) => a === 'exec' || a === 'e' || a === 'review');
  if (subIdx !== -1) {
    forwardArgs.splice(subIdx + 1, 0, '--ignore-user-config');
  }
}

let promptContent = null;
if (promptFile) {
  promptContent = fs.readFileSync(promptFile, 'utf8');
}

const nodeDir = path.dirname(process.execPath);
const candidatePaths = [
  // Windows global npm / nvm4w layout
  path.join(nodeDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
  // macOS / Linux global npm / nvm layout (<prefix>/bin/node -> <prefix>/lib/node_modules/...)
  path.join(nodeDir, '..', 'lib', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
];

const resolvedCodexJs = candidatePaths.find((p) => fs.existsSync(p)) ?? null;
const useDirectNode = resolvedCodexJs !== null;
const command = useDirectNode
  ? process.execPath
  : process.platform === 'win32'
    ? 'codex.cmd'
    : 'codex';
const args = useDirectNode ? [resolvedCodexJs, ...forwardArgs] : forwardArgs;

const child = spawn(command, args, {
  stdio: [promptContent !== null ? 'pipe' : 'ignore', 'inherit', 'inherit'],
  shell: !useDirectNode && process.platform === 'win32',
});

if (promptContent !== null && child.stdin) {
  child.stdin.write(promptContent, 'utf8');
  child.stdin.end();
}

child.on('error', (err) => {
  console.error(`[run_codex] Failed to launch Codex CLI: ${err.message}`);
  process.exit(1);
});

child.on('close', (code) => {
  process.exit(code ?? 1);
});
