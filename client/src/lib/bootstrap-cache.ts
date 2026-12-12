import type { QueryClient } from '@tanstack/react-query';
import type { GroceryItem } from '@shared/schema';
import { setCachedGroceryItems } from './offline-grocery-cache';
import { applyQueuedGroceryMutations } from './offline-grocery-pending';

export function seedBootstrapGroceryItems(
  queryClient: QueryClient,
  familyId: string,
  items: GroceryItem[],
  userId: string,
) {
  setCachedGroceryItems(familyId, items, userId);
  queryClient.setQueryData(
    ['/api/grocery-items', familyId],
    Object.assign([...applyQueuedGroceryMutations(familyId, items, userId)], {
      isOfflineData: false,
    }),
  );
}
