import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {exportJWK, generateKeyPair, jwtVerify, SignJWT} from "jose";
import {withLiturgicalContent} from "../worker.mjs";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const env = {GOOGLE_CLIENT_ID:"test-client", GOOGLE_CLIENT_SECRET:"test-secret", ALLOWED_EMAIL:"owner@example.test", SESSION_SECRET:randomBytes(40).toString("hex")};
const readers = new Map([["invited@example.test", null]]);
env.READER_ACCESS = {getByName: () => ({
  permits(email, subject, signingIn) {
    if (signingIn && readers.get(email) === null) readers.set(email, subject);
    return readers.get(email) === subject;
  },
})};
const worker = withLiturgicalContent(() => new Response("Conteúdo de teste"));
const {publicKey, privateKey} = await generateKeyPair("RS256");
const jwk = {...await exportJWK(publicKey), alg:"RS256", kid:"local"};
let identity, challenge;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input) === "https://www.googleapis.com/oauth2/v3/certs") return Response.json({keys:[jwk]});
  assert.equal(String(input), "https://oauth2.googleapis.com/token");
  const verifier = init.body.get("code_verifier");
  assert.equal(Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url"), challenge);
  return Response.json({id_token:identity});
};
try {
  for (const [email, subject, allowed] of [
    ["someone@example.test", "unknown", false],
    [env.ALLOWED_EMAIL, "owner", true],
    ["invited@example.test", "invited", true],
    ["invited@example.test", "other-google-account", false],
  ]) {
    const path = "/cgi-bin/horas/officium.pl?command=prayLaudes";
    const start = await worker.fetch(new Request(origin + path), env);
    const location = new URL(start.headers.get("location"));
    assert.equal(location.searchParams.get("redirect_uri"), origin + "/oauth2/callback");
    assert.equal(location.searchParams.get("code_challenge_method"), "S256");
    challenge = location.searchParams.get("code_challenge");
    identity = await new SignJWT({email,email_verified:true,nonce:location.searchParams.get("nonce")}).setSubject(subject)
      .setIssuer("https://accounts.google.com").setAudience(env.GOOGLE_CLIENT_ID).setIssuedAt().setExpirationTime("5m")
      .setProtectedHeader({alg:"RS256", kid:"local"}).sign(privateKey);
    const cookie = start.headers.getSetCookie()[0].split(";")[0];
    const callback = new Request(origin + "/oauth2/callback?code=test&state=" + location.searchParams.get("state"), {headers:{Cookie:cookie}});
    const done = await worker.fetch(callback, env);
    if (!allowed) {
      assert.equal(done.status, 403);
      assert(!done.headers.getSetCookie().some(c=>c.startsWith("__Host-officium-session=")));
    } else {
      assert.equal(done.status, 303);
      assert.equal(done.headers.get("location"), origin + path);
      const session = done.headers.getSetCookie().find(c=>c.startsWith("__Host-officium-session="));
      assert.match(session, /Secure; HttpOnly; SameSite=Lax/);
      const token = session.split(";")[0];
      const {payload} = await jwtVerify(token.split("=")[1], new TextEncoder().encode(env.SESSION_SECRET), {issuer:origin,audience:"session"});
      assert.equal(payload.email, email);
      assert.equal(await (await worker.fetch(new Request(origin + path, {headers:{Cookie:token}}), env)).text(), "Conteúdo de teste");
    }
  }
  console.log("OIDC simulado: PKCE, proprietário e convidado entram, conta sem convite e outro Google sub são recusados (403).");
} finally { globalThis.fetch = originalFetch; }
