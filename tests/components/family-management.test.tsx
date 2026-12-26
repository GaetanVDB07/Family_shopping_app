import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import FamilyManagement from '@/pages/family-management';
import { apiRequest } from '@/lib/queryClient';

const setLocation = vi.fn();

vi.mock('wouter', () => ({
  useLocation: () => ['/family-management', setLocation],
  useParams: () => ({}),
}));

vi.mock('@/lib/queryClient', () => ({
  apiRequest: vi.fn(),
}));

vi.mock('@/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'admin@test.dev' } }),
}));

const mockUseCurrentFamily = vi.fn();
vi.mock('@/hooks/use-current-family', () => ({
  useCurrentFamily: () => mockUseCurrentFamily(),
}));

const mockUseFamilyStatus = vi.fn();
vi.mock('@/hooks/use-family-status', () => ({
  useFamilyStatus: () => mockUseFamilyStatus(),
}));

describe('FamilyManagement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('currentFamilyId', 'legacy-wrong-family');

    mockUseCurrentFamily.mockReturnValue({
      currentFamilyId: 'family-from-hook',
    });

    mockUseFamilyStatus.mockReturnValue({
      allFamilies: [{
        familyId: 'family-from-hook',
        role: 'admin',
      }],
      familiesLoading: false,
    });

    vi.mocked(apiRequest).mockResolvedValue({
      json: async () => ({
        id: 'family-from-hook',
        name: 'Test Family',
        code: '123456',
        members: [],
        userRole: 'admin',
      }),
    } as unknown as Response);
  });

  it('uses the user-scoped current family when the URL has no familyId (#81)', async () => {
    render(<QueryClientProvider client={new QueryClient()}><FamilyManagement /></QueryClientProvider>);

    await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('GET', '/api/family/details/family-from-hook'));
    expect(apiRequest).not.toHaveBeenCalledWith('GET', '/api/family/details/legacy-wrong-family');
  });
});
