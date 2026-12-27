// Stands in, in the browser, for reCAPTCHA, the Google window and Firebase's
// hosts, and refuses every other address that is not this computer. No request
// reaches Google.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test as base, expect, type BrowserContext, type Route } from "@playwright/test";
import { importJWK, SignJWT } from "jose";

import { kid, projectId } from "./settings";

export type Captcha = "solve" | "hang" | "error";

export type Stub = {
  /** How reCAPTCHA behaves in pages that load it from now on. */
  captcha: Captcha;
  /** Errors of Firebase, such as "QUOTA_EXCEEDED". */
  fail: { send?: string; code?: string };
  /** The one right SMS code. */
  code: string;
  /** Changes to the claims of the ID token that is handed out. */
  claims: Record<string, unknown>;
  offline: boolean;
  /** How long an answer takes, in milliseconds. */
  delay: number;
  /** Every SMS that was asked for. */
  sms: { phone: string; locale?: string; session: string }[];
  /** Every code that was checked. */
  checks: { code: string; session: string }[];
  tokens: string[];
  /** Addresses that were asked for and are not stubbed. */
  unexpected: string[];
  /** Requests to Google, all answered here. */
  google: string[];
  /**
   * What the Google window is: it signs in, is closed by the person, or stays
   * open until `finishPopup` is run in it.
   */
  popup: "ok" | "close" | "stay";
  /** Whom the Google window signs in. */
  account: { sub: string; email: string };
  /** An error of Firebase for the Google sign-in, such as "USER_DISABLED". */
  idpError?: string;
  /** The parameters of every Google window that was opened. */
  popups: Record<string, string>[];
  /** Requests for what the Google window needs, apart from those in `google`. */
  windowRequests: string[];
  /** Keeps answers of one kind back until the returned function is called. */
  hold: (kind: "send" | "code" | "script") => () => void;
};

async function idToken(phone: string, changes: Record<string, unknown>) {
  const key = await importJWK(JSON.parse(process.env.E2E_FIREBASE_PRIVATE_KEY!), "RS256");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    phone_number: phone,
    firebase: { sign_in_provider: "phone" },
    auth_time: now,
    ...changes,
  })
    .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience(projectId)
    .setSubject("e2e-uid")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
}

async function googleToken(stub: Stub) {
  const key = await importJWK(JSON.parse(process.env.E2E_FIREBASE_PRIVATE_KEY!), "RS256");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    email: stub.account.email,
    email_verified: true,
    firebase: { sign_in_provider: "google.com" },
    auth_time: now,
    ...stub.claims,
  })
    .setProtectedHeader({ alg: "RS256", kid, typ: "JWT" })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience(projectId)
    .setSubject(stub.account.sub)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(key);
}

/**
 * Stands in for Google's iframe script: what the window reports is passed on to
 * the SDK, as the real iframe of the project's sign-in domain would.
 */
const gapiScript = `(() => {
  window.gapi = { load(name, { callback }) {
    window.gapi.iframes = {
      CROSS_ORIGIN_IFRAMES_FILTER: {},
      Iframe: function () {},
      getContext: () => ({ open: (options, ready) => {
        const handlers = {};
        addEventListener("message", (e) => {
          if (!e.data || !e.data.eventId) return;
          handlers.authEvent({ authEvent: {
            type: "signInViaPopup", eventId: e.data.eventId,
            urlResponse: "http://localhost/__/auth/handler", sessionId: "s",
            tenantId: null, postBody: null, error: null,
          } });
        });
        return ready({
          restyle: async () => {},
          ping: (done) => { done(); return Promise.resolve(); },
          register: (name, handler) => (handlers[name] = handler),
          // The SDK's callback throws once it has its answer; the real iframe
          // does not let that out.
          send: (type, message, done) => { try { done([{ webStorageSupport: true }]); } catch {} },
        });
      } }),
    };
    callback();
  } };
  window[new URL(document.currentScript.src).searchParams.get("onload")]();
})();`;

const popupPage = (mode: Stub["popup"], eventId: string | null) => `<p>stub</p><script>
  window.finishPopup = () => {
    opener.postMessage({ eventId: ${JSON.stringify(eventId)} }, "*");
    setTimeout(() => close(), 300);
  };
  ${mode === "ok" ? "finishPopup();" : mode === "close" ? "close();" : ""}
</script>`;

// "solve" answers at once, "hang" is a puzzle that stays open. `stubCaptcha`
// can be changed in the page.
const recaptchaScript = (mode: Captcha) => `(() => {
  const widgets = [];
  window.stubCaptcha = ${JSON.stringify(mode)};
  // "solve" passes the last check by hand, however late.
  window.stubRecaptcha = {
    renders: 0,
    resets: 0,
    solve: () => widgets.at(-1).callback("stub-captcha"),
  };
  window.grecaptcha = {
    render(box, params) {
      const badge = document.createElement("div");
      badge.className = "grecaptcha-badge";
      badge.style.cssText = "position:fixed;bottom:14px;right:0;width:256px;height:60px";
      box.appendChild(badge);
      window.stubRecaptcha.renders++;
      return widgets.push(params) - 1;
    },
    execute(id) {
      const params = widgets[id];
      if (window.stubCaptcha === "solve") setTimeout(() => params.callback("stub-captcha"), 50);
      if (window.stubCaptcha === "error") setTimeout(() => params["error-callback"](), 50);
    },
    reset() { window.stubRecaptcha.resets++; },
    getResponse() { return ""; },
  };
  window[new URL(document.currentScript.src).searchParams.get("onload")]();
})();`;

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  });
const refuse = (route: Route, message: string) =>
  json(route, { error: { code: 400, message } }, 400);

export async function stubFirebase(context: BrowserContext): Promise<Stub> {
  const held: Partial<Record<string, Promise<void>>> = {};
  const stub: Stub = {
    captcha: "solve",
    fail: {},
    code: "739154",
    claims: {},
    offline: false,
    delay: 0,
    sms: [],
    checks: [],
    tokens: [],
    unexpected: [],
    google: [],
    popup: "ok",
    account: { sub: `google-${randomUUID()}`, email: `e2e.${randomUUID()}@example.com` },
    popups: [],
    windowRequests: [],
    hold(kind) {
      let release = () => {};
      held[kind] = new Promise<void>((done) => (release = done));
      return () => {
        delete held[kind];
        release();
      };
    },
  };
  const wait = async (kind: string) => {
    if (stub.delay) await new Promise((done) => setTimeout(done, stub.delay));
    await held[kind];
  };

  // Routes added later come first: this one takes what no other one does.
  await context.route(/.*/, (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost") return route.continue();
    stub.unexpected.push(url.href);
    return route.abort();
  });
  // The terms that the page links to.
  await context.route("https://policies.google.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>stub</h1>" }),
  );
  await context.route("https://apis.google.com/**", (route) => {
    stub.windowRequests.push(route.request().url());
    if (stub.offline) return route.abort("internetdisconnected");
    return route.fulfill({ contentType: "text/javascript", body: gapiScript });
  });
  // The Google window, on the project's sign-in domain.
  await context.route(`https://${projectId}.firebaseapp.com/**`, (route) => {
    const url = new URL(route.request().url());
    stub.windowRequests.push(url.href);
    stub.popups.push(Object.fromEntries(url.searchParams));
    return route.fulfill({
      contentType: "text/html",
      body: popupPage(stub.popup, url.searchParams.get("eventId")),
    });
  });
  await context.route("https://www.google.com/recaptcha/**", async (route) => {
    if (stub.offline) return route.abort("internetdisconnected");
    stub.google.push(route.request().url());
    await held.script;
    return route.fulfill({ contentType: "text/javascript", body: recaptchaScript(stub.captcha) });
  });
  await context.route(
    /^https:\/\/(identitytoolkit|securetoken)\.googleapis\.com\//,
    async (route) => {
      if (stub.offline) return route.abort("internetdisconnected");
      const request = route.request();
      stub.google.push(request.url());
      if (request.method() === "OPTIONS") {
        return route.fulfill({
          status: 204,
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
        });
      }
      const path = new URL(request.url()).pathname;
      if (path.endsWith("/projects")) return json(route, { authorizedDomains: ["localhost"] });
      if (path.endsWith(":signInWithIdp")) {
        if (stub.idpError) return refuse(route, stub.idpError);
        const token = await googleToken(stub);
        await wait("code");
        stub.tokens.push(token);
        return json(route, {
          idToken: token,
          refreshToken: "stub-refresh",
          expiresIn: "3600",
          localId: stub.account.sub,
          email: stub.account.email,
          emailVerified: true,
          providerId: "google.com",
        });
      }
      if (path.endsWith("/recaptchaParams")) return json(route, { recaptchaSiteKey: "stub-key" });
      if (path.endsWith("/recaptchaConfig")) return json(route, {});
      if (path.endsWith(":sendVerificationCode")) {
        const session = `session-${stub.sms.length + 1}`;
        stub.sms.push({
          phone: request.postDataJSON().phoneNumber,
          locale: request.headers()["x-firebase-locale"],
          session,
        });
        const error = stub.fail.send;
        await wait("send");
        return error ? refuse(route, error) : json(route, { sessionInfo: session });
      }
      if (path.endsWith(":signInWithPhoneNumber")) {
        const { code, sessionInfo } = request.postDataJSON();
        stub.checks.push({ code, session: sessionInfo });
        const error = stub.fail.code ?? (code === stub.code ? undefined : "INVALID_CODE");
        await wait("code");
        if (error) return refuse(route, error);
        const { phone } = stub.sms.find(({ session }) => session === sessionInfo)!;
        const token = await idToken(phone, stub.claims);
        stub.tokens.push(token);
        return json(route, {
          idToken: token,
          refreshToken: "stub-refresh",
          expiresIn: "3600",
          localId: "e2e-uid",
          phoneNumber: phone,
          isNewUser: false,
        });
      }
      if (path.endsWith(":lookup")) {
        const [, payload] = String(request.postDataJSON().idToken).split(".");
        const { firebase } = JSON.parse(Buffer.from(payload, "base64url").toString());
        if (firebase?.sign_in_provider === "google.com") {
          const { sub, email } = stub.account;
          return json(route, {
            users: [{
              localId: sub,
              email,
              emailVerified: true,
              providerUserInfo: [{ providerId: "google.com", rawId: "1", email }],
            }],
          });
        }
        const phone = stub.sms.at(-1)!.phone;
        return json(route, {
          users: [{
            localId: "e2e-uid",
            phoneNumber: phone,
            providerUserInfo: [{ providerId: "phone", rawId: phone, phoneNumber: phone }],
          }],
        });
      }
      stub.unexpected.push(request.url());
      return refuse(route, "STUB_UNKNOWN");
    },
  );
  return stub;
}

export const serverLog = () => readFileSync(process.env.E2E_FIREBASE_LOG!, "utf8");

/** Every test gets the stubs, and fails if anything else was asked for. */
export const test = base.extend<{ stub: Stub }>({
  stub: [
    async ({ context }, use) => {
      const stub = await stubFirebase(context);
      // Uncaught errors and unhandled rejections of every page.
      const errors: string[] = [];
      context.on("weberror", (e) => errors.push(e.error().message));
      await use(stub);
      expect(errors, "errors in the browser").toEqual([]);
      expect(stub.unexpected, "addresses asked for by the browser").toEqual([]);
      expect(serverLog(), "outbound connections of the server").not.toContain(
        "E2E_UNEXPECTED_OUTBOUND",
      );
    },
    { auto: true },
  ],
});
