import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Under `next dev`, Next would print the arguments of server actions, which
  // hold phone numbers and Firebase tokens.
  logging: { serverFunctions: false },
  poweredByHeader: false,
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      // No other site may show the app in a frame.
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // No Cross-Origin-Opener-Policy: "same-origin" would cut the page off from
      // the window that signs in with Google.
    ];
    // Browsers heed it over HTTPS only. Set when the app is built.
    if (process.env.NODE_ENV === "production") {
      headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000" });
    }
    return [{ source: "/:path*", headers }];
  },
};

export default nextConfig;
