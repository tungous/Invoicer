import { describe, expect, it } from 'vitest';
import { areaChartSvg, barChartAscii, barChartSvg, escapeXml, niceCeiling, type Bar } from './chart';

const bars: Bar[] = [
  { label: 'led 2026', value: 0n, display: '0,00 Kč' },
  { label: 'úno 2026', value: 5000n, display: '50,00 Kč' },
  { label: 'bře 2026', value: 10000n, display: '100,00 Kč' },
];

/** Plain integers keep the assertions readable; the real caller passes money. */
const format = (minor: bigint) => String(minor);

describe('niceCeiling', () => {
  it('rounds up to a readable axis maximum', () => {
    expect(niceCeiling(0)).toBe(1);
    expect(niceCeiling(1)).toBe(1);
    expect(niceCeiling(1.5)).toBe(2);
    expect(niceCeiling(12)).toBe(20);
    expect(niceCeiling(100)).toBe(100);
    expect(niceCeiling(101)).toBe(200);
    expect(niceCeiling(250)).toBe(250);
  });

  it('never returns zero, so a chart cannot divide by it', () => {
    expect(niceCeiling(-5)).toBe(1);
    expect(niceCeiling(0.0001)).toBeGreaterThan(0);
  });
});

describe('escapeXml', () => {
  it('escapes the four that matter in markup', () => {
    expect(escapeXml(`<a href="x">&'`)).toBe('&lt;a href=&quot;x&quot;&gt;&amp;\'');
  });
});

describe('barChartSvg', () => {
  it('draws one bar per point', () => {
    const svg = barChartSvg({ bars, format });
    expect(svg.match(/class="chart-bar/g)).toHaveLength(3);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('gives a zero value no height and a real value some', () => {
    const svg = barChartSvg({ bars, format });
    expect(svg).toMatch(/height="0\.0"/);
    expect(svg).toMatch(/height="[1-9][0-9.]*"/);
  });

  it('emphasises only the last bar when asked', () => {
    const svg = barChartSvg({ bars, format, highlightLast: true });
    expect(svg.match(/chart-bar-now/g)).toHaveLength(1);
    const rects = svg.split('<rect');
    expect(rects[rects.length - 1]).toContain('chart-bar-now');
  });

  it('labels every bar with the value in a tooltip', () => {
    const svg = barChartSvg({ bars, format });
    expect(svg).toContain('<title>úno 2026: 50,00 Kč</title>');
  });

  it('escapes a label that contains markup', () => {
    const svg = barChartSvg({
      bars: [{ label: '<script>', value: 1n, display: '1' }],
      format,
    });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('draws no gridlines at all when every value is zero', () => {
    const svg = barChartSvg({ bars: [{ label: 'led', value: 0n, display: '0' }], format });
    expect(svg).not.toContain('chart-grid');
    expect(svg).toContain('chart-base');
  });

  it('gives the chart an accessible name', () => {
    const svg = barChartSvg({ bars, format, title: 'Fakturováno po měsících' });
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Fakturováno po měsících"');
  });
});

describe('barChartAscii', () => {
  const text = barChartAscii({ bars, format, width: 10 });
  const lines = text.split('\n');

  it('is one line per bar plus an axis and a scale', () => {
    expect(lines).toHaveLength(bars.length + 2);
  });

  it('scales bars against the axis, and zero gets none', () => {
    expect(lines[0]).toBe(`led 2026 |${' '.repeat(11)}0,00 Kč`);
    expect(lines[1]).toBe(`úno 2026 |#####${' '.repeat(6)}50,00 Kč`);
    expect(lines[2]).toBe(`bře 2026 |########## 100,00 Kč`);
  });

  it('still renders for a series of zeros, with no division by zero', () => {
    const zero = barChartAscii({
      bars: [{ label: 'led', value: 0n, display: '0' }],
      format,
      width: 4,
    });
    expect(zero.split('\n')[0]).toBe('led |     0');
  });

  it('survives a mixed-length label set', () => {
    const mixed = barChartAscii({
      bars: [
        { label: 'led', value: 1n, display: '1' },
        { label: 'prosinec 2026', value: 2n, display: '2' },
      ],
      format,
      width: 4,
    });
    const rows = mixed.split('\n');
    // both bars start at the same column, so the axis lines up
    expect(rows[0]?.indexOf('|')).toBe(rows[1]?.indexOf('|'));
  });
});

describe('areaChartSvg', () => {
  it('renders a smooth monotone line and interactive hit targets', () => {
    const html = areaChartSvg({ bars, format, title: 'Fakturováno', color: '#3b82f6', id: 'czk' });
    expect(html).toContain('<svg class="chart area-chart"');
    expect(html).toContain('class="area-line"');
    expect(html).toContain('class="area-crosshair"');
    expect(html).toContain('class="shadcn-x-axis"');
    expect(html.match(/class="area-hit"/g)).toHaveLength(3);
    expect(html).toContain('<title>úno 2026: 50,00 Kč</title>');
  });
});
