# cli-failover-bridge

**Connect any cloud AI agent (Gemini, Meta Muse, ChatGPT/GPTs, iPhone Shortcuts, GitHub Actions) to your home Mac mini / Linux coding CLIs over Tailscale or Cloudflare Tunnel — with 3-tier automatic failover and unified token telemetry.**

Zero npm dependencies (pure Node.js >= 18). Built for personal remote AI development without exposing SSH keys or blowing up pay-per-token API bills.

```mermaid
flowchart LR
    subgraph Clients["1. Source / Orchestrator (Anywhere)"]
        C1["Cloud AI with VM / HTTP<br/>(Gemini, Meta Muse, GPTs)"]
        C2["Mobile & Automation<br/>(iPhone Shortcuts, n8n, Slack)"]
        C3["CI / Other Machines<br/>(GitHub Actions, Laptop)"]
    end

    subgraph Tunnel["2. Tunnel / Relay (No Port Forwarding)"]
        T1["Tailscale Serve<br/>(Private Tailnet: Muse, Phone, CI)"]
        T2["Tailscale Funnel / Cloudflare Tunnel<br/>(HTTPS + Bearer Token: Gemini VM, GPTs)"]
    end

    subgraph Local["3. Destination / Home Mac mini or Linux (127.0.0.1:8787)"]
        E["POST /exec<br/>Sync Shell (0 tokens / $0.00)"]
        R["POST /run (auto 3-tier failover)"]
        R --> L1["Tier 1: claude (sonnet)"]
        L1 -->|limit / error| L2["Tier 2: codex (gpt-6-luna)"]
        L2 -->|limit / error| L3["Tier 3: opencode (OpenRouter DeepSeek)"]
    end

    C1 --> T1
    C1 --> T2
    C2 --> T1
    C2 --> T2
    C3 --> T1
    T1 --> E
    T1 --> R
    T2 --> E
    T2 --> R
```

> **Compliance & Intended Use**: Strictly for **single-user, personal remote development** on hardware you own. This bridge does **not** extract OAuth tokens or proxy subscription models as a multi-tenant API. It invokes official local CLI binaries (`claude -p`, `codex exec`, `opencode run`) in headless JSON mode.

## Source -> Tunnel -> Destination Matrix

Pick any combination that matches your orchestrator:

| Layer | Supported Patterns | When to Use |
| :--- | :--- | :--- |
| **1. Source (Client)** | **Gemini** (sandbox VM / HTTP), **Meta Muse** (built-in Tailscale), **ChatGPT / Custom GPTs** (Actions), **iPhone Shortcuts**, **GitHub Actions**, **n8n / Slack Bot** | Any cloud AI or device that can send an authenticated HTTP `POST` request. |
| **2. Tunnel (Relay)** | **Tailscale Serve** (private tailnet only) | Best for **Meta Muse**, your own phone/laptop, or `tailscale/github-action` inside your tailnet. |
| **2. Tunnel (Relay)** | **Tailscale Funnel** or **Cloudflare Tunnel (`cloudflared`)** | Required when the source runs in an external cloud sandbox (**Gemini**, **Custom GPTs**) outside your tailnet. Always pair with a 48+ char `BRIDGE_TOKEN` (and Cloudflare Access / IP rules if using `cloudflared`). |
| **3. Destination (Local)** | **`POST /exec`** (0-token shell) + **`POST /run`** (`claude` -> `codex` -> `opencode`) | Offload tests/builds/git to `/exec` (`$0.00`), and run coding tasks with automatic 5-min cooldown failover and unified token telemetry. |

## Why Not Just Give Cloud Agents Raw SSH Access?

Giving a cloud AI agent raw SSH keys with open Tailscale ACLs creates the **"lethal trifecta"** (private credentials + untrusted external inputs + outbound network). On a main dev machine holding production Cloudflare/Stripe/SNS keys, `cli-failover-bridge` enforces a tighter boundary:

1. **Loopback-only bind (`127.0.0.1:8787`)** — zero open LAN/router ports.
2. **Strict `ALLOWED_ROOT` boundary** — rejects `cwd` escapes outside your workspace.
3. **Timing-safe Bearer auth + env stripping** — bridge tokens and API overrides are never leaked into child processes.
4. **Unified `[CLI]` telemetry footer** — normalizes JSON outputs from `claude`, `codex`, and `opencode` into one `usage` object and appends a trailing line to `stdout`:
   ```text
   [CLI] runner=claude model=claude-sonnet-5-5 tokens=in:2/out:10/cacheRead:32641/total:32653 cost=0.003368USD
   ```

## Quick Start (5 Minutes)

### 1. Start the bridge on your Mac mini / Linux box

```bash
git clone https://github.com/KEIOKUTANI/cli-failover-bridge.git
cd cli-failover-bridge

export BRIDGE_TOKEN="$(openssl rand -hex 24)"
export ALLOWED_ROOT="$HOME/workspace"
node --check server.mjs
node server.mjs
```

*(macOS `launchd` daemon template is included in `launchd/com.example.cli-failover-bridge.plist`.)*

### 2. Expose via your chosen tunnel

- **Option A: Tailscale Serve (Tailnet-only — for Meta Muse, iPhone, GitHub Actions)**
  ```bash
  tailscale serve --bg http://127.0.0.1:8787
  ```
- **Option B: Tailscale Funnel (HTTPS endpoint — for Gemini sandbox VM, Custom GPTs)**
  ```bash
  tailscale funnel --bg 8787
  ```
- **Option C: Cloudflare Tunnel (Custom domain)**
  ```bash
  cloudflared tunnel --url http://127.0.0.1:8787
  ```

### 3. Call from any Cloud AI, VM, or Mobile Shortcut

```bash
# 0-token shell check (tests, builds, git status)
curl -X POST https://your-machine.tailnet-xxxx.ts.net/exec   -H "Authorization: Bearer $BRIDGE_TOKEN"   -H "Content-Type: application/json"   -d '{"command": "git status --short && npm test", "cwd": "/Users/yourname/workspace/app"}'

# 3-tier failover coding job (claude -> codex -> opencode)
curl -X POST https://your-machine.tailnet-xxxx.ts.net/run   -H "Authorization: Bearer $BRIDGE_TOKEN"   -H "Content-Type: application/json"   -d '{"prompt": "Fix the failing unit test and summarize the diff.", "cwd": "/Users/yourname/workspace/app"}'
```

Poll `GET /status/:jobId` until `status` is `done` or `error`.

## Recommended Human Stop-Gates

Pair this bridge with explicit human approval rules in your orchestrator prompt before:
- External publishing / SNS posts / emails
- Billing, payments, or accounting writes
- Deleting existing files (`rm`)

## License

MIT — see [README.ja.md](./README.ja.md) for Japanese documentation.
