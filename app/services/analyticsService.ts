import { eq, inArray, ne, and, asc } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  purchases,
  enrollments,
  courseRatings,
  lessons,
  modules,
  lessonProgress,
  CourseStatus,
} from "~/db/schema";

// ─── Analytics Service ───
// Instructor earnings, computed at query time from purchases.

/** Share of gross sales kept by the platform. Defined once, applied at query time. */
export const PLATFORM_FEE_RATE = 0.2;

function splitGross(gross: number) {
  // Round once on the sum so gross = fee + net always holds exactly.
  const fee = Math.round(gross * PLATFORM_FEE_RATE);
  return { gross, fee, net: gross - fee };
}

/** Completed share of enrollments, 0..1. Zero enrollments give 0, not NaN. */
function completionRate(rows: { completedAt: string | null }[]) {
  return rows.length
    ? rows.filter((r) => r.completedAt !== null).length / rows.length
    : 0;
}

export function getInstructorAnalytics(instructorId: number) {
  const instructorCourses = db
    .select()
    .from(courses)
    .where(
      and(
        eq(courses.instructorId, instructorId),
        ne(courses.status, CourseStatus.Draft)
      )
    )
    .all();

  const courseIds = instructorCourses.map((c) => c.id);
  const rows = courseIds.length
    ? db
        .select({ courseId: purchases.courseId, amountPaid: purchases.amountPaid })
        .from(purchases)
        .where(inArray(purchases.courseId, courseIds))
        .all()
    : [];

  const enrollmentRows = courseIds.length
    ? db
        .select({
          courseId: enrollments.courseId,
          completedAt: enrollments.completedAt,
        })
        .from(enrollments)
        .where(inArray(enrollments.courseId, courseIds))
        .all()
    : [];
  const ratingRows = courseIds.length
    ? db
        .select({ rating: courseRatings.rating })
        .from(courseRatings)
        .where(inArray(courseRatings.courseId, courseIds))
        .all()
    : [];

  const perCourse = instructorCourses.map((course) => {
    const own = rows.filter((r) => r.courseId === course.id);
    const gross = own.reduce((sum, r) => sum + r.amountPaid, 0);
    const ownEnrollments = enrollmentRows.filter((e) => e.courseId === course.id);
    return {
      id: course.id,
      title: course.title,
      slug: course.slug,
      status: course.status,
      sales: own.length,
      net: splitGross(gross).net,
      enrollments: ownEnrollments.length,
      completionRate: completionRate(ownEnrollments),
    };
  });

  const totals = splitGross(rows.reduce((sum, r) => sum + r.amountPaid, 0));
  return {
    ...totals,
    enrollments: enrollmentRows.length,
    completionRate: completionRate(enrollmentRows),
    ratingCount: ratingRows.length,
    averageRating: ratingRows.length
      ? ratingRows.reduce((sum, r) => sum + r.rating, 0) / ratingRows.length
      : null,
    courses: perCourse,
  };
}

// ─── Time series ───

export type TimeWindow = "30d" | "90d" | "all";

export const TIME_WINDOWS: readonly TimeWindow[] = ["30d", "90d", "all"];

const WINDOW_DAYS = { "30d": 30, "90d": 90 } as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function dayKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function dayRange(startKey: string, endKey: string) {
  const days: string[] = [];
  const end = Date.parse(endKey);
  for (let t = Date.parse(startKey); t <= end; t += DAY_MS) {
    days.push(dayKey(new Date(t)));
  }
  return days;
}

/**
 * Daily net earnings and enrollments across the instructor's non-draft
 * courses. Days are UTC. 30d/90d windows end today and include today, so they
 * hold exactly 30/90 buckets. "all" starts at the first recorded event.
 * Days with no activity are present with zero so charts have a continuous axis.
 */
export function getInstructorTimeSeries(
  instructorId: number,
  timeWindow: TimeWindow,
  now: Date = new Date()
) {
  const courseIds = db
    .select({ id: courses.id })
    .from(courses)
    .where(
      and(
        eq(courses.instructorId, instructorId),
        ne(courses.status, CourseStatus.Draft)
      )
    )
    .all()
    .map((c) => c.id);

  const sales = courseIds.length
    ? db
        .select({ at: purchases.createdAt, amount: purchases.amountPaid })
        .from(purchases)
        .where(inArray(purchases.courseId, courseIds))
        .all()
    : [];
  const signups = courseIds.length
    ? db
        .select({ at: enrollments.enrolledAt })
        .from(enrollments)
        .where(inArray(enrollments.courseId, courseIds))
        .all()
    : [];

  const today = dayKey(now);
  let start: string;
  if (timeWindow === "all") {
    const keys = [...sales.map((s) => s.at), ...signups.map((s) => s.at)].map(
      (at) => at.slice(0, 10)
    );
    if (keys.length === 0) return { revenue: [], enrollments: [] };
    start = keys.reduce((a, b) => (a < b ? a : b));
  } else {
    const length = WINDOW_DAYS[timeWindow];
    start = dayKey(new Date(now.getTime() - (length - 1) * DAY_MS));
  }

  const days = dayRange(start, today);
  const grossByDay = new Map<string, number>();
  for (const s of sales) {
    const k = s.at.slice(0, 10);
    grossByDay.set(k, (grossByDay.get(k) ?? 0) + s.amount);
  }
  const countByDay = new Map<string, number>();
  for (const s of signups) {
    const k = s.at.slice(0, 10);
    countByDay.set(k, (countByDay.get(k) ?? 0) + 1);
  }

  return {
    revenue: days.map((date) => ({
      date,
      net: splitGross(grossByDay.get(date) ?? 0).net,
    })),
    enrollments: days.map((date) => ({
      date,
      count: countByDay.get(date) ?? 0,
    })),
  };
}

// ─── Lesson drop-off funnel ───

/**
 * Per-lesson reach for one of the instructor's non-draft courses, in course
 * order (module position, then lesson position). A student "reached" a lesson
 * when any progress row exists for them and it, whatever its status.
 * `dropOff` is the share of students who reached the previous lesson but not
 * this one (null for the first lesson). `isWorst` flags the single largest
 * drop-off, first on ties; nothing is flagged when no one drops off.
 * Returns null when the course is not the instructor's or is a draft.
 */
export function getLessonFunnel(instructorId: number, courseId: number) {
  const course = db
    .select()
    .from(courses)
    .where(
      and(
        eq(courses.id, courseId),
        eq(courses.instructorId, instructorId),
        ne(courses.status, CourseStatus.Draft)
      )
    )
    .get();
  if (!course) return null;

  const ordered = db
    .select({ id: lessons.id, title: lessons.title })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(lessons.position))
    .all();

  const progress = ordered.length
    ? db
        .select({
          lessonId: lessonProgress.lessonId,
          userId: lessonProgress.userId,
        })
        .from(lessonProgress)
        .where(
          inArray(
            lessonProgress.lessonId,
            ordered.map((l) => l.id)
          )
        )
        .all()
    : [];

  const reachedBy = new Map<number, Set<number>>();
  for (const p of progress) {
    if (!reachedBy.has(p.lessonId)) reachedBy.set(p.lessonId, new Set());
    reachedBy.get(p.lessonId)!.add(p.userId);
  }

  const result = ordered.map((lesson, i) => {
    const reached = reachedBy.get(lesson.id) ?? new Set<number>();
    let dropOff: number | null = null;
    if (i > 0) {
      const previous = reachedBy.get(ordered[i - 1].id) ?? new Set<number>();
      const lost = [...previous].filter((u) => !reached.has(u)).length;
      dropOff = previous.size ? lost / previous.size : 0;
    }
    return {
      id: lesson.id,
      title: lesson.title,
      reached: reached.size,
      dropOff,
      isWorst: false,
    };
  });

  let worst: (typeof result)[number] | null = null;
  for (const l of result) {
    if (l.dropOff !== null && l.dropOff > 0 && (!worst || l.dropOff > worst.dropOff!)) {
      worst = l;
    }
  }
  if (worst) worst.isWorst = true;

  return { lessons: result };
}
