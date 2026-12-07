/**
 * Charts, drawn by hand.
 *
 * Two renderings of the same series: an SVG for the screen and an ASCII one for
 * the terminal. Neither does any formatting of money itself — the caller passes
 * a `format`, so the exact integer minors are only ever turned into text by the
 * money module, and the chart cannot disagree with the table beside it.
 *
 * Values arrive as bigint (minor units) and are converted to `number` only for
 * geometry; every string a human reads comes from `format`.
 */

export interface Bar {
  /** the axis label, e.g. 'čvn 2026' */
  label: string;
  /** exact value, in minor units */
  value: bigint;
  /** the value as text, for tooltips and the ASCII form */
  display: string;
}

export interface BarChartOptions {
  bars: readonly Bar[];
  format: (minor: bigint) => string;
  width?: number;
  height?: number;
  ticks?: number;
  /** the label across the chart, for the accessible name */
  title?: string;
  /** emphasise the last bar (the current month) */
  highlightLast?: boolean;
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Round a maximum up to 1, 2, 2.5 or 5 times a power of ten. */
export function niceCeiling(value: number): number {
  if (!(value > 0)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 2, 2.5, 5, 10]) {
    const candidate = step * magnitude;
    if (candidate >= value) return candidate;
  }
  return 10 * magnitude;
}

export function barChartSvg(opts: BarChartOptions): string {
  const width = opts.width ?? 780;
  const height = opts.height ?? 240;
  const ticks = opts.ticks ?? 4;
  const bars = opts.bars;

  // a right gutter holds the tick labels, so they never sit over the bars
  const pad = { top: 12, right: 86, bottom: 30, left: 4 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;

  const maxValue = bars.reduce((max, bar) => (bar.value > max ? bar.value : max), 0n);
  const scaleMax = niceCeiling(Number(maxValue));
  const step = bars.length > 0 ? plotWidth / bars.length : plotWidth;
  const barWidth = Math.max(2, Math.min(40, step * 0.6));

  const parts: string[] = [];
  parts.push(
    `<svg class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"` +
      ` role="img" aria-label="${escapeXml(opts.title ?? 'Monthly totals')}">`,
  );

  if (maxValue > 0n) {
    for (let i = 0; i <= ticks; i++) {
      const y = pad.top + plotHeight - (plotHeight * i) / ticks;
      const value = BigInt(Math.round((scaleMax * i) / ticks));
      parts.push(
        `<line class="chart-grid" x1="${pad.left}" y1="${y.toFixed(1)}"` +
          ` x2="${(width - pad.right).toFixed(1)}" y2="${y.toFixed(1)}"/>`,
      );
      parts.push(
        `<text class="chart-tick" x="${width - 4}" y="${(y + 4).toFixed(1)}"` +
          ` text-anchor="end">${escapeXml(opts.format(value))}</text>`,
      );
    }
  }

  bars.forEach((bar, index) => {
    const value = Number(bar.value);
    const barHeight = maxValue > 0n ? (plotHeight * value) / scaleMax : 0;
    const x = pad.left + index * step + (step - barWidth) / 2;
    const y = pad.top + plotHeight - barHeight;
    const now = opts.highlightLast && index === bars.length - 1;
    parts.push(
      `<rect class="chart-bar${now ? ' chart-bar-now' : ''}" x="${x.toFixed(1)}"` +
        ` y="${y.toFixed(1)}" width="${barWidth.toFixed(1)}"` +
        ` height="${Math.max(barHeight, bar.value > 0n ? 1.5 : 0).toFixed(1)}"` +
        ` data-label="${escapeXml(bar.label)}" data-value="${escapeXml(bar.display)}">` +
        `<title>${escapeXml(`${bar.label}: ${bar.display}`)}</title></rect>`,
    );
    // with narrow bars only every other month label fits
    const every = step < 52 ? 2 : 1;
    if (index % every === 0 || index === bars.length - 1) {
      parts.push(
        `<text class="chart-axis" x="${(x + barWidth / 2).toFixed(1)}" y="${height - 9}"` +
          ` text-anchor="middle">${escapeXml(bar.label)}</text>`,
      );
    }
  });

  parts.push(
    `<line class="chart-base" x1="${pad.left}" y1="${(pad.top + plotHeight).toFixed(1)}"` +
      ` x2="${(width - pad.right).toFixed(1)}" y2="${(pad.top + plotHeight).toFixed(1)}"/>`,
  );
  parts.push('</svg>');
  return parts.join('\n');
}

export interface AsciiChartOptions {
  bars: readonly Bar[];
  format: (minor: bigint) => string;
  /** width of the bar area, excluding the label and the value */
  width?: number;
}

export function barChartAscii(opts: AsciiChartOptions): string {
  const barWidth = opts.width ?? 44;
  const bars = opts.bars;
  const labelWidth = bars.reduce((max, bar) => Math.max(max, bar.label.length), 0);
  const maxValue = bars.reduce((max, bar) => (bar.value > max ? bar.value : max), 0n);

  const lines: string[] = [];
  for (const bar of bars) {
    const filled =
      maxValue > 0n
        ? Math.round((barWidth * Number(bar.value)) / Number(niceCeiling(Number(maxValue))))
        : 0;
    lines.push(
      `${bar.label.padEnd(labelWidth)} |${'#'.repeat(filled)}${' '.repeat(barWidth - filled)} ` +
        bar.display,
    );
  }

  const gutter = ' '.repeat(labelWidth + 2);
  lines.push(`${gutter}+${'-'.repeat(barWidth)}`);
  const scaleEnd = opts.format(niceCeiling(Number(maxValue)) === 1 ? 0n : BigInt(niceCeiling(Number(maxValue))));
  const zero = opts.format(0n);
  const padding = Math.max(barWidth - zero.length - scaleEnd.length, 1);
  lines.push(`${gutter}${zero}${' '.repeat(padding)}${scaleEnd}`);
  return lines.join('\n');
}
