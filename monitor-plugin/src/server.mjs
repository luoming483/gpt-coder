import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UI_HTML_PATH = path.resolve(__dirname, '..', 'ui', 'app.html');
const APP_URI = 'ui://gpt-coder-monitor/app.html';

const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const tracesDir = path.join(codexHome, 'antigravity-traces');
const sessionsRootDir = path.join(codexHome, 'sessions');

// In-memory cache keyed by file path -> { mtimeMs, size, parsed }
const rolloutCache = new Map();

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function splitUserPromptAndStdin(rawText) {
  if (!rawText) return { prompt: '', spec: null };
  const stdinMatch = rawText.match(/([\s\S]*?)\n*<stdin>\r?\n([\s\S]*?)\r?\n<\/stdin>\s*$/);
  if (stdinMatch) {
    return {
      prompt: stdinMatch[1].trim(),
      spec: stdinMatch[2].trim(),
    };
  }
  return { prompt: rawText.trim(), spec: null };
}

function summarizeToolInput(name, rawInput) {
  if (!rawInput) return name || 'tool';
  const str = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput);
  const cmdMatch = str.match(/"cmd"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  if (cmdMatch) {
    try {
      const unescaped = JSON.parse(`"${cmdMatch[1]}"`);
      return `$ ${unescaped.length > 140 ? unescaped.slice(0, 140) + '…' : unescaped}`;
    } catch {
      return `$ ${cmdMatch[1].slice(0, 140)}`;
    }
  }
  if (str.includes('apply_patch') || name === 'apply_patch') {
    const files = [...str.matchAll(/\*\*\* (?:Update|Add|Delete) File:\s*([^\r\n"\\]+)/g)].map((m) => m[1]);
    if (files.length > 0) return `修改文件: ${files.join(', ')}`;
  }
  const clean = str.replace(/\s+/g, ' ').trim();
  return `${name || 'tool'}: ${clean.length > 140 ? clean.slice(0, 140) + '…' : clean}`;
}

function parseRolloutFile(filePath) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  const cached = rolloutCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.parsed;
  }

  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = content.split('\n');
  let sessionId = null;
  const baseMatch = path.basename(filePath).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i);
  if (baseMatch) sessionId = baseMatch[1];

  let turnTrigger = null;
  let model = null;
  let reasoningEffort = null;
  let cwd = null;
  let startedAt = stat.birthtimeMs || stat.mtimeMs;
  let updatedAt = stat.mtimeMs;
  let isCompleted = false;
  let isGuardian = false;
  let tokenUsage = null;
  let rateLimits = null;

  // Chronological turns: each user prompt starts or appends a turn
  const turns = [];
  let currentTurn = null;

  function ensureTurn(ts) {
    if (!currentTurn) {
      currentTurn = {
        turnIndex: turns.length + 1,
        timestamp: ts || startedAt,
        prompt: '',
        specContent: null,
        specFile: null,
        agentMessages: [],
        toolActions: [],
        reasoningCount: 0,
      };
      turns.push(currentTurn);
    }
    return currentTurn;
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (
      line.includes('"custom_tool_call_output"') ||
      line.includes('"function_call_output"') ||
      (!line.includes('"event_msg"') &&
        !line.includes('"session_meta"') &&
        !line.includes('"turn_context"') &&
        !line.includes('"custom_tool_call"') &&
        !line.includes('"function_call"'))
    ) {
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }

    const ts = obj.timestamp ? Date.parse(obj.timestamp) || updatedAt : updatedAt;
    if (ts && (!startedAt || ts < startedAt)) startedAt = ts;
    if (ts && ts > updatedAt) updatedAt = ts;

    if (obj.type === 'session_meta' && obj.payload) {
      if (obj.payload.id) sessionId = obj.payload.id;
      if (obj.payload.session_id) sessionId = obj.payload.session_id;
      if (obj.payload.cwd) cwd = obj.payload.cwd;
      const srcStr = JSON.stringify(obj.payload.source || '');
      if (srcStr.includes('guardian')) isGuardian = true;
    } else if (obj.type === 'turn_context' && obj.payload) {
      if (obj.payload.cwd) cwd = obj.payload.cwd;
    } else if (obj.type === 'event_msg' && obj.payload) {
      const p = obj.payload;
      if (p.type === 'task_started') {
        turnTrigger = p.turn_attribution?.turn_trigger || turnTrigger;
        isCompleted = false;
      } else if (p.type === 'thread_settings_applied' && p.thread_settings) {
        if (p.thread_id) sessionId = p.thread_id;
        model = p.thread_settings.model || model;
        reasoningEffort = p.thread_settings.reasoning_effort || p.thread_settings.model_reasoning_effort || reasoningEffort;
      } else if (p.type === 'item_completed' && p.item) {
        const it = p.item;
        if (it.type === 'UserMessage') {
          const textBlocks = (it.content || [])
            .map((c) => c.text || '')
            .filter(Boolean)
            .join('\n');
          if (textBlocks === 'Guardian review') isGuardian = true;
          const { prompt, spec } = splitUserPromptAndStdin(textBlocks);
          // Start a new turn if previous turn already had a prompt
          if (currentTurn && (currentTurn.prompt || currentTurn.agentMessages.length > 0)) {
            currentTurn = null;
          }
          const t = ensureTurn(ts);
          t.timestamp = ts || t.timestamp;
          t.prompt = prompt;
          if (spec) t.specContent = spec;
        } else if (it.type === 'AgentMessage') {
          const textBlocks = (it.content || [])
            .map((c) => c.text || '')
            .filter(Boolean)
            .join('\n')
            .trim();
          if (textBlocks) {
            const t = ensureTurn(ts);
            t.agentMessages.push({
              id: it.id || `msg-${t.agentMessages.length}`,
              timestamp: ts,
              text: textBlocks,
            });
          }
        } else if (it.type === 'Reasoning') {
          const t = ensureTurn(ts);
          t.reasoningCount += 1;
        }
      } else if (p.type === 'token_count') {
        if (p.info?.total_token_usage) {
          tokenUsage = p.info.total_token_usage;
        }
        if (p.rate_limits) {
          rateLimits = p.rate_limits;
        }
      } else if (p.type === 'task_complete') {
        isCompleted = true;
        if (p.last_agent_message && currentTurn && currentTurn.agentMessages.length === 0) {
          currentTurn.agentMessages.push({
            id: 'last-msg',
            timestamp: ts,
            text: p.last_agent_message,
          });
        }
      }
    } else if (obj.type === 'response_item' && obj.payload) {
      const p = obj.payload;
      if (p.type === 'custom_tool_call' || p.type === 'function_call') {
        const t = ensureTurn(ts);
        t.toolActions.push(summarizeToolInput(p.name, p.input || p.arguments));
      }
    }
  }

  if (model === 'codex-auto-review') isGuardian = true;

  const parsed = {
    sessionId,
    filePath,
    turnTrigger,
    isGuardian,
    model,
    reasoningEffort: reasoningEffort || 'none',
    cwd: cwd ? cwd.replace(/^\\\\\?\\/, '') : null,
    startedAt,
    updatedAt,
    status: isCompleted ? 'completed' : 'running',
    turns,
    tokenUsage,
    rateLimits,
  };

  rolloutCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, parsed });
  return parsed;
}

function collectRecentRolloutFiles(maxFiles = 35) {
  if (!fs.existsSync(sessionsRootDir)) return [];
  const files = [];
  function walk(dir, depth) {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    // Sort descending so newest year/month/day folders come first
    entries.sort((a, b) => b.name.localeCompare(a.name));
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
        if (files.length >= maxFiles * 2) return;
      } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
        try {
          const st = fs.statSync(full);
          files.push({ path: full, mtimeMs: st.mtimeMs });
        } catch {
          // skip
        }
      }
    }
  }
  walk(sessionsRootDir, 0);
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files.slice(0, maxFiles).map((f) => f.path);
}

function loadAntigravityTraces() {
  if (!fs.existsSync(tracesDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(tracesDir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const list = [];
  for (const name of entries) {
    const data = safeReadJson(path.join(tracesDir, name));
    if (data && data.id) {
      // Auto-heal stale "running" traces if process died > 30 mins ago
      if (data.status === 'running' && Date.now() - (data.updatedAt || data.startedAt) > 30 * 60 * 1000) {
        data.status = 'interrupted';
      }
      list.push(data);
    }
  }
  list.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  return list;
}

function buildUnifiedDashboard(selectedId = null) {
  const agyTraces = loadAntigravityTraces();
  const rolloutPaths = collectRecentRolloutFiles(18);
  const rolloutsBySession = new Map();
  let latestQuota = null;

  for (const rp of rolloutPaths) {
    const parsed = parseRolloutFile(rp);
    if (!parsed) continue;
    if (!latestQuota && parsed.rateLimits) {
      latestQuota = parsed.rateLimits;
    }
    if (parsed.isGuardian) continue;
    if (parsed.sessionId) {
      rolloutsBySession.set(parsed.sessionId, parsed);
    }
  }

  // Group Antigravity traces by sessionId (or standalone trace.id if sessionId not yet assigned / ephemeral)
  const unifiedMap = new Map();

  for (const tr of agyTraces) {
    const key = tr.sessionId ? `session:${tr.sessionId}` : `trace:${tr.id}`;
    if (!unifiedMap.has(key)) {
      unifiedMap.set(key, {
        id: key,
        sessionId: tr.sessionId || null,
        traces: [],
        rollout: tr.sessionId ? rolloutsBySession.get(tr.sessionId) || null : null,
      });
    }
    const entry = unifiedMap.get(key);
    entry.traces.push(tr);
    if (tr.sessionId && !entry.rollout && rolloutsBySession.has(tr.sessionId)) {
      entry.rollout = rolloutsBySession.get(tr.sessionId);
    }
  }

  // Also include historical `exec` rollouts from ~/.codex/sessions that ran before trace recording existed
  for (const [sid, ro] of rolloutsBySession.entries()) {
    const key = `session:${sid}`;
    if (!unifiedMap.has(key) && ro.turnTrigger === 'exec' && ro.turns.length > 0) {
      unifiedMap.set(key, {
        id: key,
        sessionId: sid,
        traces: [],
        rollout: ro,
      });
    }
  }

  // Materialize clean view models
  const allItems = [];
  for (const entry of unifiedMap.values()) {
    const { id, sessionId, traces, rollout } = entry;
    const lastTrace = traces.length > 0 ? traces[traces.length - 1] : null;
    const firstTrace = traces.length > 0 ? traces[0] : null;

    const startedAt = firstTrace?.startedAt || rollout?.startedAt || Date.now();
    const updatedAt = Math.max(lastTrace?.updatedAt || 0, rollout?.updatedAt || 0, startedAt);

    let status = 'completed';
    if (traces.some((t) => t.status === 'running')) {
      status = 'running';
    } else if (lastTrace) {
      status = lastTrace.status;
    } else if (rollout) {
      status = rollout.status;
    }

    const model =
      lastTrace?.resolvedModel ||
      lastTrace?.requestedModel ||
      rollout?.model ||
      'gpt-6-luna';

    const reasoningEffort =
      lastTrace?.resolvedReasoning ||
      (lastTrace?.requestedReasoning && lastTrace.requestedReasoning !== 'none'
        ? lastTrace.requestedReasoning
        : rollout?.reasoningEffort) ||
      'none';

    const workdir = (lastTrace?.workdir || rollout?.cwd || '').replace(/^\\\\\?\\/, '');
    const projectName = workdir ? path.basename(workdir) : '未指定目录';

    let mode = lastTrace?.mode || 'exec';
    if (traces.length > 1 || (rollout && rollout.turns.length > 1)) {
      mode = 'multi-turn';
    } else if (
      !lastTrace &&
      rollout?.turns[0]?.prompt?.toLowerCase().includes('review')
    ) {
      mode = 'review';
    }

    const totalTokens =
      rollout?.tokenUsage?.total_tokens ||
      traces.reduce((acc, t) => acc + (t.tokensUsed || 0), 0) ||
      null;

    // Build turns array combining rollout fidelity + trace spec metadata + live running turn
    const turns = [];
    if (rollout && rollout.turns.length > 0) {
      rollout.turns.forEach((rt, idx) => {
        const matchingTrace = traces[idx] || null;
        turns.push({
          turnIndex: idx + 1,
          mode: matchingTrace?.mode || (idx > 0 ? 'resume' : mode),
          timestamp: matchingTrace?.startedAt || rt.timestamp,
          prompt: matchingTrace?.cliPrompt || rt.prompt || '(无附加指令，直接读取规格书)',
          specFile: matchingTrace?.specFile || rt.specFile || null,
          specContent: matchingTrace?.specContent || rt.specContent || null,
          requestedReasoning: matchingTrace?.requestedReasoning || reasoningEffort,
          agentMessages: rt.agentMessages,
          toolActions: rt.toolActions,
          reasoningCount: rt.reasoningCount,
          turnStatus: 'completed',
        });
      });
      // If a new `resume` trace just started and hasn't landed in rollout.turns yet:
      if (traces.length > rollout.turns.length) {
        for (let i = rollout.turns.length; i < traces.length; i++) {
          const tr = traces[i];
          turns.push({
            turnIndex: i + 1,
            mode: tr.mode,
            timestamp: tr.startedAt,
            prompt: tr.cliPrompt || '(执行任务)',
            specFile: tr.specFile,
            specContent: tr.specContent,
            requestedReasoning: tr.requestedReasoning || reasoningEffort,
            agentMessages: tr.finalMessage
              ? [{ id: 'final', timestamp: tr.finishedAt || tr.updatedAt, text: tr.finalMessage }]
              : [],
            toolActions: [],
            reasoningCount: 0,
            turnStatus: tr.status,
            liveLog: tr.status === 'running' ? tr.liveLog : null,
          });
        }
      } else if (status === 'running' && turns.length > 0 && lastTrace) {
        turns[turns.length - 1].turnStatus = 'running';
        turns[turns.length - 1].liveLog = lastTrace.liveLog;
      }
    } else {
      // Pure trace-backed (e.g. --ephemeral or first second before rollout file opens)
      traces.forEach((tr, idx) => {
        turns.push({
          turnIndex: idx + 1,
          mode: tr.mode,
          timestamp: tr.startedAt,
          prompt: tr.cliPrompt || '(执行任务)',
          specFile: tr.specFile,
          specContent: tr.specContent,
          requestedReasoning: tr.requestedReasoning || reasoningEffort,
          agentMessages: tr.finalMessage
            ? [{ id: 'final', timestamp: tr.finishedAt || tr.updatedAt, text: tr.finalMessage }]
            : [],
          toolActions: [],
          reasoningCount: 0,
          turnStatus: tr.status,
          liveLog: tr.status === 'running' || !tr.finalMessage ? tr.liveLog : null,
        });
      });
    }

    const firstPrompt = turns[0]?.prompt || 'GPT 协同任务';
    const specTitleMatch = turns[0]?.specContent?.match(/^#\s+(.+)$/m);
    const title = specTitleMatch
      ? specTitleMatch[1].replace(/^Task Specification:\s*/i, '').trim()
      : firstPrompt.replace(/\s+/g, ' ').slice(0, 60);

    allItems.push({
      id,
      sessionId,
      title,
      status,
      mode,
      model,
      reasoningEffort,
      workdir,
      projectName,
      startedAt,
      updatedAt,
      durationMs: lastTrace?.durationMs || (updatedAt > startedAt ? updatedAt - startedAt : null),
      totalTokens,
      tokenUsage: rollout?.tokenUsage || null,
      turnCount: turns.length,
      turns,
    });
  }

  // Sort: running first, then newest updatedAt first
  allItems.sort((a, b) => {
    if (a.status === 'running' && b.status !== 'running') return -1;
    if (b.status === 'running' && a.status !== 'running') return 1;
    return b.updatedAt - a.updatedAt;
  });

  const limited = allItems.slice(0, 25);
  const summaries = limited.map((item) => ({
    id: item.id,
    sessionId: item.sessionId,
    title: item.title,
    status: item.status,
    mode: item.mode,
    model: item.model,
    reasoningEffort: item.reasoningEffort,
    projectName: item.projectName,
    startedAt: item.startedAt,
    updatedAt: item.updatedAt,
    totalTokens: item.totalTokens,
    turnCount: item.turnCount,
  }));

  const target =
    (selectedId && limited.find((x) => x.id === selectedId)) ||
    limited[0] ||
    null;

  return {
    serverTime: Date.now(),
    hasRunning: summaries.some((s) => s.status === 'running'),
    latestQuota: latestQuota
      ? {
          planType: latestQuota.plan_type || null,
          usedPercent: latestQuota.primary?.used_percent ?? null,
          resetsAt: latestQuota.primary?.resets_at ?? null,
        }
      : null,
    sessions: summaries,
    selectedSession: target,
  };
}

const server = new Server(
  { name: 'gpt-coder-monitor', version: '1.0.0' },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: 'GPT 通信透视面板',
      description: '实时展示 Antigravity 与 GPT/Codex 的提问提示词、架构规格书与多轮交互对话',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = fs.readFileSync(UI_HTML_PATH, 'utf8');
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: html,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'open_gpt_monitor',
      title: 'GPT 通信透视',
      description:
        '在 Antigravity 右侧边栏打开「GPT 通信透视」面板，实时查看 Antigravity 发送给 GPT/Codex 的完整提示词（Prompt + 架构规格书）、模型与推理强度以及 GPT 的多轮回复。每次调用 gpt-coder 前后均可打开或刷新该视图。',
      inputSchema: {
        type: 'object',
        properties: {
          selectedId: {
            type: 'string',
            description: '可选：指定聚焦的会话 ID；留空则自动展示最新或正在运行的通信会话。',
          },
        },
      },
      _meta: {
        ui: {
          resourceUri: APP_URI,
          visibility: ['model', 'app'],
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'GPT 通信透视' },
            { type: 'global', title: 'GPT 通信透视' },
          ],
        },
      },
    },
    {
      name: 'app_get_dashboard',
      title: 'Fetch live GPT communication traces',
      description: 'App-only polling endpoint returning live Antigravity <-> GPT prompt & response traces.',
      inputSchema: {
        type: 'object',
        properties: {
          selectedId: { type: 'string' },
        },
      },
      _meta: {
        ui: {
          visibility: ['app'],
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;
  if (name === 'open_gpt_monitor' || name === 'app_get_dashboard') {
    const dashboard = buildUnifiedDashboard(args?.selectedId || null);
    const activeSummary = dashboard.selectedSession
      ? `当前聚焦会话：「${dashboard.selectedSession.title}」（模型: ${dashboard.selectedSession.model}, 推理强度: ${dashboard.selectedSession.reasoningEffort}, 状态: ${dashboard.selectedSession.status}）`
      : '当前暂无 GPT 协同会话记录。';
    return {
      content: [
        {
          type: 'text',
          text:
            name === 'open_gpt_monitor'
              ? `已在右侧边栏打开「GPT 通信透视」面板（共发现 ${dashboard.sessions.length} 条通信会话）。${activeSummary}`
              : activeSummary,
        },
      ],
      structuredContent: dashboard,
    };
  }
  throw new Error(`Unknown tool: ${name}`);
});

const transport = new StdioServerTransport();
await server.connect(transport);
