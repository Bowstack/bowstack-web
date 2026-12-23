/**
 * Offline regression tests for the contact form, mobile menu and metadata.
 * Run after installing dependencies:
 *
 *   node --experimental-strip-types --test src/site-regressions.test.ts
 *
 * Node cannot load TSX, so components are compiled in memory. Client components
 * run against small stand-ins for React's hooks and the browser objects they use.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, it } from "node:test";
import { compileFunction } from "node:vm";
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { handleContactPost } from "./app/api/contact/contact-server.ts";

const src = import.meta.dirname;
const nodeRequire = createRequire(import.meta.url);

type Exports = Record<string, unknown>;
type Props = Record<string, unknown> & { children?: ReactNode };

function load(file: string, stubs: Exports = {}, globals: Exports = {}): Exports {
  const absolute = path.join(src, file);
  const { outputText } = ts.transpileModule(readFileSync(absolute, "utf8"), {
    fileName: absolute,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const requireFrom = (id: string): unknown => {
    if (id in stubs) return stubs[id];
    if (id.endsWith(".css")) return {};
    if (id === "next/link") return { __esModule: true, default: "a" };
    if (!id.startsWith("@/") && !id.startsWith(".")) return nodeRequire(id);
    const target = id.startsWith("@/")
      ? path.join(src, id.slice(2))
      : path.join(path.dirname(absolute), id);
    const found = [".ts", ".tsx"].map((ext) => target + ext).find(existsSync);
    assert.ok(found, `cannot resolve ${id} from ${file}`);
    return load(path.relative(src, found), stubs, globals);
  };
  const compiledModule: { exports: Exports } = { exports: {} };
  compileFunction(outputText, ["require", "module", "exports", ...Object.keys(globals)])(
    requireFrom,
    compiledModule,
    compiledModule.exports,
    ...Object.values(globals),
  );
  return compiledModule.exports;
}

/** Renders one client component; call `render()` again to see new state. */
function mount(file: string, name: string, globals: Exports) {
  const slots: unknown[] = [];
  let cursor = 0;
  let effects: Array<() => void> = [];

  const react = {
    useState(initial: unknown) {
      const slot = cursor++;
      if (!(slot in slots)) slots[slot] = typeof initial === "function" ? initial() : initial;
      const set = (next: unknown) => {
        slots[slot] = typeof next === "function" ? next(slots[slot]) : next;
      };
      return [slots[slot], set];
    },
    useRef(initial: unknown) {
      return (slots[cursor++] ??= { current: initial });
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const slot = cursor++;
      const previous = slots[slot] as { deps: unknown[]; cleanup?: () => void } | undefined;
      if (previous && deps.every((dep, i) => Object.is(dep, previous.deps[i]))) return;
      effects.push(() => {
        previous?.cleanup?.();
        slots[slot] = { deps, cleanup: effect() ?? undefined };
      });
    },
    useSyncExternalStore: (_: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };

  const component = load(file, { react }, globals)[name] as () => ReactElement<Props>;
  return function render() {
    cursor = 0;
    effects = [];
    const tree = component();
    effects.forEach((run) => run());
    return tree;
  };
}

function find(node: ReactNode, type: string): ReactElement<Props> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = find(child, type);
      if (match) return match;
    }
    return undefined;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return undefined;
  const element = node as ReactElement<Props>;
  return element.type === type ? element : find(element.props.children, type);
}

/* ------------------------------------------------------------------ */

type Payload = { submissionId: string; startedAt: number };
type Reply = () => Response | Promise<Response>;

function openContactForm() {
  const values: Record<string, string> = {
    name: "Synthetic Website Test",
    company: "Bowstack",
    email: "test@example.com",
    message: "Synthetic regression test only.",
    website: "",
  };
  const requests: Array<{ payload: Payload; signal?: AbortSignal | null }> = [];
  const problems: Record<string, string> = {};
  let reply: Reply = () => Response.json({ ok: true });

  const form = {
    reset() {},
    elements: {
      namedItem: (field: string) => ({
        setCustomValidity: (text: string) => (problems[field] = text),
        reportValidity: () => false,
      }),
    },
  };
  const render = mount("app/contact/contact-form.tsx", "ContactForm", {
    window: { location: { hash: "" } },
    FormData: class {
      get = (field: string) => values[field] ?? null;
    },
    fetch: async (_url: string, init: RequestInit) => {
      requests.push({ payload: JSON.parse(String(init.body)), signal: init.signal });
      return reply();
    },
  });

  render();
  return {
    values,
    requests,
    problems,
    render,
    replyWith: (next: Reply) => (reply = next),
    text: () => renderToStaticMarkup(render()).replace(/<[^>]+>/g, ""),
    submit: () =>
      (render().props.onSubmit as (event: unknown) => Promise<void>)({
        preventDefault() {},
        currentTarget: form,
      }),
  };
}

describe("contact form", () => {
  it("does not show the browser's own error text when the network fails", async () => {
    const form = openContactForm();
    form.replyWith(() => Promise.reject(new TypeError("Failed to fetch")));
    await form.submit();
    assert.doesNotMatch(form.text(), /Failed to fetch/);
    assert.match(form.text(), /Could not reach the server/);
  });

  it("asks the visitor to wait when a proxy rate-limits the request", async () => {
    const form = openContactForm();
    form.replyWith(() => new Response("rate limited", { status: 429 }));
    await form.submit();
    assert.match(form.text(), /wait a few minutes/);
  });

  for (const [field, value] of [
    ["name", "   "],
    ["email", "a@b"],
    ["message", "short        "],
  ]) {
    it(`points at the ${field} field instead of sending ${JSON.stringify(value)}`, async () => {
      const form = openContactForm();
      form.values[field] = value;
      await form.submit();
      assert.equal(form.requests.length, 0);
      assert.deepEqual(Object.keys(form.problems), [field]);
    });
  }

  it("keeps the submission id for a plain retry and changes it after an edit", async () => {
    const form = openContactForm();
    form.replyWith(() => new Response(null, { status: 502 }));
    await form.submit();
    await form.submit();
    form.values.message += " Edited.";
    await form.submit();
    const [first, retry, edited] = form.requests.map((r) => r.payload.submissionId);
    assert.equal(retry, first);
    assert.notEqual(edited, first);
  });

  it("sends a payload the server accepts from a tab opened 25 hours ago", async (t) => {
    const saved = process.env.RESEND_API_KEY;
    t.after(() => {
      if (saved !== undefined) process.env.RESEND_API_KEY = saved;
    });
    delete process.env.RESEND_API_KEY;
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });

    const form = openContactForm();
    t.mock.timers.tick(25 * 60 * 60 * 1_000);
    await form.submit();
    const response = await handleContactPost(
      new Request("https://bowstack.ca/api/contact", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Host: "bowstack.ca",
          Origin: "https://bowstack.ca",
        },
        body: JSON.stringify(form.requests[0].payload),
      }),
    );
    // Past validation, stopped only by the missing mail key. Nothing is sent.
    assert.equal(response.status, 503);
  });

  it("sends once, with a timeout, and keeps the button focusable while pending", async () => {
    const form = openContactForm();
    const held = Promise.withResolvers<Response>();
    form.replyWith(() => held.promise);
    const pending = Promise.all([form.submit(), form.submit()]);
    assert.equal(form.requests.length, 1);
    assert.ok(form.requests[0].signal);
    assert.ok(!find(form.render(), "button")?.props.disabled);
    held.resolve(Response.json({ ok: true }));
    await pending;
    assert.match(form.text(), /Message sent/);
  });
});

/* ------------------------------------------------------------------ */

function openMobileMenu() {
  class FakeElement {
    tag: string;
    constructor(tag: string) {
      this.tag = tag;
    }
    closest(selector: string) {
      return selector === this.tag ? this : null;
    }
  }
  const body = { style: { overflow: "" } };
  const document = Object.assign(new EventTarget(), { body });
  const desktop = new EventTarget();
  const window = Object.assign(new EventTarget(), { matchMedia: () => desktop });
  let focused = false;

  const render = mount("components/site-header.tsx", "SiteHeader", {
    document,
    window,
    Element: FakeElement,
  });
  const toggle = () => find(render(), "button")!;
  const ref = toggle().props.ref as { current: unknown } | undefined;
  if (ref) ref.current = { focus: () => (focused = true) };
  (toggle().props.onClick as () => void)();
  assert.equal(toggle().props["aria-expanded"], true);
  assert.equal(body.style.overflow, "hidden");

  return {
    document,
    window,
    desktop,
    clickLink() {
      const event = new Event("click");
      Object.defineProperty(event, "target", { value: new FakeElement("a") });
      document.dispatchEvent(event);
    },
    isFocused: () => focused,
    assertClosed() {
      assert.equal(toggle().props["aria-expanded"], false);
      assert.equal(body.style.overflow, "");
    },
  };
}

describe("mobile menu", () => {
  it("closes on Escape and returns focus to the toggle", () => {
    const menu = openMobileMenu();
    menu.document.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    menu.assertClosed();
    assert.ok(menu.isFocused());
  });

  it("closes when a link outside the menu is followed", () => {
    const menu = openMobileMenu();
    menu.clickLink();
    menu.assertClosed();
  });

  it("closes on browser back and forward", () => {
    const menu = openMobileMenu();
    menu.window.dispatchEvent(new Event("popstate"));
    menu.assertClosed();
  });

  it("unlocks scrolling when the desktop layout takes over", () => {
    const menu = openMobileMenu();
    menu.desktop.dispatchEvent(new Event("change"));
    menu.assertClosed();
  });
});

/* ------------------------------------------------------------------ */

describe("pages", () => {
  it("does not give every page the homepage's share title and URL", () => {
    const font = () => ({ variable: "" });
    const fonts = new Proxy({}, { get: () => font, has: () => true });
    const { metadata } = load("app/layout.tsx", {
      "next/font/google": fonts,
      "@/components/site-header": {},
      "@/components/site-footer": {},
    }) as { metadata: { openGraph: Exports; twitter: Exports; alternates?: Exports } };
    // Next fills these from each page only when the layout leaves them out.
    assert.equal(metadata.openGraph.title, undefined);
    assert.equal(metadata.twitter.title, undefined);
    // "./" resolves against the page being rendered.
    assert.equal(metadata.openGraph.url, "./");
    assert.equal(metadata.alternates?.canonical, "./");
  });

  it("lists every page in the sitemap, and the sitemap in robots.txt", () => {
    const pages = readdirSync(path.join(src, "app"), { recursive: true, encoding: "utf8" })
      .filter((file) => path.basename(file) === "page.tsx")
      .map((file) => path.dirname(file).replaceAll("\\", "/").replace(/^\.$/, ""));
    const sitemap = load("app/sitemap.ts").default as () => Array<{ url: string }>;
    const robots = load("app/robots.ts").default as () => { sitemap: string };
    assert.deepEqual(
      sitemap().map((entry) => entry.url).sort(),
      pages.map((page) => `https://bowstack.ca/${page}`).sort(),
    );
    assert.equal(robots().sitemap, "https://bowstack.ca/sitemap.xml");
  });

  it("does not skip heading levels on the security page", () => {
    const Page = load("app/security/page.tsx").default as () => ReactElement;
    const levels = [...renderToStaticMarkup(Page()).matchAll(/<h([1-6])/g)].map((m) => Number(m[1]));
    levels.forEach((level, i) => {
      assert.ok(level <= (levels[i - 1] ?? 0) + 1, `heading order: ${levels.join(" ")}`);
    });
  });

  it("keeps muted text at 4.5:1 or better on every page background", () => {
    const css = readFileSync(path.join(src, "app/globals.css"), "utf8");
    const luminance = (token: string) => {
      const hex = css.match(new RegExp(`--color-${token}:\\s*#([0-9a-f]{6})`))?.[1];
      assert.ok(hex, `${token} not found`);
      const [r, g, b] = [0, 2, 4]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const ground of ["vellum-50", "vellum-100", "vellum-200"]) {
      const ratio = (luminance(ground) + 0.05) / (luminance("ink-500") + 0.05);
      assert.ok(ratio >= 4.5, `ink-500 on ${ground} is ${ratio.toFixed(2)}:1`);
    }
  });
});
