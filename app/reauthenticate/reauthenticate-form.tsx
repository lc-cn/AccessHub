"use client";

import { useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { signInErrorText } from "@/lib/account/sign-in-error";
import { authClient } from "@/lib/auth-client";

function errorText(code: string | null) {
  if (code === "profilehub_account_mismatch" || code === "account_already_linked_to_different_user") return "你选择的 ProfileHub 账号不是这个 AccessHub 账户绑定的那个。请重新验证，并选择平时登录 AccessHub 用的账号。";
  if (code === "account_not_linked") return "当前账户还没有关联 ProfileHub，请退出后使用 ProfileHub 重新登录。";
  return signInErrorText(code, "验证");
}

export default function ReauthenticateForm({ next, error, accountName, request }: { next: string; error: string | null; accountName: string; request: Record<string, string> }) {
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
      additionalParams: request,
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
          该操作会影响账户安全、凭据或权益。请到 ProfileHub 用这个账户绑定的账号验证；如果刚登录过，确认授权即可。完成后会回到这里继续。
        </p>
        <p className="mt-3 break-all text-sm text-muted-foreground">
          当前 AccessHub 账户：<strong className="font-medium text-foreground">{accountName}</strong>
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
