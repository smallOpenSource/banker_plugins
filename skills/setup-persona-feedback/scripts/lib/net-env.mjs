// Node's fetch reads neither the proxy variables nor the system's certificates by itself. Both need a start option,
// so the command runs itself once more with it. Certificate checks are never turned off.
//   proxy: NODE_USE_ENV_PROXY=1, Node 22.21 and 24.0 or later
//   certificates: --use-system-ca, Node 22.15 and 23.8 or later (looked up in this Node's own option list)
import { spawnSync } from 'node:child_process';

import { HUB, SourceError } from './hf-parquet.mjs';
import { ROWS } from './hf-rows.mjs';

const PROXY_VARS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'];

export function supportsEnvProxy(version) {
  const [major, minor] = version.split('.').map(Number);
  return major >= 24 || (major === 22 && minor >= 21);
}

const decodes = (v) => { try { decodeURIComponent(v); return true; } catch { return false; } };

// {value} with the scheme that curl adds by itself and Node does not, or {problem} for a value that makes Node stop at
// its start. The value may hold a password, so a problem names the variable only.
function proxyValue(name, raw) {
  const value = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim()) ? raw.trim() : `http://${raw.trim()}`;
  const [scheme] = value.toLowerCase().split('://');
  if (!['http', 'https'].includes(scheme)) return { problem: `프록시 변수 ${name} 의 ${scheme}:// 는 지원하지 않음. http:// 나 https:// 프록시를 지정` };
  let url;
  try { url = new URL(value); } catch { /* reported below */ }
  if (!url || !decodes(url.username) || !decodes(url.password)) return { problem: `프록시 변수 ${name} 의 값이 주소가 아님. http://<주소>:<포트> 로 지정` };
  return { value };
}

/** What the proxy variables ask for: nothing (null), a second start with `env`, or `problem` when this Node cannot. */
export function proxyPlan({ env, version }) {
  const names = PROXY_VARS.filter((k) => env[k]);
  if (!names.length || env.NODE_USE_ENV_PROXY === '1') return null;
  if (!supportsEnvProxy(version)) return { problem: `프록시 변수 ${names[0]} 가 있지만 Node ${version} 의 fetch 는 읽지 못함. Node 22.21 이상 또는 24 이상으로 갱신(setup-node)` };
  const read = names.map((name) => [name, proxyValue(name, env[name])]);
  const problem = read.find(([, r]) => r.problem)?.[1].problem;
  if (problem) return { problem };
  return { args: [], env: { NODE_USE_ENV_PROXY: '1', ...Object.fromEntries(read.filter(([k, r]) => r.value !== env[k]).map(([k, r]) => [k, r.value])) } };
}

/** The proxies this process uses, to tell a proxy that is not reached from a host that is not. */
export function proxiesOf(env) {
  if (env.NODE_USE_ENV_PROXY !== '1') return [];
  const urls = PROXY_VARS.filter((k) => env[k] && proxyValue(k, env[k]).value).map((k) => new URL(proxyValue(k, env[k]).value));
  return urls.map((u) => ({ hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || (u.protocol === 'https:' ? '443' : '80') }));
}

function endpoint(env, name) {
  const raw = env[name]?.trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { /* reported below */ }
  if (!['http:', 'https:'].includes(url?.protocol) || url.username || url.password) throw new SourceError('usage', `${name} 는 계정이 들지 않은 http:// 나 https:// 주소여야 함`);
  return url.origin + url.pathname.replace(/\/+$/, '');
}

/**
 * Where the data comes from: {hub, rows}. HF_ENDPOINT is Hugging Face's own name for a mirror. A mirror of the files has
 * no row service, so with that variable alone rows is null and every text is read from the files.
 */
export function endpoints(env) {
  const hub = endpoint(env, 'HF_ENDPOINT');
  return { hub: hub ?? HUB, rows: endpoint(env, 'PERSONA_SOURCE_ROWS_ENDPOINT') ?? (hub ? null : ROWS) };
}

/** After a certificate failure: a second start that trusts the system's certificates, or null when it is in use or unknown. */
export function certificatePlan({ env, flags, execArgv }) {
  const inUse = execArgv.includes('--use-system-ca') || env.NODE_USE_SYSTEM_CA === '1' || /--use-system-ca/.test(env.NODE_OPTIONS ?? '');
  return inUse || !flags.has('--use-system-ca') ? null : { args: ['--use-system-ca'], env: {} };
}

export const CERTIFICATE_HELP = '오프라인이 아니라 인증서 문제. NODE_EXTRA_CA_CERTS=<사내 CA 파일> 을 두거나 Node 22.15 이상으로 갱신. 인증서 검증은 끄지 않음';

export const checksAreOff = (env) => env.NODE_TLS_REJECT_UNAUTHORIZED === '0';

// The run ends here with the exit code of another start.
const ended = (exit) => new SourceError('ended', '', { exit });

/**
 * Before the first request, and only when the network is used: a bundle needs neither the proxy nor the certificates.
 * Sets ctx.hosts. Throws when this environment must not or cannot use the network, or when a second start did the work.
 */
export function openGate(ctx) {
  if (ctx.hosts) return;
  const hosts = endpoints(ctx.env);
  if (checksAreOff(ctx.env)) throw new SourceError('unchecked', 'NODE_TLS_REJECT_UNAUTHORIZED=0 이 있어 네트워크를 쓰지 않음. 인증서 검증을 끄고는 받지 않음');
  const proxied = proxyPlan({ env: ctx.env, version: ctx.nodeVersion });
  if (proxied?.problem) throw new SourceError('network', proxied.problem);
  if (proxied) throw ended(ctx.again(proxied));
  ctx.hosts = hosts;
}

/** After a certificate failure: a second start with the system's certificates ends this run. Without one nothing happens. */
export function trySystemCertificates(ctx, e) {
  if (e.code !== 'certificate') return;
  const exit = ctx.withSystemCertificates();
  if (exit !== null) throw ended(exit);
}

/** Runs this command again with the plan's options and gives back its exit code. */
export function runAgain(plan, script, argv) {
  const r = spawnSync(process.execPath, [...process.execArgv, ...plan.args, script, ...argv], { env: { ...process.env, ...plan.env }, stdio: 'inherit' });
  return r.status ?? 3;
}
