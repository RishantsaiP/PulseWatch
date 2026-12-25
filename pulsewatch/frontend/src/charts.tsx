import { useId, useState } from "react";
import {
  Activity,
  ChartColumn,
  ChartSpline,
  CircleCheck,
  Clock3,
  Expand,
  Gauge,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { format, period, type Check, type Clock, type Dashboard } from "./data";
import { Dialog, Empty, Select } from "./ui";

function Spark({ values, bars = false }: { values: number[]; bars?: boolean }) {
  const id = useId();
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const points = values.map((v, i) => ({
    x: (i * 100) / (values.length - 1),
    y: span === 0 ? 21 : 34 - (28 * (v - min)) / span,
  }));
  if (bars)
    return (
      <svg className="spark" viewBox="-3 0 106 43" aria-hidden="true">
        {points.map(({ x, y }, i) => (
          <rect
            key={i}
            x={x - 1.7}
            y={y}
            width={3.4}
            height={42 - y}
            opacity={0.52 + (i / points.length) * 0.48}
            rx="1.6"
            fill="currentColor"
          />
        ))}
      </svg>
    );
  const end = points[points.length - 1];
  let d = "M0 " + points[0].y;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const mid = (a.x + b.x) / 2;
    d += ` C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`;
  }
  return (
    <svg className="spark" viewBox="-1 0 106 43" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".3" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + " L100 43 H0 Z"} fill={`url(#${id})`} />
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx={100} cy={end.y} r="2.6" fill="currentColor" />
    </svg>
  );
}

function Metric({
  title,
  range,
  icon: Icon,
  value,
  unit,
  color,
  values,
  hint,
  bars,
}: {
  title: string;
  range: string;
  icon: LucideIcon;
  value: number | null;
  unit?: string;
  color: string;
  values: number[];
  hint: string;
  bars?: boolean;
}) {
  return (
    <article className={"panel metric " + color} title={hint}>
      <div className="eyebrow flex items-center gap-2.5">
        <Icon size={18} />
        {title}
      </div>
      <div className="metric-bottom">
        <strong className={format(value).length >= 7 ? "smaller" : ""}>
          {format(value)}
          {unit && value !== null && <small>{unit}</small>}
        </strong>
        <Spark values={values} bars={bars} />
      </div>
      <p className="period">{period(range)}</p>
    </article>
  );
}

export function Metrics({ data }: { data: Dashboard }) {
  const { stats, checks, incidents } = data;
  const samples = checks.slice(0, 32).reverse();
  const success = samples.map((_, i) => {
    const window = samples.slice(Math.max(i - 4, 0), i + 1);
    return window.filter((c) => c.status === "UP").length / window.length;
  });
  const volume = samples.slice(-21).map((_, i, recent) => stats.totalChecks - recent.length + i + 1);
  const openings = samples.map(c => incidents.filter(i => i.startedAt === c.timestamp && i.monitorId === c.monitorId).length);
  return (
    <section className="metrics" aria-label="Statistics">
      <Metric
        title="Check Success Rate"
        range={data.range}
        icon={Gauge}
        value={stats.checkSuccessRate}
        unit="%"
        color="green"
        values={success}
        hint="Successful checks ÷ saved checks. The line shows rolling success over up to five checks in the latest 32 samples."
      />
      <Metric
        title="Avg. response"
        range={data.range}
        icon={Clock3}
        value={stats.averageResponseTime}
        unit="ms"
        color="purple"
        values={samples.slice(-20).map((c) => c.responseTime)}
        hint="Average time for all attempts · line shows the latest 20 attempts"
      />
      <Metric
        title="Total checks"
        range={data.range}
        icon={CircleCheck}
        value={stats.totalChecks}
        color="blue"
        values={volume}
        bars
        hint="Saved checks · bars show the running count for the latest 21 attempts"
      />
      <Metric
        title="Incidents"
        range={data.range}
        icon={TriangleAlert}
        value={stats.incidentCount}
        color="orange"
        values={openings}
        hint="Incidents opened in this period · line marks openings at the latest 32 checks"
      />
    </section>
  );
}

export function Breakdown({ data }: { data: Dashboard }) {
  const { stats } = data;
  const { totalChecks, successfulChecks, failedChecks } = stats;
  const [highlight, setHighlight] = useState<number | null>(null);
  const values = [successfulChecks, failedChecks];
  const percent = (value: number) => (totalChecks ? (value / totalChecks) * 100 : 0);
  const parts = values.map(percent);
  const gap = Math.min(1.15, parts[0] / 2, parts[1] / 2);
  return (
    <article className="panel breakdown">
      <h2>Check breakdown <span className="period">· {period(data.range)}</span></h2>
      <div className="ring">
        <svg viewBox="-108 -108 216 216" aria-hidden="true">
          <circle
            r="98"
            stroke="#506364"
            strokeWidth="5"
            opacity=".7"
            strokeDasharray="1.2 4.93"
            fill="none"
          />
          <circle r="83" stroke="#243235" strokeWidth="15" fill="none" />
          {parts.map(
            (part, i) =>
              part > 0 && (
                <circle
                  key={i}
                  r="83"
                  transform="rotate(-90)"
                  pathLength={100}
                  stroke={i ? "var(--red)" : "var(--green)"}
                  strokeDasharray={`${part - gap} ${100 - part + gap}`}
                  strokeDashoffset={-gap / 2 - (i ? parts[0] : 0)}
                  opacity={highlight === null || highlight === i ? 1 : 0.32}
                  strokeWidth={highlight === i ? 19 : 15}
                  fill="none"
                  onMouseEnter={() => setHighlight(i)}
                  onMouseLeave={() => setHighlight(null)}
                />
              ),
          )}
        </svg>
        <div>
          <strong>{format(highlight === null ? totalChecks : values[highlight])}</strong>
          <span className="eyebrow">
            {highlight === null ? "Total checks" : highlight ? "Failed" : "Successful"}
          </span>
        </div>
      </div>
      <div className="keys">
        {values.map((n, i) => (
          <div
            key={i}
            className="key-row"
            onMouseEnter={() => setHighlight(i)}
            onMouseLeave={() => setHighlight(null)}
          >
            <i className={"dot " + (i ? "negative" : "positive")} />
            {i ? "Failed" : "Successful"}
            <b>{format(n)}</b>
            <span>{totalChecks ? parts[i].toFixed(2) + "%" : "—"}</span>
          </div>
        ))}
      </div>
    </article>
  );
}

const limits = {
  "10": "Last 10 checks",
  "20": "Last 20 checks",
  "50": "Last 50 checks",
  "100": "Last 100 checks",
};

function Plot({ samples, bars, clock }: { samples: Check[]; bars: boolean; clock: Clock }) {
  const id = useId();
  if (!samples.length) return <Empty>No checks in this period</Empty>;
  const includeDay = clock(samples[0].timestamp, true).split(",")[0] !==
    clock(samples[samples.length - 1].timestamp, true).split(",")[0];
  const max = Math.max(...samples.map((c) => c.responseTime), 1);
  const base = 10 ** Math.floor(Math.log10(max / 4));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * base >= max / 4)! * base;
  const ticks = [0, 1, 2, 3, 4].map((n) => +(n * step).toFixed(3));
  return (
    <div className="plot">
      <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
        <ComposedChart data={samples} margin={{ top: 12, right: 27, bottom: 4, left: 0 }}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--green)" stopOpacity=".36" />
              <stop offset="100%" stopColor="var(--green)" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--grid)" strokeDasharray="3 5" vertical={false} />
          <XAxis
            dataKey="timestamp"
            axisLine={false}
            tickLine={false}
            tickMargin={14}
            minTickGap={34}
            interval="preserveStartEnd"
            tickFormatter={(date) => clock(date, includeDay)}
            tick={{ fill: "var(--dim)", fontSize: 11 }}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            width={60}
            tickMargin={10}
            ticks={ticks}
            domain={[0, ticks[4]]}
            tickFormatter={(v) => v + " ms"}
            tick={{ fill: "var(--dim)", fontSize: 11 }}
          />
          <Tooltip
            isAnimationActive={false}
            cursor={{ stroke: "#607d78", strokeDasharray: "4 4", fill: "#70878812" }}
            content={({ active, payload }) => {
              const c: Check | undefined = payload?.[0]?.payload;
              return active && c ? (
                <div className="tip">
                  <span>{clock(c.timestamp, true)}</span>
                  <strong>{format(c.responseTime)} ms</strong>
                  <span className={c.status === "UP" ? "positive" : "negative"}>
                    {c.status} · {c.statusCode ?? "No response"}
                  </span>
                </div>
              ) : null;
            }}
          />
          {bars ? (
            <Bar
              dataKey="responseTime"
              fill="var(--green)"
              radius={[4, 4, 0, 0]}
              maxBarSize={26}
              isAnimationActive={false}
            />
          ) : (
            <Area
              type="monotone"
              stroke="var(--green)"
              strokeWidth={2.4}
              fill={`url(#${id})`}
              dot={({ cx, cy, index }) =>
                index === samples.length - 1 ? (
                  <g key={index}>
                    <circle cx={cx} cy={cy} r="9" fill="#55f6a532" />
                    <circle cx={cx} cy={cy} r="4" fill="var(--green)" />
                  </g>
                ) : (
                  <g key={index} />
                )
              }
              activeDot={{ r: 5, fill: "var(--green)", stroke: "#0b251e" }}
              dataKey="responseTime"
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function Latency({ data, clock }: { data: Dashboard; clock: Clock }) {
  const [limit, setLimit] = useState("20");
  const [bars, setBars] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const samples = data.checks.slice(0, Number(limit)).reverse();
  const caption = <p className="period">
    {period(data.range)} · Latest {samples.length} of {format(data.stats.totalChecks)} checks · Spaced by check
  </p>;
  const controls = (
    <div className="flex items-center gap-2">
      <Select compact label="Chart history" value={limit} options={limits} change={setLimit} />
      <button
        className="icon-btn small"
        title={bars ? "Show line chart" : "Show bar chart"}
        onClick={() => setBars(!bars)}
      >
        {bars ? <ChartSpline size={16} /> : <ChartColumn size={16} />}
      </button>
    </div>
  );
  return (
    <article className="panel latency">
      <div className="between chart-head">
        <h2>Response time</h2>
        <div className="flex items-center gap-2">
          {controls}
          <button title="Expand chart" className="icon-btn small" onClick={() => setExpanded(true)}>
            <Expand size={16} />
          </button>
        </div>
      </div>
      {caption}
      <Plot samples={samples} bars={bars} clock={clock} />
      {expanded && (
        <Dialog wide title="Response time" close={() => setExpanded(false)}>
          <div className="between mb-5">
            <Activity className="positive" />
            {controls}
          </div>
          {caption}
          <Plot samples={samples} bars={bars} clock={clock} />
        </Dialog>
      )}
    </article>
  );
}
