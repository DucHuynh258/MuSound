import type { NextConfig } from "next";

const isStaticExport =
  process.env.STATIC_EXPORT === "1" || process.env.TAURI_BUILD === "1";

const allowedDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  transpilePackages: ["@musound/shared"],
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
  ...(isStaticExport
    ? {
        output: "export",
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
