import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/lucide-sprite.svg", "icons/apple-touch-icon.png"],
      manifest: {
        name: "NOVA POS",
        short_name: "NOVA POS",
        description: "Bán hàng tại nhà hàng: bàn, gọi món, bếp, thanh toán.",
        lang: "vi",
        start_url: "/",
        display: "standalone",
        background_color: "#ffffff",
        theme_color: "#147d6f",
        icons: [
          { src: "/icons/pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/pwa-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//],
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        // Ảnh món lớn: lưu khi xem, không tải sẵn hết lúc cài.
        globIgnores: ["menu-images/**"],
        runtimeCaching: [
          {
            // GET được lưu để xem khi mất mạng (specs/009). Không lưu khách hàng, nhật ký, nhân viên, trang QR của khách.
            // Hàm được chép nguyên văn vào service worker: không dùng biến bên ngoài.
            urlPattern: ({ url, request }) => request.method === "GET"
              && /^\/api\/v1\/(menu(\/|$)|tables(\/|$)|orders\/[^/]+(\/payments)?$|kitchen\/|dashboard|auth\/me$|auth\/permissions|outlet\/settings|areas)/.test(url.pathname),
            handler: "NetworkFirst",
            options: {
              cacheName: "nova-api", // trùng tên trong auth/storage.ts (xóa khi đăng xuất)
              networkTimeoutSeconds: 4,
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 7 * 24 * 3600 },
            },
          },
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/menu-images/"),
            handler: "CacheFirst",
            options: { cacheName: "nova-menu-images", expiration: { maxEntries: 300, maxAgeSeconds: 30 * 24 * 3600 } },
          },
        ],
      },
    }),
  ],
  server: { port: 5173, strictPort: true },
});
