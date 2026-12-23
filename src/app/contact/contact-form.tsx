"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { brand } from "@/content/brand";
import {
  CONTACT_INTERESTS,
  REPORT_INTEREST,
  parseSupportReportFragment,
  type ContactInterest,
  type SupportDiagnostics,
} from "./contact-contract";

const fieldClass =
  "w-full rounded-sm border border-ink-500 bg-vellum-50 px-3 py-2.5 text-sm text-ink-900 " +
  "placeholder:text-ink-500 transition-colors focus:border-oxide-600";

const REQUEST_TIMEOUT_MS = 20_000;
// The server rejects forms older than a day. Report a capped age so a tab left
// open overnight can still send without a reload that would lose the message.
const MAX_REPORTED_AGE_MS = 60 * 60 * 1_000;
// Rejected by the server, but pasted office text can contain them.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// Server rules the browser's own validation misses: the server trims before
// measuring and requires a dot in the email domain.
function findProblem(values: { name: string; email: string; message: string }) {
  if (!values.name) return { field: "name", text: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    return { field: "email", text: "Enter a full email address, like name@example.com." };
  }
  if (values.message.length < 10) {
    return { field: "message", text: "Enter at least 10 characters." };
  }
  return null;
}

const subscribeToStaticLocation = () => () => {};
const getSupportFragment = () => window.location.hash;
const getServerSupportFragment = () => "";

export function ContactForm() {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">(
    "idle",
  );
  const [error, setError] = useState("");
  const [selectedInterest, setSelectedInterest] = useState<ContactInterest | null>(null);
  const [hideDiagnostics, setHideDiagnostics] = useState(false);
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const lastAttempt = useRef({ content: "", submissionId: "" });
  const supportFragment = useSyncExternalStore(
    subscribeToStaticLocation,
    getSupportFragment,
    getServerSupportFragment,
  );
  const reportDiagnostics = parseSupportReportFragment(supportFragment);
  const diagnostics: SupportDiagnostics | null = hideDiagnostics
    ? null
    : reportDiagnostics;
  const interest =
    selectedInterest ?? (diagnostics ? REPORT_INTEREST : CONTACT_INTERESTS[0]);

  function fail(message: string) {
    setError(message);
    setStatus("error");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (status === "sending") return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const read = (field: string) =>
      String(data.get(field) ?? "").replace(CONTROL_CHARACTERS, " ").trim();
    const values = {
      name: read("name"),
      company: read("company"),
      email: read("email"),
      interest,
      message: read("message"),
      website: read("website"),
      diagnostics,
    };

    const problem = findProblem(values);
    if (problem) {
      const field = form.elements.namedItem(problem.field) as
        | HTMLInputElement
        | HTMLTextAreaElement;
      field.setCustomValidity(problem.text);
      field.reportValidity();
      return;
    }

    // The id is the mail provider's idempotency key: keep it for a plain retry,
    // but change it with the content, or the provider rejects the edited message.
    const content = JSON.stringify(values);
    if (lastAttempt.current.content !== content) {
      lastAttempt.current = { content, submissionId: crypto.randomUUID() };
    }

    setStatus("sending");
    setError("");

    let response: Response;
    try {
      response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          submissionId: lastAttempt.current.submissionId,
          startedAt: Math.max(startedAt, Date.now() - MAX_REPORTED_AGE_MS),
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      fail("Could not reach the server. Check your connection and try again.");
      return;
    }

    const result = (await response.json().catch(() => null)) as
      | { ok?: boolean; error?: string }
      | null;

    if (response.status === 429) {
      fail("Too many messages. Please wait a few minutes before trying again.");
      return;
    }
    if (!response.ok || result?.ok !== true) {
      fail(result?.error || "Message could not be sent. Please try again.");
      return;
    }

    form.reset();
    lastAttempt.current = { content: "", submissionId: "" };
    setHideDiagnostics(true);
    setSelectedInterest(CONTACT_INTERESTS[0]);
    setStartedAt(Date.now());
    setStatus("sent");
  }

  const sending = status === "sending";

  return (
    <form
      className="space-y-5"
      onSubmit={handleSubmit}
      onInput={(event) => {
        const field = event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
        field.setCustomValidity("");
      }}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="name" className="anno mb-2 block">Name</label>
          <input id="name" name="name" required maxLength={100} autoComplete="name" readOnly={sending} className={fieldClass} />
        </div>
        <div>
          <label htmlFor="company" className="anno mb-2 block">Company</label>
          <input id="company" name="company" maxLength={120} autoComplete="organization" readOnly={sending} className={fieldClass} />
        </div>
      </div>

      <div>
        <label htmlFor="email" className="anno mb-2 block">Email</label>
        <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" readOnly={sending} className={fieldClass} />
      </div>

      <div>
        <label htmlFor="interest" className="anno mb-2 block">What you&rsquo;re after</label>
        <select
          id="interest"
          name="interest"
          className={fieldClass}
          value={interest}
          disabled={sending}
          onChange={(event) => setSelectedInterest(event.target.value as ContactInterest)}
        >
          {CONTACT_INTERESTS.map((i) => (
            <option key={i} value={i}>{i}</option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="message" className="anno mb-2 block">
          What are you trying to solve?
        </label>
        <textarea
          id="message"
          name="message"
          rows={5}
          required
          minLength={10}
          maxLength={4_000}
          readOnly={sending}
          placeholder="The work that eats your team's week, or the reason your data can't go to a public cloud model."
          className={`${fieldClass} resize-y`}
        />
      </div>

      {diagnostics && (
        <section className="border-y border-vellum-300 py-4" aria-label="Attached extension diagnostics">
          <p className="anno text-oxide-600">Extension diagnostics attached</p>
          <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm text-ink-700 sm:grid-cols-2">
            <div><dt className="inline font-semibold">Source: </dt><dd className="inline">Bowstack extension</dd></div>
            <div><dt className="inline font-semibold">Version: </dt><dd className="inline">{diagnostics.extensionVersion}</dd></div>
            <div><dt className="inline font-semibold">Browser: </dt><dd className="inline">{diagnostics.browserFamily} {diagnostics.browserMajor || "Unknown"}</dd></div>
            <div><dt className="inline font-semibold">Platform: </dt><dd className="inline">{diagnostics.platform}</dd></div>
          </dl>
          <p className="mt-3 text-xs leading-relaxed text-ink-500">
            Only the values shown above will be attached. No PDF, claim text,
            customer fields, URLs, screenshots, credentials, or console logs are included.
          </p>
        </section>
      )}

      <div className="absolute left-[-10000px] h-px w-px overflow-hidden" aria-hidden="true">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>

      {/* aria-disabled, not disabled: a disabled button drops keyboard focus. */}
      <button
        type="submit"
        className="btn btn-solid w-full sm:w-auto"
        aria-disabled={sending}
      >
        {sending ? "Sending..." : "Send enquiry"}
      </button>

      <div aria-live="polite">
        {status === "sent" && (
          <p className="text-sm text-survey-600">
            Message sent. We&rsquo;ll reply by email.
          </p>
        )}
        {status === "error" && (
          <p className="text-sm text-oxide-700">
            {error} You can also write to{" "}
            <a href={`mailto:${brand.contact.email}`} className="underline">
              {brand.contact.email}
            </a>
            .
          </p>
        )}
      </div>

      <p className="text-xs leading-relaxed text-ink-500">
        Your message is sent to Bowstack through our own server, Cloudflare and
        Resend. Do not include customer PDFs, claim text, credentials, access
        codes, or other personal information.
      </p>
    </form>
  );
}
