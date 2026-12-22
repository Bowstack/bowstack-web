import { isIP } from "node:net";

// Backstop behind the front proxy's own limit, in case that limit is missing or
// bypassed. State is per process, which matches the single `next start` server.
const WINDOW_MS = 10 * 60 * 1_000;
const MAX_PER_NETWORK = 5;
const MAX_GLOBAL = 30;

// Only accepted submissions are recorded, so this never exceeds MAX_GLOBAL.
let accepted: { network: string; at: number }[] = [];

// One IPv6 subscriber usually controls a whole /64, so addresses are grouped by it.
function ipv6Network(address: string): string | null {
  let canonical: string;
  try {
    canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return null; // Zone identifiers such as fe80::1%eth0.
  }

  const [head, tail] = canonical.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const tailGroups = tail ? tail.split(":") : [];
    while (groups.length + tailGroups.length < 8) groups.push("0");
    groups.push(...tailGroups);
  }

  // IPv4-mapped addresses (::ffff:a.b.c.d) belong with the plain IPv4 client.
  if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
    const high = parseInt(groups[6], 16);
    const low = parseInt(groups[7], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }

  return `${groups.slice(0, 4).join(":")}::/64`;
}

// Cloudflare overwrites CF-Connecting-IP at its edge. Requests without one valid
// address share a bucket, so omitting or mangling the header gains nothing.
function clientNetwork(request: Request): string {
  const address = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  const version = isIP(address);
  if (version === 4) return address;
  return (version === 6 && ipv6Network(address)) || "unknown";
}

/** Records the submission and returns null, or returns the seconds to wait. */
export function takeContactSlot(request: Request): number | null {
  const now = Date.now();
  const network = clientNetwork(request);
  accepted = accepted.filter((entry) => now - entry.at < WINDOW_MS);

  const sameNetwork = accepted.filter((entry) => entry.network === network);
  const full =
    sameNetwork.length >= MAX_PER_NETWORK
      ? sameNetwork
      : accepted.length >= MAX_GLOBAL
        ? accepted
        : null;
  if (full) return Math.max(1, Math.ceil((full[0].at + WINDOW_MS - now) / 1_000));

  accepted.push({ network, at: now });
  return null;
}
