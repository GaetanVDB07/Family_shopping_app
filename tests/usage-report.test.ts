import { expect, it } from "vitest";
import { summarize } from "../scripts/usage-report";
import { usageEvents } from "../shared/usage";

it.each([7, 30] as const)("compares adjacent %i-day periods and includes unused features", days => {
  const result = summarize([
    { event: "app_open", daysAgo: -1, count: 100 },
    { event: "app_open", daysAgo: 0, count: 4 },
    { event: "app_open", daysAgo: days - 1, count: 2 },
    { event: "app_open", daysAgo: days, count: 3 },
    { event: "app_open", daysAgo: days * 2 - 1, count: 5 },
    { event: "app_open", daysAgo: days * 2, count: 100 },
  ], days);
  expect(result).toHaveLength(usageEvents.length);
  expect(result).toContainEqual({ action: "app_open", current: 6, previous: 8, change: -2 });
  expect(result).toContainEqual({ action: "scan_error", current: 0, previous: 0, change: 0 });
});
