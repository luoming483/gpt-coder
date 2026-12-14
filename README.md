# gpt-coder

**Google Antigravity (Architect & QA) + OpenAI GPT/Codex (Implementation Worker) Collaborative Skill & Native Side-Pane Monitor UI**

`gpt-coder` 是一个专为 **Google Antigravity** 打造的跨模型协同 Agent Skill 与原生可视化监控套件。它将 **Antigravity 的超长上下文架构规划、多模态需求对齐与浏览器端到端验收能力**，与 **OpenAI Codex CLI (`@openai/codex`) 的沙箱代码编写与对抗性代码审查能力** 无缝结合，并附带原生的 **「GPT 通信透视」右侧边栏 UI 插件（MCP App）**，实时展示双方完整的提问提示词（Prompt + 架构规格书）、模型与推理档位及多轮交互回复。

---

## 核心工作流（Architect + Worker + 实时通信透视）

```mermaid
flowchart LR
    U["用户 (自然语言指定需求 / 模型 / 推理强度)"] --> A["Antigravity (总架构师)"]
    A -->|"1. 梳理架构 & 生成规格书<br/>.agents/specs/task.md"| S["任务契约 (Spec)"]
    S -->|"2. run_codex.mjs (-m / --reasoning)"| G["GPT / Codex CLI (自适应推理编码)"]
    S -.->|"实时轨迹写入 & 1.2s 轮询"| M["右侧边栏 UI: GPT 通信透视"]
    G -.->|"实时输出流 & 多轮回复"| M
    G -->|"3. 修改工作区代码 & 输出报告"| A
    A -->|"4. git diff 审查 + 测试 + 浏览器 UI 验收"| V{"验收通过?"}
    V -->|"否: resume --last 精准返工"| G
    V -->|"是"| D["交付结果"]
```

### 亮点特性
1. **原生右侧边栏「GPT 通信透视」UI 面板（MCP App）**：
   - 直接内嵌在 Antigravity 右侧辅助面板（Side Pane）左右同屏展示，自动适配深色/浅色主题，轮询过程零 LLM Token 消耗。
   - **完整提示词透视**：清晰区分 **🟦 Antigravity 提问气泡**（核心 CLI 指令 + 可展开/一键复制/侧边栏直接打开的完整架构规格书）与 **🟩 GPT 响应气泡**（模型型号、推理强度高亮标签、折叠式思考段数与终端操作明细、中间播报及最终回复）。
   - **历史会话全兼容**：不仅实时追踪新发起的 `gpt-coder` 调用，还能自动解析并回溯本机 `~/.codex/sessions` 中已有的后台 `codex exec` 历史对话与多轮 `resume --last` 返工线程。
2. **自然语言直选 GPT 模型与推理深度（Reasoning Effort）**：
   直接在对话中口头指定模型（如 `gpt-6.3-astra`、`gpt-6-luna`）及推理强度档位（`low` / `medium` / `high` / `xhigh` / `max` / `ultra` / `persistent`），自动映射到底层参数，避免 Shell 嵌套引号转义失败。
3. **跨平台（尤其是 Windows）无头调用防踩坑**：内置 [`scripts/run_codex.mjs`](./scripts/run_codex.mjs) 封装器，自动解决管道 `stdin` 挂起、Windows `cmd.exe` 中文与多行转义乱码，以及微软商店版 **Codex 桌面端** `config.toml` 配置冲突问题。

---

## 快速安装

### 前置条件
1. 已安装 Node.js（建议 v20+）。
2. 全局安装 OpenAI 官方 Codex CLI 并使用 ChatGPT 账号登录：
   ```bash
   npm install -g @openai/codex
   codex login
   ```

### 第 1 步：安装 `gpt-coder` Skill
```bash
# 方式 A：通过 skills CLI 一键全局安装（推荐）
npx skills add luoming483/gpt-coder -g

# 方式 B：或直接克隆到全局 Skills 目录
git clone https://github.com/luoming483/gpt-coder.git "$HOME/.agents/skills/gpt-coder"
```

### 第 2 步：（可选但强烈推荐）一键启用「GPT 通信透视」右侧边栏 UI 插件
仓库已内置预打包好的零外部依赖插件产物（`monitor-plugin/dist/`），执行一行命令即可安装并热加载至 Antigravity：

```bash
# Windows (PowerShell)
node "$HOME/.agents/skills/gpt-coder/scripts/install_monitor_plugin.mjs"

# macOS / Linux
node ~/.agents/skills/gpt-coder/scripts/install_monitor_plugin.mjs
```
安装后无需重启 Antigravity，直接点击右侧辅助面板顶部的 **`+` →「GPT 通信透视」**（或在左侧导航栏点击 **「GPT 通信透视」**）即可同屏查看所有通信细节；后续调用 `gpt-coder` 时也会自动唤起该面板。

---

## 使用示例

安装完成后，在 Antigravity 中直接用自然语言下达指令即可自动触发：

- **默认快速省额度开发**：
  > “帮我梳理一下用户设置页的架构，确认后交给 GPT 把代码写出来并验收。”

- **开启深度推理攻坚复杂逻辑**：
  > “这个状态机和并发调度逻辑比较复杂，调用 `gpt-coder` 时**用高推理强度（`high`）**让 GPT 实现，你来跑测试验收。”

- **指定旗舰模型 + 深度交叉代码审查**：
  > “让 GPT 用 **`gpt-6.3-astra` 模型 + `xhigh` 超强推理** 对当前未提交代码做一次深度交叉审查。”

- **查询当前账号可用模型与支持的推理档位（零额度消耗）**：
  > “帮我看一下当前我的 GPT 账号有哪些可用模型和推理档位。”

---

## 目录结构

```text
gpt-coder/
├── SKILL.md                           # Antigravity 技能主指令文件
├── scripts/
│   ├── run_codex.mjs                  # 支持实时通信轨迹采集、--reasoning / --list-models 的无头调用器
│   └── install_monitor_plugin.mjs     # 一键安装并热刷新「GPT 通信透视」右侧边栏插件脚本
├── monitor-plugin/
│   ├── src/                           # MCP Server (server.mjs) 与前端界面 (client.mjs) 源码
│   ├── build.mjs                      # esbuild 单文件打包构建脚本
│   ├── package.json                   # 插件二次开发构建依赖配置
│   └── dist/                          # 预构建零依赖插件包（可直接安装运行）
├── resources/
│   └── spec-template.md               # 架构师下发给 GPT 的标准化工程规格书模板
├── LICENSE                            # MIT License
└── README.md
```

### 二次开发构建 UI 插件（仅修改 `monitor-plugin/src/` 时需要）
```bash
cd monitor-plugin
npm install
node build.mjs
node ../scripts/install_monitor_plugin.mjs
```

## License

[MIT](./LICENSE)
