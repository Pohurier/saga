import { expect, vi } from "vitest";
import type { Entree, Etat, Pesee } from "../src/core/types";
import { etatVide } from "../src/core/etat";
import { enregistrer, type Brouillon } from "../src/core/regles";
import { ajouterJours } from "../src/core/dates";


// A draw above 1/12 never triggers a surprise
export const jamais = () => { return 0.99; };

export function noter(e: Etat, b: Brouillon): Etat
{
    return { ...e, entrees: [...e.entrees, ...enregistrer(e, b, jamais).entrees] };
}


export function pesees(debut: string, n: number, depart: number, parJour: number): Pesee[]
{
    const r: Pesee[] = [];
    for (let i = 0; i < n; i++)
    {
        r.push({ date: ajouterJours(debut, i), poids: depart + parJour * i, maj: 0 });
    }
    return r;
}


// Keys of the bonuses whose key starts with the prefix, in journal order
export function bonus(e: Etat, prefixe: string): string[]
{
    const cles: string[] = [];
    for (const x of e.entrees)
    {
        if (x.type === "bonus" && x.cle.startsWith(prefixe))
        {
            cles.push(x.cle);
        }
    }
    return cles; 
}


export function deType(e: Etat, type: Entree["type"]): Entree[]
{
    return e.entrees.filter((x) => { return x.type === type; });
}


export function champ<T, K extends keyof T>(liste: T[] | undefined, k: K): T[K][]
{
    return (liste ?? []).map((x) => { return x[k]; });
}

// A fake GitHub answering the contents API like the real one
interface FauxFichier { texte: string; sha: string }

export function fauxGithub(prive: boolean, fichiers: Record<string, FauxFichier>)
{
    const ecritures: { chemin: string; texte: string }[] = [];
    const appel = vi.fn(async (adresse: string, init?: RequestInit) =>
    {
        const url = new URL(adresse);
        // A request elsewhere, or on another branch than the configured one, fails the test there
        if (url.host !== "api.github.com")
        {
            throw new Error(`hôte inattendu : ${url.host}`);
        }
        const json = (corps: unknown, statut = 200) => { return new Response(JSON.stringify(corps),
            { status: statut }); };
        if (url.pathname === "/repos/compte/donnees")
        {
            return json({ private: prive });
        }
        const chemin = decodeURIComponent(url.pathname.replace("/repos/compte/donnees/contents/", ""));
        if (init?.method === "PUT")
        {
            const corps = JSON.parse(String(init.body));
            expect(corps.branch).toBe("main");
            // Like GitHub : a write on a stale or missing sha of an existing file is a conflict
            if (fichiers[chemin] && corps.sha !== fichiers[chemin].sha)
            {
                return json({ message: "sha mismatch" }, 409);
            }
            const octets = Uint8Array.from(atob(corps.content), (c) => { return c.charCodeAt(0); });
            const texte = new TextDecoder().decode(octets);
            ecritures.push({ chemin, texte });
            fichiers[chemin] = { texte, sha: "neuf" };
            return json({});
        }
        expect(url.searchParams.get("ref")).toBe("main");
        const f = fichiers[chemin];
        if (!f)
        {
            return json({ message: "Not Found" }, 404);
        }
        const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(f.texte)));
        return json({ type: "file", sha: f.sha, encoding: "base64", content: b64 });
    });
    vi.stubGlobal("fetch", appel);
    return { ecritures, appel };
}

// Fake token shape to keep secret scanners quiet
export const JETON = "jeton-de-test-31337";
export const ENTETE = "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie";

export function etatSynchro(): Etat
{
    return { ...etatVide("2026-11-20"), sync: { jeton: JETON, depot: "compte/donnees", branche: "main", profil: "alice",
        cheminEtat: "data/saga_etat.json", cheminCsv: "data/journal_quotidien.csv" } };
}
