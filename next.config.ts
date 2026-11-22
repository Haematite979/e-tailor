import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* E2E builds (scripts/e2e-prepare.sh) target a separate dist dir so
   * the production build under test never clobbers the dev server's
   * .next — the standalone server serves from .next-e2e/standalone. */
  ...(process.env.E2E_BUILD ? { distDir: ".next-e2e" } : {}),
  /*
   * Dev origins — the z.ai preview gateway serves this app on
   * preview-chat-<session-id>.space-z.ai (subdomain changes per chat
   * session) while the app itself listens on localhost:3000. Wildcard so
   * every session's preview domain is expected.
   */
  allowedDevOrigins: ["*.space-z.ai"],
  experimental: {
    /*
     * Server Actions compare the browser Origin against host/
     * x-forwarded-host, which the preview gateway rewrites — allow the
     * preview domain explicitly so actions (e.g. role switcher) work.
     * Production behind Caddy uses matching host headers instead.
     */
    serverActions: {
      allowedOrigins: ["*.space-z.ai"],
    },
  },
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
  images: {
    /* Only our own local placeholder SVGs are served as SVG; remote
       patterns stay locked down. CSP hardens scripted SVGs. */
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
  },
};

export default nextConfig;
