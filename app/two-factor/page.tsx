"use client";

import { useState } from "react";
import Link from "next/link";
import { Fingerprint, KeyRound, Mail, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { useCodeSendCooldown } from "@/lib/use-code-send-cooldown";

export default function TwoFactorPage() {
  const [method, setMethod] = useState<"totp" | "otp" | "backup">("totp");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const otpCooldown = useCodeSendCooldown("two-factor");

  const destination = () => {
    const next = new URLSearchParams(window.location.search).get("next");
    const stored = sessionStorage.getItem("accesshub.auth.next");
    const target =
      next?.startsWith("/") && !next.startsWith("//")
        ? next
        : stored?.startsWith("/") && !stored.startsWith("//")
          ? stored
          : "/dashboard";
    sessionStorage.removeItem("accesshub.auth.next");
    return target;
  };
  const sendEmailCode = async () => {
    if (otpCooldown.isCoolingDown) return;
    setPending("send");
    setMessage("");
    const result = await authClient.twoFactor.sendOtp();
    setPending("");
    if (!result.error) otpCooldown.startCooldown();
    setMessage(
      result.error
        ? "验证码发送失败，请重试。"
        : "验证码已发送到你的主要邮箱。",
    );
  };
  const verify = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending("verify");
    setMessage("");
    const result =
      method === "totp"
        ? await authClient.twoFactor.verifyTotp({ code, trustDevice: false })
        : method === "otp"
          ? await authClient.twoFactor.verifyOtp({ code, trustDevice: false })
          : await authClient.twoFactor.verifyBackupCode({
              code,
              trustDevice: false,
            });
    if (result.error) {
      setPending("");
      setMessage("验证码无效、已过期或尝试次数过多。");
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
        <h1 className="mt-6 text-2xl font-semibold tracking-[-.03em] text-foreground">
          完成双重验证
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          密码验证已通过。再使用一种已配置的安全方式确认是你本人。
        </p>
        <div className="mt-6 grid grid-cols-3 rounded-xl bg-muted p-1 text-xs font-medium">
          <Method
            active={method === "totp"}
            onClick={() => {
              setMethod("totp");
              setCode("");
              setMessage("");
            }}
            icon={<Fingerprint size={14} />}
            label="验证器"
          />
          <Method
            active={method === "otp"}
            onClick={() => {
              setMethod("otp");
              setCode("");
              setMessage("");
            }}
            icon={<Mail size={14} />}
            label="邮箱"
          />
          <Method
            active={method === "backup"}
            onClick={() => {
              setMethod("backup");
              setCode("");
              setMessage("");
            }}
            icon={<KeyRound size={14} />}
            label="恢复码"
          />
        </div>
        {method === "otp" && (
          <button
            disabled={pending !== "" || otpCooldown.isCoolingDown}
            onClick={() => void sendEmailCode()}
            className="btn btn-secondary mt-4 min-h-12 w-full"
          >
            {pending === "send"
              ? "正在发送…"
              : otpCooldown.isCoolingDown
                ? `${otpCooldown.remainingSeconds} 秒后重发`
                : "发送邮箱验证码"}
          </button>
        )}
        <form
          onSubmit={(event) => void verify(event)}
          className="mt-4 space-y-3"
        >
          <input
            required
            autoFocus
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value.trim())}
            aria-label={method === "backup" ? "恢复码" : "验证码"}
            placeholder={
              method === "backup" ? "输入一组恢复码" : "输入 6 位验证码"
            }
            className="access-input h-12 w-full text-center"
          />
          <button
            disabled={pending !== "" || !code}
            className="btn btn-primary min-h-12 w-full"
          >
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
        <Link
          href="/login"
          className="mt-6 block text-center text-xs text-muted-foreground hover:text-primary"
        >
          返回登录
        </Link>
      </section>
    </main>
  );
}

function Method({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`flex min-h-10 items-center justify-center gap-1.5 rounded-lg px-2 transition-colors ${active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}
    >
      {icon}
      {label}
    </button>
  );
}
