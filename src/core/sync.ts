// GitHub synchronisation through the contents API. The full state goes to a
// JSON file of a private repository, new weigh-ins are appended to the Snotra
// daily journal so the R analysis picks them up without retyping
import type { Etat, Pesee, SyncGithub } from "./types";
import { estJour, etatDepuis } from "./etat";
import { fusionner } from "./fusion";
import { POIDS_MAX, POIDS_MIN } from "../config";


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


async function lire(s: SyncGithub, chemin: string): Promise<Fichier | null>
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


// Personal data never goes to a public repository, even one typed by mistake
async function verifierPrive(s: SyncGithub)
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


async function ecrire(s: SyncGithub, chemin: string, contenu: string, sha: string | undefined, message: string)
{
    const r = await fetch(urlDepot(s, chemin), {
        method: "PUT",
        headers: entetes(s),
        body: JSON.stringify({ message, content: b64encode(contenu), sha, branch: s.branche }),
    });
    if (!r.ok)
    {
        throw new Error(`Écriture de ${chemin} : ${r.status} ${await r.text()}`);
    }
}

function f1(x?: number): string
{
    return x === undefined || x === null || Number.isNaN(x) ? "" : x.toFixed(1);
}

// A spreadsheat export start with a byte order mark the header must not keep
const BOM = String.fromCharCode(0xfeff);


function lignesDe(csv: string): string[]
{
    return (csv.startsWith(BOM) ? csv.slice(1) : csv).split(/\r?\n/);
}  

// One line of data/journal_quotidien.csv, same columns as the handwritten notebook
export function ligneCsv(p: Pesee, objectif05 = "", objectif10 = "", saisie = "appli"): string
{
    return [p.date, f1(p.poids), f1(p.fat), f1(p.eau), f1(p.muscles), f1(p.os), objectif05, objectif10,
            saisie].join(",");
}


// The 5 measures of a line as the app writes them : a correction differs here, a
// rewrite of 70.70 as 70.7 doesn't
function mesures(l: string): string
{
    return l.split(",").slice(1, 6).map((c) => { return c.trim() === "" ? "" : f1(Number(c)); }).join(",");
}

export interface Completion { csv: string; ajoutees: string[]; corrigees: string[]; retirees: string[] }


// Bring the csv in line with the weigh-ins : new days appended, a corrected day rewritten
// with its objective columns kept, a deleted day removed if the app wrote it. A
// handwritten line is never removed
export function completerCsv(csv: string, pesees: Pesee[], retraits: string[] = []): Completion
{
    // The notebook leaves rows of bare commas, they carry nothing
    const lignes = lignesDe(csv).filter((l) => { return l.trim() !== "" && !/^,+$/.test(l); });
    const entete = lignes.shift()
        ?? "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie";
    const parDate = new Map(pesees.map((p) => { return [p.date, p]; }));
    const enlever = new Set(retraits);
    const r: Completion = { csv: "", ajoutees: [], corrigees: [], retirees: [] };
    const vues = new Set<string>();
    const gardees: string[] = [];
    for (const l of lignes)
    {
        const c = l.split(",");
        const p = parDate.get(c[0]);
        // Rewrite every line of a corrected day, not just the 1st one, because a reader
        // keeping the last would still see the old value
        if (p)
        {
            vues.add(c[0]);
            // A handwritten line stays handwritten once corrected, never removable afterwards
            const neuve = ligneCsv(p, c[6] ?? "", c[7] ?? "", (c[8] ?? "").trim() || "appli");
            const corrigee = mesures(neuve) !== mesures(l);
            gardees.push(corrigee ? neuve : l);
            if (corrigee && !r.corrigees.includes(p.date))
            {
                r.corrigees.push(p.date);
            }
        }
        else if (!p && enlever.has(c[0]) && (c[8] ?? "").trim() === "appli")
        {
            r.retirees.push(c[0]);
        }
        else
        {
            gardees.push(l);
        }
    }
    for (const p of pesees)
    {
        if (!vues.has(p.date))
        {
            gardees.push(ligneCsv(p));
            r.ajoutees.push(p.date);
        }
    }
    gardees.sort((a, b) => { return a.slice(0, 10).localeCompare(b.slice(0, 10)); });
    r.csv = [entete, ...gardees].join("\n") + "\n";
    return r;
}

export async function synchroniser(local: Etat): Promise<{ etat: Etat; resume: string }>
{
    const s = local.sync;
    if (!s?.jeton || !s.depot)
    {
        throw new Error("Synchronisation non configurée");
    }
    // The csv write would land on the state file, then the state write fails on its stale sha
    if (s.cheminCsv && s.cheminCsv.replace(/^\/+/, "") === s.cheminEtat.replace(/^\/+/, ""))
    {
        throw new Error("Le journal Snotra et le fichier d'état sont le même fichier : "
                      + "donne-leur deux chemins différents.");
    }
    await verifierPrive(s);
    const distantFichier = await lire(s, s.cheminEtat);
    let etat = local;
    if (distantFichier)
    {
        etat = fusionner(local, etatDepuis(distantFichier.contenu, local.creeLe));
    }
    let resume = "";
    if (s.cheminCsv)
    {
        const aExporter = etat.pesees.filter((p) => { return !p.exportee; });
        const vivantes = new Set(etat.pesees.map((p) => { return p.date; }));
        // XXX : tombstones of deleted weigh-ins are never pruned. One per deletion, that's
        // small, but a rule for when a device can forget them is still open
        const aRetirer = (etat.peseesRetirees ?? []).filter((x) => { return !x.horsCsv && !vivantes.has(x.date); });
        if (aExporter.length || aRetirer.length)
        {
            const csv = await lire(s, s.cheminCsv);
            const c = completerCsv(csv?.contenu ?? "", aExporter, aRetirer.map((x) => { return x.date; }));
            const parts: string[] = [];
            if (c.ajoutees.length)
            {
                parts.push(`add ${c.ajoutees.length}`);
            }
            if (c.corrigees.length)
            {
                parts.push(`correct ${c.corrigees.length}`);
            }
            if (c.retirees.length)
            {
                parts.push(`remove ${c.retirees.length}`);
            }
            if (parts.length)
            {
                await ecrire(s, s.cheminCsv, c.csv, csv?.sha, `data : ${parts.join(", ")} weigh-in(s) from the app`);
            }
            const faites = new Set(aExporter.map((p) => { return p.date; }));
            const sorties = new Set(aRetirer.map((x) => { return x.date; }));
            etat = { ...etat,
                     pesees: etat.pesees.map((p) => { return faites.has(p.date) ? { ...p, exportee: true } : p; }),
                     peseesRetirees: (etat.peseesRetirees ?? []).map((x) =>
                     {
                         return sorties.has(x.date) ? { ...x, horsCsv: true } : x;
                     }) };
            resume = `Journal Snotra : ${c.ajoutees.length} ajoutée(s), ${c.corrigees.length} corrigée(s), `
                   + `${c.retirees.length} retirée(s). `;
        }
    }
    // The token nver leaves the device
    const aPousser = JSON.stringify({ ...etat, sync: undefined } satisfies Etat, null, 1);
    // Skip commit if nothing changed on either side
    if (aPousser !== distantFichier?.contenu)
    {
        await ecrire(s, s.cheminEtat, aPousser, distantFichier?.sha, "data : sync app state");
    }
    etat = { ...etat, sync: { ...s, derniere: Date.now() } };
    return { etat, resume: resume + "État synchronisé." };
}


// New sync settings. A different repository, branch or csv receives the whole history : the
// exported flags described the old one. Stamped as edited, or a merge would bring back the
// Remote "exported" at equal maj
export function nouvelleDestination(etat: Etat, s: SyncGithub): Etat
{
    const avant = etat.sync;
    const ailleurs = avant?.depot !== s.depot || avant?.cheminCsv !== s.cheminCsv || avant?.branche !== s.branche;
    const maj = Date.now();
    const pesees = ailleurs ? etat.pesees.map((p) => { return { ...p, exportee: false, maj }; }) : etat.pesees;
    return { ...etat, pesees, sync: { ...s, derniere: avant?.derniere } };
}


// Read the Snotra journal back into weigh-ins, used once to seed the trend with
// the notebook history. They're marked exported since they come from the csv
export function lireCsv(csv: string): Pesee[]
{
    const n = (s: string) => { return s === "" ? undefined : Number(s); };
    // One weigh-in per day, the last line of the notebook wins : 3 lines of the same day
    // would weight that day 3 times in the 7 day mean
    const parJour = new Map<string, Pesee>();
    for (const l of lignesDe(csv))
    {
        const c = l.split(",");
        if (!estJour(c[0]))
        {
            continue;
        }
        const p = { date: c[0], poids: Number(c[1]), fat: n(c[2]), eau: n(c[3]), muscles: n(c[4]), os: n(c[5]),
                    maj: 0, exportee: true };
        if (Number.isFinite(p.poids) && p.poids >= POIDS_MIN && p.poids <= POIDS_MAX)
        {
            parJour.set(p.date, p);
        }
    }
    return [...parJour.values()].sort((a, b) => { return a.date.localeCompare(b.date); });
}


export async function lireCsvDistant(s: SyncGithub): Promise<string>
{
    const f = await lire(s, s.cheminCsv);
    if (!f)
    {
        throw new Error(`${s.cheminCsv} introuvable dans ${s.depot}`);
    }
    return f.contenu;
}
