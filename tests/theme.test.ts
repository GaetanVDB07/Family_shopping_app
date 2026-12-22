import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

describe("dark mode theme wiring", () => {
  it("keeps primary app surfaces on theme-aware color tokens", () => {
    const themedFiles = [
      "client/src/pages/auth.tsx",
      "client/src/pages/grocery-list.tsx",
      "client/src/components/add-item-form.tsx",
      "client/src/components/grocery-item.tsx",
      "client/src/pages/families-overview.tsx",
      "client/src/pages/family-management.tsx",
      "client/src/pages/family-setup.tsx",
      "client/src/pages/settings.tsx",
      "client/src/components/family-invite-share.tsx",
      "client/src/components/user-menu.tsx",
      "client/src/pages/not-found.tsx",
    ];

    for (const file of themedFiles) {
      const source = readFileSync(resolve(file), "utf8");
      expect(source, file).not.toMatch(
        /(^|[\s"'`])(bg-white|bg-gray-\d+|text-gray-\d+|border-gray-\d+|bg-amber-(50|100)|border-amber-(100|200)|from-blue-50|to-indigo-100)\b/,
      );
    }
  });
});
