import { Link, data, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { requireUserId } from "~/lib/access.server";
import { getUserById, getUsersByRole } from "~/services/userService";
import {
  getAnalytics,
  getTimeSeries,
  getLessonFunnel,
  type AnalyticsScope,
  PLATFORM_FEE_RATE,
  TIME_WINDOWS,
} from "~/services/analyticsService";
import { CourseStatus, UserRole } from "~/db/schema";
import { formatPrice } from "~/lib/utils";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import {
  AdminFilters,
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

function parseId(value: string | null, name: string) {
  if (value === null || value === "") return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw data(`Invalid ${name}.`, { status: 400 });
  }
  return id;
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await requireUserId(request);

  const user = getUserById(currentUserId);
  const isAdmin = user?.role === UserRole.Admin;
  if (!user || (user.role !== UserRole.Instructor && !isAdmin)) {
    throw data("Only instructors and admins can access this page.", {
      status: 403,
    });
  }

  const params = new URL(request.url).searchParams;
  const requested = params.get("window");
  const timeWindow = TIME_WINDOWS.find((w) => w === requested) ?? "30d";

  // Instructors only ever see their own data; filters are admin-only.
  let instructorId: number | null = null;
  let courseId: number | null = null;
  let scope: AnalyticsScope = { type: "instructor", instructorId: currentUserId };
  const platformCourses = isAdmin ? getAnalytics({ type: "all" }).courses : [];
  if (isAdmin) {
    instructorId = parseId(params.get("instructorId"), "instructorId");
    courseId = parseId(params.get("courseId"), "courseId");
    if (instructorId !== null) {
      const selected = getUserById(instructorId);
      if (!selected || selected.role !== UserRole.Instructor) {
        throw data("Instructor not found.", { status: 404 });
      }
    }
    if (courseId !== null) {
      const course = platformCourses.find((c) => c.id === courseId);
      if (!course) throw data("Course not found.", { status: 404 });
      if (instructorId !== null && course.instructorId !== instructorId) {
        throw data("Course does not belong to this instructor.", {
          status: 400,
        });
      }
      scope = { type: "course", courseId };
    } else if (instructorId !== null) {
      scope = { type: "instructor", instructorId };
    } else {
      scope = { type: "all" };
    }
  }

  const analytics = getAnalytics(scope);
  const requestedCourse = Number(params.get("course"));
  const funnelCourse =
    analytics.courses.find((c) => c.id === requestedCourse) ??
    (isAdmin && analytics.courses.length !== 1 ? undefined : analytics.courses[0]);

  return {
    timeWindow,
    series: getTimeSeries(scope, timeWindow),
    analytics,
    isAdmin,
    instructorId,
    courseId,
    instructors: isAdmin
      ? getUsersByRole(UserRole.Instructor).map((i) => ({
          id: i.id,
          name: i.name,
        }))
      : [],
    platformCourses: platformCourses.map((c) => ({
      id: c.id,
      title: c.title,
      instructorId: c.instructorId,
    })),
    funnelCourseId: funnelCourse?.id ?? null,
    funnel: funnelCourse ? getLessonFunnel(scope, funnelCourse.id) : null,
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
  const {
    analytics,
    feePercent,
    timeWindow,
    series,
    funnel,
    funnelCourseId,
    isAdmin,
    instructorId,
    courseId,
    instructors,
    platformCourses,
  } = loaderData;
  const isEmpty =
    analytics.courses.length === 0 ||
    analytics.courses.every((c) => c.sales === 0);

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <div className="mb-8">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          {isAdmin
            ? "Sales and earnings across the platform"
            : "Your sales and earnings across all courses"}
        </p>
      </div>

      {isAdmin && (
        <AdminFilters
          instructors={instructors}
          courses={platformCourses}
          instructorId={instructorId}
          courseId={courseId}
          timeWindow={timeWindow}
        />
      )}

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
                {isAdmin && <th className="py-2 font-medium">Instructor</th>}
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
                  {isAdmin && (
                    <td className="py-2">{course.instructorName}</td>
                  )}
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

      {analytics.courses.length > 0 && (
        <section className="mt-8">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Lesson drop-off</h2>
            {analytics.courses.length > 1 && (
              <CoursePicker
                courses={analytics.courses}
                value={funnelCourseId}
                timeWindow={timeWindow}
                instructorId={instructorId}
              />
            )}
          </div>
          <Card>
            <CardContent className="pt-6">
              {funnel ? (
                <LessonFunnel lessons={funnel.lessons} />
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Pick a course to see where students drop off.
                </p>
              )}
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
