import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/supabase/database.types";
import {
  AUTH_PAGES,
  decideRouteAccess,
  PROTECTED_PREFIXES,
} from "@/lib/auth/route-access";
import { PATHNAME_HEADER } from "@/lib/dashboard/access-core";
import {
  hasVerifiedTwoFactor,
  isTwoFactorPending,
  TWO_FACTOR_PATH,
} from "@/lib/auth/two-factor-core";
import {
  APP_SHELL_COOKIE,
  APP_SHELL_QUERY,
  appShellFrom,
  appShellRedirect,
  parseAppShell,
} from "@/lib/app-shell/core";
import { oldHostRedirect } from "@/lib/domains/core";

/**
 * Refreshes the Supabase auth session on every request (required for SSR —
 * without this, tokens read in Server Components can silently go stale
 * since Server Components can't write cookies themselves) and enforces
 * route protection at the edge, before any page renders.
 *
 * This is the server-side enforcement the dashboard layout also re-checks
 * (defense in depth, same reasoning as RLS being the final authority on
 * data access — this is the final authority on route access).
 *
 * Reads only NEXT_PUBLIC_* vars directly (not src/lib/env.ts), so this
 * never needs SUPABASE_SECRET_KEY to run.
 */
export async function proxy(request: NextRequest) {
  // The old app address: its pages live on tableside.menu now
  // (src/lib/domains/core.ts). Permanent, path and query intact.
  const moved = oldHostRedirect(
    request.headers.get("host"),
    request.nextUrl.pathname,
    request.nextUrl.search,
  );
  if (moved) return NextResponse.redirect(moved, 308);

  // App mode (src/lib/app-shell/core.ts): the store apps open their start
  // URL with ?app=android|ios. Remembered in a cookie on every response
  // from that request, so the pages after it know they're in an app too.
  const announcedShell = parseAppShell(
    request.nextUrl.searchParams.get(APP_SHELL_QUERY),
  );
  const shell = appShellFrom({
    query: announcedShell,
    cookie: request.cookies.get(APP_SHELL_COOKIE)?.value,
    userAgent: request.headers.get("user-agent"),
  });
  const remember = (response: NextResponse) => {
    if (announcedShell) {
      response.cookies.set(APP_SHELL_COOKIE, announcedShell, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
        httpOnly: true,
        secure: request.nextUrl.protocol === "https:",
      });
    }
    return response;
  };

  const appRedirect = appShellRedirect(request.nextUrl.pathname, shell);
  if (appRedirect) {
    return remember(NextResponse.redirect(new URL(appRedirect, request.url)));
  }

  // The path being rendered, for the dashboard's per-role page rule
  // (src/lib/dashboard/access-core.ts): a page can't otherwise know its
  // own URL on the server. Always overwritten, so a client can't send it.
  // Rebuilt on every call so cookies refreshed below are carried along.
  const forward = () => {
    const headers = new Headers(request.headers);
    headers.set(PATHNAME_HEADER, request.nextUrl.pathname);
    return NextResponse.next({ request: { headers } });
  };

  let supabaseResponse = forward();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabasePublishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabasePublishableKey) {
    // Misconfigured environment. Fail closed on protected routes rather
    // than letting them through because auth couldn't even be checked.
    if (
      PROTECTED_PREFIXES.some((prefix) =>
        request.nextUrl.pathname.startsWith(prefix),
      )
    ) {
      return remember(NextResponse.redirect(new URL("/login", request.url)));
    }
    return remember(supabaseResponse);
  }

  const supabase = createServerClient<Database>(
    supabaseUrl,
    supabasePublishableKey,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          supabaseResponse = forward();
          for (const { name, value, options } of cookiesToSet) {
            supabaseResponse.cookies.set(name, value, options);
          }
        },
      },
    },
  );

  // Who is asking, from the token itself: getClaims() verifies the JWT
  // locally against the project's published signing keys (this project
  // signs with ES256, so no Auth-server call is needed) instead of
  // revalidating with getUser() on every request — that round trip cost
  // ~300ms of middleware time on every page load and server action
  // (Vercel logs, Dec 16, 2026). The trade, taken knowingly: a revoked
  // session or a changed account state is seen when the token refreshes
  // (about hourly) rather than instantly; getClaims() still refreshes an
  // expiring token first, so sessions roll over as before. Page-level
  // code keeps its own getUser() checks (src/lib/auth/session.ts) — this
  // change is only about the proxy's routing decision.
  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims ?? null;

  // Two-step verification is the one decision the claims cannot make:
  // they carry the session's own level (aal) but not whether the account
  // has a verified factor at all. So the network check stays — but only
  // at the gate: a signed-in, non-anonymous session that has not reached
  // aal2, headed somewhere the pending state could change the outcome
  // (a protected page, the code step itself, or a sign-in page it would
  // be bounced from). There, the factors come from the user getUser()
  // fetches, not the cookie's copy, so a setup finished on another
  // device counts at once — exactly as before. Everywhere else (an aal2
  // session, a diner, a signed-out visitor, a public page) the pending
  // state cannot change the routing, so no call is made. A session whose
  // level can't be read from its claims takes the gate too: when in
  // doubt, check.
  const pathname = request.nextUrl.pathname;
  const gateInPlay =
    claims !== null &&
    claims.is_anonymous !== true &&
    claims.aal !== "aal2" &&
    (PROTECTED_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
      pathname === TWO_FACTOR_PATH ||
      AUTH_PAGES.includes(pathname));
  let twoFactorPending = false;
  if (gateInPlay) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (
      user &&
      user.is_anonymous !== true &&
      hasVerifiedTwoFactor(user.factors)
    ) {
      const { data: aal } =
        await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      twoFactorPending = isTwoFactorPending(user.factors, aal?.currentLevel);
    }
  }

  const decision = decideRouteAccess(pathname, {
    signedIn: Boolean(claims),
    // `is_anonymous` is optional in the SDK's type, so anything not
    // explicitly anonymous counts as a real account — the same
    // conservative reading the QR route handler uses.
    isAnonymous: claims?.is_anonymous === true,
    twoFactorPending,
  });

  if (decision.type === "redirect") {
    const redirectUrl = new URL(decision.to, request.url);
    if (decision.redirectTo) {
      redirectUrl.searchParams.set("redirectTo", decision.redirectTo);
    }
    return remember(NextResponse.redirect(redirectUrl));
  }

  return remember(supabaseResponse);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
