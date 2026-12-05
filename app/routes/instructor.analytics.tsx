import { Link, data, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { requireUserId } from "~/lib/access.server";
import { getUserById } from "~/services/userService";
import {
  getInstructorAnalytics,
  getInstructorTimeSeries,
  getLessonFunnel,
  PLATFORM_FEE_RATE,
  TIME_WINDOWS,
} from "~/services/analyticsService";
import { CourseStatus, UserRole } from "~/db/schema";
import { formatPrice } from "~/lib/utils";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  AnalyticsCharts,
  CoursePicker,
  LessonFunnel,
  WindowSelector,
} from "~/components/analytics-charts";
import { AlertTriangle, BarChart3 } from "lucide-react";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "Your sales and earnings" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await requireUserId(request);

  const user = getUserById(currentUserId);
  if (!user || user.role !== UserRole.Instructor) {
    throw data("Only instructors can access this page.", { status: 403 });
  }

  const requested = new URL(request.url).searchParams.get("window");
  const timeWindow =
    TIME_WINDOWS.find((w) => w === requested) ?? "30d";

  const analytics = getInstructorAnalytics(currentUserId);
  const requestedCourse = Number(
    new URL(request.url).searchParams.get("course")
  );
  const funnelCourse =
    analytics.courses.find((c) => c.id === requestedCourse) ??
    analytics.courses[0];

  return {
    timeWindow,
    series: getInstructorTimeSeries(currentUserId, timeWindow),
    analytics,
    funnelCourseId: funnelCourse?.id ?? null,
    funnel: funnelCourse
      ? getLessonFunnel(currentUserId, funnelCourse.id)
      : null,
    feePercent: Math.round(PLATFORM_FEE_RATE * 100),
  };
}

function formatPercent(rate: number) {
  return `${Math.round(rate * 100)}%`;
}

function Kpi({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <Card>
      <CardHeader>
        <p className="text-sm text-muted-foreground">{label}</p>
        <p className="text-2xl font-bold">{value}</p>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </CardHeader>
    </Card>
  );
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { analytics, feePercent, timeWindow, series, funnel, funnelCourseId } =
    loaderData;
  const isEmpty =
    analytics.courses.length === 0 ||
    analytics.courses.every((c) => c.sales === 0);

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          Your sales and earnings across all courses
        </p>
      </div>

      {isEmpty ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <BarChart3 className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No sales yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Earnings will appear here once your courses start selling.
          </p>
          <Link to="/instructor" className="mt-4">
            <Button variant="outline">Go to My Courses</Button>
          </Link>
        </div>
      ) : (
        <>
          <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi
              label="Enrollments"
              value={String(analytics.enrollments)}
              note="All time"
            />
            <Kpi
              label="Completion rate"
              value={formatPercent(analytics.completionRate)}
              note="All time"
            />
            <Kpi
              label="Average rating"
              value={
                analytics.averageRating === null
                  ? "No ratings yet"
                  : `${analytics.averageRating.toFixed(1)} / 5`
              }
              note={
                analytics.ratingCount > 0
                  ? `All time · ${analytics.ratingCount} rating${analytics.ratingCount === 1 ? "" : "s"}`
                  : "All time"
              }
            />
          </div>

          <Card className="mb-8 max-w-md">
            <CardHeader>
              <p className="text-sm text-muted-foreground">Net earnings</p>
              <p className="text-4xl font-bold">{formatPrice(analytics.net)}</p>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
              <div className="flex justify-between">
                <span>Gross sales</span>
                <span>{formatPrice(analytics.gross)}</span>
              </div>
              <div className="flex justify-between">
                <span>Platform fee ({feePercent}%)</span>
                <span>−{formatPrice(analytics.fee)}</span>
              </div>
            </CardContent>
          </Card>

          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Trends</h2>
            <WindowSelector value={timeWindow} />
          </div>
          <div className="mb-8">
            <AnalyticsCharts
              revenue={series.revenue}
              enrollments={series.enrollments}
            />
          </div>

          <table className="w-full text-left text-sm">
            <thead className="border-b text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Course</th>
                <th className="py-2 text-right font-medium">Sales</th>
                <th className="py-2 text-right font-medium">Enrollments</th>
                <th className="py-2 text-right font-medium">Completion</th>
                <th className="py-2 text-right font-medium">Net earnings</th>
              </tr>
            </thead>
            <tbody>
              {analytics.courses.map((course) => (
                <tr key={course.id} className="border-b">
                  <td className="py-2">
                    <Link
                      to={`/courses/${course.slug}`}
                      className="hover:text-primary"
                    >
                      {course.title}
                    </Link>
                    {course.status === CourseStatus.Archived && (
                      <span className="ml-2 inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-800 dark:bg-gray-900/30 dark:text-gray-400">
                        Archived
                      </span>
                    )}
                  </td>
                  <td className="py-2 text-right">{course.sales}</td>
                  <td className="py-2 text-right">{course.enrollments}</td>
                  <td className="py-2 text-right">
                    {formatPercent(course.completionRate)}
                  </td>
                  <td className="py-2 text-right">{formatPrice(course.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {funnel && funnelCourseId !== null && (
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Lesson drop-off</h2>
            <CoursePicker
              courses={analytics.courses}
              value={funnelCourseId}
              timeWindow={timeWindow}
            />
          </div>
          <Card>
            <CardContent className="pt-6">
              <LessonFunnel lessons={funnel.lessons} />
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading your analytics.";

  if (isRouteErrorResponse(error)) {
    title = error.status === 401 ? "Sign in required" : error.status === 403 ? "Access denied" : `Error ${error.status}`;
    message = typeof error.data === "string" ? error.data : error.statusText;
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    </div>
  );
}
