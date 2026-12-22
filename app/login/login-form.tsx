"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  Fingerprint,
  GitBranch,
  HeartHandshake,
  KeyRound,
  Mail,
  TicketCheck,
  Zap,
} from "lucide-react";
import { ACCOUNT_DISABLED_CODE, ACCOUNT_DISABLED_MESSAGE } from "@/lib/account/disabled-message";
import { authClient } from "@/lib/auth-client";
import { safeNextPath } from "@/lib/safe-next-path";
import { useCodeSendCooldown } from "@/lib/use-code-send-cooldown";

function signInErrorText(code: string | null) {
  if (!code) return "";
  if (code === ACCOUNT_DISABLED_CODE) return ACCOUNT_DISABLED_MESSAGE;
  return code === "account_not_linked"
    ? "这个邮箱已有 AccessHub 账户，但还没有绑定所选的登录方式。请先用原来的方式登录，再到“账号绑定”完成绑定。"
    : "登录没有完成，请重试。";
}

function signInFailure(error: object, fallback: string) {
  return "code" in error && error.code === ACCOUNT_DISABLED_CODE ? ACCOUNT_DISABLED_MESSAGE : fallback;
}

export default function LoginForm({ profileHubEnabled, signInError, signedOut, profileHubSignOutUrl }: { profileHubEnabled: boolean; signInError: string | null; signedOut: boolean; profileHubSignOutUrl: string | null }) {
  const [pending, setPending] = useState<
    | "profilehub"
    | "github"
    | "afdian"
    | "email"
    | "otp-send"
    | "otp-verify"
    | "passkey"
    | "forgot"
    | null
  >(null);
  const [error, setError] = useState(signInErrorText(signInError));
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [emailMode, setEmailMode] = useState<"password" | "otp">("otp");
  const otpCooldown = useCodeSendCooldown("sign-in");

  const destination = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    return safeNextPath(next, "/dashboard");
  };

  const signIn = async (provider: "github" | "afdian" | "profilehub") => {
    setPending(provider);
    setError("");
    const next = new URLSearchParams(window.location.search).get("next");
    const callbackURL = safeNextPath(next, "/");
    const result = await authClient.signIn.social({
      provider,
      callbackURL,
      errorCallbackURL: `/login?next=${encodeURIComponent(callbackURL)}`,
    });
    if (result?.error) {
      setError(
        provider === "profilehub"
          ? "ProfileHub 登录暂时不可用，请稍后重试。"
          : provider === "afdian"
          ? "爱发电登录暂时不可用；首次使用请先通过 GitHub 登录并绑定。"
          : "GitHub 登录暂时不可用，请稍后重试。",
      );
      setPending(null);
    }
  };

  const signInWithEmail = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending("email");
    setError("");
    const callbackURL = destination();
    sessionStorage.setItem("accesshub.auth.next", callbackURL);
    const result = await authClient.signIn.email({
      email,
      password,
      callbackURL,
    });
    if (result.error) {
      setError(signInFailure(result.error, "邮箱或密码不正确，或邮箱尚未完成验证。"));
      setPending(null);
    }
  };

  const sendOtp = async () => {
    if (otpCooldown.isCoolingDown) return;
    if (!email) return setError("请先输入邮箱。");
    setPending("otp-send");
    setError("");
    const result = await authClient.emailOtp.sendVerificationOtp({
      email,
      type: "sign-in",
    });
    setPending(null);
    if (!result.error) otpCooldown.startCooldown();
    setError(
      result.error
        ? "验证码暂时无法发送，请稍后重试。"
        : "验证码已发送；新邮箱验证成功后会自动创建账户。",
    );
  };

  const signInWithOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending("otp-verify");
    setError("");
    const result = await authClient.signIn.emailOtp({
      email,
      otp,
      name: email.split("@")[0] || "新用户",
    });
    if (result.error) {
      setError(signInFailure(result.error, "验证码错误或已失效。"));
      setPending(null);
      return;
    }
    window.location.assign(destination());
  };

  const signInWithPasskey = async () => {
    setPending("passkey");
    setError("");
    const result = await authClient.signIn.passkey();
    if (result.error) {
      setError(
        signInFailure(
          result.error,
          profileHubEnabled
            ? "未能使用 Passkey 登录。在 ProfileHub 添加的 Passkey，请选择“使用 ProfileHub 登录”。"
            : "未能使用 Passkey 登录，请确认浏览器支持并重试。",
        ),
      );
      setPending(null);
      return;
    }
    window.location.assign(destination());
  };

  const forgotPassword = async () => {
    if (!email) return setError("请先输入要找回的邮箱。");
    setPending("forgot");
    setError("");
    const result = await authClient.requestPasswordReset({
      email,
      redirectTo: "/reset-password",
    });
    setPending(null);
    setError(
      result.error
        ? "暂时无法发送重置邮件，请稍后重试。"
        : "如果该邮箱已注册，重置邮件已经发送。",
    );
  };

  return (
    <main className="grid grid-cols-1 min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(420px,.95fr)]">
      <Link
        href="/register"
        className="btn btn-secondary fixed! right-4 top-4 z-10 sm:right-6 sm:top-6"
      >
        邮箱注册
      </Link>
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
          AccessHub 支持 ProfileHub、第三方账户与邮箱登录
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
            欢迎回来
          </p>
          <h2 className="mt-2 text-3xl font-semibold tracking-[-.035em]">
            登录访问控制台
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            使用{profileHubEnabled ? " ProfileHub、" : ""}邮箱验证码或已绑定的第三方账户登录。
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
          <div className="mt-9 space-y-3">
            {profileHubEnabled && (
              <button
                onClick={() => void signIn("profilehub")}
                disabled={pending !== null}
                className="btn btn-primary min-h-12 w-full"
              >
                <KeyRound size={18} />
                {pending === "profilehub" ? "正在跳转…" : "使用 ProfileHub 登录"}
              </button>
            )}
            <button
              onClick={() => void signInWithPasskey()}
              disabled={pending !== null}
              className={`btn ${profileHubEnabled ? "btn-secondary" : "btn-primary"} min-h-12 w-full`}
            >
              <Fingerprint size={18} />
              {pending === "passkey"
                ? "正在验证 Passkey…"
                : "使用已绑定的 Passkey 登录"}
              <ArrowRight size={15} />
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => void signIn("github")}
                disabled={pending !== null}
                className="btn btn-secondary min-h-12"
              >
                <GitBranch size={17} />
                GitHub
              </button>
              <button
                onClick={() => void signIn("afdian")}
                disabled={pending !== null}
                className="btn btn-secondary min-h-12"
              >
                <HeartHandshake size={17} />
                爱发电
              </button>
            </div>
          </div>
          <div className="my-6 flex items-center gap-3 text-2xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            或使用邮箱
            <span className="h-px flex-1 bg-border" />
          </div>
          <div className="mb-3 grid grid-cols-2 rounded-xl bg-muted p-1 text-xs font-medium">
            <button
              type="button"
              aria-pressed={emailMode === "otp"}
              onClick={() => {
                setEmailMode("otp");
                setError("");
              }}
              className={`min-h-10 rounded-lg px-3 transition-colors ${emailMode === "otp" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
            >
              验证码登录
            </button>
            <button
              type="button"
              aria-pressed={emailMode === "password"}
              onClick={() => {
                setEmailMode("password");
                setError("");
              }}
              className={`min-h-10 rounded-lg px-3 transition-colors ${emailMode === "password" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
            >
              密码登录
            </button>
          </div>
          {emailMode === "otp" ? (
            <form
              onSubmit={(event) => void signInWithOtp(event)}
              className="space-y-3"
            >
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-label="邮箱"
                placeholder="邮箱"
                className="access-input h-12 w-full"
              />
              <div className="flex gap-2">
                <input
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(event) =>
                    setOtp(event.target.value.replace(/\D/g, ""))
                  }
                  aria-label="6 位验证码"
                  placeholder="6 位验证码"
                  className="access-input h-12 min-w-0 flex-1"
                />
                <button
                  type="button"
                  disabled={pending !== null || otpCooldown.isCoolingDown}
                  onClick={() => void sendOtp()}
                  className="btn btn-secondary min-h-12 shrink-0"
                >
                  {pending === "otp-send"
                    ? "发送中…"
                    : otpCooldown.isCoolingDown
                      ? `${otpCooldown.remainingSeconds} 秒后重发`
                      : "发送验证码"}
                </button>
              </div>
              <button
                disabled={pending !== null || otp.length !== 6}
                className="btn btn-secondary min-h-12 w-full"
              >
                <Mail size={17} />
                {pending === "otp-verify" ? "正在验证…" : "使用验证码登录"}
              </button>
            </form>
          ) : (
            <form
              onSubmit={(event) => void signInWithEmail(event)}
              className="space-y-3"
            >
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-label="邮箱"
                placeholder="邮箱"
                className="access-input h-12 w-full"
              />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-label="密码"
                placeholder="密码"
                className="access-input h-12 w-full"
              />
              <button
                disabled={pending !== null}
                className="btn btn-secondary min-h-12 w-full"
              >
                <KeyRound size={17} />
                {pending === "email" ? "正在登录…" : "使用邮箱密码登录"}
              </button>
              <button
                type="button"
                disabled={pending !== null}
                onClick={() => void forgotPassword()}
                className="btn btn-ghost w-full"
              >
                {pending === "forgot" ? "正在发送重置邮件…" : "忘记密码？"}
              </button>
            </form>
          )}
          {error && (
            <p
              role="status"
              className={`mt-4 rounded-xl px-4 py-3 text-xs ${/已经?发送/.test(error) ? "bg-aqua-soft text-aqua" : "bg-danger-soft text-danger"}`}
            >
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
              。AccessHub 不会读取你的仓库内容。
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
