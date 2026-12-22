import { homedir } from 'node:os';

const MASK = '[redacted]';

const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, MASK],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,})/g, MASK],
  [/\bnpm_[A-Za-z0-9]{30,}/g, MASK],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, MASK],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, MASK],
  [/\bxox[a-z]-[A-Za-z0-9-]{10,}/g, MASK],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, MASK],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${MASK}`],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/:@]*:[^\s/@]+@/gi, `$1${MASK}@`],
  [
    /\b([A-Za-z0-9_.-]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Za-z0-9_]*["']?\s*[:=]\s*)(["']?)[^\s"',;]{6,}\2/gi,
    `$1${MASK}`,
  ],
];

const SECRET_NAME = /SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIAL/i;

export interface RedactOptions {
  env?: NodeJS.ProcessEnv;
  /** Absolute path -> short replacement, for example the clone folder. */
  paths?: Record<string, string>;
  home?: string;
}

/** Masks known secret shapes, values of secret-looking environment variables, and absolute paths. Best effort. */
export function createRedactor(opts: RedactOptions = {}): (text: string) => string {
  const env = opts.env ?? process.env;
  const values = Object.entries(env)
    .filter(([k, v]) => v && v.length >= 8 && SECRET_NAME.test(k))
    .map(([, v]) => v!)
    .sort((a, b) => b.length - a.length);
  const paths = Object.entries({ ...opts.paths, [opts.home ?? homedir()]: '~' })
    .filter(([p]) => p.length > 3)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([p, to]) => [pathRegExp(p), to] as const);

  return (text) => {
    let out = text;
    for (const v of values) out = out.split(v).join(MASK);
    for (const [re, to] of PATTERNS) out = out.replace(re, to);
    for (const [re, to] of paths) out = out.replace(re, () => to);
    return out;
  };
}

/** Matches a path with either slash style, including the doubled backslashes of JSON. */
function pathRegExp(p: string): RegExp {
  const parts = p.split(/[\\/]+/).filter(Boolean).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const lead = /^[\\/]/.test(p) ? '[\\\\/]+' : '';
  const drive = /^([A-Za-z]):$/.exec(parts[0] ?? '');
  if (drive) parts[0] = `(?:${drive[1]}:|[\\\\/]${drive[1]}(?=[\\\\/]))`;
  return new RegExp(`${lead}${parts.join('[\\\\/]+')}(?![A-Za-z0-9_-])`, 'gi');
}

/** Applies a redactor to every string inside a JSON-like value. */
export function redactDeep<T>(value: T, redact: (s: string) => string): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, redact)])) as T;
  }
  return value;
}
