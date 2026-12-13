# gpt-coder

**Google Antigravity (Architect & QA) + OpenAI GPT/Codex (Implementation Worker) Collaborative Skill**

`gpt-coder` 是一个专为 **Google Antigravity** 打造的跨模型协同 Agent Skill。它将 **Antigravity 的超长上下文架构规划、多模态需求对齐与浏览器端到端验收能力**，与 **OpenAI Codex CLI (`@openai/codex`) 的沙箱代码编写与对抗性代码审查能力** 无缝结合，直接复用你的 **ChatGPT Plus / Pro / Team 会员账号**，无需额外按量付费 API Key。

---

## 核心工作流（Architect + Worker 模式）

```mermaid
flowchart LR
    U["用户 (需求/设计稿)"] --> A["Antigravity (总架构师)"]
    A -->|"1. 梳理架构 & 生成规格书<br/>.agents/specs/task.md"| S["任务契约 (Spec)"]
    S -->|"2. run_codex.mjs 无头派发"| G["GPT / Codex CLI (编码与单测)"]
    G -->|"3. 修改工作区代码 & 输出报告"| A
    A -->|"4. git diff 审查 + 测试 + 浏览器 UI 验收"| V{"验收通过?"}
    V -->|"否: resume --last 精准返工"| G
    V -->|"是"| D["交付结果"]
```

### 解决了哪些工程痛点？
1. **主对话上下文隔离**：繁琐的局部编码试错在独立的 Codex 子进程中完成，保持 Antigravity 主会话专注于全局架构与验收标准。
2. **异构模型交叉验证**：Gemini 负责顶层设计与结果验收，GPT 负责具体实现或独立 `review --uncommitted` 挑刺，大幅降低同源模型思维盲区。
3. **跨平台（尤其是 Windows）无头调用防踩坑**：内置 [`scripts/run_codex.mjs`](./scripts/run_codex.mjs) 封装器，自动解决：
   - Agent 运行器打开管道导致 `codex exec` 卡死在 `Reading additional input from stdin...` 的问题；
   - Windows `cmd.exe` 批处理导致中文与多行规格书转义乱码的问题；
   - 本地同时安装微软商店版 **Codex 桌面端** 时，`~/.codex/config.toml` 中桌面专属模型/命名管道配置与命令行冲突的问题（自动注入 `--ignore-user-config` 隔离配置，同时保留 ChatGPT OAuth 登录态）。

---

## 快速安装

### 前置条件
1. 已安装 Node.js（建议 v20+）。
2. 全局安装 OpenAI 官方 Codex CLI 并使用 ChatGPT 账号登录：
   ```bash
   npm install -g @openai/codex
   codex login
   ```

### 方式一：通过 `skills` CLI 一键全局安装（推荐）
```bash
npx skills add luoming483/gpt-coder -g
```

### 方式二：手动克隆到全局 Skills 目录
```bash
# Windows (PowerShell)
git clone https://github.com/luoming483/gpt-coder.git "$HOME/.agents/skills/gpt-coder"

# macOS / Linux
git clone https://github.com/luoming483/gpt-coder.git ~/.agents/skills/gpt-coder
```

---

## 使用示例

安装完成后，在 Antigravity 中直接用自然语言下达指令即可自动触发：

- **架构梳理 + 委派 GPT 编码 + 闭环验收**：
  > “帮我梳理一下这个项目的鉴权模块架构，确认方案后交给 GPT 把代码写出来，你负责检查 `git diff` 并跑测试验收。”

- **对抗性交叉代码审查（Second Opinion）**：
  > “让 GPT 对当前未提交的变更做一次交叉代码审查，重点排查边界条件和并发隐患。”

---

## 目录结构

```text
gpt-coder/
├── SKILL.md                     # Antigravity 技能主指令文件
├── scripts/
│   └── run_codex.mjs            # 跨平台防卡死、防配置冲突的 Codex CLI 无头调用器
├── resources/
│   └── spec-template.md         # 架构师下发给 GPT 的标准化工程规格书模板
├── LICENSE                      # MIT License
└── README.md
```

## License

[MIT](./LICENSE)
