import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import {
  getAnalytics,
  getTimeSeries,
  getLessonFunnel,
} from "./analyticsService";
import { createPurchase, createTeamPurchase } from "./purchaseService";

const instructor = (instructorId: number) =>
  ({ type: "instructor", instructorId }) as const;

function addCourse(
  instructorId: number,
  slug: string,
  status: schema.CourseStatus
) {
  return testDb
    .insert(schema.courses)
    .values({
      title: slug,
      slug,
      description: "d",
      salesCopy: "s",
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  it("returns zeros and the published course for an instructor with no sales", () => {
    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.gross).toBe(0);
    expect(result.fee).toBe(0);
    expect(result.net).toBe(0);
    expect(result.courses).toEqual([
      expect.objectContaining({ id: base.course.id, sales: 0, net: 0 }),
    ]);
  });

  it("returns no courses for an instructor with none", () => {
    const result = getAnalytics(instructor(base.user.id));
    expect(result.courses).toEqual([]);
    expect(result.gross).toBe(0);
  });

  it("reconciles gross, fee and net, rounding the fee once on the sum", () => {
    // Per-row rounding would give 3 * round(2.4) = 6; on the sum, round(7.2) = 7.
    for (let i = 0; i < 3; i++) {
      createPurchase(base.user.id, base.course.id, 12, null);
    }
    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.gross).toBe(36);
    expect(result.fee).toBe(7);
    expect(result.net).toBe(29);
    expect(result.gross - result.fee).toBe(result.net);
  });

  it("includes archived courses, excludes drafts and other instructors", () => {
    const archived = addCourse(
      base.instructor.id,
      "archived",
      schema.CourseStatus.Archived
    );
    const draft = addCourse(base.instructor.id, "draft", schema.CourseStatus.Draft);
    const otherCourse = addCourse(
      base.user.id,
      "other",
      schema.CourseStatus.Published
    );
    createPurchase(base.user.id, base.course.id, 1000, null);
    createPurchase(base.user.id, archived.id, 500, null);
    createPurchase(base.user.id, draft.id, 700, null);
    createPurchase(base.user.id, otherCourse.id, 900, null);

    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.courses.map((c) => c.id).sort()).toEqual(
      [base.course.id, archived.id].sort()
    );
    expect(result.gross).toBe(1500);
    const archivedRow = result.courses.find((c) => c.id === archived.id)!;
    expect(archivedRow.status).toBe(schema.CourseStatus.Archived);
    expect(archivedRow.sales).toBe(1);
    expect(archivedRow.net).toBe(400);
  });

  it("counts a team purchase once at its purchase amount", () => {
    createTeamPurchase(base.user.id, base.course.id, 5000, null, 5);
    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.courses[0].sales).toBe(1);
    expect(result.gross).toBe(5000);
    expect(result.net).toBe(4000);
  });
});

describe("analyticsService time series", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");

  function sale(at: string, amount: number, courseId = 0) {
    const cid = courseId || base.course.id;
    testDb
      .insert(schema.purchases)
      .values({ userId: base.user.id, courseId: cid, amountPaid: amount, createdAt: at })
      .run();
  }
  function enroll(at: string, courseId = 0) {
    testDb
      .insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: courseId || base.course.id, enrolledAt: at })
      .run();
  }

  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  it("30d window has 30 daily buckets, including 29 days ago and excluding 30", () => {
    sale("2026-11-05T00:00:00.000Z", 1000); // 29 days ago: in
    sale("2026-11-04T23:59:59.000Z", 5000); // 30 days ago: out
    enroll("2026-11-05T08:00:00.000Z");
    enroll("2026-11-04T08:00:00.000Z");

    const result = getTimeSeries(instructor(base.instructor.id), "30d", now);
    expect(result.revenue).toHaveLength(30);
    expect(result.enrollments).toHaveLength(30);
    expect(result.revenue[0]).toEqual({ date: "2026-11-05", net: 800 });
    expect(result.enrollments[0]).toEqual({ date: "2026-11-05", count: 1 });
    expect(result.revenue[29]).toEqual({ date: "2026-12-04", net: 0 });
    expect(result.revenue.reduce((s, r) => s + r.net, 0)).toBe(800);
  });

  it("90d window includes a sale 60 days ago that 30d excludes", () => {
    sale("2026-10-05T10:00:00.000Z", 1000);
    const thirty = getTimeSeries(instructor(base.instructor.id), "30d", now);
    const ninety = getTimeSeries(instructor(base.instructor.id), "90d", now);
    expect(thirty.revenue.every((r) => r.net === 0)).toBe(true);
    expect(ninety.revenue).toHaveLength(90);
    expect(ninety.revenue.find((r) => r.date === "2026-10-05")).toEqual({
      date: "2026-10-05",
      net: 800,
    });
  });

  it("all-time starts at the first event and ends today", () => {
    sale("2026-01-01T10:00:00.000Z", 1000);
    enroll("2025-12-30T10:00:00.000Z");
    const result = getTimeSeries(instructor(base.instructor.id), "all", now);
    expect(result.revenue[0].date).toBe("2025-12-30");
    expect(result.revenue.at(-1)!.date).toBe("2026-12-04");
    expect(result.enrollments[0]).toEqual({ date: "2025-12-30", count: 1 });
    expect(result.revenue.find((r) => r.date === "2026-01-01")!.net).toBe(800);
  });

  it("buckets several events on the same day together", () => {
    sale("2026-12-03T01:00:00.000Z", 1000);
    sale("2026-12-03T23:00:00.000Z", 2000);
    enroll("2026-12-03T01:00:00.000Z");
    enroll("2026-12-03T02:00:00.000Z");
    enroll("2026-12-03T03:00:00.000Z");
    const result = getTimeSeries(instructor(base.instructor.id), "30d", now);
    expect(result.revenue.find((r) => r.date === "2026-12-03")!.net).toBe(2400);
    expect(result.enrollments.find((r) => r.date === "2026-12-03")!.count).toBe(3);
  });

  it("ignores draft courses and other instructors", () => {
    const draft = addCourse(base.instructor.id, "draft", schema.CourseStatus.Draft);
    const other = addCourse(base.user.id, "other", schema.CourseStatus.Published);
    sale("2026-12-03T01:00:00.000Z", 700, draft.id);
    sale("2026-12-03T01:00:00.000Z", 900, other.id);
    enroll("2026-12-03T01:00:00.000Z", draft.id);
    enroll("2026-12-03T01:00:00.000Z", other.id);
    const result = getTimeSeries(instructor(base.instructor.id), "30d", now);
    expect(result.revenue.every((r) => r.net === 0)).toBe(true);
    expect(result.enrollments.every((r) => r.count === 0)).toBe(true);
  });

  it("all-time with no data is empty", () => {
    const result = getTimeSeries(instructor(base.instructor.id), "all", now);
    expect(result.revenue).toEqual([]);
    expect(result.enrollments).toEqual([]);
  });
});

describe("analyticsService completion and ratings", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  function addStudent(n: number) {
    return testDb
      .insert(schema.users)
      .values({
        name: `S${n}`,
        email: `s${n}@example.com`,
        role: schema.UserRole.Student,
      })
      .returning()
      .get();
  }

  function enroll(courseId: number, n: number, completed: boolean) {
    const u = addStudent(n);
    testDb
      .insert(schema.enrollments)
      .values({
        userId: u.id,
        courseId,
        completedAt: completed ? "2026-12-01T00:00:00.000Z" : null,
      })
      .run();
    return u;
  }

  it("reports zero completion for a course with no enrollments", () => {
    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.enrollments).toBe(0);
    expect(result.completionRate).toBe(0);
    expect(result.courses[0]).toMatchObject({ enrollments: 0, completionRate: 0 });
  });

  it("computes completion rate overall and per course, non-draft only", () => {
    const second = addCourse(
      base.instructor.id,
      "second",
      schema.CourseStatus.Archived
    );
    const draft = addCourse(base.instructor.id, "draft", schema.CourseStatus.Draft);
    enroll(base.course.id, 1, true);
    enroll(base.course.id, 2, false);
    enroll(second.id, 3, false);
    enroll(second.id, 4, false);
    enroll(draft.id, 5, true);

    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.enrollments).toBe(4);
    expect(result.completionRate).toBe(0.25);
    const byId = Object.fromEntries(result.courses.map((c) => [c.id, c]));
    expect(byId[base.course.id]).toMatchObject({ enrollments: 2, completionRate: 0.5 });
    expect(byId[second.id]).toMatchObject({ enrollments: 2, completionRate: 0 });
  });

  it("returns a null average rating when there are no ratings", () => {
    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.averageRating).toBeNull();
    expect(result.ratingCount).toBe(0);
  });

  it("averages ratings across the instructor's non-draft courses", () => {
    const second = addCourse(
      base.instructor.id,
      "second",
      schema.CourseStatus.Published
    );
    const draft = addCourse(base.instructor.id, "draft", schema.CourseStatus.Draft);
    const rate = (courseId: number, n: number, rating: number) =>
      testDb
        .insert(schema.courseRatings)
        .values({ userId: addStudent(n).id, courseId, rating })
        .run();
    rate(base.course.id, 1, 5);
    rate(base.course.id, 2, 4);
    rate(second.id, 3, 3);
    rate(draft.id, 4, 1);

    const result = getAnalytics(instructor(base.instructor.id));
    expect(result.ratingCount).toBe(3);
    expect(result.averageRating).toBe(4);
  });
});

describe("getLessonFunnel", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  function addModule(courseId: number, position: number) {
    return testDb
      .insert(schema.modules)
      .values({ courseId, title: `M${position}`, position })
      .returning()
      .get();
  }
  function addLesson(moduleId: number, position: number, title: string) {
    return testDb
      .insert(schema.lessons)
      .values({ moduleId, title, position })
      .returning()
      .get();
  }
  function addStudent(n: number) {
    return testDb
      .insert(schema.users)
      .values({
        name: `F${n}`,
        email: `f${n}@example.com`,
        role: schema.UserRole.Student,
      })
      .returning()
      .get();
  }
  function reach(
    userId: number,
    lessonId: number,
    status = schema.LessonProgressStatus.InProgress
  ) {
    testDb.insert(schema.lessonProgress).values({ userId, lessonId, status }).run();
  }

  it("orders lessons by module then lesson position", () => {
    const m2 = addModule(base.course.id, 2);
    const m1 = addModule(base.course.id, 1);
    addLesson(m2.id, 1, "C");
    addLesson(m1.id, 2, "B");
    addLesson(m1.id, 1, "A");

    const funnel = getLessonFunnel(instructor(base.instructor.id), base.course.id);
    expect(funnel?.lessons.map((l) => l.title)).toEqual(["A", "B", "C"]);
  });

  it("counts distinct students regardless of status, with zero for unreached lessons", () => {
    const m = addModule(base.course.id, 1);
    const l1 = addLesson(m.id, 1, "A");
    const l2 = addLesson(m.id, 2, "B");
    addLesson(m.id, 3, "C");
    const s1 = addStudent(1);
    const s2 = addStudent(2);
    reach(s1.id, l1.id, schema.LessonProgressStatus.NotStarted);
    reach(s1.id, l1.id, schema.LessonProgressStatus.Completed); // duplicate student
    reach(s2.id, l1.id);
    reach(s1.id, l2.id);

    const funnel = getLessonFunnel(instructor(base.instructor.id), base.course.id);
    expect(funnel?.lessons.map((l) => l.reached)).toEqual([2, 1, 0]);
  });

  it("computes drop-off between consecutive lessons and flags the worst", () => {
    const m = addModule(base.course.id, 1);
    const l1 = addLesson(m.id, 1, "A");
    const l2 = addLesson(m.id, 2, "B");
    const l3 = addLesson(m.id, 3, "C");
    const [s1, s2, s3, s4] = [1, 2, 3, 4].map(addStudent);
    for (const s of [s1, s2, s3, s4]) reach(s.id, l1.id);
    for (const s of [s1, s2, s3]) reach(s.id, l2.id); // 25% lost
    reach(s1.id, l3.id); // 2 of 3 lost

    const { lessons } = getLessonFunnel(instructor(base.instructor.id), base.course.id)!;
    expect(lessons.map((l) => l.dropOff)).toEqual([null, 0.25, 2 / 3]);
    expect(lessons.map((l) => l.isWorst)).toEqual([false, false, true]);
  });

  it("flags no lesson when nobody drops off", () => {
    const m = addModule(base.course.id, 1);
    const l1 = addLesson(m.id, 1, "A");
    const l2 = addLesson(m.id, 2, "B");
    const s = addStudent(1);
    reach(s.id, l1.id);
    reach(s.id, l2.id);

    const { lessons } = getLessonFunnel(instructor(base.instructor.id), base.course.id)!;
    expect(lessons.some((l) => l.isWorst)).toBe(false);
  });

  it("returns an empty funnel for a course with no lessons", () => {
    const funnel = getLessonFunnel(instructor(base.instructor.id), base.course.id);
    expect(funnel?.lessons).toEqual([]);
  });

  it("returns null for draft courses and other instructors' courses", () => {
    const draft = testDb
      .insert(schema.courses)
      .values({
        title: "d",
        slug: "d",
        description: "d",
        salesCopy: "s",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: schema.CourseStatus.Draft,
      })
      .returning()
      .get();
    expect(getLessonFunnel(instructor(base.instructor.id), draft.id)).toBeNull();
    expect(getLessonFunnel(instructor(base.user.id), base.course.id)).toBeNull();
  });
});

describe("analyticsService scopes", () => {
  const now = new Date("2026-12-04T12:00:00.000Z");
  let second: typeof base.instructor;

  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
    second = testDb
      .insert(schema.users)
      .values({
        name: "Second Instructor",
        email: "second@example.com",
        role: schema.UserRole.Instructor,
      })
      .returning()
      .get();
  });

  function sale(courseId: number, amount: number, at = "2026-12-03T10:00:00.000Z") {
    testDb
      .insert(schema.purchases)
      .values({ userId: base.user.id, courseId, amountPaid: amount, createdAt: at })
      .run();
  }

  it("all scope sums instructors, reconciles exactly, and excludes drafts", () => {
    const theirs = addCourse(second.id, "theirs", schema.CourseStatus.Archived);
    const draft = addCourse(second.id, "draft", schema.CourseStatus.Draft);
    sale(base.course.id, 12);
    sale(base.course.id, 12);
    sale(theirs.id, 12);
    sale(draft.id, 999);

    const all = getAnalytics({ type: "all" });
    expect(all.courses.map((c) => c.id).sort()).toEqual(
      [base.course.id, theirs.id].sort()
    );
    expect(all.gross).toBe(36);
    expect(all.fee).toBe(7); // rounded once on the platform sum
    expect(all.net).toBe(29);
    expect(all.gross - all.fee).toBe(all.net);
    // Per-instructor rounding (5 + 2) would differ in odd-cents cases; gross adds up.
    const a = getAnalytics(instructor(base.instructor.id));
    const b = getAnalytics(instructor(second.id));
    expect(a.gross + b.gross).toBe(all.gross);
  });

  it("platform fee is rounded once on the platform sum, not per instructor", () => {
    const theirs = addCourse(second.id, "theirs", schema.CourseStatus.Published);
    sale(base.course.id, 12); // fee round(2.4) = 2 on its own
    sale(theirs.id, 12); // fee 2 on its own
    const all = getAnalytics({ type: "all" });
    expect(all.gross).toBe(24);
    expect(all.fee).toBe(5); // round(4.8), not 2 + 2
    expect(all.net).toBe(19);
  });

  it("all scope reports the owning instructor per course", () => {
    addCourse(second.id, "theirs", schema.CourseStatus.Published);
    const rows = getAnalytics({ type: "all" }).courses;
    expect(rows.find((c) => c.slug === "theirs")).toMatchObject({
      instructorId: second.id,
      instructorName: "Second Instructor",
    });
  });

  it("course scope returns only that course, and nothing for a draft", () => {
    const other = addCourse(second.id, "other", schema.CourseStatus.Published);
    const draft = addCourse(second.id, "draft", schema.CourseStatus.Draft);
    sale(base.course.id, 1000);
    sale(other.id, 500);
    const one = getAnalytics({ type: "course", courseId: other.id });
    expect(one.courses.map((c) => c.id)).toEqual([other.id]);
    expect(one.gross).toBe(500);
    expect(getAnalytics({ type: "course", courseId: draft.id }).courses).toEqual([]);
  });

  it("time series respects scope and window boundaries", () => {
    const other = addCourse(second.id, "other", schema.CourseStatus.Published);
    sale(base.course.id, 1000, "2026-11-05T00:00:00.000Z"); // in
    sale(other.id, 1000, "2026-11-04T23:59:59.000Z"); // out of 30d
    sale(other.id, 1000, "2026-12-04T00:00:00.000Z");

    const all = getTimeSeries({ type: "all" }, "30d", now);
    expect(all.revenue.reduce((s, r) => s + r.net, 0)).toBe(1600);
    const mine = getTimeSeries(instructor(base.instructor.id), "30d", now);
    expect(mine.revenue.reduce((s, r) => s + r.net, 0)).toBe(800);
    const course = getTimeSeries({ type: "course", courseId: other.id }, "90d", now);
    expect(course.revenue.reduce((s, r) => s + r.net, 0)).toBe(1600);
  });

  it("funnel only resolves courses inside the scope", () => {
    const other = addCourse(second.id, "other", schema.CourseStatus.Published);
    expect(getLessonFunnel({ type: "all" }, other.id)).not.toBeNull();
    expect(getLessonFunnel(instructor(second.id), other.id)).not.toBeNull();
    expect(getLessonFunnel(instructor(base.instructor.id), other.id)).toBeNull();
    expect(
      getLessonFunnel({ type: "course", courseId: base.course.id }, other.id)
    ).toBeNull();
  });
});
