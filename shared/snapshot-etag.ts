// Both ends hash the exact JSON, including the account and resource in the
// validator. This also covers a list seeded by bootstrap, before its first GET.
export async function snapshotETag(userId: string, url: string, json: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([userId, url]) + json);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return `W/"${btoa(String.fromCharCode(...new Uint8Array(digest)))}"`;
}
