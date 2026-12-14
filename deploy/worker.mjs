import { base64url, createRemoteJWKSet, jwtVerify, SignJWT } from "jose";

const origin = "https://pp-officium.cdm-augusto.workers.dev";
const callbackPath = "/oauth2/callback";
const callbackUrl = origin + callbackPath;
const loginPath = "/auth/google";
const accessPath = "/api/reader-access";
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

function clearLibrary() {
  return "__Host-officium-library=; Path=/; Secure; SameSite=Lax; Max-Age=0";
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

async function login(env, secret, returnTo, forgetLibrary = false) {
  const state = randomToken(), nonce = randomToken(), verifier = randomToken();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
  const challenge = base64url.encode(new Uint8Array(digest));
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
  const cookies = [cookie(oauthCookie, transaction, flowLifetime)];
  if (forgetLibrary) cookies.push(clearLibrary());
  return redirect(google.href, cookies);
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
    const email = typeof identity.email === "string" ? identity.email.toLowerCase() : "";
    if (!email || typeof identity.sub !== "string") return fail(400, "O Google não confirmou a identidade.");
    let role;
    try {
      role = await readerRole(env, allowedEmail, email, identity.sub, true);
    } catch {
      return fail(503, "O controle de acesso está temporariamente indisponível.");
    }
    if (!role) {
      return fail(403, "Esta conta Google não tem acesso.");
    }

    const session = await sign(secret, { sub: identity.sub, email }, "session", sessionLifetime);
    return redirect(flow.returnTo, [clearFlow, clearLibrary(), cookie(sessionCookie, session, sessionLifetime)]);
  } catch {
    return fail(400, "Não foi possível concluir o login.");
  }
}

async function identityFromSession(request, secret) {
  const token = readCookie(request, sessionCookie);
  if (!token) return null;
  try {
    const { payload } = await verify(secret, token, "session");
    return typeof payload.sub === "string" && typeof payload.email === "string" ? payload : null;
  } catch {
    return null;
  }
}

function readerAccess(env) {
  return env.READER_ACCESS?.getByName("readers");
}

async function readerRole(env, owner, email, subject, signingIn = false) {
  if (email === owner) return "owner";
  if (await readerAccess(env)?.permits(email, subject, signingIn)) return "reader";
  return null;
}

function accessResult(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status, headers: {"Cache-Control":"private, no-store", "Referrer-Policy":"same-origin", ...extraHeaders},
  });
}

async function manageReaders(request, env, owner) {
  const access = readerAccess(env);
  if (!access) return accessResult({error:"O controle de acesso está indisponível."}, 503);
  if (request.method === "GET") return accessResult({readers:await access.list()});
  if (request.method !== "POST" && request.method !== "DELETE") {
    return accessResult({error:"Método inválido."}, 405, {Allow:"GET, POST, DELETE"});
  }
  const form = await request.formData().catch(() => null);
  const value = form?.get("email");
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    return accessResult({error:"Informe um e-mail válido."}, 400);
  }
  if (email === owner) return accessResult({error:"O acesso do proprietário é fixo."}, 409);
  if (request.method === "POST") await access.grant(email);
  else await access.revoke(email);
  return accessResult({readers:await access.list()});
}

export function withLiturgicalContent(serve) {
  return {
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
      if (request.method === "GET" && url.pathname === loginPath) return login(env, key, "/", true);

      if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.get("Origin") !== origin) {
        return new Response("Origem inválida.", { status: 403 });
      }
      const isAccess = url.pathname === accessPath;
      const identity = await identityFromSession(request, key);
      if (isAccess) {
        if (!identity) return accessResult({error:"Entre novamente com Google."}, 401);
        if (identity.email !== allowedEmail) return accessResult({error:"Somente o proprietário pode gerenciar acessos."}, 403);
        try {
          return await manageReaders(request, env, allowedEmail);
        } catch {
          return accessResult({error:"O controle de acesso está temporariamente indisponível."}, 503);
        }
      }

      let role;
      try {
        role = identity && await readerRole(env, allowedEmail, identity.email, identity.sub);
      } catch {
        return new Response("O controle de acesso está temporariamente indisponível.", {
          status:503, headers:{"Cache-Control":"private, no-store"},
        });
      }
      if (!role) return login(env, key, url.href, Boolean(identity));
      const result = await serve(request, env, role, async () => {
        const signingKey = await crypto.subtle.importKey("raw", key, {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
        const account = encoder.encode(JSON.stringify(["reading-cache", identity.sub, identity.email]));
        return base64url.encode(new Uint8Array(await crypto.subtle.sign("HMAC", signingKey, account)));
      });
      const headers = new Headers(result.headers);
      if (headers.get("Cache-Control") !== "private, no-cache") headers.set("Cache-Control", "private, no-store");
      headers.set("Referrer-Policy", "same-origin");
      return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers });
    },
  };
}

export default withLiturgicalContent(() => new Response("O motor litúrgico está em adaptação.", { status: 503 }));
