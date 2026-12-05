/**
 * "Sign in with Google": verifies the ID token (a JWT) that Google Identity
 * Services hands the browser. No SDK: Google's public keys (JWKS) are
 * fetched and cached, and the RS256 signature is checked with node:crypto.
 *
 * Needs GOOGLE_CLIENT_ID (the OAuth Web client ID from Google Cloud).
 */
import { createPublicKey, verify } from "node:crypto";

type JsonWebKey = Record<string, unknown>;

export const googleClientId = (): string => process.env.GOOGLE_CLIENT_ID ?? "";
const CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

let keys: { at: number; byKid: Map<string, JsonWebKey> } | null = null;

async function keyFor(kid: string): Promise<JsonWebKey | undefined> {
  if (!keys || Date.now() - keys.at > 6 * 3600_000 || !keys.byKid.has(kid)) {
    const res = await fetch(CERTS_URL);
    if (!res.ok) throw new Error(`Google keys unavailable (HTTP ${res.status})`);
    const body = (await res.json()) as { keys: (JsonWebKey & { kid: string })[] };
    keys = { at: Date.now(), byKid: new Map(body.keys.map((k) => [k.kid, k])) };
  }
  return keys.byKid.get(kid);
}

export interface GoogleIdentity {
  email: string;
  name: string;
  picture: string | null;
  sub: string;
}

/** Throws with a readable message when the token isn't a valid, fresh Google ID token for our client. */
export async function verifyGoogleIdToken(token: string, clientId = googleClientId()): Promise<GoogleIdentity> {
  if (!clientId) throw new Error("Google sign-in isn't configured on this server (GOOGLE_CLIENT_ID)");
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new Error("Malformed Google credential");
  const header = JSON.parse(Buffer.from(h, "base64url").toString()) as { alg: string; kid: string };
  if (header.alg !== "RS256") throw new Error("Unexpected Google token algorithm");
  const jwk = await keyFor(header.kid);
  if (!jwk) throw new Error("Unknown Google signing key");
  const ok = verify("RSA-SHA256", Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk as never, format: "jwk" }), Buffer.from(s, "base64url"));
  if (!ok) throw new Error("Google credential signature is invalid");
  const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as {
    iss: string;
    aud: string;
    exp: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
    sub: string;
  };
  if (!ISSUERS.has(claims.iss)) throw new Error("Google credential has the wrong issuer");
  if (claims.aud !== clientId) throw new Error("Google credential is for a different app");
  if (claims.exp * 1000 < Date.now() - 60_000) throw new Error("Google credential expired; try again");
  if (!claims.email || !claims.email_verified) throw new Error("Your Google account's email isn't verified");
  return { email: claims.email.toLowerCase(), name: claims.name ?? claims.email, picture: claims.picture ?? null, sub: claims.sub };
}

/** Emails that may sign in as the admin account even before anyone links them (comma-separated env). */
export function bootstrapAdminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}
