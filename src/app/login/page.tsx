import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AuthForm } from "@/components/auth/auth-form";
import { TablesideLogo } from "@/components/brand/tableside-logo";
import { isInviteToken } from "@/lib/staff/invitations-core";
import { signIn } from "@/lib/auth/actions";
import { PRIVACY_POLICY_PATH } from "@/lib/legal/privacy";
import { SUPPORT_PATH } from "@/lib/legal/support";
import { publicPageMetadata } from "@/lib/seo/metadata";

export const metadata = publicPageMetadata({
  title: "Sign in — Tableside",
  description:
    "Sign in to Tableside to manage your restaurant's menu, orders and kitchen board.",
  path: "/login",
});

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ invite?: string; deleted?: string }>;
}) {
  // Arrived from a staff invitation link, so sign-in should return them to
  // it rather than dropping them on the dashboard.
  const { invite, deleted } = await searchParams;
  const inviteToken = isInviteToken(invite) ? invite : undefined;
  // Where deleting an account lands (src/lib/account/actions.ts).
  const accountDeleted = deleted === "1";

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 px-6 py-16">
      <TablesideLogo variant="stacked-light" className="h-auto w-[210px]" />
      <Card className="w-full max-w-sm">
        <CardHeader>
          <h1 className="text-xl font-medium">Sign in</h1>
          <CardDescription>
            {inviteToken
              ? "Sign in to accept your invitation."
              : "Sign in to manage your restaurant."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          {accountDeleted && (
            <Alert>
              <AlertDescription>
                Your account has been deleted.
              </AlertDescription>
            </Alert>
          )}
          <AuthForm
            action={signIn}
            submitLabel="Sign in"
            pendingLabel="Signing in…"
            passwordAutoComplete="current-password"
            inviteToken={inviteToken}
            forgotPasswordHref="/forgot-password"
          />
          <p className="text-muted-foreground text-center text-sm">
            Don&apos;t have an account?{" "}
            <Link
              href={inviteToken ? `/signup?invite=${inviteToken}` : "/signup"}
              className="text-foreground font-medium underline-offset-4 hover:underline"
            >
              Sign up
            </Link>
          </p>
          <p className="text-muted-foreground text-center text-xs">
            <Link
              href={PRIVACY_POLICY_PATH}
              className="underline underline-offset-4"
            >
              Privacy policy
            </Link>
            {" · "}
            <Link href={SUPPORT_PATH} className="underline underline-offset-4">
              Support
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
