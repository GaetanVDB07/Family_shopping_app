import { QueryClient, QueryFunction } from "@tanstack/react-query";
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
  options?: Pick<RequestInit, "keepalive" | "referrerPolicy">,
): Promise<Response> {
  const token = getSessionToken?.();
  const headers: Record<string, string> = {};
  
  if (data) {
    headers["Content-Type"] = "application/json";
  }
  
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    signal: signal ? AbortSignal.any([signal, sessionRequests.signal]) : sessionRequests.signal,
    method,
    headers,
    body: data ? JSON.stringify(data) : undefined,
    credentials: "include",
  });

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
