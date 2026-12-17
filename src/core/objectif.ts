// The goal of a day and what it unlocks : once every case is ticked, webnovels are free until the
// profile's end hour. Also what an unfinished day before still misses
import type { Entree, Etat, Jour, TacheJour } from "./types";
import { DEHORS_OBJECTIF_MIN, TACHES, XP } from "../config";
import { ajouterJours, versJour } from "./dates";
import { jourNormal, reglages } from "./etat";


export interface Case { id: string; libelle: string; fait: boolean }

// XXX : all 3 chores a day is a bet, no day of the 1st weeks of use would have met it. Read how
// often it unlocks after a month, a reward never reached teaches nothing
const TACHES_OBJECTIF: TacheJour[] = ["menage", "admin", "projet"];


// What a run of journal lines has ticked so far, read in the order they were typed
class Releve
{
    pesee = false;
    repas = false;
    sport = 0;
    dehors = 0;
    taches: Record<TacheJour, number> = { menage: 0, admin: 0, projet: 0 };

    lire(e: Entree): void
    {
        switch (e.type)
        {
            case "pesee": this.pesee = true; break;
            // A "non" is noted too : the goal rewards looking at the day, not a perfect one
            case "repas": this.repas = true; break;
            case "sport": this.sport += e.minutes; break;
            case "dehors": this.dehors += e.minutes; break;
            case "tache": this.taches[e.quoi] += e.minutes; break;
            default: break;
        }
    }

    tache(q: TacheJour): boolean
    {
        return this.taches[q] >= XP.tacheSeuilMin;
    }

    bouge(): boolean
    {
        return this.sport > 0 || this.dehors >= DEHORS_OBJECTIF_MIN;
    }

    cases(): Case[]
    {
        return [
            { id: "pesee", libelle: "Pesée", fait: this.pesee },
            { id: "repas", libelle: "Repas noté", fait: this.repas },
            ...TACHES_OBJECTIF.map((q) => { return { id: q, libelle: TACHES[q].libelle, fait: this.tache(q) }; }),
            { id: "bouge", libelle: `Sport ou ${DEHORS_OBJECTIF_MIN} min dehors`, fait: this.bouge() },
        ];
    }
}


// Typed after its own day, from the Hier view or a meal answered the next morning. A line older than
// the saisie field was typed on its day
export function saisieTardive(e: Entree): boolean
{
    return e.saisie !== undefined && versJour(new Date(e.saisie)) > e.date;
}

// Typing order : the day's own lines by hour, the id (it starts with its creation instant) settling
// a minute, then the late ones
function rang(e: Entree): string
{
    return (saisieTardive(e) ? "1" : "0") + e.heure + e.id;
}

function lignes(etat: Etat, j: Jour): Entree[]
{
    const r = etat.entrees.filter((e) => { return e.date === j; });
    return r.sort((a, b) => { return rang(a).localeCompare(rang(b)); });
}

function releve(etat: Etat, j: Jour): Releve
{
    const r = new Releve();
    for (const e of lignes(etat, j))
    {
        r.lire(e);
    }
    return r;
}


export function objectifDuJour(etat: Etat, j: Jour): { cases: Case[]; atteint: boolean }
{
    const cases = releve(etat, j).cases();
    return { cases, atteint: cases.every((c) => { return c.fait; }) };
}


// The line that ticked the last case, null while the goal is open. Lines count from when they were
// typed : a chore noted at night unlocks at night, one typed the day after never frees that day
export function deblocageLecture(etat: Etat, j: Jour): Entree | null
{
    const r = new Releve();
    for (const e of lignes(etat, j))
    {
        r.lire(e);
        if (r.cases().every((c) => { return c.fait; }))
        {
            return saisieTardive(e) ? null : e;
        }
    }
    return null;
}


// The end hour of free reading, null for midnight. One set in the morning, 00:00 or 01:00, means the
// night : the day stops at midnight all the same
export function finLecture(etat: Etat): string | null
{
    const fin = reglages(etat).finLectureLibre;
    return fin !== null && fin >= "12:00" ? fin : null;
}


// Free reading at this hour of the day : unlocked already, and before the end hour when one is set
export function lectureLibre(etat: Etat, j: Jour, heure: string): boolean
{
    const debut = deblocageLecture(etat, j);
    const fin = finLecture(etat);
    return debut !== null && debut.heure <= heure && (fin === null || heure < fin);
}


// A webnovel line that costs nothing : typed on its day after the unlocking line, before the end hour
// Reading noted the day after can't prove it fell inside the window
export function lueLibrement(e: Entree, debut: Entree | null, fin: string | null): boolean
{
    return e.type === "ecran" && e.quoi === "webnovel" && debut !== null && !saisieTardive(e)
        && rang(e) > rang(debut) && (fin === null || e.heure < fin);
}


// Milliseconds until free reading stops at the profile's end hour, null when it isn't running or when
// midnight ends it : the app redraws at midnight already
export function delaiFinLecture(etat: Etat, j: Jour, maintenant: Date): number | null
{
    const fin = finLecture(etat);
    const heure = `${String(maintenant.getHours()).padStart(2, "0")}:${String(maintenant.getMinutes()).padStart(2, "0")}`;
    if (fin === null || !lectureLibre(etat, j, heure))
    {
        return null;
    }
    const [h, m] = fin.split(":").map(Number);
    const echeance = new Date(maintenant);
    echeance.setHours(h, m, 0, 0);
    return Math.max(0, echeance.getTime() - maintenant.getTime());
}


// The essentials a day still misses : a weigh-in, the meal, one chore, some moving
export function essentielsManquants(etat: Etat, j: Jour): string[]
{
    const r = releve(etat, j);
    const manque: string[] = [];
    if (!r.pesee)
    {
        manque.push("pesée");
    }
    if (!r.repas)
    {
        manque.push("repas");
    }
    if (!TACHES_OBJECTIF.some((q) => { return r.tache(q); }))
    {
        manque.push("une tâche");
    }
    if (!r.bouge())
    {
        manque.push("sport ou dehors");
    }
    return manque;
}


// The day before, to open at the first opening of a day, when it misses an essential. A disruption
// day expected nothing and a day before the state existed holds nothing to complete
export function veilleAOuvrir(etat: Etat, aujour: Jour): Jour | null
{
    const hier = ajouterJours(aujour, -1);
    if (hier < etat.creeLe || !jourNormal(etat, hier))
    {
        return null;
    }
    return essentielsManquants(etat, hier).length ? hier : null;
}
