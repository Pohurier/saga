import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

// Relative base so the build works from any sub-path (GitHub/GitLab Pages, VPS)
export default defineConfig({
    base: "./",
    plugins: [preact()],
    test: { environment: "node" },
});
