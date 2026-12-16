// GitHub synchronisation through the contents API. The full state goes to a
// JSON file of a private repository, new weigh-ins are appended to the Snotra
// daily journal so the R analysis picks them up without retyping
import type { Etat, Pesee, SyncGithub } from "./types";
import { estJour, etatDepuis } from "./etat";
import { fusionner, limite } from "./fusion";
import { ecrire, lire, verifierPrive } from "./github";   
import { synchroniserCommuns } from "./syncCommuns";   
import { POIDS_MAX, POIDS_MIN } from "../config";


function f1(x?: number): string
{
    return x === undefined || x === null || Number.isNaN(x) ? "" : x.toFixed(1);
}

// A spreadsheat export start with a byte order mark the header must not keep
const BOM = String.fromCharCode(0xfeff);


// The records of a csv : a line break inside double quotes belongs to its cell (RFC 4180), kept as
// written. A quote never closed would swallow the rest of the file : its line then stands alone
function lignesDe(csv: string): string[]
{
    const texte = csv.startsWith(BOM) ? csv.slice(1) : csv;
    const physiques = texte.split(/\r?\n/);
    const seps = texte.match(/\r?\n/g) ?? [];
    const r: string[] = [];
    let i = 0;
    while (i < physiques.length)
    {
        let rec = physiques[i];
        let k = i;
        while (douteuse(rec) && k + 1 < physiques.length)
        {
            rec += seps[k] + physiques[k + 1];
            k++;
        }
        if (douteuse(rec))
        {
            r.push(physiques[i]);
            i++;
        }
        else
        {
            r.push(rec);
            i = k + 1;
        }
    }
    return r;
}

// One line of data/journal_quotidien.csv, same columns as the handwritten notebook
// suite : every cell after the 5 measures, kept as written (objectives, source, any column added by hand)
export function ligneCsv(p: Pesee, suite: string[] = ["", "", "appli"]): string
{
    return [p.date, f1(p.poids), f1(p.fat), f1(p.eau), f1(p.muscles), f1(p.os), ...suite].join(",");
}


// The cells of a line, split on the commas outside double quotes, each kept as written
export function cellules(l: string): string[]
{
    const r: string[] = [];
    let cour = "";
    let cite = false;
    for (const ch of l)
    {
        if (ch === "\"")
        {
            cite = !cite;
        }
        if (ch === "," && !cite)
        {
            r.push(cour);
            cour = "";
        }
        else
        {
            cour += ch;
        }
    }
    r.push(cour);
    return r;
}


// A cell of the notebook as a number. A French spreadsheet writes "31,5" in quotes : read as
// 31.5, never as NaN
export function nombreCsv(s: string | undefined): number | undefined
{
    const t = (s ?? "").trim().replace(/^"(.*)"$/, "$1").replace(",", ".");
    return t !== "" && Number.isFinite(Number(t)) ? Number(t) : undefined;
}


// The 5 measures of a line as the app writes them : a correction differs here, a
// rewrite of 70.70 as 70.7 or of "70,7" doesn't
function mesures(l: string): string
{
    return cellules(l).slice(1, 6).map((c) =>
    {
        const v = nombreCsv(c);
        return v === undefined ? "" : f1(v);
    }).join(",");
}

// douteuses : days of a line left as written, its quotes don't pair up
export interface Completion { csv: string; ajoutees: string[]; corrigees: string[]; retirees: string[];
                              douteuses: string[] }


// An unpaired quote leaves the split of a line uncertain. Such a line rewritten would lose its own columns
function douteuse(l: string): boolean
{
    return (l.split("\"").length - 1) % 2 === 1;
}


// Bring the csv in line with the weigh-ins : new days appended, a corrected day rewritten
// with its objective columns kept, a deleted day removed if the app wrote it. A
// handwritten line is never removed
export function completerCsv(csv: string, pesees: Pesee[], retraits: string[] = []): Completion
{
    // The notebook leaves rows of bare commas, they carry nothing
    const lignes = lignesDe(csv).filter((l) => { return l.trim() !== "" && !/^,+$/.test(l); });
    // A file whose 1st line is already a day has lost its header. That line is a weigh-in
    const sansEntete = lignes.length > 0 && estJour(cellules(lignes[0])[0]);
    const entete = (sansEntete ? undefined : lignes.shift())
        ?? "date,poids_kg,fat_pct,eau_pct,muscles_pct,os_pct,obj_moins05_kg,obj_moins10_kg,saisie";
    const parDate = new Map(pesees.map((p) => { return [p.date, p]; }));
    const enlever = new Set(retraits);
    const r: Completion = { csv: "", ajoutees: [], corrigees: [], retirees: [], douteuses: [] };
    const vues = new Set<string>();
    const gardees: string[] = [];
    const sures = new Set(lignes.filter((l) => { return !douteuse(l); }).map((l) => { return cellules(l)[0]; }));
    for (const l of lignes)
    {
        const c = cellules(l);
        const p = parDate.get(c[0]);
        if (douteuse(l))
        {
            // Kept as written. The app's line goes right before it, once : R keeps the 1st
            // line of a day
            if (p && !sures.has(c[0]) && !vues.has(c[0]))
            {
                gardees.push(ligneCsv(p));
                r.ajoutees.push(p.date);
            }
            if (p)
            {
                vues.add(c[0]);
            }
            gardees.push(l);
            r.douteuses.push(c[0]);
        }
        // Rewrite every line of a corrected day, not just the 1st one, because a reader
        // keeping the last would still see the old value
        else if (p)
        {
            vues.add(c[0]);
            // Only the 5 measures change. The cells after them stay as written, a column added by
            // hand included, and a handwritten line stays handwritten, never removable afterwards
            const suite = c.slice(6);
            while (suite.length < 3)
            {
                suite.push("");
            }
            const neuve = ligneCsv(p, suite);
            const corrigee = mesures(neuve) !== mesures(l);
            gardees.push(corrigee ? neuve : l);
            if (corrigee && !r.corrigees.includes(p.date))
            {
                r.corrigees.push(p.date);
            }
        }
        else if (!p && enlever.has(c[0]) && (c[8] ?? "").trim() === "appli")
        {
            r.retirees.push(c[0]);
        }
        else
        {
            gardees.push(l);
        }
    }
    for (const p of pesees)
    {
        if (!vues.has(p.date))
        {
            gardees.push(ligneCsv(p));
            r.ajoutees.push(p.date);
        }
    }
    gardees.sort((a, b) => { return cellules(a)[0].localeCompare(cellules(b)[0]); });
    // The file keeps its own line ends. A csv saved by a spreadsheet would otherwise come back
    // with every line changed. The byte order mark still goes since R would read it into the 1st header
    const fin = csv.includes("\r\n") ? "\r\n" : "\n";
    r.csv = [entete, ...gardees].join(fin) + fin;
    return r;
}

export async function synchroniser(local: Etat): Promise<{ etat: Etat; resume: string }>
{
    const s = local.sync;
    if (!s?.jeton || !s.depot)
    {
        throw new Error("Synchronisation non configurée");
    }
    // The csv write would land on the state file, then the state write fails on its stale sha
    if (s.cheminCsv && s.cheminCsv.replace(/^\/+/, "") === s.cheminEtat.replace(/^\/+/, ""))
    {
        throw new Error("Le journal Snotra et le fichier d'état sont le même fichier : "
                      + "donne-leur deux chemins différents.");
    }
    // Require a profile name before syncing to prevent 2 empty profiles from overwriting the same file
    const qui = s.profil ?? local.profil;
    if (!qui || !profilValide(qui))
    {
        throw new Error("Aucun profil réglé : choisis-en un dans les réglages de synchro, puis synchronise.");
    }
    await verifierPrive(s);
    const distantFichier = await lire(s, s.cheminEtat);
    let etat = local;
    if (distantFichier)
    {
        // Shared projects only come from thier own files
        const distant = { ...etatDepuis(distantFichier.contenu, local.creeLe), communs: undefined };
        // When 2 people share the repository a state file of another profile is never merged into this one
        if (distant.profil && distant.profil !== qui)
        {
            throw new Error(`${s.cheminEtat} appartient au profil ${distant.profil}, pas à ${qui}. `
                          + "Vérifie le fichier d'état dans les réglages de synchro.");
        }
        etat = fusionner(local, distant);
    }
    let resume = "";
    if (s.cheminCsv)
    {
        const ici = destination(s);
        const aExporter = etat.pesees.filter((p) => { return p.exporteeVers !== ici; });
        const vivantes = new Set(etat.pesees.map((p) => { return p.date; }));
        // XXX : tombstones of deleted weigh-ins are never pruned. One per deletion, that's
        // small, but a rule for when a device can forget them is still open
        const aRetirer = (etat.peseesRetirees ?? []).filter((x) => { return !x.horsCsv && !vivantes.has(x.date); });
        if (aExporter.length || aRetirer.length)
        {
            const csv = await lire(s, s.cheminCsv);
            const c = completerCsv(csv?.contenu ?? "", aExporter, aRetirer.map((x) => { return x.date; }));
            const parts: string[] = [];
            if (c.ajoutees.length)
            {
                parts.push(`add ${c.ajoutees.length}`);
            }
            if (c.corrigees.length)
            {
                parts.push(`correct ${c.corrigees.length}`);
            }
            if (c.retirees.length)
            {
                parts.push(`remove ${c.retirees.length}`);
            }
            if (parts.length)
            {
                await ecrire(s, s.cheminCsv, c.csv, csv?.sha, `data : ${parts.join(", ")} weigh-in(s) from the app`);
            }
            const faites = new Set(aExporter.map((p) => { return p.date; }));
            const sorties = new Set(aRetirer.map((x) => { return x.date; }));
            etat = { ...etat,
                     pesees: etat.pesees.map((p) => { return faites.has(p.date) ? { ...p, exporteeVers: ici } : p; }),
                     peseesRetirees: (etat.peseesRetirees ?? []).map((x) =>
                     {
                         return sorties.has(x.date) ? { ...x, horsCsv: true } : x;
                     }) };
            resume = `Journal Snotra : ${c.ajoutees.length} ajoutées, ${c.corrigees.length} corrigées, `
                   + `${c.retirees.length} retirées. `
                   + (c.douteuses.length ? `Guillemet orphelin, lignes laissées telles quelles à corriger `
                                           + `à la main : ${c.douteuses.join(", ")}. ` : "");
        }
    }
    // The token nver leaves the device. Pushed and kept as any device reads it back : a record
    // typed here still has the key order of its form, the next device would rewrite the file for it
    const relu = etatDepuis(JSON.stringify({ ...etat, sync: undefined, communs: undefined } satisfies Etat),
                            local.creeLe);
    const aPousser = JSON.stringify(relu, null, 1);
    // Skip commit if nothing changed on either side
    if (aPousser !== distantFichier?.contenu)
    {
        await ecrire(s, s.cheminEtat, aPousser, distantFichier?.sha, "data : sync app state");
    }
    const c = await synchroniserCommuns(s, etat);  
    if (c.illisibles.length)  
    {
        resume += `Projets communs illisibles, laissés tel(s) quels : ${c.illisibles.join(", ")}. `  
                + "Mets l'appli à jour ou corrige le fichier. ";
    }
    etat = { ...relu, ...c.copie, sync: { ...s, derniere: Date.now() } };
    return { etat, resume: resume + "État synchronisé." };
}


// Where a weigh-in was exported : another repository, branch or file is another journal
export function destination(s: SyncGithub): string
{
    return `${s.depot}#${s.branche}#${s.cheminCsv}`;
}


// New sync settings. The weigh-ins stay as they are : each one names the journal it went to
// a new destination receives the whole history without any of them looking edited
// hote serves the app : github.io pages share one storage, the token stays off them
export function nouvelleDestination(etat: Etat, s: SyncGithub, hote?: string): Etat
{
    if (s.jeton && hote && (hote === "github.io" || hote.endsWith(".github.io")))
    {
        throw new Error(`Jeton refusé sur ${hote} : les autres pages de ce domaine pourraient le lire. `
                      + "Ouvre Saga depuis son propre domaine, puis règle la synchro.");
    }
    // Empty, a branch makes reads land on the default one and writes send branch ""
    const requis = [[s.depot, "Dépôt requis"], [s.branche, "Branche requise"], [s.cheminEtat, "Fichier d'état requis"]];
    for (const [champ, manque] of requis)
    {
        if (!champ.trim())
        {
            throw new Error(`${manque} : remplis ce champ, puis enregistre.`);
        }
    }
    if (s.profil !== undefined && !profilValide(s.profil))
    {
        throw new Error(`Profil invalide : ${s.profil}. Lettres minuscules, chiffres et tirets, 40 au plus.`);
    }
    // A state belongs to one person : switching profile here would pour its records into someone else's
    // Weigh-ins imported alone, with no journal line, belong to the profile just as much
    const occupe = Boolean(etat.notes?.texte) || [etat.entrees, etat.pesees, etat.mensurations, etat.modes,
        etat.projets, etat.sagas, etat.achats, etat.plaisirs ?? [], etat.peseesRetirees ?? [], etat.reperes ?? []]
        .some((l) => { return l.length > 0; });
    if (etat.profil && s.profil && etat.profil !== s.profil && occupe)
    {
        throw new Error(`Ce navigateur tient déjà le profil ${etat.profil}. Pour un autre profil, utilise un autre `
                      + "navigateur ou exporte puis vide les données de celui-ci.");
    }
    return { ...etat, profil: s.profil ?? etat.profil, sync: { ...s, derniere: etat.sync?.derniere } };
}


export function profilValide(p: string): boolean
{
    return /^[a-z0-9][a-z0-9-]{0,39}$/.test(p);
}


// Where a profile keeps its state and its weigh-in journal in the shared private repository
export function cheminsDuProfil(profil: string): { cheminEtat: string; cheminCsv: string }
{
    return { cheminEtat: `data/saga/${profil}.json`, cheminCsv: `data/saga/${profil}.csv` };
}


// Read the Snotra journal back into weigh-ins, used once to seed the trend with the
// notebook history. depuis names the journal they were read from, they're already in it
export function lireCsv(csv: string, depuis?: string): Pesee[]
{
    const n = nombreCsv;
    // One weigh-in per day, the last line of the notebook wins : 3 lines of the same day
    // would weight that day 3 times in the 7 day mean
    const parJour = new Map<string, Pesee>();
    for (const l of lignesDe(csv))
    {
        const c = cellules(l);
        if (!estJour(c[0]))
        {
            continue;
        }
        const p = { date: c[0], poids: n(c[1]) ?? NaN, fat: n(c[2]), eau: n(c[3]), muscles: n(c[4]), os: n(c[5]),
                    maj: 0, ...(depuis ? { exporteeVers: depuis } : {}) } as Pesee;
        if (Number.isFinite(p.poids) && p.poids >= POIDS_MIN && p.poids <= POIDS_MAX)
        {
            parJour.set(p.date, p);
        }
    }
    return [...parJour.values()].sort((a, b) => { return a.date.localeCompare(b.date); });
}


// Notebook weigh-ins added to the state : a day the app knows keeps its value, a day deleted
// in the app stays deleted while the csv still holds it
export function importerHistorique(etat: Etat, pesees: Pesee[]): { etat: Etat; n: number }
{
    const connues = new Set(etat.pesees.map((p) => { return p.date; }));
    const retireLe = new Map((etat.peseesRetirees ?? []).map((r) => { return [r.date, limite(r)]; }));
    const neuves = pesees.filter((p) => { return !connues.has(p.date) && p.maj > (retireLe.get(p.date) ?? -1); });
    const toutes = [...etat.pesees, ...neuves].sort((a, b) => { return a.date.localeCompare(b.date); });
    return { etat: { ...etat, pesees: toutes }, n: neuves.length };
}


export async function lireCsvDistant(s: SyncGithub): Promise<string>
{
    const f = await lire(s, s.cheminCsv);
    if (!f)
    {
        throw new Error(`${s.cheminCsv} introuvable dans ${s.depot}`);
    }
    return f.contenu;
}
