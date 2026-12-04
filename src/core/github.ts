// Client of the GitHub contents API, the only place the token goes through
import type { SyncGithub } from "./types";


// The token travels to this host only, a repository or a path typed by the user can't redirect it
const TOKEN_ALLOWED_HOST = "api.github.com";


export function urlApi(chemin: string): string
{
    const url = new URL(chemin, `https://${TOKEN_ALLOWED_HOST}`);
    if (url.host !== TOKEN_ALLOWED_HOST)
    {
        throw new Error(`Adresse refusée pour le jeton : ${url.host}. Vérifie le dépôt et les chemins de la synchro.`);
    }
    return url.href;
}


// A refused write, with the status the caller may act on
export class EcritureRefusee extends Error
{
    statut: number;


    constructor(message: string, statut: number)
    {
        super(message);
        this.statut = statut;
    }
}

interface Fichier { contenu: string; sha: string }

function b64encode(texte: string): string
{
    const octets = new TextEncoder().encode(texte);
    let bin = "";
    for (const o of octets)
    {
        bin += String.fromCharCode(o);
    }
    return btoa(bin);
}

function b64decode(b64: string): string
{
    const bin = atob(b64.replace(/\n/g, ""));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => { return c.charCodeAt(0); }));
}


function entetes(s: SyncGithub): HeadersInit
{
    return {
        Authorization: `Bearer ${s.jeton}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    };
}


// Validate the repo path against traversal because "../" in a typed path could
// escape to another repository. Each segment is checked then encoded on its own
export function urlDepot(s: SyncGithub, chemin?: string, ref?: string): string
{
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(s.depot) || s.depot.split("/")[1].startsWith("."))
    {
        throw new Error(`Dépôt invalide : ${s.depot}. Écris-le sous la forme compte/nom.`);
    }
    let p = `/repos/${s.depot}`;
    if (chemin !== undefined)
    {
        const segments = chemin.split("/");
        if (segments.some((x) => { return x === "" || x === "." || x === ".."; }))
        {
            throw new Error(`Chemin refusé : ${chemin}. Donne un chemin dans le dépôt, sans "..", ni "/" au début.`);
        }
        p += "/contents/" + segments.map(encodeURIComponent).join("/");
    }
    const url = urlApi(p + (ref ? `?ref=${encodeURIComponent(ref)}` : ""));
    // Require exact match or trailing "/" to reject siblings like compte/donnees-public
    const base = `/repos/${s.depot}`;
    const pn = new URL(url).pathname;
    if (pn !== base && !pn.startsWith(base + "/"))
    {
        throw new Error(`Chemin refusé : ${chemin}`);
    }
    return url;
}


export async function lire(s: SyncGithub, chemin: string): Promise<Fichier | null>
{
    const url = urlDepot(s, chemin, s.branche);
    const r = await fetch(url, { headers: entetes(s), cache: "no-store" });
    if (r.status === 404)
    {
        return null;
    }
    if (!r.ok)
    { 
        throw new Error(`Lecture de ${chemin} : ${r.status} ${await r.text()}`);
    }
    const j = await r.json();
    if (j.type !== "file")
    {
        throw new Error(`${chemin} n'est pas un fichier dans ${s.depot}`);
    }
    if (j.encoding === "base64")
    {
        return { contenu: b64decode(j.content), sha: j.sha };
    }
    // Above 1 MB the API sends an empty content with encoding "none", the raw media type
    // gives the bytes : https://docs.github.com/en/rest/repos/contents
    const brut = await fetch(url, { headers: { ...entetes(s), Accept: "application/vnd.github.raw+json" },
                                    cache: "no-store" });
    if (!brut.ok)
    {
        throw new Error(`Lecture brute de ${chemin} : ${brut.status} ${await brut.text()}`);
    }
    return { contenu: await brut.text(), sha: j.sha };
}


// The files of a folder with their git hash, none when the folder doesn't exist yet
// XXX : the API stops at 1000 files without a word. Far from any real number of projects
export async function lister(s: SyncGithub, dossier: string): Promise<{ nom: string; sha: string }[]>
{
    const r = await fetch(urlDepot(s, dossier, s.branche), { headers: entetes(s), cache: "no-store" });
    if (r.status === 404)
    {
        return [];
    }
    if (!r.ok)
    {
        throw new Error(`Lecture de ${dossier} : ${r.status} ${await r.text()}`);
    }
    const j: unknown = await r.json();
    if (!Array.isArray(j))
    {
        throw new Error(`${dossier} n'est pas un dossier dans ${s.depot}`);
    }
    return j.filter((f) => { return f.type === "file"; }).map((f) => { return { nom: f.name, sha: f.sha }; });
}


// Personal data never goes to a public repository, even one typed by mistake
export async function verifierPrive(s: SyncGithub)
{
    const r = await fetch(urlDepot(s), { headers: entetes(s), cache: "no-store" });
    if (!r.ok)
    {
        throw new Error(`Dépôt ${s.depot} : ${r.status}. Vérifie son nom et les droits du jeton.`);
    }
    const j = await r.json();
    if (j.private !== true)
    {
        throw new Error(`Le dépôt ${s.depot} est public : rien n'y est envoyé. Choisis un dépôt privé.`);
    }
}


export async function ecrire(s: SyncGithub, chemin: string, contenu: string, sha: string | undefined, message: string)
{
    const r = await fetch(urlDepot(s, chemin), {
        method: "PUT",
        headers: entetes(s),
        body: JSON.stringify({ message, content: b64encode(contenu), sha, branch: s.branche }),
    });
    if (!r.ok)
    {
        throw new EcritureRefusee(`Écriture de ${chemin} : ${r.status} ${await r.text()}`, r.status);
    }
}
