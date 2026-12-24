import { isIP } from "node:net";

/**
 * The address of the client, taken from X-Forwarded-For only as far as the
 * trusted proxies wrote it: each one appends the address it saw, so the entry
 * `hops` from the end is the client. Anything further left can be made up.
 */
export function clientIp(
  forwardedFor: string | null,
  hops: number,
): string | undefined {
  if (hops < 1) return undefined;

  const address = withoutPort(forwardedFor?.split(",").at(-hops)?.trim() ?? "");
  if (isIP(address) === 4) return address;
  if (isIP(address) === 6) return ipv6Network(address);
  console.warn(
    "No client address in X-Forwarded-For, so the per-address limit is off. Check TRUSTED_PROXY_HOPS.",
  );
  return undefined;
}

// Some proxies write "a.b.c.d:port", "[v6]:port" or "[v6]".
function withoutPort(entry: string): string {
  const bracketed = /^\[(.*)\](?::\d+)?$/.exec(entry);
  if (bracketed) return isIP(bracketed[1]) === 6 ? bracketed[1] : "";
  // Only a single colon: a bare IPv6 address has more.
  return entry.replace(/^([^:]+):\d+$/, "$1");
}

// One customer usually has a whole /64, so limit that rather than one address.
function ipv6Network(address: string): string {
  // The URL parser writes IPv6 in one standard form (and drops any zone).
  const normal = new URL(`http://[${address.split("%")[0]}]`).hostname.slice(1, -1);
  const [head, tail] = normal.split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? start
      : [...start, ...Array(8 - start.length - end.length).fill("0"), ...end];

  // ::ffff:a.b.c.d is an IPv4 client.
  if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
    const [high, low] = [parseInt(groups[6], 16), parseInt(groups[7], 16)];
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }

  return `${groups.slice(0, 4).join(":")}::/64`;
}
