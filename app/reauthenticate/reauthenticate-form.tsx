"use client";

import { useState } from "react";
import { Fingerprint, Mail, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { safeNextPath } from "@/lib/safe-next-path";
import { useCodeSendCooldown } from "@/lib/use-code-send-cooldown";

export default function ReauthenticateForm({ email, hasPasskey }: { email: string; hasPasskey: boolean }) {
  const [otp, setOtp] = useState("");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const otpCooldown = useCodeSendCooldown("sign-in");
  const destination = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    return safeNextPath(next, "/account/security");
  };
  const passkey = async () => {
    setPending("passkey");
    setMessage("");
    const result = await authClient.signIn.passkey();
    if (result.error) {
      setPending("");
      setMessage("Passkey 验证未完成，请重试或改用邮箱验证码。");
      return;
    }
    window.location.assign(destination());
  };
  const send = async () => {
    if (otpCooldown.isCoolingDown) return;
    setPending("send");
    setMessage("");
    const result = await authClient.emailOtp.sendVerificationOtp({
      email,
      type: "sign-in",
    });
    setPending("");
    if (!result.error) otpCooldown.startCooldown();
    setMessage(
      result.error
        ? "验证码发送失败，请稍后重试。"
        : "验证码已发送，有效期 10 分钟。",
    );
  };
  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending("verify");
    setMessage("");
    const result = await authClient.signIn.emailOtp({ email, otp });
    if (result.error) {
      setPending("");
      setMessage("验证码错误或已失效。");
      return;
    }
    window.location.assign(destination());
  };
  return (
    <main className="grid min-h-dvh place-items-center px-6 py-12">
      <section className="w-full max-w-md soft-card p-7 sm:p-9">
        <span className="grid size-12 place-items-center rounded-2xl bg-tone-soft text-tone">
          <ShieldCheck size={22} />
        </span>
        <h1 className="mt-6 text-2xl font-semibold tracking-[-.03em]">
          再次确认是你本人
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          该操作会影响账户安全、凭据或权益。{hasPasskey ? "请使用 Passkey 或主要邮箱完成一次强验证。" : "请使用主要邮箱收取验证码，完成一次强验证。"}
        </p>
        {hasPasskey && (
          <>
            <button
              disabled={pending !== ""}
              onClick={() => void passkey()}
              className="btn btn-primary mt-6 min-h-12 w-full"
            >
              <Fingerprint size={17} />
              {pending === "passkey" ? "正在验证…" : "使用 Passkey 验证"}
            </button>
            <div className="my-5 flex items-center gap-3 text-2xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              或使用邮箱验证码
              <span className="h-px flex-1 bg-border" />
            </div>
          </>
        )}
        <form onSubmit={(event) => void verify(event)} className={`space-y-3 ${hasPasskey ? "" : "mt-6"}`}>
          <input
            type="email"
            readOnly
            autoComplete="email"
            value={email}
            aria-label="账户邮箱"
            className="access-input h-12 w-full"
          />
          <div className="flex gap-2">
            <input
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              value={otp}
              onChange={(event) =>
                setOtp(event.target.value.replace(/\D/g, ""))
              }
              placeholder="6 位验证码"
              className="access-input h-12 min-w-0 flex-1"
            />
            <button
              type="button"
              disabled={pending !== "" || otpCooldown.isCoolingDown}
              onClick={() => void send()}
              className="btn btn-secondary min-h-12 shrink-0"
            >
              {pending === "send"
                ? "发送中…"
                : otpCooldown.isCoolingDown
                  ? `${otpCooldown.remainingSeconds} 秒后重发`
                  : "发送验证码"}
            </button>
          </div>
          <button
            disabled={pending !== "" || otp.length !== 6}
            className="btn btn-secondary min-h-12 w-full"
          >
            <Mail size={16} />
            {pending === "verify" ? "正在验证…" : "确认并继续"}
          </button>
        </form>
        {message && (
          <p
            role="status"
            className={`mt-4 rounded-xl px-4 py-3 text-xs ${message.includes("已发送") ? "bg-aqua-soft text-aqua" : "bg-danger-soft text-danger"}`}
          >
            {message}
          </p>
        )}
      </section>
    </main>
  );
}
