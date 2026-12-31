import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

// Match the private receipt's scope without publishing its contents to the
// family. Only the server can choose the authenticated owner of a saved row.
export function groceryCreateRef(userId: string, familyId: string, mutationId: string) {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify([userId, familyId, mutationId]))));
}
