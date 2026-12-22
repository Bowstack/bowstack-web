# Bowstack Website

Public Next.js site for Bowstack product, security, privacy, and contact information.

## Getting Started

Install dependencies and run the development server:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Contact Delivery

`POST /api/contact` sends plain-text messages to a fixed Bowstack address through Resend. It rejects cross-origin, oversized, malformed, and implausibly fast requests and fails closed when delivery is not configured. Only `https://bowstack.ca` and `https://www.bowstack.ca` may submit the form; `localhost` is accepted under `npm run dev` only, so a local `npm start` answers form submissions with 403. The endpoint does not log form payloads.

Configure these server-only variables in the server's environment; never prefix them with `NEXT_PUBLIC_`:

```dotenv
RESEND_API_KEY=
CONTACT_FROM_EMAIL=Bowstack <support@bowstack.ca>
```

The recipient is fixed in server code as `info@bowstack.ca`; requests cannot choose or redirect it. The sending domain must be verified in Resend before production use. Extension problem reports arrive through a URL fragment containing only the displayed source marker, extension version, browser family and major version, and platform family. Never add PDF, claim, customer, credential, screenshot, URL, DOM, or console content to that bundle.

In production, the front proxy rate-limits `/api/contact` to five requests per client IP per ten minutes and answers excess requests with HTTP 429 and a `Retry-After` header. Keep that limit enabled to protect the Resend quota. As a backstop, the app itself accepts at most five messages per network (IPv4 address or IPv6 `/64`, from `CF-Connecting-IP`) and 30 in total per ten minutes. Its counters live in memory and reset when the server restarts.

## Security Headers

`next.config.ts` sets the security headers for every route. The Content Security Policy is report-only and sent by production builds only; add any new third-party origin to it before relying on that origin.

## Validation

```bash
npm test
npm run lint
npm run build
```

CI (`.github/workflows/ci.yml`) runs `bun install --frozen-lockfile`, `bun run lint` and `bun run build` for pull requests and pushes to `main`.

## Deployment

Every push to `main` is built and deployed automatically to the self-hosted server; server-only environment variables are configured there.
