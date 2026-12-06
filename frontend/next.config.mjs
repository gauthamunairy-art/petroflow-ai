/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['three'],
  experimental: {
    // Allow long-thinking NVIDIA NIM reasoning & multi-tool ReAct turns (up to 5 minutes)
    proxyTimeout: 300_000,
  },
  async rewrites() {
    const apiBase = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000';
    return [
      { source: '/api/:path*', destination: `${apiBase}/api/:path*` },
      { source: '/healthz', destination: `${apiBase}/healthz` },
    ];
  },
};

export default nextConfig;
