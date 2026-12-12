import { QueryClient, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { buildFamilyMemberNameMap } from "@/lib/family-member-names";

interface FamilyMemberNamesResponse {
  members: Array<{
    userId: string;
    userName: string | null;
    userEmail?: string;
  }>;
}

const selectMemberNames = (data: FamilyMemberNamesResponse) => buildFamilyMemberNameMap(data.members);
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

export function prefetchFamilyMemberNames(queryClient: QueryClient, familyId: string) {
  return queryClient.prefetchQuery({
    ...familyMemberNamesQueryOptions(familyId),
  });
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
