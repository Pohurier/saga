// The goal of a day and what it unlocks : once every case is ticked, webnovels are free until the
// profile's end hour. Also what an unfinished day before still misses
import type { Entree, Etat, Jour, TacheJour } from "./types";
import { DEHORS_OBJECTIF_MIN, TACHES, XP } from "../config";
import { ajouterJours } from "./dates";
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


function lignes(etat: Etat, j: Jour): Entree[]
{
    const r = etat.entrees.filter((e) => { return e.date === j; });
    return r.sort((a, b) => { return (a.heure + a.id).localeCompare(b.heure + b.id); });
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


// HH:MM of the line that ticked the last case, null while the goal is open. Lines count from when they
// were typed : a chore noted at night for the afternoon unlocks at night
export function deblocageLecture(etat: Etat, j: Jour): string | null
{
    const r = new Releve();
    for (const e of lignes(etat, j))
    {
        r.lire(e);
        if (r.cases().every((c) => { return c.fait; }))
        {
            return e.heure;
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
    return debut !== null && debut <= heure && (fin === null || heure < fin);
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
