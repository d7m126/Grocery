import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Under `next dev`, Next would print the arguments of server actions, which
  // hold phone numbers and Firebase tokens.
  logging: { serverFunctions: false },
};

export default nextConfig;
