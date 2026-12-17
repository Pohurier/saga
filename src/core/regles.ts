// Scoring of a new journal line. Points are computed once, against what was
// already logged that day (caps, diminishing returns), then frozen on the line
import type { Domaine, Entree, Etat, Jour, TacheJour } from "./types";
import { GAIN_ECRAN, TACHES, XP } from "../config";
import { ajouterJours, heureActuelle, mois } from "./dates";
import { jourNormal, nouvelId, reglages } from "./etat";

// Caller input (type-specific fields plus the day)
type SansCalcul<T> = T extends Entree ? Omit<T, "id" | "heure" | "xp" | "or" | "gainEcran" | "domaine"> : never;
export type Brouillon = SansCalcul<Entree> & { heure?: string; domaine?: Domaine };

export function duJour<T extends Entree["type"]>(etat: Etat, j: Jour, type: T): Extract<Entree, { type: T }>[]
{
    return etat.entrees.filter((e) => { return e.date === j && e.type === type; }) as Extract<Entree, { type: T }>[];
}

function xpTache(minutes: number): number
{
    if (minutes >= XP.tachePleineMin)
    {
        return XP.tachePleine;
    }
    if (minutes >= XP.tacheSeuilMin)
    {
        return XP.tacheSeuil;
    }
    return 0;
}


function domaineDe(etat: Etat, b: Brouillon): Domaine 
{
    if (b.domaine)
    {
        return b.domaine;
    }
    switch (b.type)
    {
        case "tache": return TACHES[b.quoi].domaine;
        case "pomodoro": case "ponctuel": return "forge";
        case "yeux": case "dehors": case "ecran": case "defi": return "esprit";
        case "etape": case "projet_clos":
            return etat.projets.find((p) => { return p.id === b.projet; })?.domaine ?? "forge";
        default: return "corps";
    }
}

// XP and screen minutes a draft earns, given the rest of its day
export function bareme(etat: Etat, b: Brouillon): { xp: number; gainEcran: number }
{
    const j = b.date;
    switch (b.type)
    {
        case "pesee":
            return { xp: duJour(etat, j, "pesee").length ? 0 : XP.pesee, gainEcran: 0 };
        case "sport": {
            let deja = 0; 
            for (const e of duJour(etat, j, "sport"))
            {
                deja += e.xp;
            }
            const brut = Math.round(b.minutes * XP.sportParMinute[b.difficulte]);
            return { xp: Math.max(0, Math.min(brut, XP.sportMaxJour - deja)),
                     gainEcran: b.minutes >= 10 ? GAIN_ECRAN.sport : 0 };
        }
        case "tache": {
            const avant = minutesTache(etat, j, b.quoi);
            const xp = xpTache(avant + b.minutes) - xpTache(avant);
            const franchi = avant < XP.tacheSeuilMin && avant + b.minutes >= XP.tacheSeuilMin;
            return { xp, gainEcran: franchi ? GAIN_ECRAN.tache : 0 };
        }
        case "repas":
            return { xp: XP.repas[b.niveau], gainEcran: 0 };
        case "pomodoro": {
            const n = duJour(etat, j, "pomodoro").length;
            const xp = n < XP.pomodoroPleins ? XP.pomodoro : n < XP.pomodoroMax ? XP.pomodoroReduit : 0;
            return { xp, gainEcran: n < XP.pomodoroPleins ? GAIN_ECRAN.pomodoro : 0 };
        }
        case "ponctuel":
            return { xp: duJour(etat, j, "ponctuel").length ? 0 : XP.ponctuel, gainEcran: 0 };
        case "yeux":
            return { xp: duJour(etat, j, "yeux").length < XP.yeuxMax ? XP.yeux : 0, gainEcran: 0 };
        case "dehors": {
            const obj = reglages(etat).dehorsObjectif;
            let avant = 0;
            for (const e of duJour(etat, j, "dehors"))
            {
                avant += e.minutes;
            }
            return { xp: avant < obj && avant + b.minutes >= obj ? XP.dehors : 0, gainEcran: 0 };
        }
        case "etape": return { xp: XP.etape, gainEcran: 0 };
        case "projet_clos": return { xp: XP.projetClos, gainEcran: 0 };
        case "defi": return { xp: XP.defi, gainEcran: GAIN_ECRAN.defi };
        case "bonus": return { xp: 0, gainEcran: 0 };
        default: return { xp: 0, gainEcran: 0 };
    }
}

// Gold follows XP, within a monthly ceiling so the savings stay sutainable
export function orPour(etat: Etat, j: Jour, xp: number): number
{
    const r = reglages(etat);
    const m = mois(j);
    let dejaMois = 0;
    for (const e of etat.entrees)
    {
        if (mois(e.date) === m)
        {
            dejaMois += e.or;
        }
    }
    return Math.max(0, Math.min(Math.floor(xp / r.xpParCentime), r.plafondOrMois - dejaMois));
}

export function finaliser(etat: Etat, b: Brouillon, xpImpose?: number, gainImpose?: number): Entree
{
    const calc = xpImpose === undefined ? bareme(etat, b) : { xp: xpImpose, gainEcran: gainImpose ?? 0 };
    return {
        ...b,
        id: nouvelId(),
        heure: b.heure ?? heureActuelle(),
        xp: calc.xp,
        or: orPour(etat, b.date, calc.xp),
        gainEcran: calc.gainEcran,
        domaine: domaineDe(etat, b),
        ...(DATEES.has(b.type) ? { saisie: b.saisie ?? Date.now() } : {}),
    } as Entree;
}

// Lines that keep the moment they were typed : the meal for merges, the rest for the daily goal
// The settlement's bonuses don't, it writes them again at every opening
const DATEES: ReadonlySet<string> = new Set(["pesee", "repas", "sport", "dehors", "tache", "ecran"]);


// Daily habits watched by the "never miss twice" rule
function cleHabitude(e: Entree | Brouillon): string | null
{
    if (e.type === "pesee")
    {
        return e.type;
    }
    // A meal out of the plan doesn't keep the habit, the reminder banner reads it the same way
    if (e.type === "repas")
    {
        return e.niveau === "non" ? null : "repas";
    }
    if (e.type === "tache")
    {
        return "tache:" + e.quoi;
    }
    return null;
}


// A task counts from its 10 minute threshold, like the streaks and the reminders
function aDejaFait(etat: Etat, j: Jour, cle: string): boolean
{
    if (cle.startsWith("tache:"))
    {
        return minutesTache(etat, j, cle.slice(6) as TacheJour) >= XP.tacheSeuilMin;
    }
    return etat.entrees.some((e) => { return e.date === j && cleHabitude(e) === cle; });
}


// A comeback bonus leaves with the line that earned it, once the day no longer keeps the habit
export function retirerRattrapage(etat: Etat, ligne: Entree): Etat
{
    const cle = cleHabitude(ligne);
    if (!cle || aDejaFait(etat, ligne.date, cle))
    {
        return etat;
    }
    const k = `rattrapage:${cle}:${ligne.date}`;
    const morts = etat.entrees.filter((x) => { return x.type === "bonus" && x.cle === k; }).map((x) => { return x.id; });
    return morts.length ? { ...etat, entrees: etat.entrees.filter((x) => { return !morts.includes(x.id); }),
                            supprimes: [...etat.supprimes, ...morts] } : etat;
}


// Coming back right after a missed normal day earns a litle extra (C1, A4)
function rattrapage(etat: Etat, b: Brouillon): Brouillon | null
{
    const cle = cleHabitude(b);
    let bonus: Brouillon | null = null;
    // Today is kept by this very entry : for a task, only when it reaches the threshold
    const atteint = b.type !== "tache" || minutesTache(etat, b.date, b.quoi) + b.minutes >= XP.tacheSeuilMin;
    if (cle && atteint && !aDejaFait(etat, b.date, cle))
    {
        const hier = ajouterJours(b.date, -1);
        // Missed yesterday on a normal day, after keeping it the day before
        const manque = jourNormal(etat, hier) && !aDejaFait(etat, hier, cle);
        if (manque && aDejaFait(etat, ajouterJours(b.date, -2), cle))
        {
            bonus = { type: "bonus", date: b.date, cle: `rattrapage:${cle}:${b.date}`,
                      raison: "Jamais deux fois de suite : reprise dès le lendemain", domaine: domaineDe(etat, b) };
        }
    }
    return bonus;
}

const SANS_SURPRISE = new Set(["ecran", "plaisir", "joker", "cafe", "bonus"]);
// XXX : 1 in 12 is a guess. Check after a few sagas whether surprises still feel rare or
// have turned into an expected income
export const PROBA_SURPRISE = 1 / 12;


// Rare and transparent - at most one a day, optional for progress (A7)
function surprise(etat: Etat, b: Brouillon, hasard: () => number): Entree | null
{
    const dejaEue = () =>
    {
        return etat.entrees.some((e) => { return e.date === b.date && e.type === "bonus" &&
                                         e.cle.startsWith("surprise:"); });
    };
    let s: Entree | null = null;
    // Run the RNG draw last to avoid consuming randomness when the day already had a surprise
    if (!SANS_SURPRISE.has(b.type) && !dejaEue() && hasard() < PROBA_SURPRISE)
    {
        // Grant only remaining screen minutes under the daily cap, or XP if already full
        let gagnees = 0;
        for (const e of etat.entrees)
        {
            gagnees += e.date === b.date ? e.gainEcran : 0;
        }
        const minutes = Math.min(15, Math.max(0, reglages(etat).ecranPlafondGain - gagnees));
        const ecran = hasard() < 0.4 && minutes > 0;
        const xp = ecran ? 0 : 10 + Math.floor(hasard() * 3) * 10;
        s = finaliser(etat, {
            type: "bonus", date: b.date, cle: `surprise:${b.date}`,
            raison: ecran ? `Surprise : ${minutes} min d'écran offertes` : `Surprise : +${xp} XP`,
            domaine: domaineDe(etat, b),
        }, xp, ecran ? minutes : 0);
    }
    return s;
}


export interface Resultat { entrees: Entree[]; messages: string[] }


export function enregistrer(etat: Etat, b: Brouillon, hasard: () => number = Math.random): Resultat
{
    const principale = finaliser(etat, b);
    const out: Entree[] = [principale]; 
    const messages: string[] = [];
    const r = rattrapage(etat, b);
    const dejaAccorde = r?.type === "bonus" && etat.entrees.some((e) => { return e.type === "bonus" &&
        e.cle === r.cle; });
    if (r && r.type === "bonus" && !dejaAccorde)
    {
        // Its gold counts after the main line's, the monthly ceiling sees both
        out.push(finaliser({ ...etat, entrees: [...etat.entrees, principale] }, r, XP.rattrapage));
        messages.push(`+${XP.rattrapage} XP : jamais deux fois de suite`);
    }
    const s = surprise({ ...etat, entrees: [...etat.entrees, ...out] }, b, hasard);
    if (s && s.type === "bonus")
    {
        out.push(s);
        messages.push(s.raison);
    }
    return { entrees: out, messages };
}


// Lines whose points depend on what came before them the same day, a repeated pesée earns nothing
const RELATIFS: ReadonlySet<string> = new Set(["pesee", "sport", "tache", "pomodoro", "ponctuel", "yeux", "dehors"]);


// The day's relative lines scored again in the order they where made, after a deletion
// or a merge. Untouched state when no point moves. retiree : the deleted line, what it held
// may go to the lines of its kind left behind it, never more
const SANS_RELEVE: ReadonlySet<string> = new Set();

// Category sharing a freed daily cap (sport or a single chore)
function sorte(e: Entree): string
{
    return e.type === "tache" ? "tache:" + e.quoi : e.type;
}


// retirees free their gains to their kind, relevables are lines a merge just joined
export function rebaremer(etat: Etat, j: Jour, retirees: readonly Entree[] = [],
    relevables: ReadonlySet<string> = SANS_RELEVE): Etat
{
    const concerne = (e: Entree) => { return e.date === j && RELATIFS.has(e.type); };
    const libre = new Map<string, { xp: number; ecran: number; or: number }>();
    for (const r of retirees)
    {
        const l = libre.get(sorte(r)) ?? { xp: 0, ecran: 0, or: 0 };
        libre.set(sorte(r), { xp: l.xp + r.xp, ecran: l.ecran + r.gainEcran, or: l.or + r.or });
    }
    const ordre = etat.entrees.filter(concerne);
    ordre.sort((a, b) => { return (a.heure + a.id).localeCompare(b.heure + b.id); });
    let cours: Etat = { ...etat, entrees: etat.entrees.filter((e) => { return !concerne(e); }) };
    const refaites = new Map<string, Entree>();
    for (const e of ordre)
    {
        // Points go down to hold a cap, and up only by what a deleted line freed or for a line just
        // merged in : a setting loosened since never pays an old line what it didn't earn
        const bar = bareme(cours, e as unknown as Brouillon);
        const releve = relevables.has(e.id);
        const credit = libre.get(sorte(e)) ?? { xp: 0, ecran: 0, or: 0 };
        const calc = { xp: releve ? bar.xp : Math.min(bar.xp, e.xp + credit.xp),
                       gainEcran: releve ? bar.gainEcran : Math.min(bar.gainEcran, e.gainEcran + credit.ecran) };
        let or = e.or;
        if (calc.xp < e.xp)
        {
            or = Math.min(e.or, orPour(cours, j, calc.xp));
        }
        else if (calc.xp > e.xp)
        {
            or = Math.min(releve ? Infinity : e.or + credit.or, orPour(cours, j, calc.xp));
        }
        if (!releve)
        {
            libre.set(sorte(e), { xp: credit.xp - Math.max(0, calc.xp - e.xp),
                                  ecran: credit.ecran - Math.max(0, calc.gainEcran - e.gainEcran),
                                  or: credit.or - Math.max(0, or - e.or) });
        }
        const pareil = calc.xp === e.xp && calc.gainEcran === e.gainEcran && or === e.or;
        const neuve = pareil ? e : { ...e, xp: calc.xp, gainEcran: calc.gainEcran, or };
        if (!pareil)
        {
            refaites.set(e.id, neuve);
        }
        cours = { ...cours, entrees: [...cours.entrees, neuve] };
    }
    if (!refaites.size)
    {
        return etat;
    }
    return { ...etat, entrees: etat.entrees.map((e) => { return refaites.get(e.id) ?? e; }) };
}


// The gold of a month walked again in order after a merge : 2 devices that each filled
// half the ceiling end on it, not above. The XP stays, only the gold above the ceiling goes
export function replafonnerOr(etat: Etat, m: string): Etat
{
    const r = reglages(etat);
    const duMois = etat.entrees.filter((e) => { return mois(e.date) === m; });
    duMois.sort((a, b) => { return (a.date + a.heure + a.id).localeCompare(b.date + b.heure + b.id); });
    let cumul = 0;
    const refaites = new Map<string, Entree>();
    for (const e of duMois)
    {
        const or = Math.max(0, Math.min(e.or, r.plafondOrMois - cumul));
        cumul += or;
        if (or !== e.or)
        {
            refaites.set(e.id, { ...e, or });
        }
    }
    if (!refaites.size)
    {
        return etat;
    }
    return { ...etat, entrees: etat.entrees.map((e) => { return refaites.get(e.id) ?? e; }) };
}


export function minutesTache(etat: Etat, j: Jour, quoi: TacheJour): number
{
    let minutes = 0;
    for (const e of duJour(etat, j, "tache"))
    {
        if (e.quoi === quoi)
        {
            minutes += e.minutes;
        }
    }
    return minutes;
}
