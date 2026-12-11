# cli-failover-bridge

Zero-dependency Node.js loopback HTTP bridge that orchestrates **official headless coding CLIs** (`claude`, `codex`, `opencode`) on your personal dev machine over **Tailscale**, with **3-tier automatic failover** and **unified token/cost telemetry**.

> **Intended Use & Compliance**: This tool is strictly for **single-user, personal remote development** on hardware you own. It does **not** extract OAuth tokens, spoof client headers, or expose subscription models as a multi-tenant OpenAI/Anthropic-compatible proxy. It simply invokes the official CLI binaries (`claude -p`, `codex exec`, `opencode run`) in headless JSON mode over a private Tailnet.

## Why?

1. **Zero SSH blast radius**: Giving cloud AI agents raw SSH keys with wide-open Tailscale ACLs exposes your entire home network and credentials ("the lethal trifecta"). `cli-failover-bridge` binds strictly to `127.0.0.1`, enforces a strict `ALLOWED_ROOT` directory boundary, uses timing-safe Bearer authentication, and strips sensitive environment tokens from child processes.
2. **3-Tier resilient failover**:
   - **Tier 1**: `claude` (`sonnet` via official `claude -p --output-format json`)
   - **Tier 2**: `codex` (`gpt-6-luna` via official `codex exec --json`)
   - **Tier 3**: `opencode` (`openrouter/deepseek/deepseek-v4.1-flash-1017` via `opencode run --format json`)
   - If Tier 1 hits a 5-hour window cap or transient outage, the bridge places it on a 5-minute cooldown and transparently completes the job on Tier 2 or Tier 3.
3. **Zero-cost `/exec` separation**: Routine `git status`, typechecks, and unit tests run via `POST /exec` (`0 tokens / $0.00`), reserving LLM CLI invocations (`POST /run`) for actual code synthesis.
4. **Unified token telemetry**: Parses heterogeneous JSON streams from all 3 CLIs into a single `usage` schema (`inputTokens`, `outputTokens`, `cacheReadTokens`, `totalTokens`, `costUsd`) and appends a one-line `[CLI]` footer to `stdout` so upstream orchestrators always see which model ran.

## Quick Start

```bash
git clone https://github.com/KEIOKUTANI/cli-failover-bridge.git
cd cli-failover-bridge

export BRIDGE_TOKEN="$(openssl rand -hex 24)"
export ALLOWED_ROOT="$HOME/workspace"
node server.mjs
```

Expose privately to your own devices via Tailscale Serve (never port-forward to the public internet):

```bash
tailscale serve --bg http://127.0.0.1:8787
```

## API

### `GET /health`
Returns active runner configuration (unauthenticated liveness check).

### `POST /run`
Enqueue an asynchronous coding CLI job.
```bash
curl -X POST https://your-machine.tailnet-xxxx.ts.net/run \
  -H "Authorization: Bearer $BRIDGE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Run unit tests and summarize any failing assertions.", "cwd": "/Users/yourname/workspace/app"}'
```

### `GET /status/:jobId`
Returns `status` (`running` | `done` | `error`), actual `runner`, `model`, `fallbackFrom`, normalized `usage`, and `stdout` (with trailing `[CLI]` telemetry footer).

### `POST /exec`
Synchronous shell execution inside `EXEC_ROOTS` (`0` LLM tokens) for builds, `node --check`, or test runners. Set `ENABLE_EXEC=false` to disable.

## Recommended Human Stop-Gates

Pair `cli-failover-bridge` with explicit human approval gates before any irreversible action:
- Production deployments (`wrangler deploy`, `git push`, `--remote` DB migrations)
- File deletions (`rm`)
- External publishing or financial mutations

## License

MIT
