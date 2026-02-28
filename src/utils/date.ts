/**
 * Builds a UTC date filter based on the given period.
 * Uses explicit UTC methods so behavior is consistent
 * regardless of the server's local timezone setting.
 */
export function getDateFilter(
  period: "today" | "week" | "month" | "all",
): Date | null {
  if (period === "all") return null;

  const now = new Date();

  if (period === "today") {
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
  }

  if (period === "week") {
    return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  }

  // period === "month"
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
}
