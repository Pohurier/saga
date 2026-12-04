// Shared projects of the private repository, one file each, read and written only when they differ
import type { Etat, ProjetCommun, SyncGithub } from "./types";
import { depotCommuns, fusionCommuns } from "./communs";
import { communsLus } from "./etat";
import { ecrire, EcritureRefusee, lire, lister } from "./github";


export const DOSSIER_COMMUNS = "data/saga/communs";


const ESSAIS = 4;


export function fichierCommun(p: ProjetCommun): string
{
    const { depot: _, ...contenu } = p;
    return JSON.stringify({ version: 1, ...contenu }, null, 1);
}

// Null for a damaged file, one of a newer version, or one renamed by hand
function communDepuis(contenu: string, id: string, depot: string): ProjetCommun | null
{
    try
    {
        const lu = JSON.parse(contenu);
        const p = lu?.version === 1 ? communsLus([lu], depot)[0] : undefined;
        return p?.id === id ? p : null;
    }
    catch (err)
    {
        console.warn(`Saga : projet commun ${id} illisible, fichier laissé tel quel`, err);
        return null;
    }
}


// The hash git give a file, compared with the listed one to skip the projects already in step
// Empty without crypto.subtle (plain http on the Wi-Fi), every file is then read
export async function empreinte(contenu: string): Promise<string>
{
    if (!globalThis.crypto?.subtle)
    {
        return "";
    }
    const corps = new TextEncoder().encode(contenu);
    const tete = new TextEncoder().encode(`blob ${corps.length}\0`);
    const tout = new Uint8Array(tete.length + corps.length);
    tout.set(tete);
    tout.set(corps, tete.length);
    const h = new Uint8Array(await crypto.subtle.digest("SHA-1", tout));  
    return Array.from(h, (o) => { return o.toString(16).padStart(2, "0"); }).join("");
}


// Read, merge, write. Someone else writing in between is a conflict (409, or 422 for a file born
// meanwhile) : start over from what they wrote, a bounded number of times
async function accorder(s: SyncGithub, id: string, ici: ProjetCommun | undefined): Promise<ProjetCommun | null>
{
    const chemin = `${DOSSIER_COMMUNS}/${id}.json`;
    for (let essai = 1; ; essai++)
    {
        const f = await lire(s, chemin);
        const labas = f ? communDepuis(f.contenu, id, depotCommuns(s)) : null;
        if (f && !labas)
        {
            return null;
        }
        const p = fusionCommuns(ici ? [ici] : [], labas ? [labas] : [])[0];
        // Created and removed before any sync : nobody else ever saw it
        if (!p || (!f && p.retire) || f?.contenu === fichierCommun(p))
        {
            return p ?? null;
        }
        try
        {
            await ecrire(s, chemin, fichierCommun(p), f?.sha, "data : sync shared project");
            return p;
        }
        catch (err)
        {
            const conflit = err instanceof EcritureRefusee && (err.statut === 409 || err.statut === 422);
            if (!conflit || essai >= ESSAIS)
            {
                throw err;
            }
        }
        // Uneven waits, or 2 phones in step would collide again
        await new Promise((suite) => { setTimeout(suite, 100 * essai + Math.random() * 200); });
    }
}


export interface Accord { copie: Pick<Etat, "communs">; illisibles: string[] }


export async function synchroniserCommuns(s: SyncGithub, etat: Etat): Promise<Accord>
{
    const tous = fusionCommuns(etat.communs ?? [], []);
    const ailleurs = tous.filter((p) => { return p.depot !== depotCommuns(s); });
    const ici = new Map(tous.filter((p) => { return !ailleurs.includes(p); }).map((p) => { return [p.id, p]; }));
    const labas = new Map<string, string>();
    for (const f of await lister(s, DOSSIER_COMMUNS))
    {
        const id = /^([a-z0-9]{1,40})\.json$/.exec(f.nom)?.[1];
        if (id)
        {
            labas.set(id, f.sha);
        }
    }
    const empreintes = new Map(await Promise.all([...ici].map(async ([id, p]) =>
    {
        return [id, await empreinte(fichierCommun(p))] as const;
    })));
    const illisibles: string[] = [];
    // One after the other, GitHub refuses parallel writes on a branch
    for (const id of new Set([...ici.keys(), ...labas.keys()]))
    {
        const p = ici.get(id);
        // Removed and without a file, nobody else has to hear about it
        const pareil = p && (labas.has(id) ? empreintes.get(id) === labas.get(id) : p.retire);
        if (pareil)
        {
            continue;
        }
        const accorde = await accorder(s, id, p);
        if (accorde)
        {
            ici.set(id, accorde);
        }
        else if (labas.has(id))
        {
            illisibles.push(id);
        }
    }
    const communs = fusionCommuns([...ici.values()], ailleurs);
    return { copie: communs.length || etat.communs ? { communs } : {}, illisibles };
}
