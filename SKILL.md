---
name: gpt-coder
description: >-
  Architect-Worker collaboration workflow bridging Google Antigravity and GPT (via local OpenAI Codex CLI `codex exec`).
  Use this skill whenever the user wants Antigravity to act as the architect/planner/reviewer while delegating code writing, refactoring, unit test authoring, or adversarial cross-review to GPT / Codex (e.g., "让 GPT 写代码", "交给 GPT/Codex 实现", "梳理架构后用 GPT 开发", "让 GPT 做交叉审查", "用 GPT 高推理模式写", "delegate coding to GPT/Codex").
version: 1.1.0
---

# GPT Coder (Antigravity Architect + GPT/Codex Worker)

This skill orchestrates an **Architect + Worker** workflow between **Google Antigravity** (powered by Gemini) and **GPT** (powered by the local OpenAI `codex` CLI authenticated with a ChatGPT account or OpenAI API key):

- **Antigravity (Chief Architect & QA Lead)**: Owns global codebase exploration, requirement clarification, architecture design, task specification authoring, final `git diff` inspection, integration testing, and browser/UI acceptance.
- **GPT / Codex CLI (Implementation Worker & Cross-Reviewer)**: Executes well-scoped coding, refactoring, or adversarial code review tasks non-interactively via [run_codex.mjs](./scripts/run_codex.mjs).

---

## Mandatory Wrapper Rule (`run_codex.mjs`)

Resolve `<SKILL_DIR>` to the literal directory path containing this `SKILL.md` (use forward slashes on Windows, e.g. `C:/Users/<user>/.agents/skills/gpt-coder`, and avoid `$HOME` shell variables so prefix-based command auto-approval works cleanly).

**Always** invoke Codex through `<SKILL_DIR>/scripts/run_codex.mjs` instead of bare `codex`:

1. **Prevents Stdin Hang**: Agentic command runners often keep a piped `stdin` open, causing bare `codex exec` to hang indefinitely on `Reading additional input from stdin...`. `run_codex.mjs` explicitly closes `stdin` (or pipes `--prompt-file` as UTF-8 and immediately sends EOF).
2. **Prevents Windows Quoting / UTF-8 Corruption**: `run_codex.mjs` spawns `@openai/codex/bin/codex.js` directly with Node (`shell: false`), bypassing Windows `cmd.exe` batch quoting issues for CJK text, multiline specs, and TOML config overrides (`--reasoning`).
3. **Isolates Codex Desktop App Config**: Automatically passes `--ignore-user-config` on `exec`/`review` runs so desktop-only entries in `~/.codex/config.toml` (such as desktop-exclusive model identifiers or computer-use named pipes) never conflict with headless CLI runs, while still reusing `~/.codex` ChatGPT OAuth login. Pass `--keep-user-config` only if explicitly needed.
4. **Sandbox Execution Policy**: Because Codex reads credentials from `~/.codex` and connects to OpenAI servers, if Antigravity's default offline sandbox blocks `~/.codex` (`os error 5`) or network access, run **only** the `node <SKILL_DIR>/scripts/run_codex.mjs ...` command outside the sandbox (`BypassSandbox: true`), while keeping all spec writing, `git diff`, build, and test steps inside the standard sandbox.

---

## Natural-Language Model & Reasoning Effort Selection

Users can specify which **GPT model** and **reasoning intensity** they want directly in natural language. Translate their intent into `-m <MODEL>` and `--reasoning <LEVEL>` flags on `run_codex.mjs`:

### 1. Discovering Available Models (`--list-models`)
Whenever the user asks what GPT models or reasoning levels are available on their account (or if a requested model returns an unsupported-model error), run this zero-token local check:

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs --list-models
```

- **Typical Models**:
  - `gpt-6-luna` (Default fast & capable coding model, supported on both ChatGPT Free and Plus/Pro tiers)
  - `gpt-5.6-luna` (Legacy fast coding model)
  - `gpt-6.2-astra` (Flagship heavy coding model — requires ChatGPT Plus / Pro / Team tier)
- **Rule**: Omit `-m` unless the user asks for a specific model (e.g., *"用 gpt-6.2-astra"* / *"切换成 5.6-luna"*). When specified, pass `-m <model-slug>`.

### 2. Mapping Natural Language to `--reasoning <LEVEL>`
GPT-6 / GPT-5.6 models are unified adaptive reasoning models supporting `--reasoning <none|low|medium|high|xhigh|max>`:

| User's Natural-Language Expression | Flag to Pass | When to Recommend / Quota Impact |
| :--- | :--- | :--- |
| *(Unspecified / "快速写" / "省额度模式" / "关闭推理")* | *(Omit `--reasoning`, or `--reasoning none`)* | **Default**. Fastest response, lowest quota cost; best for routine UI, CRUD, configs, boilerplate. |
| *"轻量推理" / "低推理" / "low reasoning"* | `--reasoning low` | Light chain-of-thought check with minimal extra tokens. |
| *"标准推理" / "中等推理" / "开启推理" / "medium"* | `--reasoning medium` | Balanced reasoning for multi-file feature modules and unit test design. |
| *"深度推理" / "高推理" / "用推理模型仔细想" / "high"* | `--reasoning high` | **Best value for hard tasks**: complex algorithms, state machines, concurrency bugs, adversarial reviews. |
| *"超强推理" / "极高推理" / "xhigh"* | `--reasoning xhigh` | Very deep multi-step reasoning; high hidden reasoning token usage. |
| *"极限推理" / "拉满推理强度" / "max"* | `--reasoning max` | Maximum thinking budget; reserve for hardest architectural debugging (consumes quota rapidly). |

- Always echo the chosen model and reasoning level briefly to the user when dispatching (e.g., *"正在调用 GPT (`gpt-6-luna`, 推理强度: `high`) 执行编码任务..."*).

---

## Pre-flight Check (First Run in a Session)

Verify that OpenAI Codex CLI is installed and authenticated:

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs login status
```

- Expect `Logged in using ChatGPT` (or API key status).
- If Codex CLI is not installed: `npm install -g @openai/codex`.
- If not logged in: run `codex login` so the user can complete browser OAuth once.

---

## Standard Workflow: Antigravity Plans -> GPT Codes -> Antigravity Verifies

### Step 1: Architecture Discovery & Spec Authoring (Antigravity)

1. Explore the relevant project files and align with the user on architecture and requirements if anything is ambiguous.
2. Write a clear, self-contained **Task Specification** inside the target project directory at:
   `<project-root>/.agents/specs/<task-slug>.md`
   Follow [spec-template.md](./resources/spec-template.md):
   - Exact files to create or modify (and what is **out of scope**).
   - Data structures, function/API signatures, and existing helpers to reuse.
   - Edge cases and verification commands.

### Step 2: Dispatch Coding Task to GPT

1. **Auto-Open Side Pane UI (if `gpt-coder-monitor` plugin is active)**: If the `open_gpt_monitor` MCP tool (e.g. `mcp_gpt-coder-monitor_gpt-coder-monitor_open_gpt_monitor` or `open_gpt_monitor`) is available in your tool list, call it right before or alongside dispatching `run_codex.mjs` so the user's right-hand **「GPT 通信透视」** Side Pane opens automatically and streams the live prompt, specification, and GPT response.
2. Pass the spec file via `--prompt-file`, along with any requested `--reasoning <LEVEL>` and `-m <MODEL>`:

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs exec --reasoning high -C "<PROJECT_ROOT>" -s workspace-write --approve-for-me -o "<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md" --prompt-file "<PROJECT_ROOT>/.agents/specs/<task-slug>.md" "Implement every requirement in the attached specification strictly within the stated scope, verify syntax/tests locally, and summarize your changes."
```
*(Omit `--reasoning high` when the user prefers default fast/quota-saving execution, or replace `high` with the user's requested level; add `-m <MODEL>` if a specific model was requested.)*

**Key Flags (`codex-cli 0.177.0+` + `run_codex.mjs`)**:
- `--reasoning <none|low|medium|high|xhigh|max>` (alias `-r`): Wrapper flag setting `model_reasoning_effort` safely without shell quote stripping.
- `-m "<MODEL>"`: *(Optional)* Explicit GPT model slug (e.g., `gpt-6-luna`, `gpt-6.2-astra`).
- `--list-models`: Wrapper flag listing locally cached models and supported reasoning levels for the current account.
- `-C "<PROJECT_ROOT>"`: Sets the working root directory for Codex.
- `-s workspace-write`: Grants Codex file write access restricted to the project workspace.
- `--approve-for-me`: Automatically handles approval routing inside the `workspace-write` sandbox without interactive TUI prompts.
- `--skip-git-repo-check`: **Add this flag** whenever `<PROJECT_ROOT>` is not yet initialized as a Git repository.
- `-o "<FILE>"`: Saves GPT's final completion report cleanly to a file for Antigravity to inspect.
- `--prompt-file "<SPEC_FILE>"`: Wrapper flag that pipes the UTF-8 spec into Codex's `<stdin>` block and closes `stdin` immediately.
- **Timeout**: Coding tasks (especially at `high`/`xhigh`/`max` reasoning) typically take 30–240 seconds. Set `WaitMsBeforeAsync: 10000` and `NotificationTimeoutSeconds: 240` on `run_command`.

### Step 3: Architectural Review & Acceptance (Antigravity)

Once `run_codex.mjs` completes, **never trust GPT's summary blindly**:

1. Read `<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md`.
2. Inspect actual changes via `git status` / `git diff` (or `read_file` if not a Git repo).
3. Run tests, typechecks, or linters locally; for web UI changes, start the local server and delegate interactive visual verification to Antigravity's `browser` subagent.
4. **If rework is needed**: Send targeted review feedback back into the **same GPT session** so it retains full context (you may also adjust `--reasoning` or `-m` on resume):
   ```powershell
   node <SKILL_DIR>/scripts/run_codex.mjs exec --reasoning medium -C "<PROJECT_ROOT>" -s workspace-write --approve-for-me -o "<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md" resume --last "<Specific review findings and exact fixes required>"
   ```
   *(Add `--skip-git-repo-check` after `--approve-for-me` if outside a Git repo.)*

---

## Bonus Workflow: Adversarial Cross-Review by GPT

When Antigravity (or the user) writes code and wants GPT to perform an independent "second-opinion" bug/security review on uncommitted Git changes (defaults well to `--reasoning high` when the user asks for a deep review):

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs exec --reasoning high -C "<PROJECT_ROOT>" review --uncommitted -o "<PROJECT_ROOT>/.agents/specs/gpt-review.md" "Focus on architectural regressions, edge cases, concurrency/state bugs, and security issues."
```

Read `gpt-review.md`, evaluate which findings are valid, and present a synthesized report (or apply fixes) for the user.
