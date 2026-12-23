import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  images: { unoptimized: true },
  async headers() {
    return [{ source: "/muse-studio-logo.webp", headers: [{ key: "Content-Type", value: "image/png" }] }];
  },
};
export default nextConfig;
