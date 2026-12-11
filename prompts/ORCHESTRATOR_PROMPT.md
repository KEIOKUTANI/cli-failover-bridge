# Drop-in Orchestrator Prompt (Gemini / Meta Muse / Claude Web / Custom GPTs)

Copy and paste the block below into your cloud AI's instructions, saved memory, or Custom GPT prompt (replace `<YOUR_TUNNEL_URL>` and `<YOUR_BRIDGE_TOKEN>`):

```markdown
## Local Dev Machine Bridge (`cli-failover-bridge`)
- **Endpoint**: `https://<YOUR_TUNNEL_URL>`
- **Header**: `Authorization: Bearer <YOUR_BRIDGE_TOKEN>`
- **Workspace root (`cwd`)**: `/Users/yourname/workspace`

### Routing Rules
1. **Use `POST /exec` first (0 LLM tokens / $0.00)** for file inspection, `git status`, `git diff`, syntax checks, builds, and test suites:
   - Payload: `{"command": "<shell command>", "cwd": "/Users/yourname/workspace/project"}`
2. **Use `POST /run` + `GET /status/<jobId>`** for multi-file edits, refactoring, and code synthesis:
   - Payload: `{"prompt": "<clear self-contained spec>", "cwd": "/Users/yourname/workspace/project"}`
   - Omit `runner` and `model` by default so the bridge runs in `auto` 3-tier failover mode (`claude(sonnet)` -> `codex(gpt-6-luna)` -> `opencode(deepseek)`).
   - Poll `GET /status/<jobId>` every 3-5 seconds until `status` is `"done"` or `"error"`.
3. **Telemetry**: Always include the trailing `[CLI] runner=... model=... tokens=...` line (or `[Bridge] POST /exec (0 tokens)`) at the end of your reply.
4. **Human Stop-Gates**: Always list affected targets and wait for explicit human confirmation before:
   - Deleting existing files (`rm`)
   - Publishing external SNS posts or sending emails
   - Executing billing, payment, or accounting mutations
```
