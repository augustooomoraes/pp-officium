import { base64url, createRemoteJWKSet, jwtVerify, SignJWT } from "jose";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const callbackPath = "/oauth2/callback";
const callbackUrl = origin + callbackPath;
const loginPath = "/auth/google";
const oauthCookie = "__Host-officium-oauth";
const sessionCookie = "__Host-officium-session";
const flowLifetime = 600;
const sessionLifetime = 14 * 86400;
const encoder = new TextEncoder();
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function readCookie(request, name) {
  const prefix = name + "=";
  return request.headers.get("Cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(prefix))?.slice(prefix.length);
}

function cookie(name, value, duration) {
  return `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${duration}`;
}

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

function sign(secret, claims, audience, age) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(origin)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + age)
    .sign(secret);
}

function verify(secret, token, audience) {
  return jwtVerify(token, secret, {
    algorithms: ["HS256"], audience, issuer: origin, requiredClaims: ["iat", "exp"],
  });
}

function randomToken() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
}

async function login(env, secret, returnTo) {
  const state = randomToken(), nonce = randomToken(), verifier = randomToken();
  const challenge = base64url.encode(await crypto.subtle.digest("SHA-256", encoder.encode(verifier)));
  const transaction = await sign(secret, { state, nonce, verifier, returnTo }, "oauth", flowLifetime);
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return redirect(google.href, [cookie(oauthCookie, transaction, flowLifetime)]);
}

async function callback(request, url, env, secret, allowedEmail) {
  const clearFlow = cookie(oauthCookie, "", 0);
  const fail = (status, message) => new Response(
    `<!doctype html><meta charset="utf-8"><title>pp-officium</title><p>${message}</p><a href="${loginPath}">Entrar com Google</a>`,
    { status, headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer", "Set-Cookie": clearFlow,
    } },
  );
  const saved = readCookie(request, oauthCookie);
  const code = url.searchParams.get("code");
  if (!saved || !code) return fail(400, "O login foi cancelado ou expirou.");
  try {
    const { payload: flow } = await verify(secret, saved, "oauth");
    if (flow.state !== url.searchParams.get("state")) return fail(400, "O login expirou.");

    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        code,
        code_verifier: flow.verifier,
        grant_type: "authorization_code",
        redirect_uri: callbackUrl,
      }),
    });
    if (!response.ok) return fail(502, "O Google não concluiu o login.");

    const { id_token: idToken } = await response.json();
    const { payload: identity } = await jwtVerify(idToken, googleKeys, {
      algorithms: ["RS256"], audience: env.GOOGLE_CLIENT_ID,
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      requiredClaims: ["sub", "iat", "exp", "nonce", "email", "email_verified"],
      maxTokenAge: "10m", clockTolerance: 5,
    });
    if (identity.nonce !== flow.nonce || identity.email_verified !== true ||
        (identity.azp && identity.azp !== env.GOOGLE_CLIENT_ID)) {
      return fail(400, "O Google não confirmou a identidade.");
    }
    if (typeof identity.email !== "string" || identity.email.toLowerCase() !== allowedEmail) {
      return fail(403, "Esta conta Google não tem acesso.");
    }

    const session = await sign(secret, { sub: identity.sub, email: allowedEmail }, "session", sessionLifetime);
    return redirect(flow.returnTo, [clearFlow, cookie(sessionCookie, session, sessionLifetime)]);
  } catch {
    return fail(400, "Não foi possível concluir o login.");
  }
}

async function authorized(request, secret, allowedEmail) {
  const token = readCookie(request, sessionCookie);
  if (!token) return false;
  try {
    const { payload } = await verify(secret, token, "session");
    return typeof payload.sub === "string" && payload.email === allowedEmail;
  } catch {
    return false;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== new URL(origin).hostname) return new Response("Not found", { status: 404 });
    if (url.origin !== origin) return redirect(origin + url.pathname + url.search);

    const allowedEmail = env.ALLOWED_EMAIL?.trim().toLowerCase();
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !allowedEmail || !(env.SESSION_SECRET?.length >= 32)) {
      return new Response("Acesso em configuração.", { status: 503 });
    }

    const key = encoder.encode(env.SESSION_SECRET);
    if (request.method === "GET" && url.pathname === callbackPath) {
      return callback(request, url, env, key, allowedEmail);
    }
    if (request.method === "GET" && url.pathname === loginPath) return login(env, key, "/");

    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.get("Origin") !== origin) {
      return new Response("Origem inválida.", { status: 403 });
    }
    if (!await authorized(request, key, allowedEmail)) return login(env, key, url.href);
    if (!env.OFFICIUM) return new Response("Servidor do Ofício indisponível.", { status: 503 });

    const headers = new Headers(request.headers);
    const cookies = headers.get("Cookie")?.split(";").map(item => item.trim())
      .filter(item => !item.startsWith(oauthCookie + "=") && !item.startsWith(sessionCookie + "="));
    if (cookies?.length) headers.set("Cookie", cookies.join("; "));
    else headers.delete("Cookie");
    headers.delete("Authorization");
    headers.set("X-Forwarded-Proto", "https");

    // Only the binding can reach the origin. HTTP stays inside the private connection.
    url.protocol = "http:";
    const routed = new Request(url, request);
    const upstream = await env.OFFICIUM.fetch(new Request(routed, { headers, redirect: "manual" }));
    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.set("Cache-Control", "private, no-store");
    responseHeaders.set("Referrer-Policy", "no-referrer");
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: responseHeaders });
  },
};
