import { expect, test } from "bun:test";
import { forAll, type Random } from "@snug/shared/property";
import { withSecureCookies } from "./http";

const cookie = (random: Random) =>
  `c${random.int(0, 99)}=${random.int(0, 1e6)}` +
  random.pick(["", "; Path=/", "; HttpOnly", "; Secure", "; secure", "; SameSite=Lax; Secure; HttpOnly", "; Max-Age=60"]);

const exchange = (random: Random) => ({
  url: `${random.pick(["http", "https"])}://${random.pick(["umbrel.local", "snug.example.com", "localhost:3000"])}/api/x`,
  forwarded: random.pick([null, "https", "http", "https, http", "http, https", " https ", "HTTPS"]),
  cookies: random.array(0, 4, cookie),
  status: random.pick([200, 204, 302, 401]),
  body: random.pick([null, "ok", '{"a":1}']),
});

const respond = (status: number, body: string | null, cookies: string[]) => {
  const res = new Response(status === 204 ? null : body, { status });
  for (const entry of cookies) res.headers.append("set-cookie", entry);
  return res;
};
const secureCount = (entry: string) => (entry.match(/;\s*secure\b/gi) ?? []).length;

// ed5081a + 89dfd6d: cookies were Secure over plain HTTP (dropped by browsers) or never Secure over HTTPS.
test("Secure is added to every cookie exactly on HTTPS requests, once, keeping the rest of the response", () =>
  forAll(exchange, async ({ url, forwarded, cookies, status, body }) => {
    const req = new Request(url, { headers: forwarded === null ? {} : { "x-forwarded-proto": forwarded } });
    const https = url.startsWith("https:") || forwarded?.split(",")[0]?.trim() === "https";
    const res = withSecureCookies(req, respond(status, body, cookies));
    const out = res.headers.getSetCookie();

    expect(res.status).toBe(status);
    expect(await res.text()).toBe(status === 204 ? "" : (body ?? ""));
    expect(out).toHaveLength(cookies.length);
    if (!https) expect(out).toEqual(cookies);
    else {
      for (const [index, entry] of out.entries()) {
        expect(secureCount(entry)).toBe(Math.max(1, secureCount(cookies[index]!)));
        expect(entry.startsWith(cookies[index]!)).toBe(true);
      }
      // Idempotent: a second pass changes nothing.
      expect(withSecureCookies(req, respond(status, null, out)).headers.getSetCookie()).toEqual(out);
    }
  }));
