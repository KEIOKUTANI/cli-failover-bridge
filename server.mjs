import http from 'node:http';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Zero-dependency .env loader (loads local .env if present without overriding existing env vars)
try {
  const envFile = fs.readFileSync(new URL('./.env', import.meta.url), 'utf8');
  for (const rawLine of envFile.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = val;
  }
} catch {}

const PORT = Number(process.env.PORT || 8787);
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
const HOME = process.env.HOME || process.cwd();
const ALLOWED_ROOT = path.resolve(process.env.ALLOWED_ROOT || HOME);
const EXEC_ROOTS = (process.env.EXEC_ROOTS || `${ALLOWED_ROOT},/tmp`)
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const TOKEN = process.env.BRIDGE_TOKEN;
if (!TOKEN) {
  console.error('Error: BRIDGE_TOKEN environment variable is required.');
  process.exit(1);
}

const DEFAULT_RUNNER = process.env.DEFAULT_RUNNER || 'auto';
const DEFAULT_CLAUDE_MODEL = process.env.DEFAULT_CLAUDE_MODEL || 'sonnet';
const DEFAULT_CODEX_MODEL = process.env.DEFAULT_CODEX_MODEL || 'gpt-6-luna';
const DEFAULT_OPENCODE_MODEL =
  process.env.DEFAULT_OPENCODE_MODEL || 'openrouter/deepseek/deepseek-v4.1-flash-1017';
const COOLDOWN_MS = Number(process.env.COOLDOWN_MS || 5 * 60 * 1000);
const JOB_TTL_MS = Number(process.env.JOB_TTL_MS || 24 * 60 * 60 * 1000);

function resolveRunnerBin(name, envName) {
  const cands = [
    process.env[envName],
    path.join(HOME, '.local/bin', name),
    path.join(HOME, `.${name}/local`, name),
    path.join(HOME, '.npm-global/bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    path.join(HOME, 'bin', name),
  ].filter(Boolean);

  for (const c of cands) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {}
  }
  for (const dir of (process.env.PATH || '').split(':')) {
    if (!dir) continue;
    const c = path.join(dir, name);
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {}
  }
  return null;
}

const RUNNER_BINS = {
  claude: resolveRunnerBin('claude', 'CLAUDE_BIN'),
  codex: resolveRunnerBin('codex', 'CODEX_BIN'),
  opencode: resolveRunnerBin('opencode', 'OPENCODE_BIN'),
};
const VALID_RUNNERS = new Set(['auto', ...Object.keys(RUNNER_BINS)]);

// Strip API-key overrides so subscription CLIs use their native local login by default
const childEnv = { ...process.env };
delete childEnv.ANTHROPIC_BASE_URL;
delete childEnv.ANTHROPIC_API_KEY;
delete childEnv.ANTHROPIC_AUTH_TOKEN;
delete childEnv.BRIDGE_TOKEN;

const isClaudeModel = m =>
  typeof m === 'string' && (/^(sonnet|opus|haiku)$/i.test(m) || /^claude-/i.test(m));

function isInside(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseRunnerOutput(runnerName, rawStdout) {
  const raw = String(rawStdout || '');
  try {
    if (runnerName === 'opencode') {
      const texts = [];
      let inputTokens = 0,
        outputTokens = 0,
        reasoningTokens = 0,
        cacheReadTokens = 0,
        cacheWriteTokens = 0,
        totalTokens = 0;
      let costUsd = 0;
      let sawStepFinish = false;
      let parsedAny = false;

      for (const line of raw.split('\n')) {
        const s = line.trim();
        if (!s.startsWith('{')) continue;
        let ev;
        try {
          ev = JSON.parse(s);
        } catch {
          continue;
        }
        parsedAny = true;
        if (ev.type === 'text' && ev.part && typeof ev.part.text === 'string') {
          texts.push(ev.part.text);
        } else if (ev.type === 'step_finish' && ev.part) {
          sawStepFinish = true;
          const t = ev.part.tokens || {};
          inputTokens += Number(t.input || 0);
          outputTokens += Number(t.output || 0);
          reasoningTokens += Number(t.reasoning || 0);
          cacheReadTokens += Number((t.cache && t.cache.read) || 0);
          cacheWriteTokens += Number((t.cache && t.cache.write) || 0);
          totalTokens += Number(t.total || 0);
          if (typeof ev.part.cost === 'number') costUsd += ev.part.cost;
        }
      }
      if (!parsedAny) return { text: raw, usage: null, detectedModel: null, errorMessage: null };
      const usage = sawStepFinish
        ? {
            inputTokens,
            outputTokens,
            reasoningTokens,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens:
              totalTokens ||
              inputTokens + outputTokens + reasoningTokens + cacheReadTokens + cacheWriteTokens,
            costUsd: Number(costUsd.toFixed(6)),
          }
        : null;
      return { text: texts.join(''), usage, detectedModel: null, errorMessage: null };
    }

    if (runnerName === 'claude') {
      const trimmed = raw.trim();
      const start = trimmed.indexOf('{');
      if (start === -1) return { text: raw, usage: null, detectedModel: null, errorMessage: null };
      const obj = JSON.parse(trimmed.slice(start));
      const u = obj.usage || null;
      const inputTokens = u ? Number(u.input_tokens || 0) : 0;
      const outputTokens = u ? Number(u.output_tokens || 0) : 0;
      const cacheReadTokens = u ? Number(u.cache_read_input_tokens || 0) : 0;
      const cacheWriteTokens = u ? Number(u.cache_creation_input_tokens || 0) : 0;
      const usage = u
        ? {
            inputTokens,
            outputTokens,
            reasoningTokens: 0,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
            costUsd:
              typeof obj.total_cost_usd === 'number'
                ? Number(obj.total_cost_usd.toFixed(6))
                : null,
          }
        : null;
      const detectedModel =
        obj.modelUsage && typeof obj.modelUsage === 'object'
          ? Object.keys(obj.modelUsage)[0] || null
          : obj.model || null;
      const isErr = Boolean(obj.is_error);
      const text = typeof obj.result === 'string' ? obj.result : raw;
      return {
        text,
        usage,
        detectedModel,
        errorMessage: isErr ? text.slice(0, 200) : null,
      };
    }

    if (runnerName === 'codex') {
      const texts = [];
      let inputTokens = 0,
        outputTokens = 0,
        reasoningTokens = 0,
        cacheReadTokens = 0,
        cacheWriteTokens = 0;
      let sawUsage = false;
      let parsedAny = false;
      let errorMessage = null;

      for (const line of raw.split('\n')) {
        const s = line.trim();
        if (!s.startsWith('{')) continue;
        let ev;
        try {
          ev = JSON.parse(s);
        } catch {
          continue;
        }
        parsedAny = true;
        if (
          ev.type === 'item.completed' &&
          ev.item &&
          ev.item.type === 'agent_message' &&
          typeof ev.item.text === 'string'
        ) {
          texts.push(ev.item.text);
        } else if (ev.type === 'turn.completed' && ev.usage) {
          sawUsage = true;
          inputTokens += Number(ev.usage.input_tokens || 0);
          outputTokens += Number(ev.usage.output_tokens || 0);
          reasoningTokens += Number(ev.usage.reasoning_output_tokens || 0);
          cacheReadTokens += Number(ev.usage.cached_input_tokens || 0);
          cacheWriteTokens += Number(ev.usage.cache_write_input_tokens || 0);
        } else if (ev.type === 'turn.failed' && ev.error && ev.error.message) {
          errorMessage = ev.error.message;
        } else if (ev.type === 'error' && ev.message) {
          errorMessage = ev.message;
        }
      }
      if (!parsedAny) return { text: raw, usage: null, detectedModel: null, errorMessage: null };
      const usage = sawUsage
        ? {
            inputTokens,
            outputTokens,
            reasoningTokens,
            cacheReadTokens,
            cacheWriteTokens,
            totalTokens: inputTokens + outputTokens,
            costUsd: null,
          }
        : null;
      return { text: texts.join('\n'), usage, detectedModel: null, errorMessage };
    }
  } catch {
    return { text: raw, usage: null, detectedModel: null, errorMessage: null };
  }
  return { text: raw, usage: null, detectedModel: null, errorMessage: null };
}

const cooldownUntil = { claude: 0, codex: 0 };

function resolveBinFor(name) {
  return RUNNER_BINS[name] || resolveRunnerBin(name, `${name.toUpperCase()}_BIN`);
}

function spawnRunnerProcess({ runnerName, bin, prompt, workdir, explicitModel }) {
  let args;
  let useModel = explicitModel;
  const runEnv = { ...childEnv };
  const skipPerms = process.env.ALLOW_SKIP_PERMISSIONS === 'true';

  if (runnerName === 'opencode') {
    useModel = explicitModel || DEFAULT_OPENCODE_MODEL;
    args = ['run', '-m', useModel, '--format', 'json', prompt];
  } else if (runnerName === 'codex') {
    useModel = explicitModel || DEFAULT_CODEX_MODEL;
    args = ['exec', '--json', '--skip-git-repo-check', '--model', useModel];
    if (skipPerms) args.push('--dangerously-bypass-approvals-and-sandbox');
    args.push(prompt);
  } else {
    useModel = isClaudeModel(explicitModel) ? explicitModel : DEFAULT_CLAUDE_MODEL;
    args = ['-p', prompt, '--output-format', 'json', '--model', useModel];
    if (skipPerms) args.push('--dangerously-skip-permissions');
  }

  const child = spawn(bin, args, { cwd: workdir, env: runEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  return { child, useModel };
}

function runRunnerAsync(opts) {
  return new Promise(resolve => {
    const { child, useModel } = spawnRunnerProcess(opts);
    let rawStdout = '';
    let stderr = '';
    child.stdout.on('data', d => {
      rawStdout += d.toString();
    });
    child.stderr.on('data', d => {
      stderr += d.toString();
    });
    child.on('close', code => {
      const parsed = parseRunnerOutput(opts.runnerName, rawStdout);
      const effectiveCode = parsed.errorMessage ? code || 1 : code;
      resolve({
        code: effectiveCode,
        useModel: parsed.detectedModel || useModel || 'default',
        text: parsed.text,
        usage: parsed.usage,
        errorMessage: parsed.errorMessage,
        stderr,
      });
    });
    child.on('error', err => {
      resolve({
        code: typeof err.errno === 'number' ? err.errno : -1,
        useModel: useModel || 'default',
        text: '',
        usage: null,
        errorMessage: String(err),
        stderr: stderr + String(err),
      });
    });
  });
}

function formatUsageFooter(runnerName, model, usage, fallbackFrom) {
  const parts = [`[CLI] runner=${runnerName}`, `model=${model || 'default'}`];
  if (usage) {
    let tok = `tokens=in:${usage.inputTokens}/out:${usage.outputTokens}`;
    if (usage.cacheReadTokens) tok += `/cacheRead:${usage.cacheReadTokens}`;
    tok += `/total:${usage.totalTokens}`;
    parts.push(tok);
    if (typeof usage.costUsd === 'number') parts.push(`cost=${usage.costUsd}USD`);
  }
  if (fallbackFrom) parts.push(`fallbackFrom=${fallbackFrom}`);
  return parts.join(' ');
}

function applyResultToJob(job, runnerName, r) {
  job.runner = runnerName;
  job.model = r.useModel;
  const footer = formatUsageFooter(runnerName, r.useModel, r.usage, job.fallbackFrom);
  const body = String(r.text || '').trimEnd();
  job.stdout = body ? `${body}\n\n${footer}\n` : `${footer}\n`;
  job.stderr = r.errorMessage
    ? r.stderr
      ? `${r.stderr}\n${r.errorMessage}`
      : r.errorMessage
    : r.stderr;
  job.usage = r.usage;
  job.status = r.code === 0 ? 'done' : 'error';
  job.exitCode = r.code;
  job.finishedAt = new Date().toISOString();
}

async function runSingleToJob(job, opts) {
  const r = await runRunnerAsync(opts);
  applyResultToJob(job, opts.runnerName, r);
}

async function runAutoJob(job, { prompt, workdir, explicitModel }) {
  const claudeBin = resolveBinFor('claude');
  const codexBin = resolveBinFor('codex');
  const opencodeBin = resolveBinFor('opencode');

  if (explicitModel && explicitModel.includes('/')) {
    if (!opencodeBin) {
      job.status = 'error';
      job.exitCode = -1;
      job.stderr = 'opencode binary not found';
      job.finishedAt = new Date().toISOString();
      return;
    }
    return runSingleToJob(job, {
      runnerName: 'opencode',
      bin: opencodeBin,
      prompt,
      workdir,
      explicitModel,
    });
  }

  const skipped = [];
  const reasons = [];

  // Tier 1: Official Claude Code CLI
  if (!claudeBin) {
    skipped.push('claude');
    reasons.push('claude: binary not found');
  } else if (Date.now() < cooldownUntil.claude) {
    skipped.push('claude');
    reasons.push('claude: cooldown after recent rate-limit or error');
  } else {
    const claudeModel = isClaudeModel(explicitModel) ? explicitModel : DEFAULT_CLAUDE_MODEL;
    job.runner = 'claude';
    job.model = claudeModel;
    const r = await runRunnerAsync({
      runnerName: 'claude',
      bin: claudeBin,
      prompt,
      workdir,
      explicitModel: claudeModel,
    });
    if (r.code === 0) return applyResultToJob(job, 'claude', r);
    cooldownUntil.claude = Date.now() + COOLDOWN_MS;
    skipped.push('claude');
    reasons.push(`claude: ${(r.errorMessage || r.stderr || `exit ${r.code}`).trim().slice(0, 160)}`);
  }

  // Tier 2: Official OpenAI Codex CLI
  if (!codexBin) {
    skipped.push('codex');
    reasons.push('codex: binary not found');
  } else if (Date.now() < cooldownUntil.codex) {
    skipped.push('codex');
    reasons.push('codex: cooldown after recent rate-limit or error');
  } else {
    job.runner = 'codex';
    job.model = DEFAULT_CODEX_MODEL;
    const r = await runRunnerAsync({
      runnerName: 'codex',
      bin: codexBin,
      prompt,
      workdir,
      explicitModel: DEFAULT_CODEX_MODEL,
    });
    if (r.code === 0) {
      if (skipped.length) {
        job.fallbackFrom = skipped.join(' -> ');
        job.fallbackReason = reasons.join(' | ');
      }
      return applyResultToJob(job, 'codex', r);
    }
    cooldownUntil.codex = Date.now() + COOLDOWN_MS;
    skipped.push('codex');
    reasons.push(`codex: ${(r.errorMessage || r.stderr || `exit ${r.code}`).trim().slice(0, 160)}`);
  }

  // Tier 3: OpenCode CLI (Pay-per-token OpenRouter fallback)
  if (skipped.length) {
    job.fallbackFrom = skipped.join(' -> ');
    job.fallbackReason = reasons.join(' | ');
  }
  if (!opencodeBin) {
    job.status = 'error';
    job.exitCode = -1;
    job.stderr = `Fallback opencode binary not found (${reasons.join(' | ')})`;
    job.finishedAt = new Date().toISOString();
    return;
  }
  return runSingleToJob(job, {
    runnerName: 'opencode',
    bin: opencodeBin,
    prompt,
    workdir,
    explicitModel: null,
  });
}

const jobs = new Map();
setInterval(() => {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs.entries()) {
    if (job.finishedAt && Date.parse(job.finishedAt) < cutoff) jobs.delete(id);
  }
}, 60 * 60 * 1000).unref();

function send(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, {
      ok: true,
      defaultRunner: DEFAULT_RUNNER,
      autoChain: [
        `claude(${DEFAULT_CLAUDE_MODEL})`,
        `codex(${DEFAULT_CODEX_MODEL})`,
        `opencode(${DEFAULT_OPENCODE_MODEL})`,
      ],
      usageTracking: true,
    });
  }

  const authHeader = req.headers.authorization || '';
  if (!safeEqual(authHeader, `Bearer ${TOKEN}`)) {
    return send(res, 401, { error: 'Unauthorized' });
  }

  if (req.method === 'GET' && req.url.startsWith('/status/')) {
    const id = req.url.slice('/status/'.length);
    const job = jobs.get(id);
    return job ? send(res, 200, job) : send(res, 404, { error: 'Job not found' });
  }

  if (req.method === 'POST' && req.url === '/run') {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      try {
        const { prompt, cwd, model, runner } = JSON.parse(body || '{}');
        if (!prompt || typeof prompt !== 'string') {
          return send(res, 400, { error: 'prompt is required' });
        }
        const requestedRunner = typeof runner === 'string' && runner.trim() ? runner.trim() : null;
        if (requestedRunner && !VALID_RUNNERS.has(requestedRunner)) {
          return send(res, 400, { error: `Invalid runner: ${requestedRunner}` });
        }
        const selectedRunner = requestedRunner || DEFAULT_RUNNER;
        const explicitModel = typeof model === 'string' && model.trim() ? model.trim() : null;

        const workdir = path.resolve(cwd || ALLOWED_ROOT);
        if (!isInside(ALLOWED_ROOT, workdir) || !fs.existsSync(workdir)) {
          return send(res, 400, { error: `Invalid cwd: ${workdir}` });
        }

        const id = crypto.randomUUID();
        const job = {
          id,
          status: 'running',
          runner: selectedRunner,
          cwd: workdir,
          model: explicitModel || 'auto',
          usage: null,
          startedAt: new Date().toISOString(),
          stdout: '',
          stderr: '',
        };
        jobs.set(id, job);

        if (selectedRunner === 'auto') {
          runAutoJob(job, { prompt, workdir, explicitModel });
          return send(res, 202, { jobId: id, status: 'running' });
        }

        const bin = resolveBinFor(selectedRunner);
        if (!bin) {
          jobs.delete(id);
          return send(res, 500, { error: `${selectedRunner} binary not found` });
        }

        runSingleToJob(job, {
          runnerName: selectedRunner,
          bin,
          prompt,
          workdir,
          explicitModel,
        });
        return send(res, 202, { jobId: id, status: 'running' });
      } catch (e) {
        return send(res, 400, { error: String(e) });
      }
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/exec') {
    if (process.env.ENABLE_EXEC === 'false') {
      return send(res, 403, { error: '/exec endpoint is disabled' });
    }
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      try {
        const { command, cwd, timeoutMs } = JSON.parse(body || '{}');
        if (typeof command !== 'string' || !command.trim()) {
          return send(res, 400, { error: 'command is required' });
        }
        const workdir = path.resolve(cwd || ALLOWED_ROOT);
        const allowed = EXEC_ROOTS.some(root => isInside(path.resolve(root), workdir));
        if (!allowed || !fs.existsSync(workdir) || !fs.statSync(workdir).isDirectory()) {
          return send(res, 400, { error: `Invalid cwd: ${workdir}` });
        }
        const realWorkdir = fs.realpathSync(workdir);
        if (!EXEC_ROOTS.some(root => isInside(fs.realpathSync(path.resolve(root)), realWorkdir))) {
          return send(res, 400, { error: `Invalid cwd: ${workdir}` });
        }

        const timeout = Number.isFinite(timeoutMs)
          ? Math.max(1, Math.min(timeoutMs, 10 * 60 * 1000))
          : 60000;
        const shell = process.env.EXEC_SHELL || '/bin/zsh';
        const child = spawn(shell, ['-lc', command], {
          cwd: realWorkdir,
          env: childEnv,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGKILL');
        }, timeout);
        child.stdout.on('data', d => {
          stdout += d.toString();
        });
        child.stderr.on('data', d => {
          stderr += d.toString();
        });
        child.on('error', err => {
          clearTimeout(timer);
          return send(res, 500, { error: String(err), exitCode: -1, stdout, stderr });
        });
        child.on('close', code => {
          clearTimeout(timer);
          send(res, 200, {
            exitCode: timedOut ? 124 : code,
            stdout,
            stderr: timedOut ? `${stderr}${stderr ? '\n' : ''}Command timed out` : stderr,
          });
        });
      } catch (e) {
        return send(res, 400, { error: String(e) });
      }
    });
    return;
  }

  send(res, 404, { error: 'Not found' });
});

server.listen(PORT, BIND_HOST, () => {
  console.log(`cli-failover-bridge listening on http://${BIND_HOST}:${PORT}`);
});
