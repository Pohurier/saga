// Read-only views computed from the state - levels, treat budget, screen time
// weekly streaks and current saga without mutating anything
import type { Domaine, Etat, Jour, Plaisir, TacheJour } from "./types";
import { CIBLES_SEMAINE, PLAISIRS, RANGS, SAGA_SEMAINES, XP, type Accorde } from "../config";
import { ajouterJours, ecartJours, joursDe, lundi, mois } from "./dates";
import { jourNormal, reglages } from "./etat";
import { minutesTache } from "./regles";
import { deblocageLecture, finLecture } from "./objectif";

// XP and levels

export function xpTotal(etat: Etat): number
{
    let xp = 0;
    for (const e of etat.entrees)
    {
        xp += e.xp;
    }
    return xp;
}

export function xpParDomaine(etat: Etat): Record<Domaine, number>
{
    const r: Record<Domaine, number> = { corps: 0, foyer: 0, esprit: 0, forge: 0 };
    for (const e of etat.entrees) 
    {
        r[e.domaine] += e.xp;
    }
    return r;
}


export function xpEntre(etat: Etat, debut: Jour, fin: Jour): number
{
    let xp = 0;
    for (const e of etat.entrees)
    {
        if (e.date >= debut && e.date <= fin)
        {
            xp += e.xp;
        }
    }
    return xp;
}


// Level L is reached at 50 L (L - 1) XP (about 200 XP a day reaches level 30
// in 6 months, and early levels come fast to anchor the habit)
export function seuilNiveau(n: number): number
{
    return 50 * n * (n - 1);
}


export function niveau(xp: number): { niveau: number; dans: number; pour: number }
{
    // Closed form of 50 n (n - 1) <= xp, then nudged for rounding to avoid a loop on huge XP values
    // Capped where doubles still count units because at 1.1e34 a level minus one is the same number
    // and the nudge below would never end. 1e9 XP is millions of years of play
    const x = Number.isFinite(xp) ? Math.min(1e9, Math.max(0, xp)) : 0;
    let n = Math.max(1, Math.floor((1 + Math.sqrt(1 + x / 12.5)) / 2));
    while (n > 1 && x < seuilNiveau(n))
    {
        n--;
    }
    if (x >= seuilNiveau(n + 1))
    {
        n++;
    }
    return { niveau: n, dans: x - seuilNiveau(n), pour: seuilNiveau(n + 1) - seuilNiveau(n) };
}  

// The word in the profile's grammatical gender
export function accorde(etat: Etat, mot: Accorde): string
{
    return mot[reglages(etat).accord];
}


export function rang(etat: Etat, n: number): string
{
    return accorde(etat, [...RANGS].reverse().find((r) => { return n >= r.niveau; })!.titre);
}

// Gold

export function orGagne(etat: Etat): number
{
    let or = 0;
    for (const e of etat.entrees)
    {
        or += e.or;
    }
    return or;
}


export function orDisponible(etat: Etat): number
{
    let depense = 0;
    for (const a of etat.achats)
    {
        depense += a.prix;
    }
    return orGagne(etat) - depense;
}


export function orDuMois(etat: Etat, j: Jour): number
{
    const m = mois(j);
    let or = 0;
    for (const e of etat.entrees)
    {
        if (mois(e.date) === m)
        {
            or += e.or;
        }
    }
    return or;
}

export function euros(centimes: number): string
{
    return (centimes / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
}

// Treat budget

// Built-in treats followed by the ones the user added
export function catalogue(etat: Etat): Plaisir[]
{
    return [...PLAISIRS, ...(etat.plaisirs ?? [])];
}


export interface Budget
{
    plancher: number;
    plafond: number;
    gagnes: number;      // Earned this week by the gestures, above the floor
    total: number;
    utilises: number;
    restants: number;
    xpSemaine: number;
    xpProchain: number;  // XP still needed for the next earned treat, 0 at the ceiling
    jokerUtilise: boolean;
}

// WARN : weeks and days follow the phone clock. A weigh-in logged abroad, across a time zone
// can land on the neighbour day and shift a week edge
export function budget(etat: Etat, j: Jour): Budget
{
    const debut = lundi(j);
    const fin = ajouterJours(debut, 6);
    const { plancher, plafond } = etat.budget;
    const parPlaisir = reglages(etat).xpParPlaisir;
    const xpSemaine = xpEntre(etat, debut, fin);
    const gagnes = Math.min(plafond - plancher, Math.floor(xpSemaine / parPlaisir));
    const total = plancher + gagnes;
    // The cappuccino is a treat, the espresso stay free
    let utilises = 0;
    for (const e of etat.entrees)
    {
        if (e.date < debut || e.date > fin)
        {
            continue;
        }
        if (e.type === "plaisir")
        {
            utilises += e.cout;
        }
        else if (e.type === "cafe" && e.sorte === "cappuccino")
        {
            utilises += 1;
        }
    }
    const jokerUtilise = etat.entrees.some((e) => { return e.type === "joker" && mois(e.date) === mois(j); });
    return {
        plancher, plafond, gagnes, total, utilises,
        restants: total - utilises,
        xpSemaine,
        xpProchain: total >= plafond ? 0 : (gagnes + 1) * parPlaisir - xpSemaine,
        jokerUtilise,
    };
}

// Screen time

// libreDepuis : HH:MM the daily goal freed webnovels, null while it's open
export interface Ecrans
{
    base: number; gagne: number; utilise: number; restant: number; plafond: number; libreDepuis: string | null;
}

export function ecrans(etat: Etat, j: Jour): Ecrans
{
    const r = reglages(etat);
    const libreDepuis = deblocageLecture(etat, j);
    const fin = finLecture(etat);
    let brut = 0;
    let utilise = 0;
    for (const e of etat.entrees)
    {
        if (e.date !== j)
        {
            continue;
        }
        brut += e.gainEcran;
        // Reading done once the goal is met costs nothing, what came before it still counts
        const libre = e.type === "ecran" && e.quoi === "webnovel" && libreDepuis !== null && e.heure >= libreDepuis
            && (fin === null || e.heure < fin);
        if (e.type === "ecran" && !libre)
        {
            utilise += e.minutes;
        }
    }
    const gagne = Math.min(r.ecranPlafondGain, brut);
    return { base: r.ecranBase, gagne, utilise, restant: r.ecranBase + gagne - utilise,
             plafond: r.ecranBase + r.ecranPlafondGain, libreDepuis };
}

// Weekly streaks

function compteAutre(etat: Etat, j: Jour, cible: string): boolean
{
    return etat.entrees.some((e) =>
    {
        if (e.date !== j)
        {
            return false;
        }
        if (cible === "repas")
        {
            return e.type === "repas" && e.niveau !== "non";
        }
        return e.type === cible;
    });
}

const TACHES_JOUR: ReadonlySet<string> = new Set(["menage", "admin", "projet"]);

// A task validates the day from its threshold on, summed over the day
function compteJour(etat: Etat, j: Jour, cible: string): boolean
{
    if (TACHES_JOUR.has(cible))
    {
        return minutesTache(etat, j, cible as TacheJour) >= XP.tacheSeuilMin;
    }
    return compteAutre(etat, j, cible);
}


export type EtatSemaine = "reussie" | "neutre" | "manquee" | "en_cours";


export interface SemaineCible { debut: Jour; faits: number; attendus: number; etat: EtatSemaine }


// Scale target by the share of normal days because a disruption week is
// neutral and doesn't break the streak
// FIXME : a habit kept on a mode day doesn't fill the target, a week just at its threshold can turn
// from won to missed once a mode is declared over it. Never seen on real journals yet
export function semaineCible(etat: Etat, debut: Jour, cible: { id: string; jours: number }, aujour: Jour): SemaineCible
{
    const jours = joursDe(debut, ajouterJours(debut, 6));
    let normaux = 0;
    let faits = 0;
    for (const j of jours)
    {
        // A weigh-in during a trip neither raises the target nor fills it, and a day before the
        // app was installed expects nothing
        if (j >= etat.creeLe && jourNormal(etat, j))
        {
            normaux++;
            if (compteJour(etat, j, cible.id))
            {
                faits++;
            }
        }
    }
    const attendus = Math.ceil(cible.jours * normaux / 7);
    const finie = ajouterJours(debut, 6) < aujour;
    let e: EtatSemaine;
    if (faits >= attendus && attendus > 0)
    {
        e = "reussie";
    }
    else if (attendus === 0)
    {
        e = "neutre";
    }
    else
    {
        e = finie ? "manquee" : "en_cours";
    }
    return { debut, faits, attendus, etat: e };
}

export interface Serie { id: string; libelle: string; semaines: number; total: number; courante: SemaineCible }


// Compute weekly streak, skipping netural weeks and stopping only on a full miss
// The running total of successful weeks never decreases
export function series(etat: Etat, aujour: Jour): Serie[]
{
    // A clock set back before the creation day still leaves the current week to show
    const premier = etat.creeLe < aujour ? lundi(etat.creeLe) : lundi(aujour);
    const lundis: Jour[] = [];
    for (let l = premier; l <= lundi(aujour); l = ajouterJours(l, 7))
    {
        lundis.push(l);
    }
    return CIBLES_SEMAINE.map((c) =>
    {
        const etats = lundis.map((l) => { return semaineCible(etat, l, c, aujour); });
        let semaines = 0;
        for (let i = etats.length - 1; i >= 0; i--)
        {
            const e = etats[i].etat;
            if (e === "reussie")
            {
                semaines++;
            }
            else if (e === "manquee")
            {
                break;
            }
        }
        return { id: c.id, libelle: c.libelle, semaines,
                 total: etats.filter((e) => { return e.etat === "reussie"; }).length,
                 courante: etats[etats.length - 1] };
    });
}

// "never miss twice"

// Daily habits missed yesterday on a normal day and not yet done today
export function aNePasRater(etat: Etat, j: Jour): string[]
{
    const hier = ajouterJours(j, -1);
    if (!jourNormal(etat, hier) || !jourNormal(etat, j) || hier < etat.creeLe)
    {
        return [];
    }
    // Kept the day before yesterday, missed yesterday : the only case the comeback bonus pays
    // (rattrapage in regles.ts), the banner never promises one it won't give
    const avantHier = ajouterJours(j, -2);
    const rater: string[] = [];
    for (const c of CIBLES_SEMAINE)
    {
        if (c.id === "sport")
        {
            continue;
        }
        if (compteJour(etat, avantHier, c.id) && !compteJour(etat, hier, c.id) && !compteJour(etat, j, c.id))
        {
            rater.push(c.libelle); 
        }
    }
    return rater;
}

// The meal question is answered in the evening, often forgoten : the next day may still answer for
// the day before. Null once answered or before the state existed
export function repasEnAttente(etat: Etat, aujour: Jour): Jour | null
{
    const hier = ajouterJours(aujour, -1);
    if (hier < etat.creeLe)
    {
        return null;
    }
    const repondu = etat.entrees.some((e) => { return e.type === "repas" && e.date === hier; });
    return repondu ? null : hier;
}

// Sagas

// avant : the 1st saga hasn't begun yet, there's no day 1 to show
export interface InfoSaga { numero: number; debut: Jour; fin: Jour; jour: number; duree: number; avant: boolean }

// The sagas start on the set day, or else on the Monday of the week the app was installed
export function debutSagas(etat: Etat): Jour
{
    return reglages(etat).debutSagas ?? lundi(etat.creeLe);
}

export function sagaDu(etat: Etat, j: Jour): InfoSaga
{
    const depart = debutSagas(etat);
    const duree = SAGA_SEMAINES * 7;
    const ecart = ecartJours(depart, j);
    const numero = Math.max(1, Math.floor(ecart / duree) + 1);
    const debut = ajouterJours(depart, (numero - 1) * duree);
    return { numero, debut, fin: ajouterJours(debut, duree - 1),
             jour: Math.max(1, ecartJours(debut, j) + 1), duree, avant: j < depart };
}


export function bornesSaga(etat: Etat, numero: number): { debut: Jour; fin: Jour }
{
    const duree = SAGA_SEMAINES * 7;
    const debut = ajouterJours(debutSagas(etat), (numero - 1) * duree);
    return { debut, fin: ajouterJours(debut, duree - 1) };
}
