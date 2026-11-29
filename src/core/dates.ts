// Calendar helpers on local ISO dates. Strings compare in chronological order
import type { Jour } from "./types";


const deux = (n: number) => { return String(n).padStart(2, "0"); };


export function versJour(d: Date): Jour
{
    return `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())}`;
}


export function versDate(j: Jour): Date
{
    const [a, m, d] = j.split("-").map(Number);
    return new Date(a, m - 1, d, 12);   // Midday avoids daylight saving edges
}


export function aujourdhui(): Jour
{
    return versJour(new Date());
}


export function heureActuelle(): string
{
    const d = new Date();
    return `${deux(d.getHours())}:${deux(d.getMinutes())}`;
}

export function ajouterJours(j: Jour, n: number): Jour
{
    const d = versDate(j);
    d.setDate(d.getDate() + n);
    return versJour(d);
}


export function ecartJours(de: Jour, a: Jour): number
{
    return Math.round((versDate(a).getTime() - versDate(de).getTime()) / 86400000);
}

// Weeks start on Monday
export function lundi(j: Jour): Jour
{
    const jour = (versDate(j).getDay() + 6) % 7;
    return ajouterJours(j, -jour);
}

// Monday to Friday, the jours ouvrés of the punctuality card
export function ouvre(j: Jour): boolean
{
    const d = versDate(j).getDay();
    return d >= 1 && d <= 5;
}

export function joursDe(debut: Jour, fin: Jour): Jour[]
{
    const out: Jour[] = [];
    for (let j = debut; j <= fin; j = ajouterJours(j, 1))
    {
        out.push(j);
    }
    return out;
}  


export function mois(j: Jour): string
{
    return j.slice(0, 7);
}

const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août",
              "sept.", "oct.", "nov.", "déc."];
const JOURS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

// Format span in weeks because "0 semaines" for a target 3 days away reads like nothing left to do
export function dureeEnSemaines(jours: number): string
{
    if (jours < 7)
    {
        return "moins d'une semaine";
    }
    const n = Math.round(jours / 7);
    return n === 1 ? "1 semaine" : `${n} semaines`;
}


export function joli(j: Jour, avecJour = false): string
{
    const d = versDate(j);
    const base = `${d.getDate()} ${MOIS[d.getMonth()]}`;
    return avecJour ? `${JOURS[d.getDay()]} ${base}` : base;
}
