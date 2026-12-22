const SECONDS = { h: 3600, m: 60, s: 1 };

/** Turns "1h30m" into seconds. */
export function parseDuration(text) {
  const match = /^(\d+)([hms])/.exec(text.trim());
  if (!match) throw new Error(`Not a duration: ${text}`);
  return Number(match[1]) * SECONDS[match[2]];
}
