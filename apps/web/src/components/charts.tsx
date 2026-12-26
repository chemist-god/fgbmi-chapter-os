'use client';

/**
 * Chart components. Follows the dataviz method: categorical hues in fixed order
 * (Monday = series-1 blue, breakfast = series-2 orange), 2px lines, >=8px markers, recessive
 * grid, legend + direct labels, hover tooltip, and a table view (required because slot 2 sits
 * below 3:1 contrast on white).
 */
import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HeatmapDay, TrendPoint } from '@chapter-os/shared';
import { formatDate, MEETING_LABEL } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Table, Td, Th } from './ui';

const SERIES = {
  monday: { label: 'Monday meetings', color: 'var(--color-series-1)' },
  breakfast: { label: 'Breakfast meetings', color: 'var(--color-series-2)' },
} as const;

export function AttendanceTrendChart({
  data,
  height = 260,
}: {
  data: TrendPoint[];
  height?: number;
}) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const rows = useMemo(
    () =>
      data
        .filter((p) => p.type !== 'other')
        .map((p) => ({ date: p.date, [p.type]: p.members, type: p.type })),
    [data],
  );
  const lastIndex = (type: 'monday' | 'breakfast') => rows.map((r) => r.type).lastIndexOf(type);

  if (data.length === 0) {
    return (
      <p className="px-4 py-10 text-center text-sm text-ink-muted">
        No meetings in this period yet.
      </p>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-3 sm:px-5">
        <ul className="flex flex-wrap gap-4 text-sm text-ink" aria-label="Legend">
          {Object.entries(SERIES).map(([key, s]) => (
            <li key={key} className="flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: s.color }}
                aria-hidden
              />
              {s.label}
            </li>
          ))}
        </ul>
        <div className="flex rounded-lg border border-line p-0.5 text-xs" role="tablist">
          {(['chart', 'table'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              aria-selected={view === v}
              onClick={() => setView(v)}
              className={cn(
                'rounded-md px-2.5 py-1 capitalize',
                view === v ? 'bg-brand-600 text-white' : 'text-ink-muted',
              )}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {view === 'chart' ? (
        <div style={{ height }} className="px-1 pb-2 pt-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 20, right: 28, bottom: 0, left: -12 }}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" />
              <XAxis
                dataKey="date"
                tickFormatter={(d: string) => formatDate(d, { year: undefined })}
                tick={{ fontSize: 12, fill: 'var(--color-ink-muted)' }}
                axisLine={{ stroke: 'var(--color-line)' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 12, fill: 'var(--color-ink-muted)' }}
                axisLine={false}
                tickLine={false}
                width={44}
              />
              <Tooltip
                cursor={{ stroke: 'var(--color-ink-muted)', strokeDasharray: '3 3' }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="rounded-lg border border-line bg-white px-3 py-2 text-sm shadow-md">
                      <p className="font-medium text-ink">{formatDate(label as string)}</p>
                      {payload.map((p) => (
                        <p key={p.dataKey as string} className="flex items-center gap-2 text-ink">
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ background: p.color }}
                            aria-hidden
                          />
                          {MEETING_LABEL[p.dataKey as string]}: <strong>{p.value as number}</strong>
                        </p>
                      ))}
                    </div>
                  ) : null
                }
              />
              {(['monday', 'breakfast'] as const).map((type) => (
                <Line
                  key={type}
                  type="monotone"
                  dataKey={type}
                  stroke={SERIES[type].color}
                  strokeWidth={2}
                  connectNulls
                  dot={{
                    r: 4,
                    strokeWidth: 2,
                    stroke: 'var(--color-surface)',
                    fill: SERIES[type].color,
                  }}
                  activeDot={{ r: 6, strokeWidth: 2, stroke: 'var(--color-surface)' }}
                  isAnimationActive={false}
                >
                  {/* Selective direct label: only the latest value of each series. */}
                  <LabelList
                    dataKey={type}
                    content={({ index, x, y, value }) =>
                      index === lastIndex(type) && value != null ? (
                        <text
                          x={Number(x)}
                          y={Number(y) - 10}
                          textAnchor="middle"
                          fontSize={12}
                          fontWeight={600}
                          fill="var(--color-ink)"
                        >
                          {value as number}
                        </text>
                      ) : null
                    }
                  />
                </Line>
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto pt-2">
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Meeting</Th>
                <Th className="text-right">Members present</Th>
              </tr>
            </thead>
            <tbody>
              {[...data].reverse().map((p) => (
                <tr key={p.meetingId}>
                  <Td>{formatDate(p.date)}</Td>
                  <Td>{MEETING_LABEL[p.type]}</Td>
                  <Td className="text-right tabular-nums">{p.members}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}

/**
 * Calendar heatmap of meetings (GitHub-style, one square per meeting, grouped by month).
 * Sequential encoding with a single hue: attended = series-1, missed = empty step. Breakfast
 * meetings carry a "B" so meeting type is never colour-alone.
 */
export function AttendanceHeatmap({ days }: { days: HeatmapDay[] }) {
  const months = useMemo(() => {
    const map = new Map<string, HeatmapDay[]>();
    for (const d of days) {
      const key = d.date.slice(0, 7);
      map.set(key, [...(map.get(key) ?? []), d]);
    }
    return [...map.entries()];
  }, [days]);
  const attended = days.filter((d) => d.attended).length;

  if (days.length === 0)
    return <p className="text-sm text-ink-muted">No meetings held yet this year.</p>;

  return (
    <div>
      <p className="mb-3 text-sm text-ink">
        Attended <strong>{attended}</strong> of <strong>{days.length}</strong> meetings
        {days.length > 0 && (
          <span className="text-ink-muted"> ({Math.round((attended / days.length) * 100)}%)</span>
        )}
      </p>
      <div className="flex flex-wrap gap-x-5 gap-y-3">
        {months.map(([month, list]) => (
          <div key={month}>
            <p className="mb-1 text-xs text-ink-muted">
              {new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(
                new Date(`${month}-01T00:00:00Z`),
              )}
            </p>
            <div className="flex gap-1">
              {list.map((d) => {
                const label = `${formatDate(d.date)} · ${MEETING_LABEL[d.type]} · ${d.attended ? 'attended' : 'missed'}`;
                return (
                  <span
                    key={d.meetingId}
                    title={label}
                    aria-label={label}
                    role="img"
                    className={cn(
                      'flex h-5 w-5 items-center justify-center rounded text-[9px] font-bold',
                      d.attended ? 'bg-series-1 text-white' : 'bg-seq-empty text-ink-muted',
                    )}
                  >
                    {d.type === 'breakfast' ? 'B' : ''}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-series-1" aria-hidden /> Attended
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-3 rounded bg-seq-empty" aria-hidden /> Missed
        </span>
        <span>B = breakfast meeting</span>
      </div>
    </div>
  );
}
