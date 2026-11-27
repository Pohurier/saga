// Merge of 2 copies of the state, from 2 devices or 2 tabs of the same one
import type { Entree, Etat, Jour, Pesee, PeseeRetiree, Projet, Quete, Revision, Saga } from "./types";
import { rebaremer, replafonnerOr } from "./regles";
import { PREFIXE_QUETE } from "./reglement";
import { mois } from "./dates";

// An achievement is never taken back, no tombstone applies to it
const AUCUN_MORT: ReadonlySet<string> = new Set(); 


// Union by id, deletions travel as tombstones, keyd records keep the preferred copy
function unionId<T extends { id: string }>(a: T[], b: T[], morts: ReadonlySet<string>,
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


// The copy edited last, the local one on a tie
function plusNeuf<T extends { maj?: number }>(x: T, y: T): T
{
    return (y.maj ?? 0) > (x.maj ?? 0) ? y : x;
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
    return { ...tete, etapes: [...etapes.values()] };
}


// One record per day, the newest wins. combine sees the winner and the loser of each clash
function unionDate<T extends { date: Jour; maj: number }>(a: T[], b: T[],
    combine: (gagnant: T, perdant: T) => T = (g) => { return g; }): T[] 
{
    const m = new Map<string, T>();
    for (const x of [...a, ...b])
    {
        const deja = m.get(x.date);
        // TODO : 2 devices editing the same weigh-in within one millisecond tie on maj and the
        // local ocpy wins without a look at the values. Rare enough so far, never arbitrated
        if (!deja)
        {
            m.set(x.date, x);
        }
        else 
        {
            m.set(x.date, x.maj > deja.maj ? combine(x, deja) : combine(deja, x)); 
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


function memeRetrait(g: PeseeRetiree, p: PeseeRetiree): PeseeRetiree
{
    return g.maj !== p.maj || g.horsCsv || !p.horsCsv ? g : { ...g, horsCsv: true }; 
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


// Days where each copy brought lines the other didn't had : their caps are checked again
function joursCroises(local: Etat, distant: Etat): Jour[]
{
    const ici = new Set(local.entrees.map((e) => { return e.id; }));
    const labas = new Set(distant.entrees.map((e) => { return e.id; }));
    const seulsIci = new Set<Jour>();
    for (const e of local.entrees)
    {
        if (!labas.has(e.id))
        {
            seulsIci.add(e.date);
        }
    }
    const jours = new Set<Jour>();
    const parId = new Map(local.entrees.map((e) => { return [e.id, e]; }));
    for (const e of distant.entrees)
    {
        // The same line scored differently on each side : one copy was capped by an earlier
        // merge, the other not yet. The day is scored again whichever side merges
        const autre = parId.get(e.id);
        if (autre && (autre.xp !== e.xp || autre.or !== e.or || autre.gainEcran !== e.gainEcran))
        {
            jours.add(e.date);
        }
        if (!ici.has(e.id) && seulsIci.has(e.date)) 
        {
            jours.add(e.date);
        }
    }
    return [...jours];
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


// Merge the local copy with the remote one. Nothing recorded on either device is lost
// edited records keep their newest copy, and a merged day still respects its caps
export function fusionner(local: Etat, distant: Etat): Etat
{
    const morts = new Set([...local.supprimes, ...distant.supprimes]);
    const retraits = unionDate(local.peseesRetirees ?? [], distant.peseesRetirees ?? [], memeRetrait);
    const retireLe = new Map(retraits.map((r) => { return [r.date, r.maj]; }));
    const pesees = unionDate(local.pesees, distant.pesees, memePesee).filter((p) =>
    {
        return p.maj > (retireLe.get(p.date) ?? -1);
    });
    // One revision per date, the 1st of the sorted pair is kept
    const revisions: Revision[] = [];
    for (const r of [...local.budget.revisions, ...distant.budget.revisions].sort(parDate))
    {
        if (!revisions.length || r.date !== revisions[revisions.length - 1].date)
        {
            revisions.push(r);
        }
    }
    const budget = { ...plusNeuf(local.budget, distant.budget), revisions };
    const reglagesDistants = (distant.reglagesMaj ?? 0) > (local.reglagesMaj ?? 0);
    // One comebck quest per starting day : each device opened its own with its own id
    const parDebut = new Map<Jour, Quete>();   
    for (const q of unionId(local.quetes, distant.quetes, morts))
    {
        const deja = parDebut.get(q.debut);  
        if (!deja || q.id < deja.id)
        {
            parDebut.set(q.debut, q);
        }
    }
    const quetes = [...parDebut.values()];
    const gardees = new Set(quetes.map((q) => { return PREFIXE_QUETE + q.id; }));
    const entrees = dedoublonner(unionId(local.entrees, distant.entrees, morts))
        .filter((e) => { return e.type !== "bonus" || !e.cle.startsWith(PREFIXE_QUETE) || gardees.has(e.cle); })
        .sort((x, y) => { return (x.date + x.heure).localeCompare(y.date + y.heure); });
    let fusion: Etat = {
        ...distant,
        ...local,
        entrees,
        pesees,
        peseesRetirees: retraits,
        mensurations: unionDate(local.mensurations, distant.mensurations),
        modes: unionId(local.modes, distant.modes, morts, plusNeuf),
        // Keep the last edited copy - a step unticked or renamed must not come back
        projets: unionId(local.projets, distant.projets, morts, fusionProjet),
        plaisirs: unionId(local.plaisirs ?? [], distant.plaisirs ?? [], morts),
        recompenses: unionId(local.recompenses, distant.recompenses, morts),
        achats: unionId(local.achats, distant.achats, morts),
        sagas: fusionSagas(local.sagas, distant.sagas, morts),
        budget,
        reglages: reglagesDistants ? distant.reglages : local.reglages,
        reglagesMaj: reglagesDistants ? distant.reglagesMaj : local.reglagesMaj,
        succes: unionId(local.succes, distant.succes, AUCUN_MORT),
        quetes,
        supprimes: [...morts],
        creeLe: local.creeLe < distant.creeLe ? local.creeLe : distant.creeLe,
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
    for (const j of joursCroises(local, distant))
    {
        fusion = rebaremer(fusion, j);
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
    for (const m of aRevoir)
    {
        fusion = replafonnerOr(fusion, m);
    }
    return fusion;
}
