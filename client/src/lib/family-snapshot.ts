import type { UserFamilyMembership } from "@shared/schema";

const key = (userId: string) => `family-snapshot:v1:${userId}`;
const lifetime = 24 * 60 * 60 * 1000;

export function clearFamilySnapshot(userId: string) {
  try {
    localStorage.removeItem(key(userId));
  } catch {
    // The browser may have disabled persistent storage.
  }
}

export function saveFamilySnapshot(userId: string, families: UserFamilyMembership[]) {
  if (!families.length) return clearFamilySnapshot(userId);
  // An offline launch needs the picker, never invitation codes or admin privileges.
  const rows = families.map(({ familyId, familyName, memberCount }) => ({
    familyId, familyName, memberCount,
  }));
  try {
    localStorage.setItem(key(userId), JSON.stringify({ savedAt: Date.now(), rows }));
  } catch {
    clearFamilySnapshot(userId);
  }
}

export function readFamilySnapshot(userId: string): UserFamilyMembership[] {
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return [];
    const { savedAt, rows } = JSON.parse(raw);
    const age = Date.now() - savedAt;
    if (!Number.isFinite(savedAt) || age < 0 || age >= lifetime || !Array.isArray(rows)) {
      clearFamilySnapshot(userId);
      return [];
    }
    return rows.flatMap((row) => {
      if (!row || typeof row.familyId !== "string" || !/^[\w-]{1,64}$/.test(row.familyId)
        || typeof row.familyName !== "string") return [];
      return [{
        familyId: row.familyId, id: row.familyId, familyName: row.familyName, name: row.familyName,
        memberCount: Number(row.memberCount) || 0, role: "member", familyCode: "", code: "",
        joinedAt: "", createdAt: "", createdBy: "",
      }];
    });
  } catch {
    return [];
  }
}
