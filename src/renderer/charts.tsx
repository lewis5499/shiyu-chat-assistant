import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { TopicWeight } from '../shared/types';

export function ChartTip({ active, payload, label, unit = '条', suffix }: any) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload || {};
  return (
    <div className="chart-tip">
      <span>{row.fullLabel || row.fullDate || label}</span>
      {payload.map((p: any, i: number) => (
        <div key={i} className="chart-tip-row">
          <i style={{ background: p.color || p.fill || 'var(--accent)' }} />
          <span>{p.name}</span>
          <strong>{p.value}{p.name?.includes('温度') ? '' : p.name?.includes('占比') ? '%' : unit}</strong>
        </div>
      ))}
      {suffix && <small>{suffix(row)}</small>}
    </div>
  );
}

export function VolumeAreaChart({
  data,
  height = 220,
  compareData,
}: {
  data: { date: string; label: string; count: number; temperature?: number; fullLabel?: string }[];
  height?: number;
  compareData?: { date: string; label: string; count: number }[];
}) {
  const withPrev = (compareData || []).map((d, i) => ({
    label: d.label,
    prev: d.count,
    fullLabel: d.date,
  }));
  const merged = data.map((d, i) => ({ ...d, prev: withPrev[i]?.prev }));
  return (
    <div style={{ width: '100%', height }}>
      <ResponsiveContainer>
        <ComposedChart data={merged} margin={{ top: 8, right: 22, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id="volumeFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--accent)" stopOpacity={0.25} />
              <stop offset="1" stopColor="var(--accent)" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} tickMargin={8} />
          <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={false} width={38} />
          <Tooltip content={<ChartTip />} cursor={{ stroke: 'var(--line-strong)', strokeDasharray: '3 3' }} />
          {compareData && <Line type="monotone" dataKey="prev" name="上期" stroke="var(--faint)" strokeWidth={1.5} strokeDasharray="4 4" dot={false} />}
          <Area type="monotone" dataKey="count" name="消息量" stroke="var(--accent)" strokeWidth={2} fill="url(#volumeFill)" activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--panel-solid)' }} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TopicDonut({
  topics,
  height = 210,
}: {
  topics: TopicWeight[];
  height?: number;
}) {
  const data = topics.slice(0, 8).map((t) => ({ name: t.name, value: t.weight, color: t.color, count: t.count }));
  if (data.length === 0) return <div className="chart-empty" style={{ height }}>还没有话题数据</div>;
  return (
    <div className="donut-wrap" style={{ height }}>
      <div className="donut-chart">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="92%" paddingAngle={2} stroke="none" isAnimationActive={false}>
              {data.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
            <Tooltip content={<ChartTip unit="%" />} />
          </PieChart>
        </ResponsiveContainer>
        <div className="donut-center">
          <strong>{data.length}</strong>
          <span>个话题</span>
        </div>
      </div>
      <div className="donut-legend">
        {topics.slice(0, 8).map((t) => (
          <div className="legend-row" key={t.name}>
            <i style={{ background: t.color }} />
            <span>{t.name}</span>
            <strong>{t.weight}%</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SentimentBars({
  positive,
  neutral,
  negative,
  height = 14,
}: {
  positive: number;
  neutral: number;
  negative: number;
  height?: number;
}) {
  return (
    <div className="sentiment-bars" style={{ height }}>
      {positive > 0 && <i className="sent-positive" style={{ width: `${positive}%` }} />}
      {neutral > 0 && <i className="sent-neutral" style={{ width: `${neutral}%` }} />}
      {negative > 0 && <i className="sent-negative" style={{ width: `${negative}%` }} />}
    </div>
  );
}

export function HourBars({ data }: { data: { hour: number; count: number }[] }) {
  const filtered = data;
  return (
    <div style={{ width: '100%', height: 140 }}>
      <ResponsiveContainer>
        <BarChart data={filtered} margin={{ top: 5, right: 4, left: -28, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="hour" tickFormatter={(h) => `${h}时`} tick={{ fill: 'var(--muted)', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} interval={3} />
          <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 10 }} tickLine={false} axisLine={false} width={35} />
          <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--hover)' }} />
          <Bar dataKey="count" name="消息量" fill="var(--accent)" radius={[3, 3, 0, 0]} maxBarSize={12} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MonthBars({ data }: { data: { label: string; count: number; fullLabel?: string }[] }) {
  return (
    <div style={{ width: '100%', height: 150 }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 5, right: 8, left: -24, bottom: 0 }}>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} />
          <YAxis allowDecimals={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} tickLine={false} axisLine={false} width={38} />
          <Tooltip content={<ChartTip />} cursor={{ fill: 'var(--hover)' }} />
          <Bar dataKey="count" name="消息量" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export function TempMiniArea({ data }: { data: { date: string; label: string; value: number }[] }) {
  return (
    <div style={{ width: '100%', height: 128 }}>
      <ResponsiveContainer>
        <AreaChart data={data} margin={{ top: 8, right: 4, left: -26, bottom: 0 }}>
          <defs>
            <linearGradient id="tempFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--teal)" stopOpacity={0.24} />
              <stop offset="1" stopColor="var(--teal)" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: 'var(--muted)', fontSize: 10 }} tickLine={false} axisLine={{ stroke: 'var(--line)' }} interval="preserveStartEnd" />
          <YAxis domain={[0, 100]} tick={{ fill: 'var(--muted)', fontSize: 10 }} tickLine={false} axisLine={false} width={38} />
          <Tooltip content={<ChartTip unit="" />} />
          <Area type="monotone" dataKey="value" name="情绪温度" stroke="var(--teal)" strokeWidth={2} fill="url(#tempFill)" dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
