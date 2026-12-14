#!/usr/bin/env node
/**
 * Safe, cross-platform non-interactive wrapper for OpenAI Codex CLI under Antigravity / agentic runners.
 *
 * Features & Pitfall Fixes:
 * 1. `--reasoning <none|low|medium|high|xhigh|max|ultra>` (alias `-r`):
 *    Injects `-c model_reasoning_effort="<level>"` directly via `shell: false`, avoiding
 *    PowerShell / cmd.exe nested quote-stripping bugs on TOML config strings.
 * 2. `--list-models`:
 *    Reads `~/.codex/models_cache.json` locally (0 tokens used) to list available GPT models
 *    and their supported reasoning effort levels for the current account.
 * 3. Closes stdin (`stdio: 'ignore'` or immediate EOF after piping `--prompt-file`)
 *    so `codex exec` never hangs waiting on open runner stdin pipes ("Reading additional input from stdin...").
 * 4. Invokes `@openai/codex/bin/codex.js` directly with `process.execPath` (`shell: false`) when discoverable,
 *    avoiding Windows `cmd.exe` batch-file quote and UTF-8 CJK/multiline mangling.
 * 5. Automatically injects `--ignore-user-config` on `exec` / `review` subcommands (unless
 *    `--keep-user-config` is passed) so Codex Desktop App settings in `~/.codex/config.toml`
 *    do not conflict with headless CLI runs, while preserving `~/.codex` ChatGPT OAuth login.
 *
 * Usage examples:
 *   node run_codex.mjs --list-models
 *   node run_codex.mjs login status
 *   node run_codex.mjs exec --reasoning high -m gpt-6-luna -C "/path/to/proj" -s workspace-write --approve-for-me -o "/path/to/proj/.agents/specs/out.md" --prompt-file "/path/to/proj/.agents/specs/task.md" "Implement the spec."
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function printAvailableModels() {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const cachePath = path.join(codexHome, 'models_cache.json');
  if (!fs.existsSync(cachePath)) {
    console.log(`No local models cache found at ${cachePath}. Run a Codex session once to populate it.`);
    process.exit(0);
  }
  const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.models || [];
  const rows = list
    .filter((m) => m.visibility === 'list' || !m.visibility)
    .map((m) => ({
      model: m.slug || m.id || m.name,
      display: m.display_name || m.title || '',
      default_reasoning: m.default_reasoning_level || m.default_reasoning_effort || 'none',
      supported_reasoning: (
        m.supported_reasoning_levels?.map((r) => r.effort || r) ||
        m.reasoning_efforts ||
        []
      ).join(', '),
      description: m.description || '',
    }));

  console.log('Available GPT / Codex Models for Current Account:');
  for (const r of rows) {
    console.log(`- ${r.model} (${r.display})`);
    console.log(`  Reasoning levels : ${r.supported_reasoning || 'default'}`);
    if (r.description) console.log(`  Description      : ${r.description}`);
  }
  process.exit(0);
}

const rawArgs = process.argv.slice(2);
if (rawArgs.includes('--list-models')) {
  printAvailableModels();
}

const VALID_REASONING = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const forwardArgs = [];
let promptFile = null;
let keepUserConfig = false;
let reasoningEffort = null;

for (let i = 0; i < rawArgs.length; i++) {
  const arg = rawArgs[i];
  if (arg === '--prompt-file' && i + 1 < rawArgs.length) {
    promptFile = rawArgs[i + 1];
    i++;
  } else if ((arg === '--reasoning' || arg === '-r') && i + 1 < rawArgs.length) {
    reasoningEffort = rawArgs[i + 1].toLowerCase().trim();
    if (!VALID_REASONING.has(reasoningEffort)) {
      console.error(
        `[run_codex] Invalid --reasoning level "${reasoningEffort}". Supported values: ${[...VALID_REASONING].join(', ')}`
      );
      process.exit(1);
    }
    i++;
  } else if (arg.startsWith('--reasoning=')) {
    reasoningEffort = arg.slice('--reasoning='.length).toLowerCase().trim();
    if (!VALID_REASONING.has(reasoningEffort)) {
      console.error(
        `[run_codex] Invalid --reasoning level "${reasoningEffort}". Supported values: ${[...VALID_REASONING].join(', ')}`
      );
      process.exit(1);
    }
  } else if (arg === '--keep-user-config') {
    keepUserConfig = true;
  } else {
    forwardArgs.push(arg);
  }
}

// Automatically add --ignore-user-config right after `exec` or `review` subcommand
// unless already specified or opted out via --keep-user-config.
const subIdx = forwardArgs.findIndex((a) => a === 'exec' || a === 'e' || a === 'review');
if (!keepUserConfig && !forwardArgs.includes('--ignore-user-config') && subIdx !== -1) {
  forwardArgs.splice(subIdx + 1, 0, '--ignore-user-config');
}

// Inject TOML config override for model_reasoning_effort safely without shell quote stripping.
if (reasoningEffort !== null) {
  const insertPos = subIdx !== -1 ? subIdx : 0;
  forwardArgs.splice(insertPos, 0, '-c', `model_reasoning_effort="${reasoningEffort}"`);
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
