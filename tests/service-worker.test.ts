import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const source = readFileSync("client/public/sw.js", "utf8")
  .replace("const OFFLINE_ASSETS = [];", 'const OFFLINE_ASSETS = ["/assets/list.js"];');

function worker() {
  vi.useFakeTimers();
  const listeners: Record<string, (event: any) => void> = {};
  const location = new URL("https://app.test/sw.js?v=3");
  const cache = { addAll: vi.fn(), put: vi.fn() };
  const match = vi.fn().mockResolvedValue(new Response("installed"));
  const network = vi.fn().mockImplementation(() =>
    new Promise(resolve => setTimeout(resolve, 1000, new Response("latest"))));
  new Function("self", "caches", "fetch", source)(
    { location, skipWaiting() {}, addEventListener(type: string, fn: (event: any) => void) { listeners[type] = fn; } },
    { match, open: async () => cache }, network,
  );
  function navigate(path: string, overrides = {}) {
    let response: Promise<Response> | undefined;
    listeners.fetch({
      request: { url: new URL(path, location).href, mode: "navigate", method: "GET", cache: "default", ...overrides },
      respondWith(value: Promise<Response>) { response = value; },
    });
    return response;
  }
  function install() {
    let done!: Promise<void>;
    listeners.install({ waitUntil(value: Promise<void>) { done = value; } });
    return done;
  }
  return { navigate, install, cache, match, network };
}

afterEach(() => { vi.useRealTimers(); });

it("prefers a quick network answer, including a refusal, and falls back immediately offline", async () => {
  const { navigate, network, match } = worker();
  network.mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
  expect((await navigate("/"))?.status).toBe(403);
  expect(match).not.toHaveBeenCalled();
  network.mockRejectedValueOnce(new TypeError("offline"));
  expect(await (await navigate("/settings/home"))?.text()).toBe("installed");
});

it.each(["/", "/grocery-list", "/grocery-list/home"])("opens the installed shell when %s is slow", async path => {
  const { navigate, match } = worker();
  const page = navigate(path);
  await vi.advanceTimersByTimeAsync(200);
  expect(await (await page)?.text()).toBe("installed");
  expect(match).toHaveBeenCalledWith("/index.html", { cacheName: "family-shopping-app-v3" });
});

it("waits for the server on reloads, links with parameters, other pages and files", async () => {
  const { navigate, match } = worker();
  const pages = [navigate("/", { cache: "reload" }), navigate("/?code=ABC123"), navigate("/families"), navigate("/file.txt")];
  await vi.advanceTimersByTimeAsync(1000);
  for (const page of pages) expect(await (await page)?.text()).toBe("latest");
  expect(match).not.toHaveBeenCalled();
});

it("does not intercept API requests, external URLs or writes", () => {
  const { navigate } = worker();
  expect(navigate("/api/bootstrap")).toBeUndefined();
  expect(navigate("https://other.test/")).toBeUndefined();
  expect(navigate("/", { method: "POST" })).toBeUndefined();
});

it("keeps the network answer if the cache is missing or inaccessible", async () => {
  const { navigate, match } = worker();
  match.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("storage blocked"));
  const pages = [navigate("/"), navigate("/")];
  await vi.advanceTimersByTimeAsync(1000);
  for (const page of pages) expect(await (await page)?.text()).toBe("latest");
});

it("publishes the new shell only after its entry and lazy files are saved", async () => {
  const { install, network, cache } = worker();
  network.mockResolvedValueOnce(new Response("<title>Sign in to Wi-Fi</title>"));
  await expect(install()).rejects.toThrow("Missing app assets");
  network.mockImplementation(async () => new Response('<script src="/assets/app.js"></script>'));
  cache.addAll.mockRejectedValueOnce(new TypeError("lost connection"));
  await expect(install()).rejects.toThrow("lost connection");
  expect(cache.put).not.toHaveBeenCalled();
  await install();
  const files = cache.addAll.mock.lastCall![0];
  expect(files).toEqual(expect.arrayContaining(["/favicon.svg", "/assets/app.js", "/assets/list.js"]));
  expect(files).not.toContain("/");
  expect(files).not.toContain("/index.html");
  expect(cache.put).toHaveBeenCalledWith("/", expect.any(Response));
  expect(cache.put).toHaveBeenCalledWith("/index.html", expect.any(Response));
});
