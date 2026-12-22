"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, KeyRound, TicketCheck, Zap } from "lucide-react";
import { signInErrorText } from "@/lib/account/sign-in-error";
import { authClient } from "@/lib/auth-client";
import { keepRedeemCode } from "@/lib/pending-redeem-code";
import { codeFromFragment } from "@/lib/redeem-code";
import { safeNextPath } from "@/lib/safe-next-path";

function errorText(code: string | null) {
  if (code === "account_not_linked") return "这个邮箱已有 AccessHub 账户，但无法自动确认是你的。请先在 ProfileHub 验证邮箱再登录；仍然不行时，请联系管理员关联。";
  if (code === "profilehub_account_mismatch") return "这个 AccessHub 账户已经关联了另一个 ProfileHub 账号，请换用原来的账号登录。";
  return signInErrorText(code, "登录");
}

export default function LoginForm({ profileHubEnabled, signInError, signedOut, redeeming, profileHubSignOutUrl }: { profileHubEnabled: boolean; signInError: string | null; signedOut: boolean; redeeming: boolean; profileHubSignOutUrl: string | null }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(errorText(signInError));

  // Browsers carry the fragment of a redeem link over the redirect to this page. ProfileHub would not return it.
  useEffect(() => {
    const code = redeeming ? codeFromFragment(window.location.hash) : "";
    if (!code) return;
    keepRedeemCode(code);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, [redeeming]);

  const signIn = async () => {
    setPending(true);
    setError("");
    const callbackURL = safeNextPath(new URLSearchParams(window.location.search).get("next"), "/");
    const result = await authClient.signIn.social({
      provider: "profilehub",
      callbackURL,
      errorCallbackURL: `/login?next=${encodeURIComponent(callbackURL)}`,
    });
    if (result?.error) {
      setError("ProfileHub 登录暂时不可用，请稍后重试。");
      setPending(false);
    }
  };

  return (
    <main className="grid grid-cols-1 min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(420px,.95fr)]">
      <section className="relative m-3 hidden rounded-3xl overflow-hidden dark deep-card p-12 lg:flex lg:flex-col xl:p-16">
        <div className="absolute -left-32 top-1/4 size-96 rounded-full bg-primary/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
            <Zap size={18} fill="currentColor" />
          </span>
          <span>
            <strong className="block font-semibold">AccessHub</strong>
            <span className="text-2xs text-muted-foreground">
              API 权限控制台
            </span>
          </span>
        </div>
        <div className="relative my-auto max-w-xl">
          <h1 className="mt-5 text-5xl font-semibold leading-[1.08] tracking-[-.045em] xl:text-6xl">
            清楚地知道
            <br />
            每一次调用的边界。
          </h1>
          <p className="mt-6 max-w-md text-sm leading-7 text-muted-foreground">
            登录后查看分钟、每日、每周与每月配额，在需要时通过兑换码升级访问权益。
          </p>
          <div className="mt-12 grid grid-cols-3 gap-3">
            <Feature icon={<Activity size={17} />} label="周期用量" />
            <Feature icon={<KeyRound size={17} />} label="身份凭据" />
            <Feature icon={<TicketCheck size={17} />} label="权益兑换" />
          </div>
        </div>
        <p className="relative text-xs text-muted-foreground">
          使用 ProfileHub 统一账号登录
        </p>
      </section>

      <section className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-md">
          <div className="mb-12 flex items-center gap-3 lg:hidden">
            <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground">
              <Zap size={18} fill="currentColor" />
            </span>
            <strong>AccessHub</strong>
          </div>
          <p className="text-xs font-medium text-tone">
            {redeeming ? "兑换权益" : "欢迎回来"}
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-[-.035em]">
            {redeeming ? "登录后继续兑换" : "登录访问控制台"}
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            {redeeming
              ? "兑换的内容会加入你登录的账号。登录后会回到兑换页面，先确认内容再使用兑换码。没有账号可以在 ProfileHub 注册。"
              : "注册、登录和找回密码都在 ProfileHub 完成。"}
          </p>
          {signedOut && (
            <p role="status" className="mt-4 text-xs leading-5 text-muted-foreground">
              已退出 AccessHub。
              {profileHubSignOutUrl && (
                <>
                  如果这是公用电脑，请
                  <a href={profileHubSignOutUrl} className="mx-1 font-medium text-foreground/80 underline underline-offset-2 hover:text-primary">
                    同时退出 ProfileHub
                  </a>
                  。
                </>
              )}
            </p>
          )}
          <button
            onClick={() => void signIn()}
            disabled={pending || !profileHubEnabled}
            className="btn btn-primary mt-9 min-h-12 w-full"
          >
            <KeyRound size={18} />
            {pending ? "正在跳转…" : "使用 ProfileHub 登录"}
          </button>
          {!profileHubEnabled && (
            <p role="alert" className="mt-4 text-xs leading-5 text-danger">
              管理员尚未配置 ProfileHub，暂时不能登录。
            </p>
          )}
          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-4 py-3 text-xs leading-5 text-danger">
              {error}
            </p>
          )}
          <div className="mt-10 border-t border-border pt-6">
            <p className="text-xs leading-5 text-muted-foreground">
              继续即表示你同意完成身份验证，并同意
              <Link
                href="/terms"
                className="mx-1 font-medium text-foreground/80 underline underline-offset-2 hover:text-primary"
              >
                服务条款
              </Link>
              、已阅读
              <Link
                href="/privacy"
                className="ml-1 font-medium text-foreground/80 underline underline-offset-2 hover:text-primary"
              >
                隐私政策
              </Link>
              。
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}

function Feature({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="rounded-xl bg-foreground/10 p-4">
      <span className="text-primary">{icon}</span>
      <p className="mt-3 text-xs text-muted-foreground">{label}</p>
    </div>
  );
}
