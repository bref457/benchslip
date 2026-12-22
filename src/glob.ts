/** Small matcher for forward-slash paths: `**`, `*` and `?`. A pattern for a folder also matches the folder itself. */
export function matchesGlob(path: string, pattern: string): boolean {
  return toRegExp(pattern).test(normalize(path));
}

export function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => matchesGlob(path, p));
}

function normalize(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function toRegExp(pattern: string): RegExp {
  const p = normalize(pattern).replace(/\/$/, '/**');
  let out = '';
  for (let i = 0; i < p.length; i++) {
    if (p.startsWith('/**', i) && i + 3 === p.length) {
      out += '(?:/.*)?';
      i += 2;
    } else if (p.startsWith('**/', i)) {
      out += '(?:.*/)?';
      i += 2;
    } else if (p.startsWith('**', i)) {
      out += '.*';
      i += 1;
    } else if (p[i] === '*') out += '[^/]*';
    else if (p[i] === '?') out += '[^/]';
    else out += p[i]!.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // Windows and default macOS file systems ignore case, so a protected path must too.
  return new RegExp(`^${out}$`, 'i');
}
