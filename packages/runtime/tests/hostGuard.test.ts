import { describe, expect, it } from "vitest";
import { checkRequest, isAllowedHost, isAllowedOrigin, splitHostHeader } from "../src/http/hostGuard";

const env = { FHARA_ALLOWED_HOSTS: "fhara.example:443, 100.64.0.1:3000" };

describe("splitHostHeader", () => {
  it("splits a host and a port", () => {
    expect(splitHostHeader("127.0.0.1:8787")).toEqual({ hostname: "127.0.0.1", port: "8787" });
    expect(splitHostHeader("localhost")).toEqual({ hostname: "localhost", port: "" });
    expect(splitHostHeader(" Box.ts.net:3000 ")).toEqual({ hostname: "box.ts.net", port: "3000" });
  });

  it("keeps an IPv6 literal bracketed", () => {
    expect(splitHostHeader("[::1]:8787")).toEqual({ hostname: "[::1]", port: "8787" });
    expect(splitHostHeader("[::1]")).toEqual({ hostname: "[::1]", port: "" });
  });

  it("refuses what is not a host header", () => {
    expect(splitHostHeader("")).toBeNull();
    expect(splitHostHeader("evil.example:port")).toBeNull();
    expect(splitHostHeader("a/b")).toBeNull();
    expect(splitHostHeader("[::1]x")).toBeNull();
    expect(splitHostHeader("9000:12:12")).toBeNull();
  });
});

describe("isAllowedHost", () => {
  it("accepts loopback on any port", () => {
    expect(isAllowedHost("127.0.0.1:8787", {})).toBe(true);
    expect(isAllowedHost("localhost:3000", {})).toBe(true);
    expect(isAllowedHost("[::1]:8787", {})).toBe(true);
  });

  it("refuses a rebinding host and accepts a listed one", () => {
    expect(isAllowedHost("evil.example:8787", {})).toBe(false);
    expect(isAllowedHost("192.168.1.5:3000", {})).toBe(false);
    expect(isAllowedHost("192.168.1.5:3000", { FHARA_ALLOWED_HOSTS: "192.168.1.5" })).toBe(true);
    expect(isAllowedHost("100.64.0.1:3000", env)).toBe(true);
  });

  it("refuses a missing header", () => {
    expect(isAllowedHost(null, {})).toBe(false);
  });
});

describe("isAllowedOrigin", () => {
  it("accepts the UI on loopback, whatever its port", () => {
    expect(isAllowedOrigin("http://localhost:3000", {})).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:5173", {})).toBe(true);
  });

  it("refuses another site, a null origin and a non-http scheme", () => {
    expect(isAllowedOrigin("https://evil.example", {})).toBe(false);
    expect(isAllowedOrigin("null", {})).toBe(false);
    expect(isAllowedOrigin(null, {})).toBe(false);
    expect(isAllowedOrigin("file:///tmp/page.html", {})).toBe(false);
  });

  it("accepts a listed host, with or without its default port", () => {
    expect(isAllowedOrigin("https://fhara.example", env)).toBe(true);
    expect(isAllowedOrigin("https://fhara.example:443", env)).toBe(true);
    expect(isAllowedOrigin("https://fhara.example.evil.test", env)).toBe(false);
  });
});

describe("checkRequest", () => {
  it("refuses a disallowed Host before anything runs", () => {
    const verdict = checkRequest("POST", { host: "evil.example:8787" }, {});
    expect(verdict.ok).toBe(false);
    expect(verdict).toMatchObject({ status: 403 });
  });

  it("refuses a write from another site", () => {
    const verdict = checkRequest(
      "POST",
      { host: "127.0.0.1:8787", origin: "https://evil.example" },
      {}
    );
    expect(verdict.ok).toBe(false);
  });

  it("allows the SPA's own write from another port on this machine", () => {
    expect(checkRequest("POST", { host: "127.0.0.1:8787", origin: "http://localhost:3000" }, {})).toEqual({
      ok: true,
    });
  });

  it("allows the SPA writing from localhost to 127.0.0.1, which the browser calls cross-site", () => {
    const verdict = checkRequest(
      "POST",
      { host: "127.0.0.1:8787", origin: "http://localhost:3000", "sec-fetch-site": "cross-site" },
      {}
    );
    expect(verdict).toEqual({ ok: true });
  });

  it("refuses a cross-site page whatever it claims about its site", () => {
    const verdict = checkRequest(
      "POST",
      { host: "127.0.0.1:8787", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      {}
    );
    expect(verdict.ok).toBe(false);
  });

  it("allows a non-browser client that sends no Origin", () => {
    expect(checkRequest("POST", { host: "127.0.0.1:8787" }, {})).toEqual({ ok: true });
  });

  it("refuses a write a browser marked cross-site with no Origin", () => {
    const verdict = checkRequest(
      "POST",
      { host: "127.0.0.1:8787", "sec-fetch-site": "cross-site" },
      {}
    );
    expect(verdict.ok).toBe(false);
  });

  it("lets a preflight and a read through when the Host is ours", () => {
    expect(checkRequest("OPTIONS", { host: "127.0.0.1:8787", origin: "https://evil.example" }, {})).toEqual({
      ok: true,
    });
    expect(checkRequest("GET", { host: "127.0.0.1:8787" }, {})).toEqual({ ok: true });
  });
});
