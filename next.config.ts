import type { NextConfig } from "next";
import { createMDX } from "fumadocs-mdx/next";

const nextConfig: NextConfig = {
  // Every docs page also exists as Markdown: /docs/widgets/stats → /docs/widgets/stats.md
  async rewrites() {
    return [
      { source: "/docs.md", destination: "/llms.mdx/docs.md" },
      { source: "/docs/:path*.md", destination: "/llms.mdx/docs/:path*.md" },
    ];
  },
  async redirects() {
    return [{ source: "/docs/llms.txt", destination: "/llms.txt", permanent: true }];
  },
};

export default createMDX({ macro: { include: ["lib/docs-source.ts"] } })(nextConfig);
