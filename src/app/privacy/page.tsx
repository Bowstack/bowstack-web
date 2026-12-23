import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { Anno, Container, Section, Sheet } from "@/components/ui";
import { brand } from "@/content/brand";

export const metadata: Metadata = {
  title: "Privacy and data handling",
  description:
    "What the Bowstack extension accesses, what it sends, where it goes, and how long it is kept.",
  robots: { index: true, follow: true },
};

/**
 * Chrome Web Store requires a reachable privacy policy disclosing what user
 * data is handled, why, and every party it is shared with.
 *
 * Ported from PRIVACY.md in the extension repo. Keep the two in sync and do
 * not soften the specifics — the accuracy is the point:
 *  - PDF bytes stay local; EXTRACTED TEXT does leave. Never blur that.
 *  - Name every recipient: Cloud Run, the Bowstack-controlled computer and the
 *    Tailscale tunnel to it, OpenAI (fallback), Discord (error and report
 *    summaries), Firestore (Montréal), Cloudflare (site traffic and Email
 *    Routing), and Resend.
 *  - Keep the 30-day OpenAI abuse-monitoring caveat.
 *  - Describe only what ships today. No future provider migrations.
 */

const EFFECTIVE = "23 December 2026";

type Block = { h: string; body: readonly (string | readonly string[])[] };

const sections: readonly Block[] = [
  {
    h: "What the extension accesses",
    body: [
      [
        "A PDF you explicitly select. The extension never scans your disk or opens a file on its own.",
        "The blank or active Mitchell Connect Create New Job form.",
        "Rendered Mitchell Estimating rows and reviewed draft controls, used to compare and stage parsed PDF lines.",
        "On Mitchell Estimating pages, the Authorization and CarrierCode headers that Mitchell's own estimate editor sends to estimateca.mymitchell.com. A page script keeps the latest values in memory only, never stores, logs or reports them, and uses them only for the estimate writes described below.",
        "Only the repaircenterca.mymitchell.com/connect and /estimating pages declared in the manifest.",
        "Text extracted from the PDF after you select it for import.",
        "In an intake-enabled build, customer forms submitted from the shop tablet and the staff queue used to claim, review, release and complete them.",
      ],
    ],
  },
  {
    h: "Mitchell estimate prints",
    body: [
      "A PDF printed by Mitchell Cloud Estimating is recognised by its line table and parsed only in the browser. Neither the PDF nor any of its text is sent to the Bowstack service or to any AI model. Its claim fields fill Mitchell Connect like an AI result, and its estimate lines are held in memory-only chrome.storage.session for the current tab and job, without the print's header block.",
      "The estimate lines are written only after you select Write N lines to this draft in the review, only into an estimate that has no lines yet, and only as draft lines through the same API Mitchell's estimate editor uses, from the editor page itself. Every request must be for the estimate shown in the page URL; anything that would commit, mark final, send to APU, apply price updates or change another estimate is refused. Bowstack then reads the estimate back, compares it with the print, and reloads the page so Mitchell shows the lines.",
    ],
  },
  {
    h: "What leaves your computer, and what does not",
    body: [
      "This is the distinction that matters most, so it is stated plainly.",
      [
        "The PDF file itself never leaves your computer. Text is extracted in the browser using PDF.js, and the PDF bytes stay in the content script.",
        "Before the PDF picker opens, Bowstack displays an in-product disclosure and requires you to choose whether to continue.",
        "After you acknowledge that disclosure and select a PDF other than a Mitchell estimate print, the extracted text does leave. Bowstack sends that text — not the file — to the Bowstack AI service running on Google Cloud Run, which first passes it to an AI model running on a Bowstack-controlled computer for parsing into structured fields. That hop uses an authenticated, TLS-encrypted Tailscale Funnel tunnel whose encryption ends on that computer.",
        "If that computer is off, too slow, outside its configured hours, or cannot return a complete, verified result, the service sends the text — or only the unfinished part of an estimate — to OpenAI instead.",
      ],
      "The service processes the text transiently. It does not intentionally log request bodies or parsed results, does not persist claim content, and sets store: false on OpenAI requests. The Bowstack-controlled computer processes the text in memory, does not store it, and logs only each request's route, model name, status and duration. Before any text goes to OpenAI, the service replaces detected labelled direct identifiers with per-request stand-ins and restores them only after the response returns. Infrastructure access logs may retain request metadata such as timestamp, status and latency. The OpenAI API key and the tunnel credential are held in Google Secret Manager and are never returned to the extension.",
      "OpenAI states that data sent to its API is not used to train its models unless the API organization opts in. Bowstack has not opted in. OpenAI's default abuse-monitoring logs may retain customer content for up to 30 days unless the project is approved and configured for Zero Data Retention.",
      "When a Bowstack action fails — reading a PDF, parsing, estimate staging, customer intake or extension messaging — the extension automatically sends an error report to the Bowstack service so the problem can be fixed. It contains only the failed action's name, a fixed error code, a short Bowstack request ID, the extension version, browser family and major version, operating-system family, an identifier-free page type, and up to 10 recent Bowstack action steps from the same tab. It never includes a PDF, extracted claim text, customer fields, filenames, error message text, Mitchell URLs or identifiers, page text, screenshots, credentials or access codes. The service rejects anything outside that fixed vocabulary, keeps accepted reports in private logs for 30 days, and posts a summary to Bowstack's private Discord channel.",
      "If you choose Report a problem in the extension popup, nothing is sent until you select Send report. The form accepts only fixed area, activity, symptom and frequency choices, and sends them with the same kind of identifier-free diagnostics (up to 40 recent action steps) to the Bowstack service, which stores the report for 30 days.",
    ],
  },
  {
    h: "What the extension does not do",
    body: [
      [
        "No analytics or usage telemetry. The only automatic diagnostics are the error reports described above.",
        "No advertising, profiling, or remote OCR.",
        "No cookie access. On Estimating pages the page script only reads the request headers of Mitchell's estimate editor described above; it does not change, delay, block or record Mitchell's own requests.",
        "No access to your Mitchell username or password. The extension works only inside the session you are already signed in to, and the editor's request headers never leave that page.",
        "No persistent storage of selected PDFs or their parsed drafts.",
        "No automatic Save & Next, and no automatic job submission.",
        "No automatic estimate Commit or Mark as Final.",
      ],
    ],
  },
  {
    h: "Where parsed data is held",
    body: [
      "Parsed values sit in memory-backed chrome.storage.session, keyed to the current tab, so Contact data can carry through to Vehicle and Insurance across route changes and background-worker suspension. A pending estimate is bound to the assigned Mitchell job and is cleared if the tab changes to another job.",
      "Closing the tab, restarting the browser, or reloading the extension clears that draft. It is never written to persistent local or sync storage.",
    ],
  },
  {
    h: "Optional customer-intake feature",
    body: [
      "Where a shop has configured the optional tablet intake, the tablet sends structured customer, contact, vehicle, payment, police-sticker and request information to a separate intake service. That service stores the submission so authorised staff can retrieve it from another device, prevents duplicates through idempotency keys, and records queue status changes. Printable PDFs are generated on demand from the saved record.",
      "The managed deployment stores intake records in a dedicated Firestore database in Montréal, Canada. Records become eligible for deletion 30 days after submission; completing a record resets that to 30 days after completion. Firestore performs TTL deletion typically within 24 hours of eligibility, but does not guarantee a deletion deadline.",
      "Kiosk credentials can create records only. Separately authorised staff credentials can list, print, claim, release and complete them. The extension stores the staff intake access code and workstation label in chrome.storage.local; it does not store queue records in the browser. System notifications contain only an aggregate count — never names, contact details, vehicle details, notes or claim information.",
    ],
  },
  {
    h: "Contact and problem reports",
    body: [
      "The contact form is optional and user-initiated. It sends the name, company, reply email, selected topic and message you enter. When opened from Report a problem in the extension, it may also send the small diagnostic bundle displayed on the form.",
      "Bowstack hosts the website and contact endpoint on its own server, behind Cloudflare, and applies an IP-based rate limit to that endpoint to prevent abuse. Resend delivers the message to Bowstack's info@bowstack.ca address, and Cloudflare Email Routing receives mail for that domain and forwards it to Bowstack's configured mailbox. These services may process normal request or mail-delivery metadata, including the source IP used for the rate limit. Bowstack does not intentionally log the form payload or store it in a website database; the resulting email is retained in Bowstack's mailbox as needed to answer and track the request.",
      "Do not place customer PDFs, claim text, credentials, access codes, or other personal or insurance information in a contact or problem report.",
    ],
  },
  {
    h: "Parties your data may be shared with",
    body: [
      "Depending on the features you choose to use:",
      [
        "Google Cloud Run — hosts the Bowstack AI service that relays extracted text.",
        "A Bowstack-controlled computer — runs the AI model that performs the extraction first.",
        "Tailscale — carries the encrypted tunnel to that computer; the encryption ends on the computer, so Tailscale relays only encrypted traffic.",
        "OpenAI — performs the extraction when the Bowstack-controlled computer cannot.",
        "Discord — delivers identifier-free error and problem-report summaries to Bowstack's private channel.",
        "Google Cloud Firestore (Montréal, Canada) — stores intake records, only where the optional intake feature is enabled.",
        "Cloudflare — carries traffic between visitors and bowstack.ca, including contact-form requests, and receives mail for the domain and routes it to Bowstack's configured mailbox.",
        "Resend — delivers contact and problem-report messages to Bowstack.",
      ],
      "Data is not sold or used for advertising or profiling. Document content is not made available for human review by the developer; only the identifier-free error and problem-report diagnostics described above are reviewed.",
    ],
  },
  {
    h: "Chrome Web Store Limited Use disclosure",
    body: [
      "Bowstack's use of information received from Chrome APIs and from the Mitchell Connect page adheres to the Chrome Web Store User Data Policy, including the Limited Use requirements. Data is used only to provide the PDF review, customer-intake queue, form-filling and estimate-writing features you invoke. Parsing on the Bowstack-controlled computer, and transfer to OpenAI when that computer cannot finish, occur only to provide field extraction, after you acknowledge the disclosure and select a PDF.",
    ],
  },
  {
    h: "Your shop's own obligations",
    body: [
      "Collision documents contain personal and insurance information, and your shop — not Bowstack — is the organisation accountable for it under applicable privacy law. Use production documents only where authorised, follow your own retention and access policies, and confirm that use of browser automation is permitted under your Mitchell agreement.",
      "Because extracted text can be processed outside Canada when the OpenAI fallback is used, Alberta shops should review their obligations under the Personal Information Protection Act, including the s.13.1 notification duty and the s.6(2) requirement that written policies name the countries involved. This is general information, not legal advice; obtain your own.",
    ],
  },
  {
    h: "Contact",
    body: [
      `Questions about this policy, or a request concerning data handled by the extension, can be sent to ${brand.contact.email}.`,
    ],
  },
];

export default function PrivacyPage() {
  return (
    <>
      <PageHeader
        sheet={`Effective ${EFFECTIVE}`}
        eyebrow="Privacy and data handling"
        title="What we touch, what we send, and where it goes."
        lede="Written to be specific rather than reassuring. If a sentence here could be read two ways, treat that as a bug and tell us."
      />

      <Section>
        <Container>
          <div className="mx-auto max-w-3xl">
            <Sheet className="mb-12 p-6">
              <Anno className="text-oxide-600">Independent software</Anno>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">
                Bowstack is not affiliated with, endorsed by, or sponsored by
                Mitchell International, Inc. or Enlyte. &ldquo;Mitchell
                Connect&rdquo; is referenced only to state what this extension is
                compatible with.
              </p>
            </Sheet>

            <div className="space-y-12">
              {sections.map((s) => (
                <section key={s.h}>
                  <h2 className="font-display text-xl font-semibold text-ink-900">
                    {s.h}
                  </h2>
                  <div className="mt-4 space-y-4">
                    {s.body.map((part, i) =>
                      Array.isArray(part) ? (
                        <ul key={i} className="space-y-2">
                          {part.map((li) => (
                            <li
                              key={li}
                              className="flex gap-3 text-sm leading-relaxed text-ink-600"
                            >
                              <span
                                aria-hidden
                                className="mt-2 h-px w-3 shrink-0 bg-oxide-600"
                              />
                              {li}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p
                          key={i}
                          className="text-sm leading-relaxed text-ink-600"
                        >
                          {part as string}
                        </p>
                      ),
                    )}
                  </div>
                </section>
              ))}
            </div>

            <Sheet className="mt-14 p-6">
              <Anno>Revision</Anno>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">
                Effective {EFFECTIVE}. This policy is reviewed whenever the data
                flow changes. If the inference provider or processing region
                changes, this page is updated before the change ships.
              </p>
            </Sheet>
          </div>
        </Container>
      </Section>
    </>
  );
}
