import { NextRequest, NextResponse } from "next/server";

import {
  createSession,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  sessionCookieOptions,
} from "@/lib/session";

import { API_BASE_URL } from "@/lib/config";
import type { LoginResponse } from "@/types/auth";

export async function POST(request: NextRequest) {
  // 1. Validasi asal request
  const origin = request.headers.get("origin");

  if (origin !== request.nextUrl.origin) {
    return NextResponse.json(
      {
        success: false,
        message: "Akses tidak diizinkan.",
      },
      { status: 403 }
    );
  }

  // 2. Membaca data login
  let credentials;

  try {
    credentials = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        message: "Data login tidak valid.",
      },
      { status: 400 }
    );
  }

  // 3. Validasi email dan password
  if (
    typeof credentials?.email !== "string" ||
    typeof credentials?.password !== "string" ||
    !credentials.email.trim() ||
    !credentials.password ||
    credentials.email.trim().length > 254 ||
    credentials.password.length > 128
  ) {
    return NextResponse.json(
      {
        success: false,
        message: "Email dan password wajib diisi dengan benar.",
      },
      { status: 400 }
    );
  }

  let stage = "configuration";

  try {
    // 4. Memeriksa URL backend
    const baseUrl = API_BASE_URL?.trim().replace(/\/+$/, "");

    if (!baseUrl) {
      console.error("[LOGIN ERROR] API URL belum dikonfigurasi.");

      return NextResponse.json(
        {
          success: false,
          message: "Konfigurasi layanan login belum tersedia.",
        },
        { status: 500 }
      );
    }

    const loginUrl = new URL(`${baseUrl}/auth/login`);

    // 5. Validasi URL production
    if (
      process.env.NODE_ENV === "production" &&
      (
        loginUrl.protocol !== "https:" ||
        loginUrl.hostname === "localhost" ||
        loginUrl.hostname === "127.0.0.1"
      )
    ) {
      console.error(
        "[LOGIN ERROR] URL backend production tidak valid."
      );

      return NextResponse.json(
        {
          success: false,
          message: "Konfigurasi URL backend tidak valid.",
        },
        { status: 500 }
      );
    }

    // 6. Mencatat tujuan koneksi backend
    console.log("[LOGIN] Memulai koneksi backend", {
      hostname: loginUrl.hostname,
      pathname: loginUrl.pathname,
    });

    // 7. Mengirim data login ke backend
    stage = "backend-fetch";

    const upstream = await fetch(loginUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        email: credentials.email.trim(),
        password: credentials.password,
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });

    // 8. Mencatat respons backend
    console.log("[LOGIN BACKEND RESPONSE]", {
      status: upstream.status,
      contentType: upstream.headers.get("content-type"),
    });

    // 9. Membaca respons backend
    stage = "response-body";

    const responseText = await upstream.text();

    if (!responseText.trim()) {
      console.error("[LOGIN ERROR] Respons backend kosong.", {
        status: upstream.status,
      });

      return NextResponse.json(
        {
          success: false,
          message: "Backend tidak memberikan respons yang valid.",
        },
        { status: 502 }
      );
    }

    // 10. Memeriksa format JSON
    stage = "response-json";

    let result: LoginResponse;

    try {
      result = JSON.parse(responseText);

      if (!result || typeof result !== "object") {
        throw new Error("Invalid response");
      }
    } catch {
      console.error(
        "[LOGIN ERROR] Format respons backend bukan JSON.",
        {
          status: upstream.status,
        }
      );

      return NextResponse.json(
        {
          success: false,
          message: "Format respons backend tidak valid.",
        },
        { status: 502 }
      );
    }

    // 11. Menangani kegagalan login
    if (!upstream.ok || !result.success) {
      const status = upstream.ok ? 401 : upstream.status;

      console.warn("[LOGIN FAILED]", {
        status,
      });

      return NextResponse.json(
        {
          success: false,
          message:
            status === 401
              ? "Email atau password salah."
              : status === 403
                ? "Akses tidak diizinkan."
                : status === 404
                  ? "Endpoint login tidak ditemukan."
                  : status >= 500
                    ? "Terjadi kesalahan pada layanan backend."
                    : "Login gagal. Periksa kembali data yang dimasukkan.",
        },
        { status }
      );
    }

    // 12. Validasi data pengguna dan token
    if (
      result.data?.id == null ||
      typeof result.data.token !== "string" ||
      !result.data.token.trim()
    ) {
      console.error(
        "[LOGIN ERROR] Data pengguna atau token tidak lengkap."
      );

      return NextResponse.json(
        {
          success: false,
          message: "Data autentikasi dari backend tidak lengkap.",
        },
        { status: 502 }
      );
    }

    // 13. Validasi SESSION_SECRET
    stage = "session-configuration";

    const sessionSecret = process.env.SESSION_SECRET;

    if (!sessionSecret || sessionSecret.trim().length < 32) {
      console.error(
        "[LOGIN ERROR] SESSION_SECRET tidak tersedia atau kurang dari 32 karakter."
      );

      return NextResponse.json(
        {
          success: false,
          message: "Konfigurasi sesi login belum valid.",
        },
        { status: 500 }
      );
    }

    // 14. Membuat session pengguna
    stage = "create-session";

    const session = createSession(
      result.data.id,
      result.data.token
    );

    // 15. Membuat respons login berhasil
    const response = NextResponse.json(
      {
        success: true,
        message: "Login berhasil.",
      },
      { status: 200 }
    );

    // 16. Menyimpan session ke cookie
    stage = "set-cookie";

    response.cookies.set(
      SESSION_COOKIE,
      session,
      {
        ...sessionCookieOptions,
        maxAge: SESSION_MAX_AGE,
      }
    );

    console.log("[LOGIN SUCCESS] Session berhasil dibuat.");

    return response;

  } catch (error) {
    // 17. Mencatat penyebab error
    const errorName =
      error instanceof Error
        ? error.name
        : "UnknownError";

    const causeCode =
      error instanceof Error &&
      "cause" in error &&
      typeof error.cause === "object" &&
      error.cause !== null &&
      "code" in error.cause
        ? error.cause.code
        : undefined;

    console.error("[LOGIN ERROR]", {
      stage,
      errorName,
      causeCode,
      apiUrlConfigured:
        Boolean(process.env.NEXT_PUBLIC_API_URL?.trim()),
      sessionSecretValid:
        (process.env.SESSION_SECRET?.trim().length ?? 0) >= 32,
    });

    // 18. Menangani timeout
    if (
      errorName === "TimeoutError" ||
      errorName === "AbortError"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Backend terlalu lama merespons. Silakan coba kembali.",
        },
        { status: 504 }
      );
    }

    // 19. Menangani kesalahan konfigurasi URL
    if (stage === "configuration") {
      return NextResponse.json(
        {
          success: false,
          message: "Konfigurasi URL backend tidak valid.",
        },
        { status: 500 }
      );
    }

    // 20. Menangani kegagalan session
    if (
      stage === "session-configuration" ||
      stage === "create-session" ||
      stage === "set-cookie"
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Terjadi kesalahan saat membuat sesi login.",
        },
        { status: 500 }
      );
    }

    // 21. Menangani kegagalan koneksi backend
    return NextResponse.json(
      {
        success: false,
        message: "Tidak dapat terhubung ke layanan backend.",
      },
      { status: 503 }
    );
  }
}