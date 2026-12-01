import { dailyWeights, type VisitRecord } from "@/lib/visit-stats";

// Line chart of daily median weight. Compact mode is for the dashboard card.
export default function WeightTrend({ visits, compact = false }: { visits: VisitRecord[]; compact?: boolean }) {
  const points = dailyWeights(visits);
  if (points.length === 0 || (compact && points.length < 2)) return null;

  const latest = points[points.length - 1];
  const min = Math.min(...points.map((p) => p.kg));
  const max = Math.max(...points.map((p) => p.kg));
  const x = (i: number) => 6 + (i / Math.max(1, points.length - 1)) * 288;
  const y = (kg: number) => (max === min ? 32 : 58 - ((kg - min) / (max - min)) * 52);

  const chart = (
    <svg
      viewBox="0 0 300 64"
      preserveAspectRatio={compact ? "none" : undefined}
      className={`w-full text-emerald-600 dark:text-emerald-400 ${compact ? "h-9" : "h-auto mt-3"}`}
      role="img"
      aria-label={`Daily median weight from ${points[0].kg.toFixed(2)} to ${latest.kg.toFixed(2)} kilograms`}
    >
      <polyline
        points={points.map((p, i) => `${x(i)},${y(p.kg)}`).join(" ")}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {!compact &&
        points.map((p, i) => (
          <circle key={p.day} cx={x(i)} cy={y(p.kg)} r="3" fill="currentColor">
            <title>{`${p.day}: ${p.kg.toFixed(2)} kg`}</title>
          </circle>
        ))}
    </svg>
  );

  if (compact) return chart;

  return (
    <section className="rounded-[22px] bg-white dark:bg-[#181E2B] border border-black/[0.06] dark:border-white/[0.08] p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Weight Trend (daily median)
        </h3>
        <span className="text-[14px] font-black font-mono">{latest.kg.toFixed(2)} kg</span>
      </div>

      {points.length > 1 ? (
        <>
          {chart}
          <div className="flex justify-between mt-1.5 text-[10px] font-mono text-neutral-500">
            <span>{points[0].day}</span>
            <span>
              Range {min.toFixed(2)} to {max.toFixed(2)} kg
            </span>
            <span>{latest.day}</span>
          </div>
        </>
      ) : (
        <p className="mt-1 text-[11px] text-neutral-500">A trend line needs visits on at least two days.</p>
      )}
    </section>
  );
}
