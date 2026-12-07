/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@soanday/domain", "@soanday/ai-contracts", "@soanday/db"],
  // The timetable PDF route (apps/web/lib/timetable/fonts.ts) reads these
  // font files at request time via `readFileSync(process.cwd() + ...)` — a
  // path Next's build-time output file tracer cannot see just by statically
  // analysing the route's imports, so a production build silently omits
  // them from the deployed bundle unless listed here explicitly.
  outputFileTracingIncludes: {
    "/api/timetable/pdf/route": ["./assets/fonts/**"],
  },
  // bullmq/ioredis are Node-only queue/redis clients (used by lib/queue.ts,
  // server route handlers only). Keeping them external avoids webpack trying
  // to bundle bullmq's optional valkey-glide backend, which isn't installed.
  serverExternalPackages: ["bullmq", "ioredis"],
  webpack(config, { isServer, webpack }) {
    // Codebase uses TS "Bundler" moduleResolution + ESM convention: relative
    // imports are written with a .js suffix that refers to the sibling .ts/.tsx
    // source file (tsc resolves this natively). Webpack takes the suffix
    // literally, so map it back onto the real source extensions.
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      ".js": [".tsx", ".ts", ".js"],
    };
    if (!isServer) {
      // pptxgenjs is dynamically imported in the browser (html-deck-export.ts) to
      // build .pptx client-side. Its bundle statically references Node-only
      // modules (node:fs / node:https, etc.) for its Node file-writing path,
      // which we never use — we call write({ outputType: "blob" }). Stub them out
      // of the CLIENT bundle so webpack doesn't choke on the `node:` scheme.
      config.resolve.fallback = {
        ...(config.resolve.fallback ?? {}),
        dns: false, net: false, tls: false, diagnostics_channel: false,
        fs: false, https: false, http: false, os: false, path: false,
        express: false, "image-size": false,
      };
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource) => {
          resource.request = resource.request.replace(/^node:/, "");
        }),
      );
    }
    return config;
  },
};

export default nextConfig;
