import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const isDevKey = mode === "devKey";
  return {
    root: "web",
    base: "./",
    envDir: "..",
    envPrefix: isDevKey ? ["VITE_PUBLIC_", "VITE_DEV_"] : ["VITE_PUBLIC_"],
    build: {
      outDir: isDevKey ? "../dist-devkey" : "../dist",
      emptyOutDir: true,
      target: "es2022",
      sourcemap: isDevKey,
    },
    server: {
      port: 5174,
      strictPort: false,
      proxy: {
        "/api": {
          target: "http://127.0.0.1:8765",
          changeOrigin: true,
        },
      },
    },
  };
});
