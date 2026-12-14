// Cloudflare token check for the daily update check. It runs as the child of
// `with-key.mjs cloudflare-wrangler CLOUDFLARE_API_TOKEN`, which puts the token in
// this process's environment only. It prints "active" to stdout when Cloudflare says the
// token is active, otherwise the HTTP status or a short reason to stderr. It never
// prints the token or anything Cloudflare returns about the account.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VERIFY_URL = "https://api.cloudflare.com/client/v4/user/tokens/verify";

export async function verifyToken({ token, fetchImpl = fetch, url = VERIFY_URL, timeoutMs = 20_000 } = {}) {
  if (!token) return { ok: false, stderr: "no token in the environment" };
  try {
    const res = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    let status = "";
    try {
      status = (await res.json())?.result?.status ?? "";
    } catch (e) {
      if (e?.name === "AbortError" || e?.name === "TimeoutError") throw e;
      /* not JSON */
    }
    if (res.ok && status === "active") return { ok: true, stdout: "active" };
    return {
      ok: false,
      stderr: `HTTP ${res.status}${status ? ` ${String(status).replace(/[^a-z_]/gi, "").slice(0, 20)}` : ""}`,
    };
  } catch {
    return { ok: false, stderr: "no answer" };
  }
}

const isMain = () => {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return fileURLToPath(import.meta.url) === resolve(process.argv[1]);
  }
};

if (isMain()) {
  const out = await verifyToken({ token: process.env.CLOUDFLARE_API_TOKEN });
  if (out.ok) {
    console.log(out.stdout);
  } else {
    console.error(out.stderr);
    process.exit(1);
  }
}
