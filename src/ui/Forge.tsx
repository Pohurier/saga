// Forge : pomodoro timer with eye breaks, projects split into steps, punctuality
import { useEffect, useState } from "preact/hooks";
import type { Entree, Etape, Etat, Projet } from "../core/types";
import { aujour, muter, noter, useEtat } from "./store";
import { duJour } from "../core/regles";
import { nouvelId } from "../core/etat";
import { ajouterJours, joursDe, lundi, joli, versJour } from "../core/dates";
import { XP } from "../config";
import { BoutonIcone, Carte, Choix, LONGUEUR_TITRE, Pastilles } from "./composants";

// fini : the work phase is over and waits for its answer, which survives a tab change
interface Minuteur { phase: "travail" | "pause"; debut: number; duree: number; fini?: boolean }
const CLE_MINUTEUR = "saga-minuteur";


function lireMinuteur(): Minuteur | null
{
    try { return JSON.parse(localStorage.getItem(CLE_MINUTEUR) ?? "null"); } catch { return null; }
}


function ecrireMinuteur(m: Minuteur | null)
{
    try
    {
        if (m)
        {
            localStorage.setItem(CLE_MINUTEUR, JSON.stringify(m));
        }
        else
        {
            localStorage.removeItem(CLE_MINUTEUR);
        }
    }
    catch { /* the timer then lives in memory only */ }
}


// TODO : the end of a session is only seen while the page is open, a phone asleep in a
// pocket learns it at the next opening. Only a push notification would fix it

// Mobile Chrome throws on new Notification() : the worker shows it there. Never throws
// the "Pomodoro terminé" question must not depend on it
// https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerRegistration/showNotification
function prevenir(texte: string)
{
    // Chrome block vibrate before the 1st tap on the page, a reload ends there
    try
    {
        if (navigator.userActivation?.hasBeenActive ?? true)
        {
            navigator.vibrate?.([200, 100, 200]);
        }
    }
    catch { /* no vibration motor */ }
    if (!("Notification" in window) || Notification.permission !== "granted")
    {
        return;
    }
    const options = { body: texte, icon: "./icone.svg" };
    const direct = () =>
    {
        try
        {
            new Notification("Saga", options);
        }
        catch { /* the sound of silence, the screen says it anyway */ }
    };
    if ("serviceWorker" in navigator)
    {
        navigator.serviceWorker.getRegistration()
            .then((r) => { return r ? r.showNotification("Saga", options) : direct(); })
            .catch(direct);
    }
    else
    {
        direct();
    }
}

const EXERCICES = [
    "Regarde un point à plus de 6 m pendant 20 secondes, par la fenêtre si possible.",
    "Cligne lentement des yeux 10 fois, puis ferme-les 10 secondes.",
    "Alterne 5 fois : ton pouce à 30 cm, puis un objet lointain, 3 secondes chacun.",
    "Lève-toi, va à la fenêtre, regarde l'horizon et respire.",
    "Paupières fermées, paumes en coupe sur les yeux 20 secondes, sans appuyer.",
];


function Pomodoro()
{
    const etat = useEtat();
    const j = aujour();
    const [m, setM] = useState<Minuteur | null>(lireMinuteur);
    const [maintenant, setMaintenant] = useState(Date.now());
    const [duree, setDuree] = useState(30);
    const n = duJour(etat, j, "pomodoro").length;

    useEffect(() =>
    {
        const t = setInterval(() => { setMaintenant(Date.now()); }, 1000);
        return () => { clearInterval(t); };
    }, []);

    const reste = m ? m.debut + m.duree * 60000 - maintenant : 0;
    // The state is saved first, the notification comes last
    useEffect(() =>
    {
        if (!m || m.fini || reste > 0)
        {
            return;
        }
        if (m.phase === "travail")
        {
            const attente = { ...m, fini: true };
            ecrireMinuteur(attente);
            setM(attente);
            prevenir("Pomodoro terminé. Pause : regarde au loin.");
        }
        else
        {
            ecrireMinuteur(null);
            setM(null);
            prevenir("Fin de la pause.");
        }
    }, [reste <= 0, m]);
    const aConfirmer = Boolean(m?.fini);
    // The session counts on the day it ended, even if answered after midnight
    const jourFin = m ? versJour(new Date(m.debut + m.duree * 60000)) : j;

    const lancer = (phase: Minuteur["phase"], d: number) =>
    {
        if (phase === "travail" && "Notification" in window && Notification.permission === "default")
        {
            Notification.requestPermission();
        }
        const neuf = { phase, debut: Date.now(), duree: d };
        ecrireMinuteur(neuf);
        setM(neuf);
    };
    const arreter = () => { ecrireMinuteur(null); setM(null); };
    // Count the session once from the shared timer if another tab already answered
    const repondre = (oui: boolean) =>
    {
        const partage = lireMinuteur();
        if (!partage?.fini || partage.debut !== m?.debut)
        {
            setM(partage);
            return;
        }
        if (oui)
        {
            noter({ type: "pomodoro", date: jourFin });
        }
        lancer("pause", 5);
    };
    const mm = Math.max(0, Math.floor(reste / 60000));
    const ss = Math.max(0, Math.floor((reste % 60000) / 1000));
    const exercice = EXERCICES[n % EXERCICES.length];


    return (
        <Carte titre="Pomodoro" rune="ᚲ">
            <Pastilles n={n} total={XP.pomodoroPleins} label="Pomodoros du jour" />
            <p class="aide">
                {n} aujourd'hui. Points pleins jusqu'à {XP.pomodoroPleins}, réduits ensuite :
                on récompense la concentration, pas les heures.
            </p>
            {m && !aConfirmer ? (
                <div class="minuteur">
                    <div class="minuteur-phase">{m.phase === "travail" ? "Concentration" : "Pause"}</div>
                    <div class="minuteur-temps">{String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}</div>
                    {m.phase === "pause" && (
                        <div class="yeux">
                            <p>{exercice}</p>
                            <button type="button" class="secondaire" onClick={() => noter({ type: "yeux",
                                date: j })}>Fait (+{XP.yeux} XP)</button>
                        </div>
                    )}
                    <button type="button" class="secondaire" onClick={arreter}>Arrêter</button>
                </div>
            ) : aConfirmer ? (
                <div class="minuteur">
                    <p>Pomodoro terminé. Tu es restée concentrée sur la tâche ?</p>
                    <div class="grille-choix">
                        <button type="button" class="principal" onClick={() => { repondre(true); }}>
                            Oui, noter
                        </button>
                        <button type="button" onClick={() => { repondre(false); }}>Pas vraiment</button>
                    </div>
                </div>
            ) : (  
                <div>
                    <Choix valeur={duree} onChange={setDuree} options={[{ v: 2, l: "2 min pour démarrer" },
                                                                        { v: 25, l: "25" }, { v: 30, l: "30" }]} />
                    <button type="button" class="principal" onClick={() => lancer("travail", duree)}>Lancer</button>
                </div>
            )}
        </Carte>
    );
}


// Update one step of a project while leaving the other steps as they are
function majEtape(p: Projet, id: string, f: (e: Etape) => Etape): Projet 
{
    return { ...p, etapes: p.etapes.map((e) => { return e.id === id ? { ...f(e), maj: Date.now() } : e; }) };
}


// Entries of the journal a project action produced, to take back with it
function idsDe(entrees: Entree[], garder: (e: Entree) => boolean): string[]
{
    const ids: string[] = [];
    for (const e of entrees)
    {
        if (garder(e))
        {  
            ids.push(e.id);
        }
    }
    return ids;
}

// Inline text editor opened by the pencil, Enter saves and Escape cancels
function Retouche({ texte, sauver, annuler }: { texte: string; sauver: (t: string) => void; annuler: () => void })
{
    const [v, setV] = useState(texte);
    return (
        <form class="ligne-saisie retouche" onSubmit={(e) => { e.preventDefault(); if (v.trim()) sauver(v.trim()); }}>
            <input value={v} autoFocus required maxLength={LONGUEUR_TITRE} onInput={(e) => setV(e.currentTarget.value)}
                   onKeyDown={(e) => { if (e.key === "Escape") annuler(); }} />
            <BoutonIcone nom="valider" label="Enregistrer" type="submit" />
            <BoutonIcone nom="fermer" label="Annuler" discret onClick={annuler} />
        </form>
    );
}

function Projets()
{
    const etat = useEtat();
    const j = aujour();
    const [titre, setTitre] = useState("");
    const [domaine, setDomaine] = useState<Projet["domaine"]>("forge");
    const [nouvelleEtape, setNouvelleEtape] = useState<Record<string, string>>({});
    const [voirClos, setVoirClos] = useState(false);
    const [edition, setEdition] = useState<string | null>(null);   // id of the project or step being renamed
    const projets = etat.projets.filter((p) => { return voirClos || !p.clos; });

    // Every change stamps the project so the newest copy wins when 2 devices merge
    const majProjet = (id: string, f: (p: Projet) => Projet, messages: string[] = []) =>
    {
        muter((e) =>
        {
            return { ...e, projets: e.projets.map((p) => { return p.id === id ? { ...f(p), maj: Date.now() } : p; }) };
        }, messages);
    };

    // Drops journal lines and their points, the poject change rides along
    const retirer = (ids: string[], projet: (e: Etat) => Projet[], message: string) =>
    {
        muter((e) =>
        {
            return { ...e, entrees: e.entrees.filter((x) => { return !ids.includes(x.id); }),
                     supprimes: [...e.supprimes, ...ids], projets: projet(e) };
        }, [message]);
    };


    const cocher = (p: Projet, etape: string) =>
    {
        majProjet(p.id, (x) => { return majEtape(x, etape, (y) => { return { ...y, faite: j }; }); });
        noter({ type: "etape", date: j, projet: p.id, etape });
    };   
    // Unticking a mistake also takes back the points it gave
    const decocher = (p: Projet, etape: string) =>
    {
        const ids = idsDe(etat.entrees, (e) => { return e.type === "etape" && e.etape === etape; });
        retirer(ids, (e) =>
        {
            return e.projets.map((x) =>
            {
                if (x.id !== p.id)
                {
                    return x;
                }
                return { ...majEtape(x, etape, (y) => { return { ...y, faite: undefined }; }), maj: Date.now() };
            });
        }, "Étape décochée");
    };
    const rouvrir = (p: Projet) =>
    {
        const ids = idsDe(etat.entrees, (e) => { return e.type === "projet_clos" && e.projet === p.id; });
        retirer(ids, (e) =>
        {
            return e.projets.map((x) => { return x.id === p.id ? { ...x, clos: undefined, maj: Date.now() } : x; });
        }, "Projet rouvert");
    };


    return (
        <Carte titre="Projets et jalons" rune="ᛏ">
            <p class="aide">
                Découpe en étapes concrètes ("écrire l'intro de l'article", "envoyer la déclaration").
                +{XP.etape} XP par étape, +{XP.projetClos} XP à la clôture.
            </p>
            {projets.map((p) =>
            {
                let faites = 0;
                for (const e of p.etapes)
                {
                    if (e.faite)
                    {
                        faites++;
                    }
                }
                return (
                    <div class={`projet ${p.clos ? "clos" : ""}`}>
                        {edition === p.id ? (
                            <Retouche texte={p.titre} annuler={() => setEdition(null)}
                                      sauver={(t) =>
                                      {
                                          majProjet(p.id, (x) => { return { ...x, titre: t }; }, ["Projet renommé"]);
                                          setEdition(null);
                                      }} />
                        ) : (
                            <div class="projet-tete">
                                <strong>{p.titre}</strong>
                                <span class="aide">{p.domaine === "forge" ? "Pro" : "Perso"} - {faites}/{p.etapes.length}</span>
                                <BoutonIcone nom="crayon" discret label={`Renommer ${p.titre}`} onClick={() => setEdition(p.id)} />
                            </div>
                        )}
                        <ul class="etapes">
                            {p.etapes.map((e) => { return (
                                <li>
                                    {edition === e.id ? (
                                        <Retouche texte={e.titre} annuler={() => setEdition(null)} sauver={(t) =>
                                        {
                                            majProjet(p.id, (x) => { return majEtape(x, e.id, (y) => { return { ...y,
                                                titre: t }; }); },
                                                      ["Étape corrigée"]);
                                            setEdition(null);
                                        }} />
                                    ) : (  
                                        <>
                                            <label>
                                                <input type="checkbox" checked={Boolean(e.faite)} disabled={Boolean(p.clos)}
                                                       onChange={() => (e.faite ? decocher(p, e.id) : cocher(p,
                                                           e.id))} />
                                                <span class={e.faite ? "barre-texte" : ""}>{e.titre}</span>
                                            </label>
                                            <BoutonIcone nom="crayon" discret label={`Corriger ${e.titre}`} onClick={() => setEdition(e.id)} />
                                        </>
                                    )}
                                </li>
                            ); })}
                        </ul>  
                        {!p.clos && (
                            <form class="ligne-saisie" onSubmit={(ev) =>
                            {
                                ev.preventDefault();
                                const t = (nouvelleEtape[p.id] ?? "").trim();  
                                if (!t)
                                {
                                    return;
                                }
                                majProjet(p.id, (x) => { return { ...x, etapes: [...x.etapes, { id: nouvelId(),
                                    titre: t }] }; });
                                setNouvelleEtape({ ...nouvelleEtape, [p.id]: "" });
                            }}>
                                <input placeholder="Prochaine étape concrète" value={nouvelleEtape[p.id] ?? ""}
                                       required maxLength={LONGUEUR_TITRE}
                                       onInput={(ev) => setNouvelleEtape({ ...nouvelleEtape,
                                           [p.id]: ev.currentTarget.value })} />
                                <BoutonIcone nom="plus" label="Ajouter l'étape" type="submit" />
                            </form>
                        )}
                        {!p.clos && p.etapes.length > 0 && faites === p.etapes.length && (
                            <button type="button" class="principal" onClick={() =>
                            {
                                majProjet(p.id, (x) => { return { ...x, clos: j }; });
                                noter({ type: "projet_clos", date: j, projet: p.id });
                            }}>Clore le projet</button>
                        )}
                        {p.clos && <button type="button" class="lien" onClick={() => rouvrir(p)}>Rouvrir le projet</button>}
                    </div>  
                );
            })}
            <form class="nouveau-projet" onSubmit={(ev) =>
            {
                ev.preventDefault();
                if (titre.trim())
                {
                    const neuf = { id: nouvelId(), titre: titre.trim(), domaine, etapes: [], maj: Date.now() };
                    muter((e) => { return { ...e, projets: [...e.projets, neuf] }; });
                    setTitre("");
                }
            }}>
                <input placeholder="Nouveau projet" value={titre} required maxLength={LONGUEUR_TITRE}
                       onInput={(ev) => setTitre(ev.currentTarget.value)} />
                <Choix valeur={domaine} onChange={setDomaine} options={[{ v: "forge", l: "Pro" },
                                                                        { v: "esprit", l: "Perso" }]} />
                <button class="secondaire">Créer</button>
            </form>
            {etat.projets.some((p) => { return Boolean(p.clos); }) && (
                <button type="button" class="lien" onClick={() => setVoirClos(!voirClos)}>{voirClos ? "Masquer" : "Voir"} les projets clos</button>
            )}
        </Carte>
    );
}

function Ponctualite()
{
    const etat = useEtat();
    const j = aujour();
    const debut = lundi(j);
    const jours = joursDe(debut, ajouterJours(debut, 4));
    const fait = (d: string) => { return duJour(etat, d, "ponctuel").length > 0; };
    let faits = 0;
    for (const d of jours)
    {
        if (fait(d))
        {
            faits++;
        }
    }
    return (
        <Carte titre="À l'heure (8h25)" rune="ᛊ">
            <div class="semaine">
                {jours.map((d) => { return (
                    <div class={`jour-sem ${fait(d) ? "fait" : d < j ? "passe" : ""}`}>
                        {joli(d, true).split(" ")[0]}
                    </div>
                ); })}
            </div>
            <p class="aide">{faits}/5 cette semaine. 4 jours sur 5 font une semaine réussie (+{XP.ponctuelSemaine} XP), pas besoin d'être parfaite.</p>
            {!duJour(etat, j, "ponctuel").length && (
                <button type="button" class="secondaire" onClick={() => noter({ type: "ponctuel",
                    date: j })}>Arrivée à l'heure aujourd'hui</button>
            )}
        </Carte>
    );
}

export function Forge()
{
    return (
        <div class="pile">
            <Pomodoro />
            <Ponctualite />
            <Projets />
        </div>
    );
}
