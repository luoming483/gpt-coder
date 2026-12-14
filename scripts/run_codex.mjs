#!/usr/bin/env node
/**
 * Safe, cross-platform non-interactive wrapper for OpenAI Codex CLI under Antigravity / agentic runners,
 * with real-time trace recording for the Antigravity "GPT 通信透视" (gpt-coder-monitor) Side Pane UI.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const tracesDir = path.join(codexHome, 'antigravity-traces');

function printAvailableModels() {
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

const VALID_REASONING = new Set(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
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

const subIdx = forwardArgs.findIndex((a) => a === 'exec' || a === 'e' || a === 'review');
const isHelpOrVersion = forwardArgs.some((a) => a === '--help' || a === '-h' || a === '--version' || a === '-V' || a === 'help');
const shouldTrace = subIdx !== -1 && !isHelpOrVersion;

// Extract metadata for UI trace before modifying forwardArgs
function extractDispatchMeta(argsList) {
  let requestedModel = null;
  let workdir = process.cwd();
  let outputFile = null;
  let sandboxMode = null;
  let isEphemeral = false;
  let mode = 'exec';

  const flagsWithValue = new Set([
    '-c', '--config', '--enable', '--disable', '--env', '--remote', '--remote-auth-token-env',
    '-i', '--image', '-m', '--model', '--local-provider', '-p', '--profile', '-s', '--sandbox',
    '-C', '--cd', '--add-dir', '--thread-source', '--cyber-access-program', '--output-schema',
    '--color', '-o', '--output-last-message', '-a', '--ask-for-approval', '--base', '--commit', '--title'
  ]);

  const positionals = [];
  for (let i = 0; i < argsList.length; i++) {
    const a = argsList[i];
    if ((a === '-m' || a === '--model') && i + 1 < argsList.length) {
      requestedModel = argsList[++i];
    } else if ((a === '-C' || a === '--cd') && i + 1 < argsList.length) {
      workdir = argsList[++i];
    } else if ((a === '-o' || a === '--output-last-message') && i + 1 < argsList.length) {
      outputFile = argsList[++i];
    } else if ((a === '-s' || a === '--sandbox') && i + 1 < argsList.length) {
      sandboxMode = argsList[++i];
    } else if (a === '--ephemeral') {
      isEphemeral = true;
    } else if (flagsWithValue.has(a) && i + 1 < argsList.length) {
      i++;
    } else if (a.startsWith('-')) {
      // boolean flag
    } else {
      positionals.push(a);
    }
  }

  // Determine mode & prompt from positionals (e.g. ['exec', 'prompt'] or ['exec', 'resume', '--last', 'prompt'] or ['exec', 'review', 'prompt'])
  if (positionals.includes('review')) {
    mode = 'review';
  } else if (positionals.includes('resume')) {
    mode = 'resume';
  }

  const subcommandKeywords = new Set(['exec', 'e', 'review', 'resume', 'fork']);
  const nonKeywordPositionals = positionals.filter((p) => !subcommandKeywords.has(p) && p !== '-');
  // For `resume <UUID> <PROMPT>`, if there are 2 items and first looks like UUID, prompt is the last one
  const cliPrompt = nonKeywordPositionals.length > 0 ? nonKeywordPositionals[nonKeywordPositionals.length - 1] : '';

  return { requestedModel, workdir, outputFile, sandboxMode, isEphemeral, mode, cliPrompt };
}

const meta = shouldTrace ? extractDispatchMeta(forwardArgs) : null;

if (!keepUserConfig && !forwardArgs.includes('--ignore-user-config') && subIdx !== -1) {
  forwardArgs.splice(subIdx + 1, 0, '--ignore-user-config');
}

if (reasoningEffort !== null) {
  const insertPos = subIdx !== -1 ? subIdx : 0;
  forwardArgs.splice(insertPos, 0, '-c', `model_reasoning_effort="${reasoningEffort}"`);
}

let promptContent = null;
if (promptFile) {
  promptContent = fs.readFileSync(promptFile, 'utf8');
}

// Initialize live trace file if tracing is active
let tracePath = null;
let traceData = null;
let flushTimer = null;

function saveTraceSync() {
  if (!tracePath || !traceData) return;
  try {
    fs.mkdirSync(tracesDir, { recursive: true });
    const tmp = `${tracePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(traceData, null, 2), 'utf8');
    fs.renameSync(tmp, tracePath);
  } catch {
    // Non-fatal: never interrupt the actual Codex execution
  }
}

function scheduleTraceFlush() {
  if (!tracePath || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (traceData) {
      traceData.updatedAt = Date.now();
      saveTraceSync();
    }
  }, 350);
}

if (shouldTrace && meta) {
  const now = Date.now();
  const traceId = `agy-${now}-${crypto.randomBytes(3).toString('hex')}`;
  tracePath = path.join(tracesDir, `${traceId}.json`);
  traceData = {
    id: traceId,
    source: 'antigravity-gpt-coder',
    status: 'running',
    mode: meta.mode,
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    durationMs: null,
    exitCode: null,
    sessionId: null,
    workdir: meta.workdir,
    sandboxMode: meta.sandboxMode || 'default',
    isEphemeral: meta.isEphemeral,
    requestedModel: meta.requestedModel,
    resolvedModel: meta.requestedModel || null,
    requestedReasoning: reasoningEffort || 'none',
    resolvedReasoning: reasoningEffort || null,
    cliPrompt: meta.cliPrompt,
    specFile: promptFile ? path.resolve(promptFile) : null,
    specContent: promptContent,
    outputFile: meta.outputFile ? path.resolve(meta.outputFile) : null,
    finalMessage: null,
    tokensUsed: null,
    liveLog: '',
  };
  saveTraceSync();
}

const nodeDir = path.dirname(process.execPath);
const candidatePaths = [
  path.join(nodeDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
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
  stdio: [
    promptContent !== null ? 'pipe' : 'ignore',
    shouldTrace ? 'pipe' : 'inherit',
    shouldTrace ? 'pipe' : 'inherit',
  ],
  shell: !useDirectNode && process.platform === 'win32',
});

if (promptContent !== null && child.stdin) {
  child.stdin.write(promptContent, 'utf8');
  child.stdin.end();
}

let combinedStreamBuf = '';

function inspectOutputChunk(text) {
  if (!traceData) return;
  combinedStreamBuf += text;
  if (combinedStreamBuf.length > 64000) {
    combinedStreamBuf = combinedStreamBuf.slice(-64000);
  }
  traceData.liveLog = combinedStreamBuf;

  if (!traceData.sessionId) {
    const mSession = combinedStreamBuf.match(/session id:\s*([0-9a-fA-F-]{36})/);
    if (mSession) traceData.sessionId = mSession[1];
  }
  const mModel = combinedStreamBuf.match(/^model:\s*(\S+)/m);
  if (mModel) traceData.resolvedModel = mModel[1];

  const mReason = combinedStreamBuf.match(/^reasoning effort:\s*(\S+)/m);
  if (mReason) traceData.resolvedReasoning = mReason[1];

  const mTokens = combinedStreamBuf.match(/tokens used\s*\r?\n\s*([\d,]+)/i);
  if (mTokens) {
    const parsed = Number(mTokens[1].replace(/,/g, ''));
    if (!Number.isNaN(parsed)) traceData.tokensUsed = parsed;
  }

  scheduleTraceFlush();
}

if (shouldTrace) {
  child.stdout?.on('data', (chunk) => {
    process.stdout.write(chunk);
    inspectOutputChunk(chunk.toString('utf8'));
  });
  child.stderr?.on('data', (chunk) => {
    process.stderr.write(chunk);
    inspectOutputChunk(chunk.toString('utf8'));
  });
}

child.on('error', (err) => {
  console.error(`[run_codex] Failed to launch Codex CLI: ${err.message}`);
  if (traceData) {
    if (flushTimer) clearTimeout(flushTimer);
    traceData.status = 'failed';
    traceData.exitCode = 1;
    traceData.finishedAt = Date.now();
    traceData.durationMs = traceData.finishedAt - traceData.startedAt;
    traceData.updatedAt = traceData.finishedAt;
    traceData.finalMessage = `Failed to launch Codex CLI: ${err.message}`;
    saveTraceSync();
  }
  process.exit(1);
});

child.on('close', (code) => {
  const exitCode = code ?? 1;
  if (traceData) {
    if (flushTimer) clearTimeout(flushTimer);
    const end = Date.now();
    traceData.status = exitCode === 0 ? 'completed' : 'failed';
    traceData.exitCode = exitCode;
    traceData.finishedAt = end;
    traceData.durationMs = end - traceData.startedAt;
    traceData.updatedAt = end;

    if (traceData.outputFile && fs.existsSync(traceData.outputFile)) {
      try {
        traceData.finalMessage = fs.readFileSync(traceData.outputFile, 'utf8').trim();
      } catch {
        // ignore
      }
    }
    if (!traceData.finalMessage && combinedStreamBuf) {
      // Fallback: extract text after `\ncodex\n` and before `\ntokens used\n`
      const codexMarker = combinedStreamBuf.lastIndexOf('\ncodex\n');
      const codexMarkerCr = combinedStreamBuf.lastIndexOf('\r\ncodex\r\n');
      const startIdx = Math.max(
        codexMarker !== -1 ? codexMarker + 7 : -1,
        codexMarkerCr !== -1 ? codexMarkerCr + 9 : -1
      );
      if (startIdx !== -1) {
        let tail = combinedStreamBuf.slice(startIdx);
        const tokIdx = tail.search(/\r?\ntokens used\r?\n/i);
        if (tokIdx !== -1) tail = tail.slice(0, tokIdx);
        traceData.finalMessage = tail.trim();
      }
    }
    saveTraceSync();
  }
  process.exit(exitCode);
});
