// API calls for the client portal: its own login token, never the admin one
const KEY = "nimbus_portal_token";

export const getPortalToken = () => localStorage.getItem(KEY);
export const setPortalToken = (t) => (t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY));

export async function papi(method, path, body) {
  const token = getPortalToken();
  const res = await fetch(`/api/portal${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("/auth/")) {
    setPortalToken(null);
    window.location.href = "/portal/login";
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export const usd = (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
export const gbFmt = (gb) => `${Math.round(gb).toLocaleString()} GB`;

// Graduated bandwidth cost in cents, e.g. tiers [{ upTo: 1000, centsPerGb: 4 }, { upTo: null, centsPerGb: 3 }]
export function bandwidthCents(gb, tiers) {
  let left = gb, from = 0, cents = 0;
  for (const t of tiers) {
    const size = t.upTo == null ? Infinity : t.upTo - from;
    const inTier = Math.max(0, Math.min(left, size));
    cents += inTier * t.centsPerGb;
    left -= inTier;
    from = t.upTo ?? from;
  }
  return Math.round(cents);
}
