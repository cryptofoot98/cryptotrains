/** Minimal dependency-free SVG line chart (light/dark aware via prefers-color-scheme). */
export interface Series {
  name: string;
  values: number[];
}

const COLORS = ['#d1495b', '#2e86ab', '#3bb273', '#e1a100', '#7768ae'];

export function lineChart(title: string, series: Series[], opts: { log?: boolean } = {}): string {
  const W = 760, H = 320, L = 70, R = 20, T = 40, B = 60;
  const n = Math.max(...series.map((s) => s.values.length));
  const f = (v: number) => (opts.log ? Math.log10(Math.max(v, 1e-9)) : v);
  const all = series.flatMap((s) => s.values.filter(Number.isFinite).map(f));
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (!opts.log) lo = Math.min(0, lo);
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (f(v) - lo) / (hi - lo)) * (H - T - B);
  const fmt = (v: number) => {
    const a = Math.abs(v);
    if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return (v / 1e3).toFixed(1) + 'k';
    if (a >= 1) return v.toFixed(a >= 100 ? 0 : 1);
    return v.toPrecision(2);
  };
  let grid = '';
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const fv = lo + ((hi - lo) * i) / ticks;
    const v = opts.log ? 10 ** fv : fv;
    const yy = T + (1 - i / ticks) * (H - T - B);
    grid += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="g"/>`;
    grid += `<text x="${L - 8}" y="${yy + 4}" text-anchor="end" class="t">${fmt(v)}</text>`;
  }
  for (let d = 0; d < n; d += 90) {
    grid += `<text x="${x(d)}" y="${H - B + 18}" text-anchor="middle" class="t">d${d}</text>`;
  }
  const lines = series
    .map((s, si) => {
      const pts = s.values
        .map((v, i) => (Number.isFinite(v) ? `${x(i).toFixed(1)},${y(v).toFixed(1)}` : ''))
        .filter(Boolean)
        .join(' ');
      return `<polyline fill="none" stroke="${COLORS[si % COLORS.length]}" stroke-width="2" points="${pts}"/>`;
    })
    .join('');
  const legendRows = Math.ceil(series.length / 2);
  const legend = series
    .map(
      (s, si) =>
        `<g transform="translate(${L + (si % 2) * 340},${H - 28 + Math.floor(si / 2) * 14})">` +
        `<rect width="10" height="10" y="-9" fill="${COLORS[si % COLORS.length]}"/>` +
        `<text x="14" class="t">${esc(s.name)}</text></g>`,
    )
    .join('');
  const height = H + Math.max(0, legendRows - 1) * 14;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${height}" font-family="system-ui,sans-serif">
<style>.t{font-size:11px;fill:#444}.g{stroke:#ddd}.h{font-size:14px;font-weight:600;fill:#222}
@media (prefers-color-scheme:dark){.t{fill:#bbb}.g{stroke:#333}.h{fill:#eee}}</style>
<text x="${L}" y="22" class="h">${esc(title)}${opts.log ? ' (log scale)' : ''}</text>${grid}${lines}${legend}</svg>
`;
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}
