import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";

// Match the private receipt's scope without publishing its contents to the
// family. Only the server can choose the authenticated owner of a saved row.
export function groceryCreateRef(userId: string, familyId: string, mutationId: string) {
  return bytesToHex(sha256(JSON.stringify([userId, familyId, mutationId])));
}
