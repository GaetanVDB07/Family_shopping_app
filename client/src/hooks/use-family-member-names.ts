import { QueryClient, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";

interface FamilyMemberNamesResponse {
  members: { userId: string; userName: string }[];
}

const selectMemberNames = (data: FamilyMemberNamesResponse) => new Map(data.members.map(m => [m.userId, m.userName]));
const EMPTY_MEMBER_NAME_MAP = new Map<string, string>();

export function familyMemberNamesQueryKey(familyId: string | null | undefined) {
  return ["/api/family", familyId ?? null, "member-names"] as const;
}

export function invalidateFamilyMemberNames(
  queryClient: QueryClient,
  familyId: string | null | undefined,
) {
  if (!familyId) {
    return;
  }

  void queryClient.invalidateQueries({ queryKey: familyMemberNamesQueryKey(familyId) });
}

export function familyMemberNamesQueryOptions(familyId: string | null | undefined) {
  return {
    queryKey: familyMemberNamesQueryKey(familyId),
    queryFn: async () => {
      const response = await apiRequest("GET", `/api/family/${familyId}/member-names`);
      return (await response.json()) as FamilyMemberNamesResponse;
    },
    staleTime: 5 * 60 * 1000,
    select: selectMemberNames,
  };
}

export function useFamilyMemberNames(familyId: string | null | undefined) {
  const query = useQuery({
    ...familyMemberNamesQueryOptions(familyId),
    enabled: !!familyId,
  });

  return {
    memberNames: query.data ?? EMPTY_MEMBER_NAME_MAP,
    isReady: query.isSuccess,
  };
}
