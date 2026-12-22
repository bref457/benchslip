import { LOCKUP } from './brand.js';
import type { ReportData } from './report.js';
import { escapeHtml as e } from './slip.js';

/** The share image is 4:5, the tallest format social networks usually show uncropped. */
export const IMAGE_WIDTH = 1080;
const IMAGE_HEIGHT = 1350;
/** More variants than this would become too small to read, so the image grows instead. */
const LINES_THAT_FIT = 7;

/** The receipt, the same in the report and in the image. */
export function receiptHtml(r: ReportData): string {
  const k = r.receipt;
  const lines = k.lines.map(
    (x) => `<li${x.winner ? ' class="win"' : ''}><span class="name">${e(x.name)}</span><span>${e(x.score)}</span><span class="cost">${e(x.cost)}</span><small>${e([x.winner && 'WINNER', x.note].filter(Boolean).join(' · '))}</small></li>`,
  );
  return `<article class="receipt" id="receipt">
${r.simulated ? '<p class="sim">SIMULATED AGENT. A stand-in replaced Claude Code. These numbers measure nothing.</p>' : ''}
<header><img class="brand" src="${LOCKUP}" width="551" height="220" alt="BenchSlip"><p class="tagline">stop guessing which agent setup works</p></header>
<section>
<h1>${e(r.taskTitle)}</h1>
<p class="facts">${e([r.repo, k.runs, `repeats: ${r.repeats}`].filter(Boolean).join(' · '))}</p>
</section>
<section>
<ul class="lines">
${lines.join('\n')}
</ul>
</section>
<section>
<p class="total"><span>${e(k.totalLabel)}</span><b>${e(k.total)}</b></p>
<div class="versus">${k.comparison.map((t) => `<p>${e(t)}</p>`).join('')}</div>
</section>
<section>
<p class="foot">${e(k.footnotes.join(' '))}</p>
<p class="status${k.done ? ' done' : ''}">${e(k.status)}</p>
</section>
</article>`;
}

/** All sizes are multiples of --u, one pixel of the 1080 pixel wide image. */
export const RECEIPT_CSS = `:root{--ink:#111;--soft:#5f5f5f;--line:#b4b4b0;--paper:#fffffb;--desk:#e3e5e2;--green:#00823f;--tint:#e7f6ec;--bad:#a32a1c;--mono:"DejaVu Sans Mono","Cascadia Mono",Consolas,Menlo,monospace}
*{box-sizing:border-box}
body{margin:0;background:var(--desk);color:var(--ink);font-family:"DejaVu Sans",Verdana,Geneva,sans-serif;font-variant-numeric:tabular-nums}
p,h1,h2,ul{margin:0}
p,h1,h2,li,.name{overflow-wrap:anywhere}
.receipt{width:calc(920*var(--u));max-width:100%;margin:auto;padding:calc(44*var(--u)) calc(52*var(--u)) calc(60*var(--u));background:var(--paper);font-size:calc(30*var(--u));line-height:1.35;text-align:center;clip-path:polygon(${tornEdge()})}
.receipt section{border-top:max(1px,calc(3*var(--u))) dashed var(--line);margin-top:calc(26*var(--u));padding-top:calc(26*var(--u))}
.brand{display:block;width:calc(420*var(--u));height:auto;margin:0 auto calc(14*var(--u));mix-blend-mode:multiply}
.sim{margin-bottom:calc(28*var(--u));padding:calc(14*var(--u));background:var(--ink);color:var(--paper);font-weight:700}
.tagline,.facts,.foot,.lines small{color:var(--soft)}
h1{font-size:calc(42*var(--u));line-height:1.25;text-wrap:balance}
.facts{margin-top:calc(10*var(--u));font-family:var(--mono);font-size:calc(28*var(--u))}
.lines{list-style:none;padding:0;text-align:left}
.lines li{display:grid;grid-template-columns:1fr auto auto;column-gap:calc(34*var(--u));align-items:baseline;padding:calc(10*var(--u)) calc(26*var(--u));border:calc(4*var(--u)) solid transparent;border-radius:calc(20*var(--u))}
.lines li+li{margin-top:calc(4*var(--u))}
.lines span{font-family:var(--mono);font-size:calc(40*var(--u));line-height:1.3}
.lines small{grid-column:1/-1;font-size:calc(28*var(--u))}
.lines .cost{font-weight:700;text-align:right}
.lines .win{border-color:var(--green);background:var(--tint)}
.win .name{font-weight:700}
.lines .win .cost,.lines .win small{color:var(--green);font-weight:700}
.total{display:flex;justify-content:space-between;align-items:baseline;gap:calc(24*var(--u));padding:0 calc(30*var(--u));font-size:calc(36*var(--u));font-weight:700}
.total b{font-family:var(--mono);font-size:calc(46*var(--u))}
.versus{margin-top:calc(10*var(--u));font-size:calc(29*var(--u));text-wrap:balance}
.foot{font-size:calc(26*var(--u));text-wrap:balance}
.status{margin-top:calc(10*var(--u));font-family:var(--mono);font-size:calc(34*var(--u));font-weight:700}
.status.done{color:var(--green)}
`;

export function imageHeight(r: ReportData): number {
  return IMAGE_HEIGHT + Math.max(0, r.receipt.lines.length - LINES_THAT_FIT) * 90;
}

/** A page that shows nothing but the receipt, centred. Its script only shrinks a long receipt until it fits. */
export function imagePage(r: ReportData): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<style>
${RECEIPT_CSS}
html{--u:1px}
body{width:${IMAGE_WIDTH}px;height:${imageHeight(r)}px;overflow:hidden;display:grid;place-items:center}
.receipt{width:920px;margin:0}
</style>
<body>
${receiptHtml(r)}
<script>
const box = document.querySelector('.receipt');
// Not innerHeight: a headless window can be smaller than the picture it takes.
for (let u = 1; box.offsetHeight > ${imageHeight(r) - 60} && u > 0.4; u -= 0.01) document.documentElement.style.setProperty('--u', u + 'px');
</script>
</body>
</html>
`;
}

/** The zigzag lower edge of a till receipt. */
function tornEdge(): string {
  const teeth = 26;
  const points = ['0 0', '100% 0'];
  for (let i = teeth * 2; i >= 0; i--) points.push(`${((i / (teeth * 2)) * 100).toFixed(2)}% ${i % 2 ? '100%' : 'calc(100% - 22*var(--u))'}`);
  return points.join(',');
}
