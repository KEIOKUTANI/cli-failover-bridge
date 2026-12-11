# cli-failover-bridge

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)
[![Node: >=18](https://img.shields.io/badge/node-%3E%3D18-339933.svg)](./package.json)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-blueviolet.svg)](https://github.com/KEIOKUTANI/cli-failover-bridge/pulls)

**Connect any cloud AI (Gemini, Meta Muse, Custom GPTs, iPhone Shortcuts, GitHub Actions) to your home Mac mini or Linux coding CLIs — with a 0-token shell lane, 3-tier automatic CLI failover, and zero raw SSH exposure.**

![cli-failover-bridge architecture](./docs/architecture.svg)

**[日本語ドキュメント (Japanese README)](./README.ja.md)** · **[Drop-in Gemini / Muse Prompt](./prompts/ORCHESTRATOR_PROMPT.md)** · **[Custom GPTs OpenAPI Schema](./openapi.yaml)**

---

## The Problem

Running autonomous coding agents remotely from your phone or a cloud AI hits two walls fast:

1. **Runaway API bills**: Letting a cloud agent loop over file searches, builds, and test runs on pay-per-token APIs easily burns **$10–$30/day**.
2. **The "Raw SSH + Open Tailscale ACL" trap**: Giving a cloud AI agent raw SSH keys to your main dev machine creates the **"lethal trifecta"** (access to `~/.config` production secrets + untrusted external content + outbound network).

`cli-failover-bridge` is a **single-file, zero-dependency Node.js loopback server (~400 LOC)** that cut our daily OpenRouter spend from **$9+/day to ~$0.00** overnight while keeping production credentials walled off:

- **Lane 1 — `POST /exec` (`0 tokens / $0.00`)**: Offloads `git status`, `node --check`, builds, and test suites to synchronous local shell inside allowlisted directories.
- **Lane 2 — `POST /run` (3-Tier Official CLI Failover)**: Invokes official local CLIs in headless JSON mode with automatic 5-minute cooldown failover:
  1. **Tier 1**: `claude` (`sonnet` — official Claude Code CLI)
  2. **Tier 2**: `codex` (`gpt-6-luna` — official OpenAI Codex CLI, works on ChatGPT Free/Plus)
  3. **Tier 3**: `opencode` (`openrouter/deepseek/deepseek-v4.1-flash-1017` — sub-cent emergency backup)
- **Unified Telemetry**: Normalizes 3 incompatible JSON streams into a single `usage` object and appends a 1-line `[CLI]` footer to `stdout` so your cloud chat UI always reports which model and how many tokens ran.

> **Compliance & Intended Use**: Built strictly for **single-user, personal remote development** on hardware you own. It does **not** extract OAuth tokens, spoof headers, or proxy subscription plans as a multi-tenant OpenAI/Anthropic API. It simply executes official local CLI binaries (`claude -p`, `codex exec`, `opencode run`).

---

## Source -> Tunnel -> Destination Matrix

Mix and match any cloud orchestrator with your preferred zero-port tunnel:

| Layer | Supported Options | Recommended Pairing |
| :--- | :--- | :--- |
| **1. Source (Orchestrator)** | **Gemini** (Sandbox VM), **Meta Muse**, **ChatGPT / Custom GPTs** (via [`openapi.yaml`](./openapi.yaml)), **iPhone Shortcuts**, **GitHub Actions**, **n8n / Slack** | Any cloud AI or mobile shortcut capable of sending an HTTP `POST`. |
| **2. Tunnel (Private)** | **Tailscale Serve** | Best for **Meta Muse** (native Tailscale connector), iPhone, laptop, and `tailscale/github-action`. Zero public exposure. |
| **2. Tunnel (Public HTTPS)** | **Tailscale Funnel** or **Cloudflare Tunnel (`cloudflared`)** | Required when the source runs in an external cloud VM (**Gemini**, **Custom GPTs**) outside your tailnet. Always use a 48+ char `BRIDGE_TOKEN`. |
| **3. Destination (Local)** | **`POST /exec`** (0-token shell) + **`POST /run`** (`claude` -> `codex` -> `opencode`) | Mac mini (M1–M4) or always-on Linux box bound strictly to `127.0.0.1:8787`. |

---

## 60-Second Quickstart

### 1. Start the bridge on your Mac mini / Linux box

```bash
git clone https://github.com/KEIOKUTANI/cli-failover-bridge.git
cd cli-failover-bridge

cp .env.example .env
# Edit .env or export directly:
export BRIDGE_TOKEN="$(openssl rand -hex 24)"
export ALLOWED_ROOT="$HOME/workspace"

node server.mjs
```
*(macOS `launchd` background daemon template included at [`launchd/com.example.cli-failover-bridge.plist`](./launchd/com.example.cli-failover-bridge.plist).)*

### 2. Expose over Tailscale or Cloudflare Tunnel

```bash
# Option A: Private Tailnet only (Meta Muse, iPhone, GitHub Actions)
tailscale serve --bg http://127.0.0.1:8787

# Option B: External Cloud VMs (Gemini sandbox, Custom GPTs)
tailscale funnel --bg 8787
# or: cloudflared tunnel --url http://127.0.0.1:8787
```

### 3. Connect Your Cloud AI in 1 Copy-Paste

- **Gemini / Meta Muse / Claude Web**: Paste [`prompts/ORCHESTRATOR_PROMPT.md`](./prompts/ORCHESTRATOR_PROMPT.md) into your prompt or memory.
- **Custom GPTs / OpenWebUI**: Import [`openapi.yaml`](./openapi.yaml) as an Action with Bearer Auth (`$BRIDGE_TOKEN`).
- **cURL / iPhone Shortcuts**:

```bash
# 1) 0-token shell check ($0.00)
curl -s -X POST https://your-machine.tailnet-xxxx.ts.net/exec   -H "Authorization: Bearer $BRIDGE_TOKEN"   -H "Content-Type: application/json"   -d '{"command": "git status --short && npm test", "cwd": "/Users/yourname/workspace/app"}'

# 2) 3-tier failover coding task
curl -s -X POST https://your-machine.tailnet-xxxx.ts.net/run   -H "Authorization: Bearer $BRIDGE_TOKEN"   -H "Content-Type: application/json"   -d '{"prompt": "Fix the failing test in auth.spec.ts and summarize the root cause.", "cwd": "/Users/yourname/workspace/app"}'
```

### Example `GET /status/:jobId` Response

```json
{
  "id": "8f1c2b90-4a1e-4d7a-9c52-1b8f09e3e112",
  "status": "done",
  "runner": "claude",
  "model": "claude-sonnet-5-5",
  "exitCode": 0,
  "usage": {
    "inputTokens": 2,
    "outputTokens": 148,
    "reasoningTokens": 0,
    "cacheReadTokens": 32641,
    "cacheWriteTokens": 412,
    "totalTokens": 33203,
    "costUsd": 0.00512
  },
  "stdout": "Fixed token expiry mock in auth.spec.ts (all 14 tests passing).

[CLI] runner=claude model=claude-sonnet-5-5 tokens=in:2/out:148/cacheRead:32641/total:33203 cost=0.00512USD
"
}
```

---

## Security Guardrails vs. Raw SSH

| Attack Surface | Raw SSH + Open Tailscale ACL | `cli-failover-bridge` |
| :--- | :--- | :--- |
| Network bind | Full port `22` / LAN lateral movement | Loopback `127.0.0.1:8787` only |
| Filesystem scope | Full user `$HOME` (`~/.ssh`, `~/.config`) | Restricted to `ALLOWED_ROOT` / `EXEC_ROOTS` |
| Token & env hygiene | Full login environment exposed | `crypto.timingSafeEqual` auth + sensitive env vars stripped |
| Unattended file edits | Unrestricted shell | Opt-in via `ALLOW_SKIP_PERMISSIONS=true` (off by default) |

---

## Built By

Created while building **[DirectFDE](https://directfde.com)** — a 3-layer practical AI/FDE engineering skill verification platform (GitHub anchor + live AI technical interview + 2-minute screen walkthrough).

## License

[MIT](./LICENSE)
