import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Give each build its own offline cache by replacing __BUILD__ with a hash of the
// bundle files and sw.js, keeping separate worker generations isolated
// none can purge what the other still serves
function versionDuWorker(): Plugin
{
    let sortie = "dist";
    let empreinte = "";
    return {
        name: "saga-version-worker",
        apply: "build",
        configResolved(c)
        {
            sortie = resolve(c.root, c.build.outDir);
        },
        generateBundle(_, bundle)
        {
            const worker = readFileSync(resolve(__dirname, "public/sw.js"), "utf8");
            empreinte = createHash("sha256").update(Object.keys(bundle).sort().join("|")).update(worker)
                .digest("hex").slice(0, 12);
        },
        closeBundle()
        {
            const f = resolve(sortie, "sw.js");
            const texte = readFileSync(f, "utf8");
            if (!texte.includes("__BUILD__"))
            {
                throw new Error("sw.js sans marqueur __BUILD__ : le cache hors ligne n'aurait pas de version propre");
            }
            writeFileSync(f, texte.replace("__BUILD__", empreinte));
        },
    };
}

// Relative base so the build works from any sub-path (GitHub/GitLab Pages, VPS)
export default defineConfig({
    base: "./",
    plugins: [preact(), versionDuWorker()],
    test: { environment: "node" },
});
