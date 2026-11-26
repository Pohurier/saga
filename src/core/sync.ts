// GitHub synchronisation through the contents API. The full state goes to a
// JSON file of a private repository, new weigh-ins are appended to the Snotra
// daily journal so the R analysis picks them up without retyping
import type { Etat, Pesee, SyncGithub } from "./types";
import { etatDepuis, fusionner } from "./etat";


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


async function lire(s: SyncGithub, chemin: string): Promise<Fichier | null>
{
    const url = urlApi(`/repos/${s.depot}/contents/${chemin}?ref=${encodeURIComponent(s.branche)}`);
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
    return { contenu: b64decode(j.content), sha: j.sha };
}


async function ecrire(s: SyncGithub, chemin: string, contenu: string, sha: string | undefined, message: string)
{
    const r = await fetch(urlApi(`/repos/${s.depot}/contents/${chemin}`), {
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
export function ligneCsv(p: Pesee): string
{
    return [p.date, f1(p.poids), f1(p.fat), f1(p.eau), f1(p.muscles), f1(p.os), "", "", "appli"].join(",");
}


// Append the weigh-ins the csv doesn't hold yet, keeping chronological order
export function completerCsv(csv: string, pesees: Pesee[]): { csv: string; ajoutees: string[] }
{
    // The notebook leaves rows of bare commas, they carry nothing
    const lignes = lignesDe(csv).filter((l) => { return l.trim() !== "" && !/^,+$/.test(l); });
    const entete = lignes.shift()
        ?? "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie";
    const presentes = new Set(lignes.map((l) => { return l.split(",")[0]; }));
    const nouvelles = pesees.filter((p) => { return !presentes.has(p.date); });
    const toutes = [...lignes, ...nouvelles.map(ligneCsv)];
    toutes.sort((a, b) => { return a.slice(0, 10).localeCompare(b.slice(0, 10)); });
    return { csv: [entete, ...toutes].join("\n") + "\n", ajoutees: nouvelles.map((p) => { return p.date; }) };
}

export async function synchroniser(local: Etat): Promise<{ etat: Etat; resume: string }>
{
    const s = local.sync;
    if (!s?.jeton || !s.depot)
    {
        throw new Error("Synchronisation non configurée");
    }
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
        if (aExporter.length) 
        {
            const csv = await lire(s, s.cheminCsv);
            const { csv: neuf, ajoutees } = completerCsv(csv?.contenu ?? "", aExporter);
            if (ajoutees.length)
            {
                await ecrire(s, s.cheminCsv, neuf, csv?.sha, `data : add ${ajoutees.length} weigh-in(s) from the app`);
            }
            const faites = new Set(aExporter.map((p) => { return p.date; }));
            etat = { ...etat, pesees: etat.pesees.map((p) => { return faites.has(p.date) ? { ...p,
                exportee: true } : p; }) };
            resume = `${ajoutees.length} pesée(s) ajoutée(s) au journal Snotra. `;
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


// Read the Snotra journal back into weigh-ins, used once to seed the trend with
// the notebook history. They're marked exported since they come from the csv
export function lireCsv(csv: string): Pesee[]
{
    const n = (s: string) => { return s === "" ? undefined : Number(s); };
    const pesees: Pesee[] = [];
    for (const l of lignesDe(csv))
    {
        if (!/^\d{4}-\d{2}-\d{2},/.test(l))
        {
            continue;
        }
        const c = l.split(",");
        const p = { date: c[0], poids: Number(c[1]), fat: n(c[2]), eau: n(c[3]), muscles: n(c[4]), os: n(c[5]),
                    maj: 0, exportee: true };
        if (Number.isFinite(p.poids) && p.poids > 0)
        {
            pesees.push(p);
        }
    }
    return pesees;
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
