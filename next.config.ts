import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

// Every asset is same-origin: next/font self-hosts the fonts, and Cloudflare's
// email-decode script is served from /cdn-cgi. 'unsafe-inline' is required
// because the pages are prerendered, so Next's inline scripts cannot carry a
// per-request nonce, and the hero sets inline animation delays.
const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// Development needs eval and a websocket for hot reloading.
if (process.env.NODE_ENV === "production") {
  securityHeaders.push({
    key: "Content-Security-Policy-Report-Only",
    value: contentSecurityPolicy,
  });
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    return [
      // Routes from the earlier on-prem-consulting positioning. Kept as
      // permanent redirects so any link already in the wild still lands
      // somewhere sensible rather than 404ing.
      { source: "/hardware", destination: "/", permanent: true },
      { source: "/confidentiality", destination: "/security", permanent: true },
    ];
  },
};

export default nextConfig;
