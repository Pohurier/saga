// Weight trend - the scale is noisy (about 0.45 kg day to day) so judge only
// on 7 day means and a robust slope
import type { Jour, Pesee } from "./types";
import { ajouterJours, ecartJours } from "./dates";


export function dansFenetre(pesees: Pesee[], fin: Jour, jours: number): Pesee[]
{
    const debut = ajouterJours(fin, -(jours - 1));
    const f = pesees.filter((p) => { return p.date >= debut && p.date <= fin; });
    return f.sort((a, b) => { return a.date.localeCompare(b.date); });
}


export function moyenne7(pesees: Pesee[], fin: Jour): number | null
{
    const f = dansFenetre(pesees, fin, 7);
    if (f.length < 3)
    {
        return null;
    }
    let somme = 0;
    for (const p of f)
    {
        somme += p.poids;
    }
    return somme / f.length;
}

function mediane(v: number[]): number
{
    const s = [...v].sort((a, b) => { return a - b; });
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}


// Theil-Sen slope in kg per week (median of all pairwise slopes, insensitive to
// the odd water-retention day that would tilt a least-squares line)
export function pente(pesees: Pesee[], fin: Jour, jours: number, minPoints = 6): number | null
{
    const f = dansFenetre(pesees, fin, jours);
    if (f.length < minPoints)
    {
        return null;
    }
    const pentes: number[] = [];
    for (let i = 0; i < f.length; i++)
    {
        for (let k = i + 1; k < f.length; k++)
        {
            const dt = ecartJours(f[i].date, f[k].date);
            if (dt > 0)
            {
                pentes.push((f[k].poids - f[i].poids) / dt);
            }
        }
    }
    return pentes.length ? mediane(pentes) * 7 : null;
}

export type Zone = "rapide" | "vive" | "bande" | "douce" | "stable" | "hausse" | "inconnue";

// Classify a weekly slope - the reward stop at 1 kg/week and caution starts at 1.2
// (specification of the Snotra repository, D8)
export function zone(p: number | null): Zone
{
    if (p === null)
    {
        return "inconnue";
    }
    if (p < -1.2)
    {
        return "rapide";
    }
    if (p < -1)
    {
        return "vive";
    }
    if (p <= -0.5)
    {
        return "bande";
    }
    if (p <= -0.2)
    {
        return "douce";
    }
    if (p < 0.2)
    {
        return "stable";
    }
    return "hausse";
}

export const LIBELLE_ZONE: Record<Zone, string> = { 
    rapide: "Très rapide : ralentis un peu, on vise la durée",
    vive: "Un peu au-dessus de la bande : pas de bonus, rien d'inquiétant",
    bande: "Dans la bande 0,5-1 kg/sem",
    douce: "Ça descend doucement",
    stable: "Stable",
    hausse: "En hausse : regarde les gestes, pas la balance",
    inconnue: "Pas assez de pesées pour une tendance",
};

// Days the weight chart shows : it ends on the last weigh-in, not on today. Its markers take the same
// window, or one left of it would be listed and never drawn
export function fenetreCourbe(pesees: Pesee[], jours: number): { debut: Jour; fin: Jour } | null
{
    if (pesees.length < 2)
    {
        return null;
    }
    const fin = pesees[pesees.length - 1].date;
    return { debut: ajouterJours(fin, -(jours - 1)), fin };
}


// Straight-line projection usd for the target card
export function projection(depuis: number, pente: number, jours: number): number
{
    return depuis + pente * jours / 7;
}
