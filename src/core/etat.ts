// State lifecycle : creation, settings, modes of a day, merge of 2 copies
import type { Etat, Jour, Mode, PeriodeMode, Projet, Reglages, Revision, Saga } from "./types";
import { BUDGET_DEFAUT, RECOMPENSES_DEFAUT, REGLAGES_DEFAUT } from "../config";

export function etatVide(creeLe: Jour): Etat
{
    return {
        version: 1,
        creeLe,
        entrees: [],
        pesees: [],
        mensurations: [],
        modes: [],
        projets: [],
        recompenses: RECOMPENSES_DEFAUT.map((r) => { return { ...r }; }),
        achats: [],
        sagas: [],
        budget: { ...BUDGET_DEFAUT, revisions: [] },
        succes: [],
        quetes: [],
        supprimes: [],
        reglages: {},
    };
}


// A JSON document read back as a state. What isn't a Saga state is refused, a field
// an older version didn't write yet takes its default
export function etatDepuis(json: string, aujour: Jour): Etat
{
    const brut: unknown = JSON.parse(json);
    const lu = (typeof brut === "object" && brut !== null ? brut : {}) as Partial<Etat>;
    if (lu.version !== 1 || !Array.isArray(lu.entrees))
    {
        throw new Error("ce n'est pas une sauvegarde Saga (version ou journal absent)");
    }
    return { ...etatVide(lu.creeLe ?? aujour), ...lu } as Etat;
}


export function reglages(etat: Etat): Reglages
{
    return { ...REGLAGES_DEFAUT, ...etat.reglages };
}

export function nouvelId(): string
{
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// The disruption covering a day, the most recently created one wins
export function periodeDu(etat: Etat, j: Jour): PeriodeMode | undefined
{
    let derniere: PeriodeMode | undefined;
    for (const m of etat.modes)
    {
        if (m.debut <= j && j <= m.fin)
        {
            derniere = m;
        }
    }
    return derniere;
}


export function modeDu(etat: Etat, j: Jour): Mode
{
    return periodeDu(etat, j)?.mode ?? "normal";
}

export function jourNormal(etat: Etat, j: Jour): boolean
{
    return modeDu(etat, j) === "normal";
}

// Union by id, deletions travel as tombstones, keyed records keep the newest
function unionId<T extends { id: string }>(a: T[], b: T[], morts: Set<string>,
    prefere: (x: T, y: T) => T = (x) => { return x; }): T[]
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
    return [...m.values()].filter((x) => { return !morts.has(x.id); });
}


function parDate(x: { date: Jour }, y: { date: Jour }): number
{
    return x.date.localeCompare(y.date);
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
    return fx >= fy ? x : y;
}


function unionDate<T extends { date: Jour; maj: number }>(a: T[], b: T[]): T[]
{
    const m = new Map<string, T>();
    for (const x of [...a, ...b])
    {
        const deja = m.get(x.date);
        // TODO : 2 devices editing the same weigh-in within one millisecond tie on maj and the
        // local copy wins without a look at the values. Rare enough so far, never arbitrated
        if (!deja || x.maj > deja.maj)
        {
            m.set(x.date, x);
        } 
    }
    return [...m.values()].sort(parDate);
}


// Merge the local copy with the remote one. Nothing recorded on either device
// is lost, which matters more than perfect conflict resolution for one user
export function fusionner(local: Etat, distant: Etat): Etat
{
    const morts = new Set([...local.supprimes, ...distant.supprimes]);
    // A weigh-in already sent to the Snotra journal on one side stays sent
    const exportees = new Set<Jour>();   
    for (const q of [...local.pesees, ...distant.pesees])
    {
        if (q.exportee)
        {
            exportees.add(q.date);
        }
    }
    const pesees = unionDate(local.pesees, distant.pesees).map((p) =>
    {
        return exportees.has(p.date) ? { ...p, exportee: true } : p;
    });
    // One revisoin per date, the 1st of the sorted pair is kept
    const derniere: Revision[] = [];
    for (const r of [...local.budget.revisions, ...distant.budget.revisions].sort(parDate))
    {
        if (!derniere.length || r.date !== derniere[derniere.length - 1].date)
        {
            derniere.push(r);
        }
    }
    const budget = derniere.length
        ? { plancher: derniere[derniere.length - 1].plancher,
            plafond: derniere[derniere.length - 1].plafond, revisions: derniere }
        : local.budget;
    const parNumero = new Map<number, Saga>();
    for (const s of distant.sagas)
    {
        parNumero.set(s.numero, s);
    }
    for (const s of local.sagas)
    {
        parNumero.set(s.numero, s);
    }
    return {
        ...distant,
        ...local,
        entrees: unionId(local.entrees, distant.entrees, morts)
            .sort((x, y) => { return (x.date + x.heure).localeCompare(y.date + y.heure); }),
        pesees,
        mensurations: unionDate(local.mensurations, distant.mensurations),
        modes: unionId(local.modes, distant.modes, morts),
        // The last edited copy wins : a setp utnicked or renamed must not come back
        projets: unionId(local.projets, distant.projets, morts, plusRecent),
        plaisirs: unionId(local.plaisirs ?? [], distant.plaisirs ?? [], morts),
        recompenses: unionId(local.recompenses, distant.recompenses, morts),
        achats: unionId(local.achats, distant.achats, morts),
        sagas: [...parNumero.values()].sort((x, y) => { return x.numero - y.numero; }),
        budget,
        succes: unionId(local.succes, distant.succes, new Set()),
        quetes: unionId(local.quetes, distant.quetes, morts),
        supprimes: [...morts],
        creeLe: local.creeLe < distant.creeLe ? local.creeLe : distant.creeLe,
    };
}
