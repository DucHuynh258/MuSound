import type { NextConfig } from "next";

const isTauriBuild = process.env.TAURI_BUILD === "1";

const nextConfig: NextConfig = {
  transpilePackages: ["@musound/shared"],
  allowedDevOrigins: ["192.168.1.51", "192.168.1.132"],
  ...(isTauriBuild
    ? {
        output: "export",
        images: { unoptimized: true },
      }
    : {}),
};

export default nextConfig;
