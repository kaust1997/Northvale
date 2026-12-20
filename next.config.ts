import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Every page reads live stock, prices and sessions from the database, so pages render per request.
  cacheComponents: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
