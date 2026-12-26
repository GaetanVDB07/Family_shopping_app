import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

const source = readFileSync("client/public/sw.js", "utf8")
  .replace("const OFFLINE_ASSETS = [];", 'const OFFLINE_ASSETS = ["/assets/list.js"];');

function worker() {
  vi.useFakeTimers();
  const listeners: Record<string, (event: any) => void> = {};
  const location = new URL("https://app.test/sw.js?v=3");
  const cache = { addAll: vi.fn(), put: vi.fn(), match: vi.fn() };
  const match = vi.fn().mockResolvedValue(new Response("installed"));
  const network = vi.fn().mockImplementation(() =>
    new Promise(resolve => setTimeout(resolve, 1000, new Response("latest"))));
  const keys = vi.fn().mockResolvedValue(["family-shopping-app-v3"]);
  const remove = vi.fn();
  new Function("self", "caches", "fetch", source)(
    { location, clients: { claim() {} }, skipWaiting() {}, addEventListener(type: string, fn: (event: any) => void) { listeners[type] = fn; } },
    { match, keys, delete: remove, open: async () => cache }, network,
  );
  function navigate(path: string, overrides = {}) {
    let response: Promise<Response> | undefined;
    listeners.fetch({
      request: { url: new URL(path, location).href, mode: "navigate", method: "GET", cache: "default", ...overrides },
      waitUntil() {},
      respondWith(value: Promise<Response>) { response = value; },
    });
    return response;
  }
  function lifecycle(event: "install" | "activate") {
    let done!: Promise<void>;
    listeners[event]({ waitUntil(value: Promise<void>) { done = value; } });
    return done;
  }
  return { navigate, install: () => lifecycle("install"), activate: () => lifecycle("activate"), cache, match, keys, remove, network };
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
  network.mockImplementation(async (path: string) => path === "/index.html"
    ? new Response('<script src="/assets/app.js"></script>')
    : new Response("export {}", { headers: { "Content-Type": "text/javascript" } }));
  cache.addAll.mockRejectedValueOnce(new Error("lost connection"));
  await expect(install()).rejects.toThrow("lost connection");
  expect(cache.put).not.toHaveBeenCalledWith("/index.html", expect.any(Response));
  await install();
  const files = cache.addAll.mock.lastCall![0];
  expect(files).toContain("/favicon.svg");
  expect(files).not.toContain("/");
  expect(files).not.toContain("/index.html");
  expect(cache.put.mock.calls.slice(-4).map(([url]) => url)).toEqual([
    "/assets/app.js", "/assets/list.js", "/", "/index.html",
  ]);
});

it("does not install a broken release or save the host's fallback as a script", async () => {
  const { navigate, install, network, cache } = worker();
  network.mockImplementation(async () => new Response('<script src="/assets/app.js"></script>', {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  }));
  await expect(install()).rejects.toThrow("Missing app asset");
  const script = await navigate("/assets/list.js", { mode: "cors" });
  expect(script?.type).toBe("error");
  expect(cache.put).not.toHaveBeenCalled();
});

it("loads an old page's lazy controls from the preceding installation after an update", async () => {
  const { navigate, activate, keys, match, remove, network } = worker();
  keys.mockResolvedValue(["family-shopping-app-v1", "other-cache", "family-shopping-app-v2",
    "family-shopping-app-vpartial", "family-shopping-app-v3"]);
  match.mockResolvedValueOnce(undefined);
  await activate();
  expect(match).toHaveBeenNthCalledWith(1, "/index.html", { cacheName: "family-shopping-app-vpartial" });
  expect(remove.mock.calls).toEqual([["family-shopping-app-vpartial"], ["family-shopping-app-v1"]]);
  keys.mockResolvedValue(["other-cache", "family-shopping-app-v2", "family-shopping-app-v3"]);
  for (const name of ["sortable-grocery-list", "barcode-decoder"]) {
    const path = "/assets/" + name + "-old.js";
    match.mockResolvedValueOnce(new Response("export {}", { headers: { "Content-Type": "text/javascript" } }));
    expect(await (await navigate(path, { mode: "cors" }))?.text()).toBe("export {}");
    expect(match).toHaveBeenLastCalledWith(expect.objectContaining({ url: "https://app.test" + path }),
      { cacheName: "family-shopping-app-v2" });
  }
  expect(network).not.toHaveBeenCalled();
});
