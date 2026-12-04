import { eq, inArray, ne, and } from "drizzle-orm";
import { db } from "~/db";
import { courses, purchases, CourseStatus } from "~/db/schema";

// ─── Analytics Service ───
// Instructor earnings, computed at query time from purchases.

/** Share of gross sales kept by the platform. Defined once, applied at query time. */
export const PLATFORM_FEE_RATE = 0.2;

function splitGross(gross: number) {
  // Round once on the sum so gross = fee + net always holds exactly.
  const fee = Math.round(gross * PLATFORM_FEE_RATE);
  return { gross, fee, net: gross - fee };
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

  const perCourse = instructorCourses.map((course) => {
    const own = rows.filter((r) => r.courseId === course.id);
    const gross = own.reduce((sum, r) => sum + r.amountPaid, 0);
    return {
      id: course.id,
      title: course.title,
      slug: course.slug,
      status: course.status,
      sales: own.length,
      net: splitGross(gross).net,
    };
  });

  const totals = splitGross(rows.reduce((sum, r) => sum + r.amountPaid, 0));
  return { ...totals, courses: perCourse };
}
