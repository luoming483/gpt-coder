# gpt-coder

**Google Antigravity (Architect & QA) + OpenAI GPT/Codex (Implementation Worker) Collaborative Skill**

`gpt-coder` 是一个专为 **Google Antigravity** 打造的跨模型协同 Agent Skill。它将 **Antigravity 的超长上下文架构规划、多模态需求对齐与浏览器端到端验收能力**，与 **OpenAI Codex CLI (`@openai/codex`) 的沙箱代码编写与对抗性代码审查能力** 无缝结合，直接复用你的 **ChatGPT 账号（支持 Free / Plus / Pro / Team）**，无需额外配置按量付费 API Key。

---

## 核心工作流（Architect + Worker 模式）

```mermaid
flowchart LR
    U["用户 (自然语言指定需求 / 模型 / 推理强度)"] --> A["Antigravity (总架构师)"]
    A -->|"1. 梳理架构 & 生成规格书<br/>.agents/specs/task.md"| S["任务契约 (Spec)"]
    S -->|"2. run_codex.mjs (-m / --reasoning)"| G["GPT / Codex CLI (自适应推理编码)"]
    G -->|"3. 修改工作区代码 & 输出报告"| A
    A -->|"4. git diff 审查 + 测试 + 浏览器 UI 验收"| V{"验收通过?"}
    V -->|"否: resume --last 精准返工"| G
    V -->|"是"| D["交付结果"]
```

### 亮点特性
1. **自然语言直选 GPT 模型与推理深度（Reasoning Effort）**：
   直接在对话中口头指定模型（如 `gpt-6-luna`、`gpt-6.2-astra`）及 **5 档思维链推理强度**（`low` / `medium` / `high` / `xhigh` / `max`），Antigravity 自动映射到底层 `--reasoning` 与 `-m` 参数，彻底避免 Shell 嵌套引号转义失败。
2. **主对话上下文隔离**：繁琐的局部编码试错在独立的 Codex 子进程中完成，保持 Antigravity 主会话专注于全局架构与验收标准。
3. **异构模型交叉验证**：Gemini 负责顶层设计与结果验收，GPT 负责具体实现或独立 `review --uncommitted` 挑刺，大幅降低同源模型思维盲区。
4. **跨平台（尤其是 Windows）无头调用防踩坑**：内置 [`scripts/run_codex.mjs`](./scripts/run_codex.mjs) 封装器，自动解决：
   - Agent 运行器打开管道导致 `codex exec` 卡死在 `Reading additional input from stdin...` 的问题；
   - Windows `cmd.exe` 批处理导致中文、多行规格书及 TOML 配置引号被吞的问题；
   - 本地同时安装微软商店版 **Codex 桌面端** 时，`~/.codex/config.toml` 中桌面专属配置与命令行冲突的问题（自动注入 `--ignore-user-config` 隔离配置，同时保留 ChatGPT OAuth 登录态）。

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

## 使用示例（自然语言选择模型与推理强度）

安装完成后，在 Antigravity 中直接用自然语言下达指令即可自动触发：

- **默认快速省额度开发**（不额外开启长推理，适合常规 UI / CRUD）：
  > “帮我梳理一下用户设置页的架构，确认后交给 GPT 把代码写出来并验收。”

- **开启深度推理攻坚复杂逻辑**（自动映射 `--reasoning high` / `xhigh` / `max`）：
  > “这个状态机和并发调度逻辑比较复杂，调用 `gpt-coder` 时**用高推理强度（`high`）**让 GPT 实现，你来跑测试验收。”

- **同时指定特定 GPT 模型与推理档位**：
  > “让 GPT 用 **`gpt-6.2-astra` 模型 + `xhigh` 超强推理** 对当前未提交代码做一次深度交叉审查。”

- **查询当前账号可用模型与支持的推理档位（零额度消耗）**：
  > “帮我看一下当前我的 GPT 账号有哪些可用模型和推理档位。”

### 推理强度档位速查

| 自然语言口令示例 | 映射参数 | 适用场景与额度建议 |
| :--- | :--- | :--- |
| 默认 / “省额度模式” / “快速写” | *(默认关闭额外推理)* | 常规页面、配置、简单接口增删改（最省额度、最快） |
| “低推理” / `low` | `--reasoning low` | 轻量思考校验，几乎不增加额外额度消耗 |
| “标准推理” / “中等推理” / `medium` | `--reasoning medium` | 一般多文件业务模块开发、单元测试设计 |
| “深度推理” / “高推理” / `high` | `--reasoning high` | **复杂任务性价比最高**：核心算法、状态机、并发 Bug 排查、深度 Code Review |
| “超强推理” / “极限推理” / `xhigh`, `max` | `--reasoning xhigh` / `max` | 极难架构攻坚（思考 Token 消耗大，建议 Plus/Pro 会员下使用） |

---

## 目录结构

```text
gpt-coder/
├── SKILL.md                     # Antigravity 技能主指令文件（含自然语言模型/推理档位映射表）
├── scripts/
│   └── run_codex.mjs            # 支持 --reasoning / --list-models 的跨平台无头调用器
├── resources/
│   └── spec-template.md         # 架构师下发给 GPT 的标准化工程规格书模板
├── LICENSE                      # MIT License
└── README.md
```

## License

[MIT](./LICENSE)
