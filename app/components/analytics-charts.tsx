import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Form, Link, useSearchParams } from "react-router";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "~/components/ui/chart";
import { cn, formatPrice } from "~/lib/utils";

import type { TimeWindow } from "~/services/analyticsService";

const WINDOW_LABELS: Record<TimeWindow, string> = {
  "30d": "30 days",
  "90d": "90 days",
  all: "All time",
};

/** "2026-12-04" → "Dec 4". Formatted by hand in UTC so server and client agree. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(iso: string) {
  const [, m, d] = iso.split("-");
  return `${MONTHS[Number(m) - 1]} ${Number(d)}`;
}

export function WindowSelector({ value }: { value: TimeWindow }) {
  const [searchParams] = useSearchParams();
  const hrefFor = (w: TimeWindow) => {
    const next = new URLSearchParams(searchParams);
    next.set("window", w);
    return `?${next}`;
  };
  return (
    <nav aria-label="Time window" className="inline-flex rounded-lg border p-1">
      {(Object.keys(WINDOW_LABELS) as TimeWindow[]).map((w) => (
        <Link
          key={w}
          to={hrefFor(w)}
          preventScrollReset
          aria-current={w === value ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1 text-sm font-medium",
            w === value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          )}
        >
          {WINDOW_LABELS[w]}
        </Link>
      ))}
    </nav>
  );
}

function SeriesChart({
  title,
  data,
  dataKey,
  label,
  color,
  format,
}: {
  title: string;
  data: Array<Record<string, string | number>>;
  dataKey: string;
  label: string;
  color: string;
  format: (n: number) => string;
}) {
  const config = { [dataKey]: { label, color } } satisfies ChartConfig;
  const hasData = data.some((d) => Number(d[dataKey]) > 0);

  return (
    <Card>
      <CardHeader>
        <h2 className="font-semibold">{title}</h2>
      </CardHeader>
      <CardContent>
        {hasData ? (
          <ChartContainer config={config} className="aspect-auto h-64 w-full">
            <BarChart data={data}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
                tickFormatter={shortDate}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={56}
                allowDecimals={false}
                tickFormatter={format}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    labelFormatter={(v) => shortDate(String(v))}
                    formatter={(v) => format(Number(v))}
                  />
                }
              />
              <Bar dataKey={dataKey} fill={`var(--color-${dataKey})`} radius={2} />
            </BarChart>
          </ChartContainer>
        ) : (
          <div className="flex h-64 flex-col items-center justify-center text-center text-sm text-muted-foreground">
            <BarChart3 className="mb-2 size-8 text-muted-foreground/50" />
            No data for this period
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function AnalyticsCharts({
  revenue,
  enrollments,
}: {
  revenue: Array<{ date: string; net: number }>;
  enrollments: Array<{ date: string; count: number }>;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <SeriesChart
        title="Revenue"
        data={revenue}
        dataKey="net"
        label="Net earnings"
        color="var(--chart-1)"
        format={formatPrice}
      />
      <SeriesChart
        title="Enrollments"
        data={enrollments}
        dataKey="count"
        label="Enrollments"
        color="var(--chart-2)"
        format={(n) => String(n)}
      />
    </div>
  );
}

export type FunnelLesson = {
  id: number;
  title: string;
  reached: number;
  dropOff: number | null;
  isWorst: boolean;
};

export function CoursePicker({
  courses,
  value,
  timeWindow,
}: {
  courses: Array<{ id: number; title: string }>;
  value: number;
  timeWindow: TimeWindow;
}) {
  return (
    <Form method="get" preventScrollReset>
      <input type="hidden" name="window" value={timeWindow} />
      <select
        key={value}
        name="course"
        aria-label="Course"
        defaultValue={value}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-9 rounded-md border bg-background px-3 text-sm"
      >
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
    </Form>
  );
}

export function LessonFunnel({ lessons }: { lessons: FunnelLesson[] }) {
  const config = {
    reached: { label: "Students reached", color: "var(--chart-1)" },
  } satisfies ChartConfig;
  const hasStudents = lessons.some((l) => l.reached > 0);

  if (lessons.length === 0 || !hasStudents) {
    return (
      <div className="flex h-48 flex-col items-center justify-center text-center text-sm text-muted-foreground">
        <BarChart3 className="mb-2 size-8 text-muted-foreground/50" />
        {lessons.length === 0
          ? "This course has no lessons yet"
          : "No students have started this course yet"}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ChartContainer
        config={config}
        className="aspect-auto w-full"
        style={{ height: Math.max(160, lessons.length * 36 + 40) }}
      >
        <BarChart data={lessons} layout="vertical" margin={{ left: 8 }}>
          <CartesianGrid horizontal={false} />
          <YAxis
            type="category"
            dataKey="title"
            tickLine={false}
            axisLine={false}
            width={160}
            interval={0}
          />
          <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} />
          <ChartTooltip content={<ChartTooltipContent />} />
          <Bar dataKey="reached" fill="var(--color-reached)" radius={2} />
        </BarChart>
      </ChartContainer>
      <table className="w-full text-left text-sm">
        <thead className="border-b text-muted-foreground">
          <tr>
            <th className="py-2 font-medium">Lesson</th>
            <th className="py-2 text-right font-medium">Reached</th>
            <th className="py-2 text-right font-medium">Drop-off</th>
          </tr>
        </thead>
        <tbody>
          {lessons.map((l) => (
            <tr key={l.id} className="border-b">
              <td className="py-2">
                {l.title}
                {l.isWorst && (
                  <span className="ml-2 inline-flex items-center rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800 dark:bg-red-900/30 dark:text-red-400">
                    Biggest drop-off
                  </span>
                )}
              </td>
              <td className="py-2 text-right">{l.reached}</td>
              <td className="py-2 text-right">
                {l.dropOff === null ? "—" : `${Math.round(l.dropOff * 100)}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
