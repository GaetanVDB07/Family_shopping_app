/** Send a fake request through the API handler and return the recorded response. */
export async function request(
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = { authorization: 'Bearer test-token' },
) {
  // Import on every call so vi.resetModules() in a test gives a fresh handler.
  const { default: handler } = await import('../../api/index.js');
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };

  await handler({ method, url, headers: { host: 'localhost', ...headers }, body }, res);
  return res;
}
