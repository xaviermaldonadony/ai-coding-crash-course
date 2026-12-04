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

import { getInstructorAnalytics } from "./analyticsService";
import { createPurchase, createTeamPurchase } from "./purchaseService";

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
    const result = getInstructorAnalytics(base.instructor.id);
    expect(result.gross).toBe(0);
    expect(result.fee).toBe(0);
    expect(result.net).toBe(0);
    expect(result.courses).toEqual([
      expect.objectContaining({ id: base.course.id, sales: 0, net: 0 }),
    ]);
  });

  it("returns no courses for an instructor with none", () => {
    const result = getInstructorAnalytics(base.user.id);
    expect(result.courses).toEqual([]);
    expect(result.gross).toBe(0);
  });

  it("reconciles gross, fee and net, rounding the fee once on the sum", () => {
    // Per-row rounding would give 3 * round(2.4) = 6; on the sum, round(7.2) = 7.
    for (let i = 0; i < 3; i++) {
      createPurchase(base.user.id, base.course.id, 12, null);
    }
    const result = getInstructorAnalytics(base.instructor.id);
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

    const result = getInstructorAnalytics(base.instructor.id);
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
    const result = getInstructorAnalytics(base.instructor.id);
    expect(result.courses[0].sales).toBe(1);
    expect(result.gross).toBe(5000);
    expect(result.net).toBe(4000);
  });
});
