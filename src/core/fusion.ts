// Merge of 2 copies of the state, from 2 devices or 2 tabs of the same one
import type { Entree, Etat, Jour, Pesee, PeseeRetiree, Projet, Quete, Revision, Saga } from "./types";
import { rebaremer, replafonnerOr } from "./regles";
import { PREFIXE_QUETE } from "./reglement";
import { mois } from "./dates";

// An achievement is never taken back, no tombstone applies to it
const AUCUN_MORT: ReadonlySet<string> = new Set(); 


// JSON with the keys sorted at every level : a record typed in a form and the same record read
// back from the file differ only by key order, they must count as one copy
function cle(x: unknown): string
{
    return JSON.stringify(x, (_, v: unknown) =>
    {
        if (!v || typeof v !== "object" || Array.isArray(v))
        {
            return v;
        }
        return Object.fromEntries(Object.entries(v).sort(([a], [b]) => { return a < b ? -1 : a > b ? 1 : 0; }));
    });
}

function parCle(x: unknown, y: unknown): number
{
    const a = cle(x);
    const b = cle(y);
    return a < b ? -1 : a > b ? 1 : 0;
}

// Union by id, deletions travel as tombstones, keyd records keep the preferred copy
// Of 2 different copies, the same one whichever device merges : the smaller JSON. Every tie
// of the merge goes through it and fusionner(a, b) writes the file of fusionner(b, a)
export function canon<T>(x: T, y: T): T
{
    return parCle(x, y) <= 0 ? x : y;
}

function parId<T extends { id: string }>(x: T, y: T): number
{
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
}

function unionId<T extends { id: string }>(a: T[], b: T[], morts: ReadonlySet<string>,
    prefere: (x: T, y: T) => T = canon): T[]
{
    const m = new Map<string, T>();
    for (const x of a)
    {
        m.set(x.id, x);
    }
    for (const y of b)
    {
        m.set(y.id, m.has(y.id) ? prefere(m.get(y.id)!, y) : y);
    }
    // Sorted by id. The ids start with their creation time and keep the order of creation
    return [...m.values()].filter((x) => { return !morts.has(x.id); }).sort(parId);
}


function parDate(x: { date: Jour }, y: { date: Jour }): number
{
    return x.date.localeCompare(y.date);
}


// The copy edited last, the local one on a tie
function plusNeuf<T extends { maj?: number }>(x: T, y: T): T
{
    const mx = x.maj ?? 0;
    const my = y.maj ?? 0;
    return mx !== my ? (my > mx ? y : x) : canon(x, y);
}


// A project edited last wins, at equal edit time the one with more steps done
function plusRecent(x: Projet, y: Projet): Projet
{
    const mx = x.maj ?? 0;
    const my = y.maj ?? 0;
    if (mx !== my)
    {
        return mx > my ? x : y;
    }
    let fx = 0;
    let fy = 0;
    for (const e of x.etapes)
    {
        if (e.faite)
        {
            fx++;
        }
    }
    for (const e of y.etapes)
    {
        if (e.faite)
        {
            fy++;
        }
    }
    return fx !== fy ? (fx > fy ? x : y) : canon(x, y);
}


// Take title and closing from the newest copy and merge steps one by one because a step
// ticked on each device stays ticked on both. A step never touched counts as the oldest, a tie
// goes to the newest project copy
function fusionProjet(x: Projet, y: Projet): Projet
{
    const tete = plusRecent(x, y);
    const etapes = new Map(x.etapes.map((e) => { return [e.id, e]; }));
    for (const e of y.etapes)
    {
        const ici = etapes.get(e.id);
        const ay = e.maj ?? 0;
        const ax = ici?.maj ?? 0;
        if (!ici || ay > ax || (ay === ax && tete === y))
        {
            etapes.set(e.id, e);
        }
    }
    return { ...tete, etapes: [...etapes.values()].sort(parId) };
}


// One record per day, the newest wins. combine sees the winner and the loser of each clash
function unionDate<T extends { date: Jour; maj: number }>(a: T[], b: T[],
    combine: (gagnant: T, perdant: T) => T = (g) => { return g; }): T[] 
{
    const m = new Map<string, T>();
    for (const x of [...a, ...b])
    {
        const deja = m.get(x.date);
        if (!deja)
        {
            m.set(x.date, x);
        }
        else
        {
            // When 2 devices edit within the same millisecond both keep the canonical copy
            const g = x.maj !== deja.maj ? (x.maj > deja.maj ? x : deja) : canon(deja, x);
            m.set(x.date, combine(g, g === x ? deja : x));
        }
    }
    return [...m.values()].sort(parDate);
}


const MESURES = ["poids", "fat", "eau", "muscles", "os"] as const; 


// Same values on both sides : the export already made holds. Different values : one copy of
// the pesée may have reached the csv before its sync failed. The winner go out again and
// the csv ends on it, rewriting an identical line costs noting
function memePesee(g: Pesee, p: Pesee): Pesee
{
    const memes = MESURES.every((k) => { return g[k] === p[k]; }); 
    if (!memes) 
    {
        const { exporteeVers: _, ...reste } = g;
        return reste;
    }
    return g.exporteeVers || !p.exporteeVers ? g : { ...g, exporteeVers: p.exporteeVers };
}


// Compute the newest timestamp a tombstone deletes, falling back to maj before
// visee existed
export function limite(r: PeseeRetiree): number
{
    return r.visee ?? r.maj;
}


// The day's weigh-in taken out, its tombstone naming the copy it deleted
export function retirerPesee(e: Etat, date: Jour, maintenant: number): Etat
{
    const visee = e.pesees.find((p) => { return p.date === date; })?.maj;
    const retraits = (e.peseesRetirees ?? []).filter((r) => { return r.date !== date; });
    return { ...e, pesees: e.pesees.filter((p) => { return p.date !== date; }),
             peseesRetirees: [...retraits, { date, maj: maintenant, ...(visee !== undefined ? { visee } : {}) }] };
}


// Keep the highest deleted timestamp across tombstones to stop a 3rd device from
// resurrecting an older copy
function memeRetrait(g: PeseeRetiree, p: PeseeRetiree): PeseeRetiree
{
    const visee = Math.max(limite(g), limite(p));
    const horsCsv = g.horsCsv || (g.maj === p.maj && p.horsCsv);
    return { ...g, visee, ...(horsCsv ? { horsCsv: true } : {}) };
}


// Lines standing for one event of the day, whichever device recrded it
function evenement(e: Entree): string | null
{
    switch (e.type)
    {
        case "bonus": return "bonus:" + e.cle;
        case "defi": return `defi:${e.saga}:${e.defi}`;
        case "pesee": return "pesee:" + e.date;
        case "ponctuel": return "ponctuel:" + e.date;
        case "repas": return "repas:" + e.date;
        case "etape": return "etape:" + e.etape;
        case "projet_clos": return "clos:" + e.projet;
        default: return null;
    }
}


// WARN : the meal answer kept is the latest by clock time, a phone with a wrong clock
// win every time. Never seen, never arbitrated

// One line per event : the 1st one made is kept, the latest "Repas du jour" answer
// Both devices pick the same line, they converge without a tombstone
function dedoublonner(entrees: Entree[]): Entree[]
{
    const garde = new Map<string, Entree>();
    for (const e of entrees)
    {
        const k = evenement(e);
        if (k === null)
        {
            continue;
        }
        const deja = garde.get(k);
        const cle = (x: Entree) => { return x.date + x.heure + x.id; };
        if (!deja)
        {
            garde.set(k, e);
        } 
        else if (e.type === "repas" ? cle(e) > cle(deja) : e.id < deja.id)
        {
            garde.set(k, e);
        }
    }
    return entrees.filter((e) => 
    {
        const k = evenement(e);
        return k === null || garde.get(k) === e;
    });
}


interface AReviser { retirees: Entree[]; relevables: Set<string> }

// Days whose points are walked again after the merge. Lines deleted on one side free what they
// held, lines each device brought the same day are scored on the joined day, and a line scored
// differently on each side is settled whichever side merges
function joursARevoir(local: Etat, distant: Etat, morts: ReadonlySet<string>): [Jour, AReviser][]
{
    const jours = new Map<Jour, AReviser>();
    const jour = (j: Jour) =>
    {
        const r = jours.get(j) ?? { retirees: [], relevables: new Set<string>() };
        jours.set(j, r);
        return r;
    };
    // Deduplicate dead lines by canonical copy to free the exact same points on both devices
    const mortes = new Map<string, Entree>();
    for (const e of [...local.entrees, ...distant.entrees])
    {
        if (morts.has(e.id))
        {
            const deja = mortes.get(e.id);
            mortes.set(e.id, deja ? canon(deja, e) : e);
        }
    }
    for (const e of [...mortes.values()].sort(parId))
    {
        jour(e.date).retirees.push(e);
    }
    const ici = new Map(local.entrees.map((e) => { return [e.id, e]; }));
    const labas = new Map(distant.entrees.map((e) => { return [e.id, e]; }));
    const seuls = (de: Etat, autre: Map<string, Entree>) =>
    {
        return de.entrees.filter((e) => { return !autre.has(e.id) && !morts.has(e.id); });
    };
    const seulsIci = seuls(local, labas);
    const seulsLabas = seuls(distant, ici);
    const joursIci = new Set(seulsIci.map((e) => { return e.date; }));
    const joursLabas = new Set(seulsLabas.map((e) => { return e.date; }));
    for (const e of [...seulsIci, ...seulsLabas])
    {
        if (joursIci.has(e.date) && joursLabas.has(e.date))
        {
            jour(e.date).relevables.add(e.id);
        }
    }
    for (const e of distant.entrees)
    {
        const autre = ici.get(e.id);
        if (autre && (autre.xp !== e.xp || autre.or !== e.or || autre.gainEcran !== e.gainEcran))
        {
            jour(e.date);
        }
    }
    // Days go in date order whichever side merges. A day scored again reads the days before it
    return [...jours.entries()].sort(([a], [b]) => { return a.localeCompare(b); });
}


function fusionSagas(local: Saga[], distant: Saga[], morts: Set<string>): Saga[]
{
    const parNumero = new Map<number, Saga>();
    for (const s of local)
    {
        parNumero.set(s.numero, s);
    }
    for (const s of distant)
    {
        const ici = parNumero.get(s.numero);
        parNumero.set(s.numero, ici ? { ...ici, defis: unionId(ici.defis, s.defis, morts) } : s);
    }
    return [...parNumero.values()]
        .map((s) => { return { ...s, defis: s.defis.filter((d) => { return !morts.has(d.id); }) }; })
        .sort((x, y) => { return x.numero - y.numero; });
}


// A backup file merged in by hand. Like a sync, another profile's state is never poured into this one
export function importerSauvegarde(ici: Etat, lu: Etat): Etat
{
    const qui = ici.sync?.profil ?? ici.profil;
    if (lu.profil && qui && lu.profil !== qui)
    {
        throw new Error(`sauvegarde du profil ${lu.profil}, pas de ${qui} : rien n'est importé`);
    }
    return fusionner(ici, lu);
}


// Merge the local copy with the remote one. Nothing recorded on either device is lost
// edited records keep their newest copy, and a merged day still respects its caps
export function fusionner(local: Etat, distant: Etat): Etat
{
    const morts = new Set([...local.supprimes, ...distant.supprimes]);
    const retraits = unionDate(local.peseesRetirees ?? [], distant.peseesRetirees ?? [], memeRetrait);
    const retireLe = new Map(retraits.map((r) => { return [r.date, limite(r)]; }));
    const pesees = unionDate(local.pesees, distant.pesees, memePesee).filter((p) =>
    {
        return p.maj > (retireLe.get(p.date) ?? -1);
    });
    // One revision per date is kept. It's the canonical one of the day whichever side brought it
    const revisions: Revision[] = [];
    const toutes = [...local.budget.revisions, ...distant.budget.revisions];
    for (const r of toutes.sort((x, y) => { return parDate(x, y) || parCle(x, y); }))
    {
        if (!revisions.length || r.date !== revisions[revisions.length - 1].date)
        {
            revisions.push(r);
        }
    }
    const budgetNeuf = plusNeuf(local.budget, distant.budget);
    const majIci = local.reglagesMaj ?? 0;
    const majLabas = distant.reglagesMaj ?? 0;
    const reglagesDistants = majIci !== majLabas ? majLabas > majIci
        : canon(local.reglages, distant.reglages) !== local.reglages;
    // One comeback quest per starting day is kept. Each device opened its own with its own id
    const parDebut = new Map<Jour, Quete>();
    for (const q of unionId(local.quetes, distant.quetes, morts))
    {
        const deja = parDebut.get(q.debut);
        if (!deja || q.id < deja.id)
        {
            parDebut.set(q.debut, q);
        }
    }
    const quetes = [...parDebut.values()].sort((x, y) => { return x.debut.localeCompare(y.debut); });
    const gardees = new Set(quetes.map((q) => { return PREFIXE_QUETE + q.id; }));
    const entrees = dedoublonner(unionId(local.entrees, distant.entrees, morts))
        .filter((e) => { return e.type !== "bonus" || !e.cle.startsWith(PREFIXE_QUETE) || gardees.has(e.cle); })
        .sort((x, y) => { return (x.date + x.heure + x.id).localeCompare(y.date + y.heure + y.id); });
    // Field by field, in the order etatDepuis reads them back : a spread of both copies orders the
    // keys after the side merging, and 2 tabs comparing their merges would rewrite the storage
    let fusion: Etat = {
        version: 1,
        creeLe: local.creeLe < distant.creeLe ? local.creeLe : distant.creeLe,
        entrees,
        pesees,
        mensurations: unionDate(local.mensurations, distant.mensurations),
        modes: unionId(local.modes, distant.modes, morts, plusNeuf),
        // Keep the last edited copy - a step unticked or renamed must not come back
        projets: unionId(local.projets, distant.projets, morts, fusionProjet),
        recompenses: unionId(local.recompenses, distant.recompenses, morts),
        achats: unionId(local.achats, distant.achats, morts),
        sagas: fusionSagas(local.sagas, distant.sagas, morts),
        budget: { plancher: budgetNeuf.plancher, plafond: budgetNeuf.plafond, revisions, maj: budgetNeuf.maj },
        succes: unionId(local.succes, distant.succes, AUCUN_MORT),
        quetes,
        supprimes: [...morts].sort(),
        reglages: reglagesDistants ? distant.reglages : local.reglages,
        peseesRetirees: retraits,
        reglagesMaj: reglagesDistants ? distant.reglagesMaj : local.reglagesMaj,
        profil: local.profil ?? distant.profil,
        plaisirs: unionId(local.plaisirs ?? [], distant.plaisirs ?? [], morts),
        sync: local.sync ?? distant.sync,
    };
    // Reconcile points with merged projects when a step is unticked on one device
    // or a project is reopened and loses its closing line
    const faites = new Set<string>();
    const clos = new Set<string>();
    for (const p of fusion.projets)
    {
        if (p.clos)
        {
            clos.add(p.id);
        }
        for (const s of p.etapes)
        {
            if (s.faite)
            {
                faites.add(s.id);
            }
        }
    }
    fusion = { ...fusion, entrees: fusion.entrees.filter((e) =>
    {
        const connu = fusion.projets.some((p) => { return p.id === (e as { projet?: string }).projet; });
        if (e.type === "etape")
        {
            return !connu || faites.has(e.etape);
        }
        return e.type !== "projet_clos" || !connu || clos.has(e.projet);
    }) };
    const aRevoir = new Set<string>();
    for (const [j, r] of joursARevoir(local, distant, morts))
    {
        fusion = rebaremer(fusion, j, r.retirees, r.relevables);
        aRevoir.add(mois(j));
    }
    // Enforce the monthly gold ceiling when 2 devices each fill part of it on different days
    const ici = new Set(local.entrees.map((e) => { return e.id; }));
    const labas = new Set(distant.entrees.map((e) => { return e.id; }));
    const moisIci = new Set(local.entrees.filter((e) => { return !labas.has(e.id); })
        .map((e) => { return mois(e.date); }));
    for (const e of distant.entrees)
    {
        if (!ici.has(e.id) && moisIci.has(mois(e.date)))
        {
            aRevoir.add(mois(e.date));
        }
    }
    for (const m of [...aRevoir].sort())
    {
        fusion = replafonnerOr(fusion, m);
    }
    return fusion;
}
