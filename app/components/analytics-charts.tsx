import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Link } from "react-router";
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
  return (
    <nav aria-label="Time window" className="inline-flex rounded-lg border p-1">
      {(Object.keys(WINDOW_LABELS) as TimeWindow[]).map((w) => (
        <Link
          key={w}
          to={`?window=${w}`}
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
