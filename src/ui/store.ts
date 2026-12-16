// Single in-memory store backed by localStorage. Every mutation goes through
// muter(), which settles time-based bonuses and persists the result
import { useAbonnement } from "./abonnement";
import type { Etat, Jour, Mensuration, Pesee, Repere } from "../core/types";
import { etatDepuis, etatVide, nouvelId, SauvegardeFuture } from "../core/etat";
import { decocher } from "../core/communs";
import { fusionner, retirerPesee } from "../core/fusion";
import { synchroniser } from "../core/sync";
import { aujourdhui, lundi } from "../core/dates";
import { enregistrer, finaliser, rebaremer, retirerRattrapage, type Brouillon } from "../core/regles";
import { regler } from "../core/reglement";
import { XP } from "../config";

const CLE = "saga-etat-v1";

let vu: string | null = null; // Last JSON this tab read from storage or wrote to it
// Storage holds a state that can't be read nor put aside
let bloque = false;
let manqueAuStockage = false; // This tab holds lines the stored copy lost
let alerte: string | null = null;


// Strip the sync token from backups set aside because they outlive the active state
// Fall back to regex stripping by key name if the JSON is too damaged to parse
function sansJeton(brut: string): string
{
    try
    {
        const lu = JSON.parse(brut);
        if (lu && typeof lu === "object" && lu.sync && typeof lu.sync === "object")
        {
            delete lu.sync.jeton;
        }
        return JSON.stringify(lu);
    }
    catch
    {
        return brut.replace(/("jeton"\s*:\s*)"(?:[^"\\]|\\.)*"?/g, '$1""');
    }
}


// Save an unreadable state under a separate key before overwriting anything
// and if even that fails nothing is writen at all
function charger(): Etat
{
    let brut: string | null = null;  
    try
    {
        brut = localStorage.getItem(CLE);
    }
    catch { /* storage disabled, the app runs from memory */ }
    if (brut)
    {
        vu = brut;
        try
        {
            return etatDepuis(brut, aujourdhui(), true);
        }
        catch (err)
        {
            // Keep a newer schema version in place without overwriting it
            if (err instanceof SauvegardeFuture)
            {
                bloque = true;
                alerte = "Une version plus récente de Saga a enregistré tes données : recharge la page pour la "
                       + "retrouver. Rien n'est enregistré d'ici là.";
                return etatVide(aujourdhui());
            }
            const cote = `${CLE}-illisible-${Date.now()}`;
            const raison = (err as Error).message;
            try
            {
                localStorage.setItem(cote, sansJeton(brut));
                alerte = `Sauvegarde illisible (${raison}). Elle est gardée sous ${cote}, l'appli repart à vide.`;
            }
            catch
            {
                bloque = true;
                alerte = `Sauvegarde illisible (${raison}) et impossible à mettre de côté : rien ne sera `
                       + "enregistré pour ne pas l'écraser. Libère de la place dans le navigateur puis rouvre Saga.";
            }
        }
    }
    return etatVide(aujourdhui());
}


let etat: Etat = charger();
const abonnes = new Set<() => void>();
let toasts: { id: string; texte: string }[] = [];
const abonnesToast = new Set<() => void>();

function prevenir(liste: Set<() => void>)
{
    for (const f of liste)
    {
        f();
    }
}

export function toast(texte: string, duree = 4200)
{
    const id = nouvelId();
    toasts = [...toasts, { id, texte }].slice(-3);
    prevenir(abonnesToast);
    setTimeout(() =>
    {
        toasts = toasts.filter((t) => { return t.id !== id; });
        prevenir(abonnesToast);
    }, duree);
}


// What another tab wrote since this one last looked are merged in, never overwriten
function rafraichir(): boolean
{
    let brut: string | null = null;
    try
    {
        brut = localStorage.getItem(CLE);
    }
    catch (err)
    {
        console.warn("Saga : stockage illisible, l'onglet garde sa copie", err);
        return false;
    }
    if (bloque || !brut || brut === vu)
    {
        return false;
    }
    vu = brut;
    try
    {  
        const autre = etatDepuis(brut, aujourdhui(), true);
        const fusion = { ...fusionner(autre, etat), sync: autre.sync ?? etat.sync };
        // A concurrent write may have overwritten a line this tab still holds : it goes back to
        // storage. Compared to the stored copy merged with itself, the result settles once both agree
        manqueAuStockage = JSON.stringify(fusion) !== JSON.stringify({ ...fusionner(autre, autre), sync: autre.sync });
        etat = fusion;
        return true;
    }   
    catch (err)
    {
        // This tab stops writing either way. A newer version's state is good data, left under its
        // key. A damaged one is set aside first, its token out
        console.warn("Saga : état d'un autre onglet illisible", err);
        bloque = true;
        if (err instanceof SauvegardeFuture)
        {
            toast("Une version plus récente de Saga est ouverte ailleurs : recharge cette page.", 20000);
            return false;
        }
        const cote = `${CLE}-illisible-${Date.now()}`;
        try
        {
            localStorage.setItem(cote, sansJeton(brut));
        }
        catch { /* the original stays under its key, nothing will overwrite it now */ }
        toast(`Un autre onglet a laissé des données abîmées, gardées sous ${cote}. Cet onglet n'enregistre plus `
            + "rien : recharge la page.", 20000);
        return false;
    }
}


// The screens and the sync follow the change even when the browser refuses to store it
function persister()
{
    prevenir(abonnes);
    if (bloque)
    {
        toast("Saisie gardée en mémoire seulement : la sauvegarde illisible bloque l'enregistrement.", 8000);
        return;
    }
    const brut = JSON.stringify(etat);
    try
    {
        localStorage.setItem(CLE, brut);
        vu = brut;
    }
    catch
    {
        toast("Stockage du navigateur plein : cette saisie sera perdue à la fermeture. Synchronise ou exporte "
            + "une sauvegarde (onglet Plus), puis libère de la place.", 12000);
    }
}

export function muter(f: (e: Etat) => Etat, messages: string[] = [])
{
    rafraichir();
    const avant = etat;
    const r = regler(f(etat), aujourdhui());
    etat = r.etat;
    persister();
    [...messages, ...r.messages].forEach((m) => { toast(m); });
    if (etat !== avant)
    {
        planifierSynchro();
    }
}

// Automatic sync
// a change waits a little so a bust of taps makes one commit, and leaving the
// app flushes what is pending. Opening it pulls what other devices pushed

// FIXME : 2 tabs syncing at the same moment both PUT on the same sha, one gets a 409 and
// waits for the next change. Harmless so far, a lock shared between tabs would be cleaner
const ATTENTE_SYNCHRO = 20_000;
let minuterie: ReturnType<typeof setTimeout> | undefined;
let enCours = false;
let enAttente = false;
let erreurSignalee = false;


function syncActive(): boolean
{
    return Boolean(etat.sync?.jeton) && Boolean(etat.sync?.depot) && etat.sync?.auto !== false;
}


function planifierSynchro()
{
    if (syncActive())
    {
        enAttente = true;
        clearTimeout(minuterie);
        minuterie = setTimeout(() => { synchroniserMaintenant(); }, ATTENTE_SYNCHRO);
    }
}


export function synchroAEnvoyer(): boolean
{
    return enAttente;
}

export async function synchroniserMaintenant(manuelle = false): Promise<void>
{
    if (!etat.sync?.jeton || !etat.sync.depot) { if (manuelle) toast("Synchronisation non configurée"); return; }
    if (!manuelle && etat.sync.auto === false)
    {
        return;
    }
    if (enCours) { if (manuelle) toast("Synchronisation déjà en cours"); return; }
    if (!navigator.onLine)
    {
        // The "online" event will send it, even after an opening made offline
        enAttente = true;
        if (manuelle)
        {
            toast("Hors ligne : la synchro se fera au retour du réseau");
        }
        return;
    }
    enCours = true;
    enAttente = false;
    clearTimeout(minuterie);
    rafraichir();
    const depart = etat;
    try
    {
        const r = await synchroniser(depart);
        const derniere = r.etat.sync!.derniere;
        // Taps made while the request was running, here or in another tab, are merged in
        rafraichir();
        const change = etat !== depart;
        const neuf = !change ? r.etat : { ...fusionner(etat, r.etat), sync: { ...etat.sync!, derniere } };
        const reg = regler(neuf, aujourdhui());
        etat = reg.etat;
        persister();
        reg.messages.forEach((m) => { toast(m); });
        erreurSignalee = false;
        if (manuelle)
        {
            toast(r.resume);
        }
        // What the settlement just wrote, a closing reward above all, isn't in the file sent
        if (change || reg.etat !== neuf)
        {
            planifierSynchro();
        }
    }
    catch (err)
    {
        if (manuelle || !erreurSignalee)
        {
            toast(`Synchro impossible : ${(err as Error).message.slice(0, 120)}`, 8000);
        }
        erreurSignalee = true;
        enAttente = true;
    }
    finally { enCours = false; }
}


// Merge state written by another tab and write back if local lines were dropped
export function surStockage(cle: string | null)
{
    if (cle !== CLE || !rafraichir())
    {
        return;
    }
    if (manqueAuStockage)
    {
        persister();
    }
    else
    {
        prevenir(abonnes);
    }
}


// The day changes at midnight veen with the screen left open : every view redraws
// with the new date and the settlement runs
function aMinuit()
{
    const d = new Date();
    const demain = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 5);
    setTimeout(() => { muter((e) => { return e; }); aMinuit(); }, demain.getTime() - d.getTime());
}


if (typeof window !== "undefined")
{
    addEventListener("online", () => { if (enAttente) synchroniserMaintenant(); });
    addEventListener("storage", (ev) => { surStockage(ev.key); });
    document.addEventListener("visibilitychange", () =>
    {
        if (document.visibilityState === "hidden" && enAttente)
        {
            synchroniserMaintenant();
        }
    });
    aMinuit();
    if (alerte)
    {
        toast(alerte, 20000);
    }
}


export function lireEtat(): Etat
{
    return etat;
}

export function remplacer(neuf: Etat, message?: string)
{
    etat = neuf;
    muter((e) => { return e; }, message ? [message] : []);
    // Trigger sync explicitly because muter diffs against the already-merged state
    planifierSynchro();
}


export function useEtat(): Etat
{
    useAbonnement(abonnes);
    return etat;
}

export function useToasts()
{
    useAbonnement(abonnesToast);
    return toasts;
}

// Actions

export function noter(b: Brouillon)
{
    // Points are counted against what the other tabs already recorded
    rafraichir();
    const r = enregistrer(etat, b);
    let gain = 0;
    let ecran = 0;
    for (const e of r.entrees)
    {
        gain += e.xp;
        ecran += e.gainEcran;
    }
    const parts = [];
    if (gain)
    {
        parts.push(`+${gain} XP`);
    }
    if (ecran)
    {
        parts.push(`+${ecran} min d'écran`);
    }
    // The total first, then each bonus named : the comeback and the surprise both show, never counted twice
    muter((e) => { return { ...e, entrees: [...e.entrees, ...r.entrees] }; },
          [parts.length ? parts.join(" - ") : "Noté", ...r.messages]);
}


// Deleting a journal line also undoes what it stood for (the pesée, a ticked étape), then
// the day is scored again : a cumul that lost a part keeps its caps
export function supprimer(id: string)
{
    const ligne = etat.entrees.find((x) => { return x.id === id; });
    if (!ligne)
    {
        return;
    }
    muter((e) =>
    {
        let suite: Etat = { ...e, entrees: e.entrees.filter((x) => { return x.id !== id; }),
                            supprimes: [...e.supprimes, id] };
        if (ligne.type === "pesee")
        {
            suite = retirerPesee(suite, ligne.date, Date.now());
        }
        if (ligne.type === "etape" || ligne.type === "projet_clos")
        {
            suite = { ...suite, projets: suite.projets.map((p) =>
            {
                if (p.id !== ligne.projet)
                {
                    return p;
                }
                if (ligne.type === "projet_clos")
                {
                    return { ...p, clos: undefined, maj: Date.now() };
                }
                const etapes = p.etapes.map((s) =>
                {
                    return s.id === ligne.etape ? { id: s.id, titre: s.titre, maj: Date.now() } : s;
                });
                // Open a closed project again when a step is undone and drop its closing reward
                return { ...p, etapes, clos: undefined, maj: Date.now() };
            }) };
        }
        if (ligne.type === "etape")
        {
            // On a shared project the tick goes too, or the settlement would write the line again
            suite = decocher(suite, ligne.projet, ligne.etape, Date.now());
            const clotures = suite.entrees.filter((x) => { return x.type === "projet_clos" &&
                                                          x.projet === ligne.projet; })
                .map((x) => { return x.id; });
            suite = { ...suite, entrees: suite.entrees.filter((x) => { return !clotures.includes(x.id); }),
                      supprimes: [...suite.supprimes, ...clotures] };
        }
        return retirerRattrapage(rebaremer(suite, ligne.date, [ligne]), ligne);
    }, ["Supprimé"]);
}


export function sauverPesee(p: Omit<Pesee, "maj" | "exporteeVers">)
{
    // The journal line, not the record, says whether the day was already counted : read after what
    // the other tabs wrote, like noter
    rafraichir();
    const notee = etat.entrees.some((x) => { return x.type === "pesee" && x.date === p.date; });
    muter((e) =>
    {
        const pesees = [...e.pesees.filter((x) => { return x.date !== p.date; }), { ...p, maj: Date.now() }];
        pesees.sort((a, b) => { return a.date.localeCompare(b.date); });
        return { ...e, pesees };
    });
    if (!notee) 
    {
        noter({ type: "pesee", date: p.date });
    }
    else
    {
        toast("Pesée corrigée");
    }
}


export function sauverMensuration(m: Omit<Mensuration, "maj">)
{
    const cle = `mensuration:${lundi(m.date)}`;
    muter((e) =>
    {
        const mensurations = [...e.mensurations.filter((x) => { return x.date !== m.date; }), { ...m, maj: Date.now() }];
        mensurations.sort((a, b) => { return a.date.localeCompare(b.date); }); 
        const suite = { ...e, mensurations };
        if (e.entrees.some((x) => { return x.type === "bonus" && x.cle === cle; }))
        {
            return suite;
        }
        const bonus = finaliser(suite, { type: "bonus", date: m.date, cle, raison: "Mensurations de la semaine",
                                        domaine: "corps" }, XP.mensuration);
        return { ...suite, entrees: [...suite.entrees, bonus] };
    }, ["Mensurations notées"]);
}


export function ajouterRepere(r: Omit<Repere, "id" | "maj">)
{
    const neuf: Repere = { ...r, id: nouvelId(), maj: Date.now() };
    muter((e) => { return { ...e, reperes: [...(e.reperes ?? []), neuf] }; }, ["Repère ajouté"]);
}


export function retirerRepere(id: string)
{
    muter((e) =>
    {
        return { ...e, reperes: (e.reperes ?? []).filter((x) => { return x.id !== id; }),
                 supprimes: [...e.supprimes, id] };
    }, ["Repère retiré"]);
}


export function sauverNotes(texte: string)
{
    muter((e) => { return { ...e, notes: { texte, maj: Date.now() } }; }, ["Notes enregistrées"]);
}


export function aujour(): Jour
{
    return aujourdhui();
}
