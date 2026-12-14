import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { z } from 'zod';

const app = new App({ name: 'GPT 通信透视', version: '1.0.0' }, {});

let state = {
  dashboard: null,
  selectedId: null,
  userPinnedSelection: false,
  expandAllSpecs: false,
  expandedKeys: new Set(),
  lastRenderFingerprint: '',
  isPolling: false,
  pollTimer: null,
  connected: false,
};

function copyTextSafe(text, btnEl) {
  const showCopied = () => {
    if (!btnEl) return;
    const orig = btnEl.textContent;
    btnEl.textContent = '✓ 已复制';
    btnEl.classList.add('copied');
    setTimeout(() => {
      btnEl.textContent = orig;
      btnEl.classList.remove('copied');
    }, 1400);
  };

  const fallbackCopy = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      showCopied();
    } catch {
      // ignore
    }
    document.body.removeChild(ta);
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(showCopied).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
}

async function openWorkspaceFile(winOrPosixPath) {
  if (!winOrPosixPath) return;
  const normalized = winOrPosixPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const uri = `file:///${normalized}`;
  try {
    await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: { tabType: 'fileView', uri },
      },
      z.object({ isError: z.boolean().optional() }).passthrough()
    );
  } catch {
    // Host surface may not support toggle-aux-pane (e.g. global view)
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderFormattedText(raw) {
  if (!raw) return '';
  // Split fenced code blocks ```lang ... ```
  const parts = String(raw).split(/(```[\s\S]*?```)/g);
  return parts
    .map((part) => {
      if (part.startsWith('```') && part.endsWith('```')) {
        const inner = part.slice(3, -3);
        const firstNewline = inner.indexOf('\n');
        let lang = '';
        let code = inner;
        if (firstNewline !== -1 && firstNewline < 24 && !/\s/.test(inner.slice(0, firstNewline).trim())) {
          lang = inner.slice(0, firstNewline).trim();
          code = inner.slice(firstNewline + 1);
        }
        return `<div class="code-block">${
          lang ? `<div class="code-lang">${escapeHtml(lang)}</div>` : ''
        }<pre><code>${escapeHtml(code.replace(/^\r?\n|\r?\n$/g, ''))}</code></pre></div>`;
      }
      // Escape HTML, then format headings, bold, inline code, and line breaks
      const lines = part.split(/\r?\n/);
      const htmlLines = lines.map((line) => {
        let esc = escapeHtml(line);
        // Inline code `...`
        esc = esc.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
        // Bold **...**
        esc = esc.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

        if (/^###\s+/.test(esc)) {
          return `<div class="md-h3">${esc.replace(/^###\s+/, '')}</div>`;
        }
        if (/^##\s+/.test(esc)) {
          return `<div class="md-h2">${esc.replace(/^##\s+/, '')}</div>`;
        }
        if (/^#\s+/.test(esc)) {
          return `<div class="md-h1">${esc.replace(/^#\s+/, '')}</div>`;
        }
        if (/^\s*[-*]\s+/.test(esc)) {
          return `<div class="md-li">• ${esc.replace(/^\s*[-*]\s+/, '')}</div>`;
        }
        if (/^\s*\d+\.\s+/.test(esc)) {
          return `<div class="md-li">${esc}</div>`;
        }
        if (esc.trim() === '') {
          return '<div class="md-spacer"></div>';
        }
        return `<div class="md-p">${esc}</div>`;
      });
      return htmlLines.join('');
    })
    .join('');
}

function formatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatTokens(num) {
  if (!num && num !== 0) return null;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(num);
}

function formatDuration(ms) {
  if (!ms || ms < 0) return null;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function modeLabel(mode) {
  if (mode === 'review') return '交叉审查';
  if (mode === 'resume') return '返工追问';
  if (mode === 'multi-turn') return '多轮协作';
  return '架构派工';
}

function statusBadgeHtml(status) {
  if (status === 'running') {
    return `<span class="badge badge-running"><span class="pulse-dot"></span>实时交互中</span>`;
  }
  if (status === 'failed') {
    return `<span class="badge badge-failed">✕ 执行异常</span>`;
  }
  return `<span class="badge badge-done">✓ 已完成</span>`;
}

function computeFingerprint(dash) {
  if (!dash) return 'empty';
  const s = dash.selectedSession;
  const lastTurn = s?.turns?.[s.turns.length - 1];
  return JSON.stringify({
    selId: s?.id || null,
    status: s?.status || null,
    updatedAt: s?.updatedAt || 0,
    turnCount: s?.turns?.length || 0,
    msgCount: s?.turns?.reduce((a, t) => a + (t.agentMessages?.length || 0), 0) || 0,
    toolCount: s?.turns?.reduce((a, t) => a + (t.toolActions?.length || 0), 0) || 0,
    liveLen: lastTurn?.liveLog?.length || 0,
    expandAll: state.expandAllSpecs,
    listSig: (dash.sessions || []).map((x) => `${x.id}:${x.status}:${x.turnCount}`).join('|'),
  });
}

function renderApp(force = false) {
  const root = document.getElementById('app');
  if (!root) return;
  const dash = state.dashboard;

  if (!dash) {
    root.innerHTML = `<div class="empty-state"><div class="spinner"></div><div>正在连接 GPT 通信透视服务...</div></div>`;
    return;
  }

  const fp = computeFingerprint(dash);
  if (!force && fp === state.lastRenderFingerprint) {
    return;
  }
  state.lastRenderFingerprint = fp;

  const prevScrollTop = document.scrollingElement?.scrollTop || 0;
  const sessions = dash.sessions || [];
  const sel = dash.selectedSession;
  const runningSession = sessions.find((x) => x.status === 'running');

  let html = '';

  // Top Header & Session Switcher
  html += `<header class="topbar">
    <div class="topbar-row">
      <div class="brand">
        <span class="brand-dot ${dash.hasRunning ? 'live' : ''}"></span>
        <span class="brand-title">Antigravity ↔ GPT 通信透视</span>
      </div>
      <div class="topbar-actions">
        <label class="toggle-label" title="勾选后默认展开每一次调用附带的完整 Markdown 规格书">
          <input type="checkbox" id="chk-expand-all" ${state.expandAllSpecs ? 'checked' : ''} />
          <span>全展开规格书</span>
        </label>
        <button class="icon-btn" id="btn-refresh" title="立即刷新">↻</button>
      </div>
    </div>`;

  if (sessions.length > 0) {
    html += `<div class="selector-row">
      <select id="session-select" class="session-select">
        ${sessions
          .map((item) => {
            const icon = item.status === 'running' ? '⚡ ' : item.status === 'failed' ? '✕ ' : '✓ ';
            const tag = `[${modeLabel(item.mode)}]`;
            const selectedAttr = sel && item.id === sel.id ? 'selected' : '';
            return `<option value="${escapeHtml(item.id)}" ${selectedAttr}>${icon}${tag} ${escapeHtml(
              item.projectName
            )} · ${escapeHtml(item.title)} (${formatTime(item.startedAt)})</option>`;
          })
          .join('')}
      </select>
    </div>`;
  }

  if (runningSession && sel && runningSession.id !== sel.id) {
    html += `<div class="live-alert" id="btn-jump-running" data-target-id="${escapeHtml(runningSession.id)}">
      <span class="pulse-dot"></span>
      <span>检测到新的 GPT 任务正在实时运行：「${escapeHtml(runningSession.title)}」— 点击立即查看</span>
    </div>`;
  }

  html += `</header>`;

  if (!sel) {
    html += `<main class="empty-state">
      <div class="empty-icon">💬</div>
      <div class="empty-title">暂无 GPT 协同会话记录</div>
      <div class="empty-desc">当你在对话中让 Antigravity 调用 <code>gpt-coder</code> 编写或审查代码时，这里会实时展示发送给 GPT 的完整提示词、架构规格书与多轮回复。</div>
    </main>`;
    root.innerHTML = html;
    bindEvents();
    return;
  }

  // Metadata Strip
  const reasoningActive = sel.reasoningEffort && sel.reasoningEffort !== 'none';
  const tokStr = formatTokens(sel.totalTokens);
  const durStr = formatDuration(sel.durationMs);
  const quota = dash.latestQuota;

  html += `<section class="meta-bar">
    ${statusBadgeHtml(sel.status)}
    <span class="pill pill-model" title="实际调用的 GPT 模型">🤖 ${escapeHtml(sel.model)}</span>
    <span class="pill ${reasoningActive ? 'pill-reasoning-on' : 'pill-reasoning-off'}" title="推理思考强度 (model_reasoning_effort)">
      🧠 推理: ${escapeHtml(sel.reasoningEffort || 'none')}
    </span>
    <span class="pill" title="${escapeHtml(sel.workdir || '')}">📁 ${escapeHtml(sel.projectName)}</span>
    ${tokStr ? `<span class="pill" title="累计消耗 Tokens">🪙 ${tokStr} tokens</span>` : ''}
    ${durStr ? `<span class="pill">⏱ ${durStr}</span>` : ''}
    ${
      quota && quota.usedPercent !== null
        ? `<span class="pill pill-quota" title="账号等级: ${escapeHtml(quota.planType || 'unknown')}">📊 周期额度已用 ${quota.usedPercent}%</span>`
        : ''
    }
  </section>`;

  // Main Chat Timeline
  html += `<main class="timeline">`;

  sel.turns.forEach((turn, idx) => {
    const turnKeyPrefix = `${sel.id}:t${idx}`;
    const specExpandKey = `${turnKeyPrefix}:spec`;
    const toolsExpandKey = `${turnKeyPrefix}:tools`;
    const liveExpandKey = `${turnKeyPrefix}:live`;

    const isSpecOpen =
      state.expandAllSpecs ||
      state.expandedKeys.has(specExpandKey) ||
      (turn.specContent && turn.specContent.length <= 600);
    const isToolsOpen = state.expandedKeys.has(toolsExpandKey);
    const isLiveOpen = state.expandedKeys.has(liveExpandKey) || turn.turnStatus === 'running';

    const turnBadge =
      idx === 0
        ? turn.mode === 'review'
          ? '发起交叉审查'
          : '第 1 轮架构派工'
        : `第 ${idx + 1} 轮返工 / 追问`;

    // 1. ANTIGRAVITY PROMPT BUBBLE
    html += `<article class="bubble bubble-agy">
      <div class="bubble-header">
        <div class="role-info">
          <span class="role-avatar agy-avatar">A</span>
          <span class="role-name">Antigravity</span>
          <span class="role-arrow">→ GPT</span>
          <span class="turn-tag">${escapeHtml(turnBadge)}</span>
        </div>
        <div class="bubble-tools">
          <span class="time-label">${formatTime(turn.timestamp)}</span>
          <button class="mini-btn btn-copy" data-copy-type="prompt" data-turn-idx="${idx}">复制提问</button>
        </div>
      </div>

      <div class="prompt-section">
        <div class="section-caption">🎯 发送的核心指令提示词 (CLI Prompt)</div>
        <div class="prompt-box">${renderFormattedText(turn.prompt)}</div>
      </div>`;

    if (turn.specContent) {
      const specFileName = turn.specFile ? turn.specFile.split(/[\\/]/).pop() : 'stdin 规格书';
      html += `<div class="spec-card">
        <div class="spec-header" data-toggle-key="${escapeHtml(specExpandKey)}">
          <div class="spec-title-wrap">
            <span class="chevron">${isSpecOpen ? '▾' : '▸'}</span>
            <span class="spec-icon">📄</span>
            <span class="spec-title">附带架构规格书提示词：<code>${escapeHtml(specFileName)}</code></span>
            <span class="spec-size">${turn.specContent.length.toLocaleString()} 字</span>
          </div>
          <div class="spec-actions">
            ${
              turn.specFile
                ? `<button class="mini-btn btn-open-file" data-file-path="${escapeHtml(turn.specFile)}" title="在编辑器标签页中打开规格书文件">打开文件</button>`
                : ''
            }
            <button class="mini-btn btn-copy" data-copy-type="spec" data-turn-idx="${idx}">复制规格书</button>
          </div>
        </div>
        ${
          isSpecOpen
            ? `<div class="spec-body">${renderFormattedText(turn.specContent)}</div>`
            : ''
        }
      </div>`;
    }

    html += `</article>`;

    // 2. GPT RESPONSE BUBBLE
    const msgs = turn.agentMessages || [];
    const hasToolsOrReasoning = (turn.toolActions && turn.toolActions.length > 0) || turn.reasoningCount > 0;

    html += `<article class="bubble bubble-gpt">
      <div class="bubble-header">
        <div class="role-info">
          <span class="role-avatar gpt-avatar">G</span>
          <span class="role-name">GPT / Codex</span>
          <span class="turn-tag gpt-tag">${escapeHtml(sel.model)}${
            turn.requestedReasoning && turn.requestedReasoning !== 'none'
              ? ` · 推理:${escapeHtml(turn.requestedReasoning)}`
              : ''
          }</span>
        </div>
        <div class="bubble-tools">
          ${
            msgs.length > 0
              ? `<button class="mini-btn btn-copy" data-copy-type="reply" data-turn-idx="${idx}">复制回复</button>`
              : ''
          }
        </div>
      </div>`;

    if (hasToolsOrReasoning) {
      const parts = [];
      if (turn.reasoningCount > 0) parts.push(`💭 深度思考 ${turn.reasoningCount} 段`);
      if (turn.toolActions?.length > 0) parts.push(`⚙️ 执行了 ${turn.toolActions.length} 次文件/终端操作`);
      html += `<div class="activity-strip">
        <div class="activity-header" data-toggle-key="${escapeHtml(toolsExpandKey)}">
          <span>${turn.toolActions?.length > 0 ? (isToolsOpen ? '▾ ' : '▸ ') : ''}${parts.join(' · ')}</span>
          ${turn.toolActions?.length > 0 ? `<span class="activity-hint">${isToolsOpen ? '收起明细' : '查看动作明细'}</span>` : ''}
        </div>
        ${
          isToolsOpen && turn.toolActions?.length > 0
            ? `<ul class="tool-list">${turn.toolActions
                .map((act) => `<li><code>${escapeHtml(act)}</code></li>`)
                .join('')}</ul>`
            : ''
        }
      </div>`;
    }

    if (msgs.length > 0) {
      msgs.forEach((m, mIdx) => {
        const isFinal = mIdx === msgs.length - 1 && turn.turnStatus !== 'running';
        const caption =
          msgs.length > 1
            ? isFinal
              ? '✅ GPT 最终交工回复'
              : `💬 中间思考与执行播报 #${mIdx + 1}`
            : '';
        html += `<div class="gpt-msg-block ${isFinal ? 'final-msg' : 'step-msg'}">
          ${caption ? `<div class="msg-step-caption">${caption}</div>` : ''}
          <div class="gpt-msg-body">${renderFormattedText(m.text)}</div>
        </div>`;
      });
    }

    if (turn.turnStatus === 'running') {
      html += `<div class="running-box">
        <div class="running-title">
          <span class="spinner-sm"></span>
          <span>GPT 正在阅读提示词并执行任务中（每 1.2 秒自动同步）...</span>
        </div>
        ${
          turn.liveLog
            ? `<div class="live-log-card">
                <div class="live-log-header" data-toggle-key="${escapeHtml(liveExpandKey)}">
                  <span>${isLiveOpen ? '▾' : '▸'} 实时底层输出流 (Live Stream)</span>
                </div>
                ${isLiveOpen ? `<pre class="live-log-pre">${escapeHtml(turn.liveLog.slice(-4000))}</pre>` : ''}
              </div>`
            : ''
        }
      </div>`;
    } else if (msgs.length === 0) {
      html += `<div class="gpt-empty-note">${
        turn.liveLog
          ? `<pre class="live-log-pre">${escapeHtml(turn.liveLog.slice(-3000))}</pre>`
          : '（该轮未返回文本回复）'
      }</div>`;
    }

    html += `</article>`;
  });

  html += `</main>`;
  root.innerHTML = html;
  bindEvents();

  if (document.scrollingElement && prevScrollTop > 0) {
    document.scrollingElement.scrollTop = prevScrollTop;
  }
}

function bindEvents() {
  const chkExpand = document.getElementById('chk-expand-all');
  if (chkExpand) {
    chkExpand.onchange = (e) => {
      state.expandAllSpecs = Boolean(e.target.checked);
      renderApp(true);
    };
  }

  const btnRefresh = document.getElementById('btn-refresh');
  if (btnRefresh) {
    btnRefresh.onclick = () => pollDashboard(true);
  }

  const selEl = document.getElementById('session-select');
  if (selEl) {
    selEl.onchange = (e) => {
      state.selectedId = e.target.value;
      state.userPinnedSelection = true;
      pollDashboard(true);
    };
  }

  const jumpBtn = document.getElementById('btn-jump-running');
  if (jumpBtn) {
    jumpBtn.onclick = () => {
      state.selectedId = jumpBtn.getAttribute('data-target-id');
      state.userPinnedSelection = false;
      pollDashboard(true);
    };
  }

  document.querySelectorAll('[data-toggle-key]').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('button')) return;
      const key = el.getAttribute('data-toggle-key');
      if (!key) return;
      if (state.expandedKeys.has(key)) {
        state.expandedKeys.delete(key);
      } else {
        state.expandedKeys.add(key);
      }
      renderApp(true);
    };
  });

  document.querySelectorAll('.btn-open-file').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const fp = btn.getAttribute('data-file-path');
      openWorkspaceFile(fp);
    };
  });

  document.querySelectorAll('.btn-copy').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const sel = state.dashboard?.selectedSession;
      if (!sel) return;
      const idx = Number(btn.getAttribute('data-turn-idx') || '0');
      const turn = sel.turns?.[idx];
      if (!turn) return;
      const kind = btn.getAttribute('data-copy-type');
      let text = '';
      if (kind === 'prompt') {
        text = turn.specContent
          ? `${turn.prompt}\n\n---\n[Attached Spec]\n${turn.specContent}`
          : turn.prompt;
      } else if (kind === 'spec') {
        text = turn.specContent || '';
      } else if (kind === 'reply') {
        text = (turn.agentMessages || []).map((m) => m.text).join('\n\n---\n\n');
      }
      copyTextSafe(text, btn);
    };
  });
}

async function pollDashboard(forceRender = false) {
  if (!state.connected || state.isPolling) return;
  state.isPolling = true;
  try {
    const reqId = state.userPinnedSelection ? state.selectedId : null;
    const res = await app.callServerTool({
      name: 'app_get_dashboard',
      arguments: reqId ? { selectedId: reqId } : {},
    });
    if (res?.structuredContent) {
      const nextDash = res.structuredContent;
      // Auto-follow if a brand-new running session starts and user wasn't already inspecting it
      const running = (nextDash.sessions || []).find((s) => s.status === 'running');
      if (running && !state.userPinnedSelection) {
        state.selectedId = running.id;
      } else if (nextDash.selectedSession && !state.selectedId) {
        state.selectedId = nextDash.selectedSession.id;
      }
      state.dashboard = nextDash;
      renderApp(forceRender);
    }
  } catch {
    // View might be closing or server restarting; ignore quietly
  } finally {
    state.isPolling = false;
    scheduleNextPoll();
  }
}

function scheduleNextPoll() {
  if (state.pollTimer) clearTimeout(state.pollTimer);
  const interval = state.dashboard?.hasRunning ? 1200 : 2800;
  state.pollTimer = setTimeout(() => pollDashboard(false), interval);
}

// Register MCP App lifecycle handlers BEFORE connect()
app.ontoolinput = () => {
  renderApp();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state.dashboard = result.structuredContent;
    if (state.dashboard.selectedSession) {
      state.selectedId = state.dashboard.selectedSession.id;
    }
    renderApp(true);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function boot() {
  renderApp();
  await app.connect();
  state.connected = true;
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  // Fetch immediately in case view was opened from "+" menu / global entrypoint with empty wait
  await pollDashboard(true);
}

boot();
