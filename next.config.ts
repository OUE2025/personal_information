import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Allow a 15 MiB attachment plus multipart headers through the auth proxy.
  experimental: { proxyClientMaxBodySize: "20mb" },
};

export default nextConfig;
