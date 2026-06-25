import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  allowedDevOrigins: [
    "preview-chat-f8c1e8ba-6234-4860-8900-fc24b64ecedf.space-z.ai",
  ],
};

export default nextConfig;
