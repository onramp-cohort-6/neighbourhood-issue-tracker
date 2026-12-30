"use client";

import { useI18n } from "@/i18n/provider";
import type { Category } from "@/lib/api/types";

type TrendPoint = { date: string; reported: number; resolved: number };

const W = 560;
const H = 200;
const PAD = { top: 12, right: 12, bottom: 24, left: 34 };

/** A round number at or above the largest value that splits into four whole steps: 0, 2, 4, 6, 8. */
function ceiling(max: number) {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max));
  return [0.4, 0.8, 1.2, 2, 4, 8, 12].map(factor => Math.round(factor * step)).find(value => value >= max && value % 4 === 0) ?? Math.ceil(max / 4) * 4;
}

/** Issues reported and resolved per day. The table under it carries the same numbers for screen readers. */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const { t, formatNumber, locale } = useI18n();
  const shortDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
  const top = ceiling(Math.max(1, ...points.flatMap(point => [point.reported, point.resolved])));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (index: number) => PAD.left + (points.length > 1 ? (index / (points.length - 1)) * innerW : innerW / 2);
  const y = (value: number) => PAD.top + innerH - (value / top) * innerH;
  const line = (key: "reported" | "resolved") => points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)} ${y(point[key]).toFixed(1)}`).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(part => Math.round(top * part));
  const labels = points.length > 1 ? [0, Math.round((points.length - 1) / 3), Math.round(((points.length - 1) * 2) / 3), points.length - 1] : [0];
  const sum = (key: "reported" | "resolved") => points.reduce((total, point) => total + point[key], 0);

  return (
    <figure className="chart">
      <figcaption className="chart-legend">
        <span><i className="line-reported"/>{t("chart.reported")} <strong>{formatNumber(sum("reported"))}</strong></span>
        <span><i className="line-resolved"/>{t("chart.resolved")} <strong>{formatNumber(sum("resolved"))}</strong></span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("chart.trendLabel", { days: formatNumber(points.length) })}>
        {ticks.map(tick => (
          <g key={tick}>
            <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)}/>
            <text className="chart-axis" x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">{formatNumber(tick)}</text>
          </g>
        ))}
        {labels.map(index => <text key={index} className="chart-axis" x={x(index)} y={H - 6} textAnchor={index === 0 ? "start" : index === points.length - 1 ? "end" : "middle"}>{shortDate.format(new Date(`${points[index].date}T00:00:00Z`))}</text>)}
        <path className="chart-area" d={`${line("reported")} L${x(points.length - 1).toFixed(1)} ${y(0)} L${x(0).toFixed(1)} ${y(0)} Z`}/>
        <path className="chart-line line-resolved" d={line("resolved")}/>
        <path className="chart-line line-reported" d={line("reported")}/>
      </svg>
    </figure>
  );
}

const SLICES = 5;
const R = 54;
const CIRCLE = 2 * Math.PI * R;

/** The share of each category: the five largest, and the rest together. */
export function CategoryDonut({ counts }: { counts: { category: Category; count: number }[] }) {
  const { t, formatNumber } = useI18n();
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const rest = counts.slice(SLICES).reduce((sum, item) => sum + item.count, 0);
  const slices = [
    ...counts.slice(0, SLICES).map(item => ({ label: t(`category.${item.category}`), count: item.count })),
    ...(rest ? [{ label: t("chart.others"), count: rest }] : []),
  ];
  if (total === 0) return <p className="empty-note">{t("chart.empty")}</p>;
  const starts = slices.map((_, index) => slices.slice(0, index).reduce((sum, slice) => sum + slice.count, 0));

  return (
    <div className="donut">
      <svg viewBox="0 0 140 140" role="img" aria-label={t("chart.categoryLabel")}>
        <g transform="rotate(-90 70 70)">
          {slices.map((slice, index) => (
            <circle key={slice.label} className={`slice-${index}`} cx="70" cy="70" r={R} fill="none" strokeWidth="20"
              strokeDasharray={`${Math.max(0, (slice.count / total) * CIRCLE - 2)} ${CIRCLE}`} strokeDashoffset={-(starts[index] / total) * CIRCLE}/>
          ))}
        </g>
        <text className="donut-total" x="70" y="68" textAnchor="middle">{formatNumber(total)}</text>
        <text className="chart-axis" x="70" y="85" textAnchor="middle">{t("chart.total")}</text>
      </svg>
      <ul>
        {slices.map((slice, index) => (
          <li key={slice.label}><i className={`slice-${index}`}/><span>{slice.label}</span><strong>{formatNumber(slice.count)}</strong><small>{formatNumber(Math.round((slice.count / total) * 100))}%</small></li>
        ))}
      </ul>
    </div>
  );
}
