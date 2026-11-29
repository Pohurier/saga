import { defineConfig, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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
            // The bundles by name, and every fichier of public by content, the worker included : a new
            // icon or manifest writen alone give a new cache too
            const h = createHash("sha256").update(Object.keys(bundle).sort().join("|"));
            const publics = resolve(import.meta.dirname, "public");
            for (const nom of readdirSync(publics).sort())
            {
                h.update(nom).update(readFileSync(resolve(publics, nom)));
            }
            empreinte = h.digest("hex").slice(0, 12);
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

// Published page talks only to GitHub (build only, npm run dev injects styles inline)
const CSP = "default-src 'self'; connect-src 'self' https://api.github.com; style-src 'self'; img-src 'self' data:; base-uri 'self'; "
    + "form-action 'self'";

function politique(): Plugin
{
    return {
        name: "saga-csp",
        apply: "build",
        transformIndexHtml()
        {
            return [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CSP },
                      injectTo: "head-prepend" }];
        },
    };
}

// Relative base so the build works from any sub-path (GitHub/GitLab Pages, VPS)
export default defineConfig({
    base: "./",
    plugins: [preact(), versionDuWorker(), politique()],
    test: { environment: "node" },
});
