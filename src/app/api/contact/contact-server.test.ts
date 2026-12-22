import assert from "node:assert/strict";
import { afterEach, describe, it, mock } from "node:test";
import { handleContactPost } from "./contact-server.ts";

const originalFetch = globalThis.fetch;
const originalApiKey = process.env.RESEND_API_KEY;
const originalFrom = process.env.CONTACT_FROM_EMAIL;
const originalNodeEnv = process.env.NODE_ENV;
const submissionId = "123e4567-e89b-42d3-a456-426614174000";

function validSubmission(overrides: Record<string, unknown> = {}) {
  return {
    name: "Synthetic Website Test",
    company: "Bowstack",
    email: "test@example.com",
    interest: "Report a Bowstack problem",
    message: "Synthetic route validation only.",
    submissionId,
    startedAt: Date.now() - 5_000,
    website: "",
    diagnostics: {
      source: "bowstack-extension",
      extensionVersion: "0.1.44",
      browserFamily: "Chrome",
      browserMajor: 140,
      platform: "Windows",
    },
    ...overrides,
  };
}

function requestFor(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request("https://bowstack.ca/api/contact", {
    method: "POST",
    headers: {
      Host: "bowstack.ca",
      Origin: "https://bowstack.ca",
      "Content-Type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

// Mirrors production: `next start` behind the proxy sees its own listen address.
const proxiedUrl = "https://localhost:3000/api/contact";

async function originStatus(headers: Record<string, string>): Promise<number> {
  delete process.env.RESEND_API_KEY;
  delete process.env.CONTACT_FROM_EMAIL;
  globalThis.fetch = async () => {
    throw new Error("Delivery must not be attempted.");
  };

  const request = new Request(proxiedUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(validSubmission()),
  });

  return (await handleContactPost(request)).status;
}

async function responseJson(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = originalApiKey;
  if (originalFrom === undefined) delete process.env.CONTACT_FROM_EMAIL;
  else process.env.CONTACT_FROM_EMAIL = originalFrom;
  if (originalNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
  else Object.assign(process.env, { NODE_ENV: originalNodeEnv });
  mock.timers.reset();
});

describe("request origin", () => {
  // 503 means the origin check passed and the request reached the
  // unconfigured-delivery check; 403 means the origin was rejected.
  it("accepts the public origins whatever host the proxy reports", async () => {
    assert.equal(await originStatus({ Origin: "https://bowstack.ca", Host: "bowstack.ca" }), 503);
    assert.equal(
      await originStatus({ Origin: "https://www.bowstack.ca", Host: "www.bowstack.ca" }),
      503,
    );
    assert.equal(
      await originStatus({ Origin: "https://bowstack.ca", Host: "localhost:3000" }),
      503,
    );
  });

  it("rejects a foreign origin even when X-Forwarded-Host or Host matches it", async () => {
    assert.equal(
      await originStatus({
        Origin: "https://foreign.example",
        Host: "bowstack.ca",
        "X-Forwarded-Host": "foreign.example",
      }),
      403,
    );
    assert.equal(
      await originStatus({ Origin: "https://foreign.example", Host: "foreign.example" }),
      403,
    );
  });

  it("rejects a cross-site origin", async () => {
    assert.equal(await originStatus({ Origin: "https://example.com", Host: "bowstack.ca" }), 403);
    assert.equal(
      await originStatus({ Origin: "https://bowstack.ca.example.com", Host: "bowstack.ca" }),
      403,
    );
  });

  it("rejects a missing, opaque, or unparsable origin", async () => {
    assert.equal(await originStatus({ Host: "bowstack.ca" }), 403);
    assert.equal(await originStatus({ Origin: "null", Host: "bowstack.ca" }), 403);
    assert.equal(await originStatus({ Origin: "not a url", Host: "bowstack.ca" }), 403);
  });

  it("rejects a public host on another scheme or port", async () => {
    assert.equal(await originStatus({ Origin: "http://bowstack.ca", Host: "bowstack.ca" }), 403);
    assert.equal(
      await originStatus({ Origin: "https://bowstack.ca:8443", Host: "bowstack.ca:8443" }),
      403,
    );
  });

  it("accepts localhost only in development", async () => {
    const local = { Origin: "http://localhost:3000", Host: "localhost:3000" };
    const loopback = { Origin: "http://127.0.0.1:3000", Host: "127.0.0.1:3000" };

    Object.assign(process.env, { NODE_ENV: "development" });
    assert.equal(await originStatus(local), 503);
    assert.equal(await originStatus(loopback), 503);
    assert.equal(
      await originStatus({ Origin: "http://localhost.example.com:3000", Host: "localhost:3000" }),
      403,
    );

    Object.assign(process.env, { NODE_ENV: "production" });
    assert.equal(await originStatus(local), 403);
    assert.equal(await originStatus(loopback), 403);
  });
});

describe("contact delivery", () => {
  it("rejects cross-origin and non-JSON requests before delivery", async () => {
    const crossOrigin = await handleContactPost(
      requestFor(validSubmission(), { Origin: "https://example.com" }),
    );
    assert.equal(crossOrigin.status, 403);

    const invalidMediaType = await handleContactPost(
      requestFor(validSubmission(), { "Content-Type": "application/jsonp" }),
    );
    assert.equal(invalidMediaType.status, 415);
  });

  it("rejects bodies over the byte limit without trusting Content-Length", async () => {
    const response = await handleContactPost(
      requestFor(JSON.stringify(validSubmission({ message: "x".repeat(17_000) }))),
    );

    assert.equal(response.status, 413);
  });

  it("rejects honeypots, unknown keys, and CRLF email input", async () => {
    assert.equal(
      (await handleContactPost(requestFor(validSubmission({ website: "filled" })))).status,
      400,
    );
    assert.equal(
      (await handleContactPost(requestFor({ ...validSubmission(), unexpected: true }))).status,
      400,
    );
    assert.equal(
      (await handleContactPost(
        requestFor(validSubmission({ email: "test@example.com\r\nBcc: other@example.com" })),
      )).status,
      400,
    );
  });

  it("fails closed without server-only mail configuration", async () => {
    delete process.env.RESEND_API_KEY;
    delete process.env.CONTACT_FROM_EMAIL;
    let fetchCalled = false;
    globalThis.fetch = async () => {
      fetchCalled = true;
      return Response.json({});
    };

    const response = await handleContactPost(requestFor(validSubmission()));

    assert.equal(response.status, 503);
    assert.equal(fetchCalled, false);
  });

  it("uses a fixed recipient and stable idempotency key", async () => {
    process.env.RESEND_API_KEY = "test-api-key";
    process.env.CONTACT_FROM_EMAIL = "Bowstack <support@send.bowstack.ca>";
    let outboundBody: Record<string, unknown> = {};
    let outboundHeaders = new Headers();
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), "https://api.resend.com/emails");
      outboundHeaders = new Headers(init?.headers);
      outboundBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return Response.json({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    };

    const response = await handleContactPost(requestFor(validSubmission()));

    assert.equal(response.status, 200);
    assert.deepEqual(await responseJson(response), { ok: true });
    assert.equal(outboundHeaders.get("Idempotency-Key"), `contact/${submissionId}`);
    assert.deepEqual(outboundBody.to, ["info@bowstack.ca"]);
    assert.equal(outboundBody.reply_to, "test@example.com");
    assert.equal(
      outboundBody.subject,
      "New website enquiry: Report a Bowstack problem",
    );
    assert.match(
      String(outboundBody.text),
      /^NEW WEBSITE ENQUIRY\n\nReport a Bowstack problem\n\nCONTACT\nName: Synthetic Website Test\nCompany: Bowstack\nEmail: test@example\.com\n\nMESSAGE\nSynthetic route validation only\.\n\nDETAILS\nSubmitted: .+ (?:MST|MDT)\nSource: bowstack\.ca\/contact\n\nEXTENSION DIAGNOSTICS\nReviewed by sender\nVersion: 0\.1\.44\nBrowser: Chrome 140\nPlatform: Windows$/,
    );
    assert.equal("html" in outboundBody, false);

    const noDiagnosticsResponse = await handleContactPost(
      requestFor(
        validSubmission({
          diagnostics: null,
          submissionId: "a84f8967-12f4-49ac-bb2d-8ba5b4ad46a8",
        }),
      ),
    );

    assert.equal(noDiagnosticsResponse.status, 200);
    assert.equal(
      String(outboundBody.text).includes("EXTENSION DIAGNOSTICS"),
      false,
    );
  });

  it("rejects a malformed successful provider response", async () => {
    process.env.RESEND_API_KEY = "test-api-key";
    process.env.CONTACT_FROM_EMAIL = "Bowstack <support@send.bowstack.ca>";
    globalThis.fetch = async () => Response.json({});
    const originalError = console.error;
    console.error = () => {};

    try {
      const response = await handleContactPost(requestFor(validSubmission()));
      assert.equal(response.status, 502);
      assert.deepEqual(await responseJson(response), {
        error: "Email delivery failed. Please try again.",
      });
    } finally {
      console.error = originalError;
    }
  });
});

// Limiter state is shared by the whole process, so each test starts a fresh
// window further in the future; keep this suite last.
describe("contact rate limit", () => {
  let windowStart = Date.now();

  function startWindow(): Record<string, unknown>[] {
    windowStart += 60 * 60 * 1_000;
    mock.timers.enable({ apis: ["Date"], now: windowStart });
    process.env.RESEND_API_KEY = "test-api-key";
    process.env.CONTACT_FROM_EMAIL = "Bowstack <support@send.bowstack.ca>";
    const sent: Record<string, unknown>[] = [];
    globalThis.fetch = async (_input, init) => {
      sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    };
    return sent;
  }

  async function statusFrom(address: string | null): Promise<number> {
    const headers: Record<string, string> = address ? { "CF-Connecting-IP": address } : {};
    return (await handleContactPost(requestFor(validSubmission(), headers))).status;
  }

  it("limits an IPv4 address to five messages per ten minutes", async () => {
    const sent = startWindow();
    for (let i = 0; i < 5; i += 1) assert.equal(await statusFrom("192.0.2.1"), 200);

    mock.timers.setTime(windowStart + 60_000);
    const limited = await handleContactPost(
      requestFor(validSubmission(), { "CF-Connecting-IP": "192.0.2.1" }),
    );
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("Retry-After"), "540");
    assert.equal(await statusFrom("::ffff:192.0.2.1"), 429);
    assert.equal(await statusFrom("192.0.2.2"), 200);
    assert.equal(sent.length, 6);

    mock.timers.setTime(windowStart + 10 * 60_000);
    assert.equal(await statusFrom("192.0.2.1"), 200);
  });

  it("counts an IPv6 /64 as one network", async () => {
    startWindow();
    for (const address of [
      "2001:db8:0:1::1",
      "2001:DB8:0:1::2",
      "2001:db8:0:1:ffff:ffff:ffff:ffff",
      "2001:0db8:0000:0001:0:0:0:3",
      "2001:db8:0:1:a::",
    ]) {
      assert.equal(await statusFrom(address), 200);
    }
    assert.equal(await statusFrom("2001:db8:0:1:1234::9"), 429);
    assert.equal(await statusFrom("2001:db8:0:2::1"), 200);
  });

  it("puts requests without one valid client address in a shared bucket", async () => {
    startWindow();
    for (const address of [null, "not-an-ip", "192.0.2.1, 192.0.2.2", "fe80::1%eth0", "1.2.3"]) {
      assert.equal(await statusFrom(address), 200);
    }
    assert.equal(await statusFrom("another-value"), 429);
    assert.equal(await statusFrom(null), 429);
  });

  it("caps messages across all networks", async () => {
    startWindow();
    for (let i = 0; i < 30; i += 1) assert.equal(await statusFrom(`198.51.100.${i}`), 200);
    assert.equal(await statusFrom("203.0.113.1"), 429);
  });

  it("does not count rejected submissions", async () => {
    startWindow();
    for (let i = 0; i < 6; i += 1) {
      const rejected = await handleContactPost(
        requestFor(validSubmission({ message: "short" }), { "CF-Connecting-IP": "192.0.2.1" }),
      );
      assert.equal(rejected.status, 400);
    }
    assert.equal(await statusFrom("192.0.2.1"), 200);
  });

  it("keeps line breaks and control characters out of single-line fields", async () => {
    const sent = startWindow();
    process.env.CONTACT_FROM_EMAIL = "Bowstack\r\nTeam\u0085 <support@bowstack.ca>";
    const response = await handleContactPost(
      requestFor(
        validSubmission({
          name: "Test\r\nEmail: other@example.com",
          company: "Shop\u0085Name",
        }),
      ),
    );

    assert.equal(response.status, 200);
    assert.equal(sent[0].from, "Bowstack Team  <support@bowstack.ca>");
    assert.match(String(sent[0].text), /^Name: Test Email: other@example\.com$/m);
    assert.match(String(sent[0].text), /^Company: Shop Name$/m);
    assert.equal(
      (await handleContactPost(requestFor(validSubmission({ email: "a\u0085b@example.com" }))))
        .status,
      400,
    );
  });
});