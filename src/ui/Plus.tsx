// More : disruption modes, sync and backups, settings, eye-care sheet
import { useEffect, useRef, useState } from "preact/hooks";
import type { Etat, Mode, PeriodeMode, Pesee, Reglages, SyncGithub } from "../core/types";
import { aujour, lireEtat, muter, remplacer, sauverNotes, synchroniserMaintenant, toast, useEtat } from "./store";
import { debutDeclarable, etatDepuis, nouvelId, periodeDeclarable, reglages, reglageValide } from "../core/etat";
import { importerSauvegarde } from "../core/fusion";
import { ajouterJours, joli } from "../core/dates";
import { cheminsDuProfil, destination, importerHistorique, lireCsv, lireCsvDistant, nouvelleDestination,
         profilValide } from "../core/sync";
import { BORNES_REGLAGES, MODE_RETRO_JOURS, MODES, NOTES_MAX, REGLAGES_DEFAUT, REGLAGES_VIDABLES } from "../config";
import { Carte, Champ, Choix, LONGUEUR_TITRE, nombre } from "./composants";

// owner/name of a GitHub repository, the characters GitHub allow in each
const MOTIF_DEPOT = "[A-Za-z0-9-]+/[A-Za-z0-9._-]+";
import { installer, useInstallation } from "./installation";

function Installer()
{
    const etat = useInstallation();
    if (etat === "installee")
    {
        return null;
    }
    return (
        <Carte titre="Installer sur le téléphone" rune="ᛏ">
            <p class="aide">
                Saga s'ouvre alors comme une appli, marche hors ligne, et le navigateur garde tes données.
            </p>
            {etat === "invite" && (
                <button type="button" class="principal" onClick={async () =>
                {
                    if (await installer())
                    {
                        toast("Saga est sur l'écran d'accueil");
                    }
                }}>Installer</button>
            )}
            {etat === "ios" && (
                <p class="aide">Dans Safari : bouton Partager, puis "Sur l'écran d'accueil".</p>
            )}
            {etat === "menu" && (
                <p class="aide">Ouvre le menu du navigateur, puis "Installer l'application" ou "Ajouter à l'écran d'accueil".</p>
            )}
        </Carte>
    );
}


function Modes()
{
    const etat = useEtat();
    const j = aujour();
    const [mode, setMode] = useState<Mode>("voyage");
    const [debut, setDebut] = useState(j);
    const [fin, setFin] = useState(ajouterJours(j, 2));
    const [libelle, setLibelle] = useState("");
    const plusTot = debutDeclarable(j);
    // Those ended within the window stay listed : one declared afterwards by mistake can still go
    const avenir = etat.modes.filter((m) => { return m.fin >= plusTot; });
    avenir.sort((a, b) => { return a.debut.localeCompare(b.debut); });
    const declarer = () =>
    {
        // A label of spaces alone would show as an empty line, the mode's own name stands instead
        const p = { id: nouvelId(), mode, debut, fin, planifie: debut > j, libelle: libelle.trim() || undefined,
                    maj: Date.now() };
        muter((e) => { return { ...e, modes: [...e.modes, p] }; },
              [debut > j ? "Perturbation planifiée" : "Mode activé"]);
        setLibelle("");
    };
    const oublier = (id: string, messages: string[] = []) =>
    {
        muter((e) =>
        {
            return { ...e, modes: e.modes.filter((x) => { return x.id !== id; }), supprimes: [...e.supprimes, id] };
        }, messages);
    };
    // End an active disruption yesterday, or delete it outright if it started today
    const terminer = (m: PeriodeMode) =>
    {
        if (m.debut >= j)
        {
            oublier(m.id, ["Retour au mode normal"]);
            return;
        }
        const hier = ajouterJours(j, -1);
        muter((e) =>
        {
            return { ...e, modes: e.modes.map((x) => { return x.id === m.id ? { ...x, fin: hier,
                maj: Date.now() } : x; }) };
        }, ["Retour au mode normal"]);
    };
    const declarables = (Object.keys(MODES) as Mode[]).filter((m) => { return m !== "normal"; });
    return (
        <Carte titre="Modes perturbation" rune="ᚱ">
            <p class="aide">
                Déclare un voyage, une fête, un rush ou une maladie : les séries se mettent en pause et chaque habitude
                passe à sa version minimale. Préparé à l'avance, c'est même récompensé. Oublié, il se déclare
                encore jusqu'à {MODE_RETRO_JOURS} jours après.
            </p>
            <div class="grille-choix">
                {declarables.map((m) => { return (
                    <button type="button" class={m === mode ? "actif" : ""} onClick={() => setMode(m)}>{MODES[m].icone} {MODES[m].libelle}</button>
                ); })}
            </div>
            <ul class="liste">{MODES[mode].minimum.map((x) => { return <li>{x}</li>; })}</ul>
            <div class="grille-2">
                <Champ label="Du"><input type="date" value={debut} min={plusTot} onInput={(e) => setDebut(e.currentTarget.value)} /></Champ>
                <Champ label="Au"><input type="date" value={fin} min={debut} onInput={(e) => setFin(e.currentTarget.value)} /></Champ>
            </div>
            <Champ label="Libellé (optionnel)">
                <input value={libelle} placeholder="Noël chez la belle-famille" maxLength={LONGUEUR_TITRE}
                       onInput={(e) => setLibelle(e.currentTarget.value)} />
            </Champ>
            <button type="button" class="principal" disabled={!periodeDeclarable(debut, fin, j)} onClick={declarer}>
                {debut > j ? "Planifier" : "Activer"}
            </button>
            {avenir.length > 0 && (
                <ul class="journal">
                    {avenir.map((m) => { return (
                        <li>
                            <span class="quoi">{MODES[m.mode].icone} {m.libelle ?? MODES[m.mode].libelle}</span>
                            <span class="aide">{joli(m.debut)} au {joli(m.fin)}</span> 
                            {m.debut <= j && m.fin >= j
                                ? <button type="button" class="petit" onClick={() => terminer(m)}>Terminer</button>
                                : <button type="button" class="discret" aria-label="Supprimer" onClick={() => oublier(m.id)}>✕</button>}
                        </li>
                    ); })}
                </ul>
            )}
        </Carte>
    );
}


function importerPesees(pesees: Pesee[])
{
    let n = 0;
    muter((e) =>
    {
        const r = importerHistorique(e, pesees);
        n = r.n;
        return r.etat;
    });
    toast(`${n} pesées d'historique importées`);
}


// Compare only editable sync fields because a background sync timestamp must not wipe user typing
function champs(x: SyncGithub): string
{
    return JSON.stringify([x.profil ?? "", x.depot, x.branche, x.cheminEtat, x.cheminCsv, x.jeton, x.auto !== false]);
}


// The token sits in localStorage, readable by every page of the same origin : the app is served
// from its own origin (saga.pohu.dev, README) so no other project shares it
function Synchro()
{
    const etat = useEtat();
    const s = etat.sync ?? { jeton: "", depot: "", branche: "main", profil: etat.profil ?? "",
                            ...cheminsDuProfil(etat.profil ?? "profil") };
    const [v, setV] = useState(s);
    const [occupe, setOccupe] = useState(false);
    // Settings saved from another tab reach an untouched form, a form being typed in keeps its text
    const enregistre = champs(s);
    const precedent = useRef(enregistre);
    useEffect(() =>
    {
        const avant = precedent.current;
        precedent.current = enregistre;
        setV((x) => { return champs(x) === avant ? s : x; });
    }, [enregistre]);
    const modifie = champs(v) !== enregistre;
    // A pasted path or token often holds a stray space
    const poser = (cle: "depot" | "branche" | "cheminEtat" | "cheminCsv" | "jeton") =>
    {
        return (e: { currentTarget: HTMLInputElement }) => { setV({ ...v, [cle]: e.currentTarget.value.trim() }); };
    };
    // The paths follow the profile while they're still its defaults, a hand-typed path stays
    const poserProfil = (e: { currentTarget: HTMLInputElement }) =>
    {
        const profil = e.currentTarget.value.trim().toLowerCase();
        const avant = cheminsDuProfil(v.profil || "profil");
        const apres = cheminsDuProfil(profil || "profil");
        setV({ ...v, profil,
               cheminEtat: v.cheminEtat === avant.cheminEtat ? apres.cheminEtat : v.cheminEtat,
               cheminCsv: v.cheminCsv === avant.cheminCsv ? apres.cheminCsv : v.cheminCsv });
    };
    const lancer = async () =>
    {
        setOccupe(true);
        await synchroniserMaintenant(true);
        setOccupe(false);
    }; 
    // The time of the last sync stays with the device, the form never holds it
    const enregistrer = () =>
    {
        // Validate manually here because inputs sit outside a form and HTML required/pattern don't block
        if (!profilValide(v.profil ?? ""))
        {
            toast("Profil requis : lettres minuscules, chiffres et tirets, 40 au plus.", 10000);
            return;
        }
        const reglage = { ...v };
        // Validate before mutating because a rejected profile must leave settings as they were
        try
        {
            nouvelleDestination(lireEtat(), reglage, location.hostname);
        }
        catch (err)
        {
            toast((err as Error).message, 10000);
            return;
        }
        muter((e) => { return nouvelleDestination(e, reglage, location.hostname); },
              ["Réglages de synchro enregistrés"]);
        synchroniserMaintenant();
    };
    return (
        <Carte titre="Synchronisation GitHub" rune="ᛁ">
            <p class="aide">
                Chaque profil a son fichier d'état et son journal de pesées dans le dépôt privé de données, que
                plusieurs personnes peuvent partager. Crée un jeton "fine-grained" limité à ce seul dépôt, avec le
                droit Contents en lecture et écriture.
            </p>
            <p class="aide">
                À saisir une seule fois : les réglages et le jeton restent enregistrés dans ce navigateur, et ne sont
                jamais poussés. Sur téléphone, installe l'appli sur l'écran d'accueil pour que le navigateur ne les
                efface pas. Il faut les saisir une fois par appareil.
            </p>
            <Champ label="Profil (prénom, en minuscules)">
                <input value={v.profil ?? ""} placeholder="alice" required pattern="[a-z0-9][a-z0-9-]{0,39}" maxLength={40}
                       onInput={poserProfil} />
            </Champ>
            <Champ label="Dépôt (propriétaire/nom)">
                <input value={v.depot} placeholder="compte/donnees-saga" required pattern={MOTIF_DEPOT} maxLength={140}
                       onInput={poser("depot")} />
            </Champ>
            <Champ label="Branche">
                <input value={v.branche} required maxLength={100} onInput={poser("branche")} />
            </Champ>
            <Champ label="Fichier d'état">
                <input value={v.cheminEtat} required maxLength={200} onInput={poser("cheminEtat")} />
            </Champ>
            <Champ label="Journal Snotra (vide pour ne pas l'alimenter)">
                <input value={v.cheminCsv} maxLength={200} onInput={poser("cheminCsv")} />
            </Champ>
            <Champ label="Jeton GitHub">
                <input type="password" autoComplete="off" required maxLength={255} value={v.jeton} onInput={poser("jeton")} />
            </Champ>
            <label class="case">
                <input type="checkbox" checked={v.auto !== false} onChange={() => setV({ ...v,
                    auto: v.auto === false })} />
                Synchro automatique : à l'ouverture, 20 s après chaque saisie et en quittant l'appli
            </label>
            <div class="grille-choix">
                <button type="button" class="secondaire" onClick={enregistrer}>Enregistrer</button>
                <button type="button" class="principal" disabled={occupe || modifie || !etat.sync?.jeton}
                        onClick={lancer}>
                    {occupe ? "..." : "Synchroniser maintenant"}
                </button>
            </div>
            {modifie && etat.sync?.jeton && <p class="aide">Réglages modifiés : enregistre-les avant de synchroniser.</p>}
            {etat.sync?.jeton && etat.sync.cheminCsv && (
                <button type="button" class="lien" onClick={async () =>
                {
                    try { importerPesees(lireCsv(await lireCsvDistant(etat.sync!), destination(etat.sync!))); }
                    catch (err) { toast(`Échec : ${(err as Error).message.slice(0, 140)}`); }
                }}>Importer l'historique des pesées depuis Snotra</button>
            )}
            {etat.sync?.derniere && <p class="aide">Dernière synchro : {new Date(etat.sync.derniere).toLocaleString("fr-FR")}</p>}
        </Carte>
    );
}


function Sauvegarde()
{
    const exporter = () =>
    {
        const e = { ...lireEtat(), sync: undefined };
        const url = URL.createObjectURL(new Blob([JSON.stringify(e, null, 1)], { type: "application/json" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `saga-${aujour()}.json`;
        a.click();
        // HACK : revoked at once, some browsers cancel the download before it starts
        setTimeout(() => { URL.revokeObjectURL(url); }, 60_000);
    };
    const importer = async (f: File) =>
    {
        const texte = await f.text();
        // A csv is the Snotra journal, anything else a full backup
        if (f.name.toLowerCase().endsWith(".csv"))
        {
            // A copy of the journal : its weigh-ins are already there, the next sync must not write them
            // back over what the journal holds. Without a sync set, there's no journal to name yet
            const s = lireEtat().sync;
            importerPesees(lireCsv(texte, s?.cheminCsv ? destination(s) : undefined));
        }
        else
        {
            try 
            {
                remplacer(importerSauvegarde(lireEtat(), etatDepuis(texte, aujour())), "Sauvegarde fusionnée");
            }
            catch (err) { toast(`Import impossible : ${(err as Error).message}`); }
        }
    };
    return (
        <Carte titre="Sauvegarde" rune="ᛟ">
            <p class="aide">Les données vivent sur ce téléphone. Exporte de temps en temps, ou utilise la synchro. Un import fusionne, il n'écrase rien.</p>
            <div class="grille-choix">
                <button type="button" class="secondaire" onClick={exporter}>Exporter (JSON)</button>
                <label class="bouton secondaire">
                    Importer JSON ou CSV Snotra
                    <input type="file" accept=".json,.csv" hidden onChange={(e) =>
                    {
                        const f = e.currentTarget.files?.[0];
                        // Clear the file input right away so the same file can be picked again after fixing it
                        e.currentTarget.value = "";
                        if (f)
                        {
                            importer(f);
                        }
                    }} />
                </label>
            </div>
        </Carte>
    ); 
}

const CHAMPS: { k: keyof Reglages; l: string; type?: "date" | "time" }[] = [
    { k: "poidsCible", l: "Poids cible (kg)" },
    { k: "dateCible", l: "Date de la cible", type: "date" },
    { k: "poidsCibleLong", l: "Cible long terme (kg)" },
    { k: "ecranBase", l: "Écran offert par jour (min)" },
    { k: "ecranPlafondGain", l: "Écran gagnable par jour (min)" },
    { k: "xpParPlaisir", l: "XP par plaisir gagné" },
    { k: "dehorsObjectif", l: "Objectif dehors (min)" },
    { k: "xpParCentime", l: "XP pour 1 centime" },
    { k: "plafondOrMois", l: "Plafond cagnotte / mois (centimes)" },
    { k: "debutSagas", l: "Début des sagas", type: "date" },
    { k: "heureArrivee", l: "Heure d'arrivée visée", type: "time" },
];

function options(valeurs: number[]): { v: number; l: string }[]
{
    return valeurs.map((n) => { return { v: n, l: String(n) }; });
}


// One setting field. Its text is its own while typed : a redraw from a sync or another tab
// reaches it only when it wasn't touched, like the sync form
function ChampReglage({ c, valeur }: { c: (typeof CHAMPS)[number]; valeur: string })
{
    const [v, setV] = useState(valeur);
    const precedent = useRef(valeur);
    useEffect(() =>
    {
        const avant = precedent.current;
        precedent.current = valeur;
        setV((x) => { return x === avant ? valeur : x; });
    }, [valeur]);
    return (
        <input {...(c.type ? { type: c.type } : { type: "text" as const, inputMode: "decimal" as const })}
               value={v}
               onInput={(e) => { setV(e.currentTarget.value); }}
               onChange={(e) =>
               {
                   const brut = e.currentTarget.value.trim();
                   // An emptied personal field goes back to "not set"
                   const vide = brut === "" && REGLAGES_VIDABLES.has(c.k);
                   const val = vide ? null : c.type ? brut : nombre(brut);
                   // A value out of its range leaves the setting as it was
                   if (!reglageValide(c.k, val))
                   {
                       const b = BORNES_REGLAGES[c.k];
                       toast(Array.isArray(b) ? `${c.l} : entre ${b[0]} et ${b[1]}, réglage inchangé`
                                              : `${c.l} : valeur invalide`);
                       setV(valeur);
                       return;
                   }
                   // Back in step with what is saved : later changes from elsewhere reach it again
                   setV(String(val ?? ""));
                   muter((x) => { return { ...x, reglages: { ...x.reglages, [c.k]: val },
                                          reglagesMaj: Date.now() }; }, ["Réglage enregistré"]);
               }} />
    );
}


function Parametres()
{
    const etat = useEtat();
    const r = reglages(etat);
    const [confirmer, setConfirmer] = useState(false);
    return (
        <Carte titre="Réglages" rune="ᛗ">
            <p class="aide">Tout est ajustable selon ton expérience. Les points déjà gagnés ne changent pas.</p>
            <div class="grille-2">
                {CHAMPS.map((c) => { return (
                    <Champ label={c.l}>
                        <ChampReglage c={c} valeur={String(r[c.k] ?? "")} />
                    </Champ>
                ); })}
            </div>
            <Champ label="Accord des titres">
                <Choix valeur={r.accord} options={[{ v: "f" as const, l: "Elle" }, { v: "m" as const, l: "Il" }]}
                       onChange={(v) =>
                       {
                           muter((x) => { return { ...x, reglages: { ...x.reglages, accord: v },
                                                  reglagesMaj: Date.now() }; }, ["Réglage enregistré"]);
                       }} />
            </Champ>
            <h3>Budget plaisir</h3>
            <div class="grille-2">
                <Champ label="Plancher / semaine">
                    <Choix valeur={etat.budget.plancher} options={options([2, 3, 4, 5])} onChange={(v) =>
                    {
                        // The ceiling fllows a floor raised above it
                        muter((x) => { return { ...x, budget: { ...x.budget, plancher: v,
                            plafond: Math.max(v, x.budget.plafond), maj: Date.now() } }; });
                    }} />
                </Champ>
                <Champ label="Plafond / semaine">
                    <Choix valeur={etat.budget.plafond} options={options([4, 5, 6, 7, 8])} onChange={(v) =>
                    {
                        muter((x) => { return { ...x, budget: { ...x.budget, plafond: Math.max(v,
                            x.budget.plancher), maj: Date.now() } }; });
                    }} />
                </Champ>
            </div>
            {/* Two steps : one slipped tap would wipe the targets and the saga start on every device */}
            {!confirmer && (
                <button type="button" class="lien" onClick={() => { setConfirmer(true); }}>
                    Revenir aux valeurs par défaut ({Object.keys(REGLAGES_DEFAUT).length} réglages)
                </button>
            )}
            {confirmer && (
                <div>
                    <p class="aide">Efface aussi tes cibles et le début des sagas, sur tous tes appareils.</p>
                    <div class="grille-choix">
                        <button type="button" class="secondaire" onClick={() => { setConfirmer(false); }}>Annuler</button>
                        <button type="button" class="principal" onClick={() =>
                        {
                            setConfirmer(false);
                            muter((x: Etat) => { return { ...x, reglages: {}, reglagesMaj: Date.now() }; },
                                  ["Réglages par défaut"]);
                        }}>Effacer</button>
                    </div>
                </div>
            )}
        </Carte>
    );
}

function Notes()
{
    const etat = useEtat();
    const enregistre = etat.notes?.texte ?? "";
    const [v, setV] = useState(enregistre);
    const precedent = useRef(enregistre);
    useEffect(() =>
    {
        const avant = precedent.current;
        precedent.current = enregistre;
        setV((x) => { return x === avant ? enregistre : x; });
    }, [enregistre]);
    return (
        <Carte titre="Notes" rune="ᚨ">
            <p class="aide">Pour toi : synchronisées avec le profil, lues par aucun calcul.</p>
            <textarea rows={5} maxLength={NOTES_MAX} value={v} onInput={(e) => setV(e.currentTarget.value)}
                      onChange={(e) =>
                      {
                          const t = e.currentTarget.value;
                          if (t !== enregistre)
                          {
                              sauverNotes(t);
                          }
                      }} />
        </Carte>
    );
}


function FicheYeux()
{
    return (
        <Carte titre="Prendre soin de ses yeux" rune="ᛇ">
            <ul class="liste">
                <li><strong>20-20-20</strong> : toutes les 20 minutes d'écran, regarder à plus de 6 m pendant 20 secondes. Les pauses pomodoro le proposent.</li>
                <li><strong>Dehors chaque jour</strong> : la lumière naturelle et la vision lointaine sont ce qui protège le mieux de la myopie. Vise 1 à 2 h, les trajets à pied comptent.</li>
                <li><strong>Distance</strong> : l'écran d'ordinateur à un bras (50-70 cm), le haut de l'écran à hauteur des yeux, le téléphone à au moins 35-40 cm.</li>
                <li><strong>Clignement</strong> : on cligne beaucoup moins devant un écran. Cligne volontairement, et pense aux larmes artificielles si les yeux sont secs.</li>
                <li><strong>Lumière</strong> : pas d'écran dans le noir, une luminosité proche de celle de la pièce.</li>
                <li><strong>Le soir</strong> : le livre papier plutôt que le téléphone, c'est aussi meilleur pour le sommeil.</li>
            </ul>
            <p class="bandeau">
                Les exercices reposent les yeux mais ne corrigent pas la vue. Une vision qui baisse se fait
                mesurer chez un ophtalmologue.
            </p>
        </Carte>
    );
}

export function Plus()
{
    return (
        <div class="pile">
            <Installer />
            <Modes />
            <Synchro />
            <Sauvegarde />  
            <Parametres />
            <Notes />
            <FicheYeux />
        </div>
    );
}
