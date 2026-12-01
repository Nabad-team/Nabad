// The team check behind the "Team dashboard" link (GET /api/usage/access): yes only on 204.
import { checkTeamAccess } from "../lib/usageApi";

const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: () => (body === undefined ? Promise.reject(new SyntaxError("no body")) : Promise.resolve(body)) });

beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => { delete global.fetch; });

test("204 from the API means a team member", async () => {
  global.fetch.mockResolvedValue(answer(204));
  await expect(checkTeamAccess()).resolves.toBe(true);
  expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/\/usage\/access$/), expect.objectContaining({ credentials: "include", cache: "no-store" }));
});

test("404 (anyone else), 401 (signed out), 429 and server errors all mean no", async () => {
  for (const [status, body] of [[404, { error: "Route not found." }], [401, { error: "Not authenticated." }], [429, { error: "Too many dashboard requests." }], [500, {}]]) {
    global.fetch.mockResolvedValueOnce(answer(status, body));
    await expect(checkTeamAccess()).resolves.toBe(false);
  }
});

test("a network failure means no", async () => {
  global.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
  await expect(checkTeamAccess()).resolves.toBe(false);
});
