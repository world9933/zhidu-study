import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  plugins: [
    react(),
    {
      // Pages uses a repository path. Keep the original asset names for offline builds.
      name: "relative-forest-media",
      enforce: "pre",
      transform(source, id) {
        if (!id.endsWith(".ts") || id.includes("node_modules")) return;
        return source.replaceAll('"/forest/', '"./forest/').replaceAll('"/audio/', '"./audio/');
      },
    },
  ],
  build: { outDir: "docs", emptyOutDir: true, license: { fileName: "THIRD_PARTY.md" } },
});
