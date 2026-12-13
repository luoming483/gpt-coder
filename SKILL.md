---
name: gpt-coder
description: >-
  Architect-Worker collaboration workflow bridging Google Antigravity and GPT (via local OpenAI Codex CLI `codex exec`).
  Use this skill whenever the user wants Antigravity to act as the architect/planner/reviewer while delegating code writing, refactoring, unit test authoring, or adversarial cross-review to GPT / Codex (e.g., "让 GPT 写代码", "交给 GPT/Codex 实现", "梳理架构后用 GPT 开发", "让 GPT 做交叉审查", "delegate coding to GPT/Codex").
version: 1.0.0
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
2. **Prevents Windows Quoting / UTF-8 Corruption**: `run_codex.mjs` spawns `@openai/codex/bin/codex.js` directly with Node (`shell: false`), bypassing Windows `cmd.exe` batch quoting issues for CJK text and multiline specs.
3. **Isolates Codex Desktop App Config**: Automatically passes `--ignore-user-config` on `exec`/`review` runs so desktop-only entries in `~/.codex/config.toml` (such as desktop-exclusive model identifiers or computer-use named pipes) never conflict with headless CLI runs, while still reusing `~/.codex` ChatGPT OAuth login. Pass `--keep-user-config` only if explicitly needed.
4. **Sandbox Execution Policy**: Because Codex reads credentials from `~/.codex` and connects to OpenAI servers, if Antigravity's default offline sandbox blocks `~/.codex` (`os error 5`) or network access, run **only** the `node <SKILL_DIR>/scripts/run_codex.mjs ...` command outside the sandbox (`BypassSandbox: true`), while keeping all spec writing, `git diff`, build, and test steps inside the standard sandbox.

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

Pass the spec file directly via `--prompt-file` so even large CJK/multiline specs are delivered cleanly:

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs exec -C "<PROJECT_ROOT>" -s workspace-write --approve-for-me -o "<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md" --prompt-file "<PROJECT_ROOT>/.agents/specs/<task-slug>.md" "Implement every requirement in the attached specification strictly within the stated scope, verify syntax/tests locally, and summarize your changes."
```

**Key Flags (`codex-cli 0.177.0+`)**:
- `-C "<PROJECT_ROOT>"`: Sets the working root directory for Codex.
- `-s workspace-write`: Grants Codex file write access restricted to the project workspace.
- `--approve-for-me`: Automatically handles approval routing inside the `workspace-write` sandbox without interactive TUI prompts.
- `--skip-git-repo-check`: **Add this flag** whenever `<PROJECT_ROOT>` is not yet initialized as a Git repository.
- `-o "<FILE>"`: Saves GPT's final completion report cleanly to a file for Antigravity to inspect.
- `--prompt-file "<SPEC_FILE>"`: Wrapper flag that pipes the UTF-8 spec into Codex's `<stdin>` block and closes `stdin` immediately.
- `-m "<MODEL>"`: *(Optional)* Only pass if the user explicitly requests a specific GPT/Codex model; otherwise omit to use the CLI's ChatGPT-account default.
- **Timeout**: Coding tasks typically take 30–180 seconds. Set `WaitMsBeforeAsync: 10000` and `NotificationTimeoutSeconds: 180` on `run_command`.

### Step 3: Architectural Review & Acceptance (Antigravity)

Once `run_codex.mjs` completes, **never trust GPT's summary blindly**:

1. Read `<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md`.
2. Inspect actual changes via `git status` / `git diff` (or `read_file` if not a Git repo).
3. Run tests, typechecks, or linters locally; for web UI changes, start the local server and delegate interactive visual verification to Antigravity's `browser` subagent.
4. **If rework is needed**: Send targeted review feedback back into the **same GPT session** so it retains full context:
   ```powershell
   node <SKILL_DIR>/scripts/run_codex.mjs exec -C "<PROJECT_ROOT>" -s workspace-write --approve-for-me -o "<PROJECT_ROOT>/.agents/specs/<task-slug>-result.md" resume --last "<Specific review findings and exact fixes required>"
   ```
   *(Add `--skip-git-repo-check` after `--approve-for-me` if outside a Git repo.)*

---

## Bonus Workflow: Adversarial Cross-Review by GPT

When Antigravity (or the user) writes code and wants GPT to perform an independent "second-opinion" bug/security review on uncommitted Git changes:

```powershell
node <SKILL_DIR>/scripts/run_codex.mjs exec -C "<PROJECT_ROOT>" review --uncommitted -o "<PROJECT_ROOT>/.agents/specs/gpt-review.md" "Focus on architectural regressions, edge cases, concurrency/state bugs, and security issues."
```

Read `gpt-review.md`, evaluate which findings are valid, and present a synthesized report (or apply fixes) for the user.
