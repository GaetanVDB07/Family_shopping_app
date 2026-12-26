import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { snapshotETag } from "@shared/snapshot-etag";
import { parseApiErrorBody } from "./api-error";

// We'll need to get the session token dynamically
let getSessionToken: (() => string | null) | null = null;
let activeUserId: string | null = null;
let sessionRequests = new AbortController();

export function getActiveUserId() {
  return activeUserId;
}

export function setAuthTokenGetter(tokenGetter: () => string | null, userId: string | null = null) {
  if (userId !== activeUserId) {
    sessionRequests.abort();
    sessionRequests = new AbortController();
    activeUserId = userId;
  }
  getSessionToken = tokenGetter;
}

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    const message = parseApiErrorBody(text) ?? text;
    const error = new Error(message) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
  signal?: AbortSignal,
  options?: Pick<RequestInit, "keepalive" | "referrerPolicy"> & { revalidate?: unknown },
): Promise<Response> {
  const token = getSessionToken?.();
  const requestSignal = signal ? AbortSignal.any([signal, sessionRequests.signal]) : sessionRequests.signal;
  const { revalidate, ...fetchOptions } = options ?? {};
  const headers: Record<string, string> = {};
  
  if (data) {
    headers["Content-Type"] = "application/json";
  }
  
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  // Capture the exact query value for this request. A mutation, Realtime
  // update or account switch can replace it before the response arrives.
  let snapshot: string | undefined;
  if (method === "GET" && token && activeUserId && revalidate !== undefined && globalThis.crypto?.subtle) {
    snapshot = JSON.stringify(revalidate);
    headers["If-None-Match"] = await snapshotETag(activeUserId, url, snapshot);
  }

  const request = () => fetch(url, {
    ...fetchOptions,
    signal: requestSignal,
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

  let res = await request();
  if (res.status === 304 && snapshot) {
    requestSignal.throwIfAborted();
    if (res.headers.get("ETag") === headers["If-None-Match"]) {
      return new Response(snapshot, { headers: res.headers });
    }
    // A proxy may have stripped or rewritten the validator. Request the body.
    delete headers["If-None-Match"];
    res = await request();
  }
  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const token = getSessionToken?.();
    const headers: Record<string, string> = {};
    
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const res = await fetch(queryKey[0] as string, {
      signal: sessionRequests.signal,
      headers,
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    return await res.json();
  };

export const createQueryClient = () => new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: true,
      staleTime: 5 * 60 * 1000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
