import { createRemoteJWKSet, jwtVerify } from "jose";

let keys;
let issuer;

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/mcp") return new Response(null, { status: 404 });
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    if (!token || request.headers.has("Origin")) return new Response(null, { status: 403 });
    if (!env.ACCESS_AUD || !env.ACCESS_ISSUER || !env.UTH_ORIGIN || !env.UTH_API_TOKEN) {
      return new Response(null, { status: 503 });
    }
    const origin = new URL(env.UTH_ORIGIN);
    if (origin.protocol !== "https:" || origin.origin !== env.UTH_ORIGIN) {
      return new Response(null, { status: 503 });
    }
    if (issuer !== env.ACCESS_ISSUER) {
      keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", env.ACCESS_ISSUER));
      issuer = env.ACCESS_ISSUER;
    }
    try {
      await jwtVerify(token, keys, {
        issuer, audience: env.ACCESS_AUD, algorithms: ["RS256"], requiredClaims: ["exp", "sub"],
      });
    } catch {
      return new Response(null, { status: 403 });
    }

    // Keep the client's cookies, Access assertion and OAuth token out of the origin.
    const headers = new Headers({ Authorization: `Bearer ${env.UTH_API_TOKEN}`, "User-Agent": "uth-gateway" });
    for (const [key, value] of request.headers) {
      if (key === "accept" || key === "content-type" || key.startsWith("mcp-")) headers.set(key, value);
    }
    const response = await fetch(new URL("/mcp", origin), {
      method: "POST", headers, body: request.body, redirect: "manual",
    });
    if (response.status >= 300 && response.status < 400) return new Response(null, { status: 502 });
    const result = new Response(response.body, response);
    result.headers.set("Cache-Control", "no-store");
    return result;
  },
};
