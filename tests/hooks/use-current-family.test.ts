import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useCurrentFamily } from '@/hooks/use-current-family';
import { useFamilyStatus } from '@/hooks/use-family-status';
import { useAuth } from '@/hooks/use-auth';
import type { UserFamilyMembership } from '@shared/schema';

vi.mock('@/hooks/use-family-status', () => ({
  useFamilyStatus: vi.fn(),
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: vi.fn(),
}));

const mockedUseFamilyStatus = vi.mocked(useFamilyStatus);
const mockedUseAuth = vi.mocked(useAuth);

describe('useCurrentFamily', () => {
  const buildFamily = (overrides: Partial<UserFamilyMembership> = {}): UserFamilyMembership => ({
    familyId: 'family-1',
    familyName: 'Family One',
    familyCode: 'ABC123',
    role: 'member',
    joinedAt: new Date().toISOString(),
    ...overrides,
  });

  const mockFamilies = (...allFamilies: UserFamilyMembership[]) =>
    mockedUseFamilyStatus.mockReturnValue({ allFamilies, familiesLoading: false } as any);

  beforeEach(() => {
    vi.resetAllMocks();
    localStorage.clear();
    mockedUseAuth.mockReturnValue({ user: { id: 'user-1' } } as any);
  });

  it('loads the stored family for the active user', () => {
    localStorage.setItem('currentFamilyId:user-1', 'family-42');
    mockFamilies(buildFamily(), buildFamily({ familyId: 'family-42' }));

    const { result } = renderHook(() => useCurrentFamily());

    expect(result.current.currentFamilyId).toBe('family-42');
    expect(localStorage.getItem('currentFamilyId:user-1')).toBe('family-42');
  });

  it('automatically selects the first family when none stored', () => {
    mockFamilies(buildFamily({ familyId: 'family-99' }));

    const { result } = renderHook(() => useCurrentFamily());

    expect(result.current.currentFamilyId).toBe('family-99');
    expect(localStorage.getItem('currentFamilyId:user-1')).toBe('family-99');
  });

  it('clears the stored family when none are available', () => {
    localStorage.setItem('currentFamilyId:user-1', 'family-100');

    mockFamilies();

    const { result } = renderHook(() => useCurrentFamily());

    expect(result.current.currentFamilyId).toBeNull();
    expect(localStorage.getItem('currentFamilyId:user-1')).toBeNull();
  });

  it('updates storage when updating the current family manually', () => {
    mockFamilies(buildFamily({ familyId: 'family-1' }), buildFamily({ familyId: 'family-2' }));

    const { result } = renderHook(() => useCurrentFamily());

    act(() => {
      result.current.updateCurrentFamily('family-2');
    });

    expect(result.current.currentFamilyId).toBe('family-2');
    expect(localStorage.getItem('currentFamilyId:user-1')).toBe('family-2');
  });
});
