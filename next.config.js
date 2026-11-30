import bundleAnalyzer from "@next/bundle-analyzer";

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  // ✅ PENTING: Tambahkan transpilePackages untuk mengatasi masalah bundling/$$typeof.
  // Next.js akan memproses library ini seolah-olah mereka adalah bagian dari kode Anda sendiri.
  transpilePackages: ["@react-spring/web", "framer-motion", "recharts", "three"],

  // Mode Strict React
  reactStrictMode: true,

  // ✅ Supabase SSR: gunakan opsi stabil untuk paket eksternal
  serverExternalPackages: ["@supabase/ssr"],

  // ✅ Optimasi impor paket besar untuk mempercepat dev build
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "recharts",
      "@hello-pangea/dnd",
      "date-fns",
      "@mui/x-data-grid",
      "ag-grid-react",
      "framer-motion",
      "react-bootstrap-icons",
    ],
  },

  // ✅ Konfigurasi gambar
  images: {
    remotePatterns: [
      { protocol: "http", hostname: "localhost" },
      { protocol: "http", hostname: "192.168.1.12" },
      // Pastikan untuk mengganti placeholder ini dengan hostname Supabase yang sebenarnya
      { protocol: "https", hostname: "whbinarvynbyemvqbfjg.supabase.co" },
    ],
    formats: ["image/avif", "image/webp"],
  },

  // ⚠️ IGNORE: Sebaiknya dinonaktifkan di Production
  // Ini mengabaikan build errors ringan (TS/ESLint)
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },

  // 🔒 Security: Nonaktifkan sourcemap di browser produksi agar kode sumber tidak bocor
  productionBrowserSourceMaps: false,

  // 🔒 Bersihkan console.log pada build produksi
  compiler: {
    removeConsole: process.env.NODE_ENV === "production" ? { exclude: ["error"] } : false,
  },

  trailingSlash: false,

  // 🔒 Security Headers & Cache-Control no-store
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
          },
          {
            key: "Pragma",
            value: "no-cache",
          },
          {
            key: "Expires",
            value: "0",
          },
        ],
      },
    ];
  },
};

export default withBundleAnalyzer(nextConfig);
