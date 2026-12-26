"use client";

import {
  type AuthConfigResponse,
  loginInputSchema,
  registerInputSchema,
} from "@musound/shared";
import { AlertCircle, Disc3, Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useEffect, useState } from "react";
import { fetchAuthConfig } from "../lib/api";
import { useAuthStore } from "../store/authStore";

export interface AuthFormProps {
  mode: "login" | "register";
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const { status, hydrated, error: storeError, hydrate, login, register, clearError } =
    useAuthStore();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse>({
    allowRegistration: true,
    inviteCodeRequired: false,
  });

  const isRegister = mode === "register";

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  useEffect(() => {
    clearError();
    setFormError(null);
  }, [mode, clearError]);

  useEffect(() => {
    if (!isRegister) {
      return;
    }
    let active = true;
    void fetchAuthConfig()
      .then((config) => {
        if (active) {
          setAuthConfig(config);
        }
      })
      .catch(() => {
        if (active) {
          setAuthConfig({ allowRegistration: true, inviteCodeRequired: false });
        }
      });
    return () => {
      active = false;
    };
  }, [isRegister]);

  useEffect(() => {
    if (hydrated && status === "authenticated") {
      router.replace("/");
    }
  }, [hydrated, status, router]);

  const activeError = formError ?? storeError;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    clearError();

    if (isRegister) {
      if (!authConfig.allowRegistration) {
        return;
      }
      const parsed = registerInputSchema.safeParse({
        email,
        password,
        displayName,
        ...(authConfig.inviteCodeRequired ? { inviteCode } : {}),
      });
      if (!parsed.success) {
        const firstErr =
          Object.values(parsed.error.flatten().fieldErrors).flat().find(Boolean) ??
          "Vui lòng kiểm tra lại thông tin đăng ký";
        setFormError(firstErr);
        return;
      }
      if (authConfig.inviteCodeRequired && !parsed.data.inviteCode) {
        setFormError("Vui lòng nhập mã mời để đăng ký tài khoản");
        return;
      }

      setSubmitting(true);
      try {
        await register(parsed.data);
        router.replace("/");
      } catch {
        // Error message is stored in authStore
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const parsed = loginInputSchema.safeParse({ email, password });
    if (!parsed.success) {
      const firstErr =
        Object.values(parsed.error.flatten().fieldErrors).flat().find(Boolean) ??
        "Vui lòng kiểm tra lại email và mật khẩu";
      setFormError(firstErr);
      return;
    }

    setSubmitting(true);
    try {
      await login(parsed.data);
      router.replace("/");
    } catch {
      // Error message is stored in authStore
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-[var(--bg-grouped)] px-4 py-8">
      <div className="w-full max-w-[420px] space-y-6">
        {/* Brand header (Content layer, restrained) */}
        <header className="flex flex-col items-center text-center">
          <div
            className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl text-white"
            style={{ backgroundColor: "var(--accent)" }}
          >
            <Disc3 className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-[28px] font-bold tracking-tight text-[var(--label)]">
            {isRegister ? "Tạo tài khoản MuSound" : "Đăng nhập MuSound"}
          </h1>
          <p className="mt-1.5 text-[15px] text-[var(--label-2)]">
            {isRegister
              ? "Lưu danh sách phát và thư viện nhạc cá nhân của bạn."
              : "Tiếp tục nghe nhạc liền mạch trên mọi thiết bị."}
          </p>
        </header>

        {/* Segmented Control (Apple HIG choice between 2 equal destinations) */}
        <nav
          aria-label="Chuyển chế độ tài khoản"
          className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--fill-subtle)] p-1"
        >
          <Link
            href="/login"
            aria-current={!isRegister ? "page" : undefined}
            className="flex min-h-[44px] items-center justify-center rounded-lg px-3 text-[15px] transition-colors min-[900px]:min-h-[36px]"
            style={{
              backgroundColor: !isRegister ? "var(--bg-cell)" : "transparent",
              color: !isRegister ? "var(--label)" : "var(--label-2)",
              fontWeight: !isRegister ? 600 : 500,
            }}
          >
            Đăng nhập
          </Link>
          <Link
            href="/register"
            aria-current={isRegister ? "page" : undefined}
            className="flex min-h-[44px] items-center justify-center rounded-lg px-3 text-[15px] transition-colors min-[900px]:min-h-[36px]"
            style={{
              backgroundColor: isRegister ? "var(--bg-cell)" : "transparent",
              color: isRegister ? "var(--label)" : "var(--label-2)",
              fontWeight: isRegister ? 600 : 500,
            }}
          >
            Tạo tài khoản
          </Link>
        </nav>

        {/* Opaque grouped form card (Content layer — never .apple-glass) */}
        <section className="rounded-2xl border border-[var(--separator)] bg-[var(--bg-cell)] p-5 sm:p-6">
          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {isRegister && !authConfig.allowRegistration ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[14px] leading-snug"
                style={{
                  backgroundColor: "var(--fill-subtle)",
                  borderColor: "var(--separator)",
                  color: "var(--label-2)",
                }}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Đăng ký tài khoản mới hiện đang tạm đóng.</span>
              </div>
            ) : null}

            {activeError ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[14px] leading-snug"
                style={{
                  backgroundColor: "var(--danger-bg)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{activeError}</span>
              </div>
            ) : null}

            {isRegister ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-display-name"
                  className="block text-[14px] font-medium text-[var(--label)]"
                >
                  Tên hiển thị
                </label>
                <input
                  id="auth-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ví dụ: Minh Anh"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:text-[15px]"
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="auth-email"
                className="block text-[14px] font-medium text-[var(--label)]"
              >
                Email
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ban@example.com"
                className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:text-[15px]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="auth-password"
                className="block text-[14px] font-medium text-[var(--label)]"
              >
                Mật khẩu
              </label>
              <div className="relative flex items-center">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={isRegister ? "new-password" : "current-password"}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isRegister ? "Ít nhất 6 ký tự" : "Nhập mật khẩu"}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] pl-3.5 pr-12 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:text-[15px]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                  className="apple-press absolute right-0.5 flex h-11 w-11 items-center justify-center rounded-lg text-[var(--label-2)] hover:text-[var(--label)]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {isRegister && authConfig.inviteCodeRequired ? (
              <div className="space-y-1.5">
                <label
                  htmlFor="auth-invite-code"
                  className="block text-[14px] font-medium text-[var(--label)]"
                >
                  Mã mời
                </label>
                <input
                  id="auth-invite-code"
                  name="inviteCode"
                  type="text"
                  autoComplete="off"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  placeholder="Nhập mã mời đăng ký"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--separator)] bg-[var(--bg-grouped)] px-3.5 text-[16px] text-[var(--label)] placeholder:text-[var(--label-2)] min-[900px]:text-[15px]"
                />
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting || (isRegister && !authConfig.allowRegistration)}
              className="apple-press mt-2 flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-[16px] font-semibold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-60"
              style={{ backgroundColor: "var(--accent-fill)" }}
            >
              {submitting
                ? isRegister
                  ? "Đang tạo tài khoản..."
                  : "Đang đăng nhập..."
                : isRegister
                  ? "Tạo tài khoản"
                  : "Đăng nhập"}
            </button>
          </form>
        </section>

        <p className="text-center text-[14px] text-[var(--label-2)]">
          {isRegister ? "Đã có tài khoản? " : "Chưa có tài khoản? "}
          <Link
            href={isRegister ? "/login" : "/register"}
            className="inline-flex min-h-[44px] items-center font-semibold text-[var(--accent-text)] underline-offset-4 hover:underline min-[900px]:min-h-[28px]"
          >
            {isRegister ? "Đăng nhập ngay" : "Tạo tài khoản mới"}
          </Link>
        </p>
      </div>
    </main>
  );
}
