import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import worker from "./worker.js";

test("only a valid Access assertion reaches the fixed MCP origin", async (t) => {
  const env = {
    ACCESS_ISSUER: "https://team.cloudflareaccess.com",
    ACCESS_AUD: "uth",
    UTH_ORIGIN: "https://origin.example.org",
    UTH_API_TOKEN: "origin-only",
  };
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const sign = (aud) => new SignJWT({ sub: "test" })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(env.ACCESS_ISSUER).setAudience(aud).setExpirationTime("1m").sign(privateKey);
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === env.ACCESS_ISSUER + "/cdn-cgi/access/certs") {
      return Response.json({ keys: [await exportJWK(publicKey)] });
    }
    calls++;
    assert.equal(String(url), env.UTH_ORIGIN + "/mcp");
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.get("authorization"), "Bearer origin-only");
    assert.equal(init.headers.get("user-agent"), "uth-gateway");
    assert.equal(init.headers.has("cookie"), false);
    assert.equal(init.headers.has("cf-access-jwt-assertion"), false);
    assert.equal(init.headers.get("mcp-protocol-version"), "2025-11-25");
    assert.equal(await new Response(init.body).text(), "{}");
    if (calls === 2) return Response.redirect("https://other.example.org");
    return Response.json({ ok: true });
  });
  const send = (token, route = "/mcp") => worker.fetch(new Request("https://hub.example.org" + route, {
    method: "POST", body: "{}", headers: {
      "cf-access-jwt-assertion": token, cookie: "private", authorization: "Bearer client",
      "mcp-protocol-version": "2025-11-25",
    },
  }), env);
  const valid = await sign("uth");
  assert.equal((await send(valid, "/v1/capabilities")).status, 404);
  assert.equal((await send("")).status, 403);
  assert.equal((await send(await sign("other"))).status, 403);
  assert.equal(calls, 0);
  assert.equal((await send(valid, "/mcp?ignored")).status, 200);
  assert.equal(calls, 1);
  assert.equal((await send(valid)).status, 502);
  assert.equal(calls, 2);
});
