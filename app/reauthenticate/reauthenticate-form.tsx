"use client";

import { useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";

function errorText(code: string | null) {
  if (!code) return "";
  if (code === "access_denied") return "你取消了验证，操作没有继续。";
  if (code === "profilehub_account_mismatch" || code === "account_already_linked_to_different_user") return "你登录的不是当前账户关联的 ProfileHub 账号，请换用原来的账号重试。";
  if (code === "account_not_linked") return "当前账户还没有关联 ProfileHub，请退出后使用 ProfileHub 重新登录。";
  return "验证没有完成，请重试。";
}

export default function ReauthenticateForm({ next, error }: { next: string; error: string | null }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(errorText(error));

  // Linking the account that is already linked keeps this session and fails for any other ProfileHub account.
  const confirm = async () => {
    setPending(true);
    setMessage("");
    const result = await authClient.linkSocial({
      provider: "profilehub",
      callbackURL: next,
      errorCallbackURL: `/reauthenticate?next=${encodeURIComponent(next)}`,
      additionalParams: { prompt: "login" },
    });
    if (result.error) {
      setPending(false);
      setMessage("ProfileHub 暂时不可用，请稍后重试。");
    }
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
          该操作会影响账户安全、凭据或权益。请在 ProfileHub 重新登录一次，完成后会回到这里继续。
        </p>
        <button disabled={pending} onClick={() => void confirm()} className="btn btn-primary mt-6 min-h-12 w-full">
          <KeyRound size={17} />
          {pending ? "正在跳转…" : "前往 ProfileHub 验证"}
        </button>
        {message && (
          <p role="alert" className="mt-4 rounded-xl bg-danger-soft px-4 py-3 text-xs leading-5 text-danger">
            {message}
          </p>
        )}
      </section>
    </main>
  );
}
