// Today : the screen opened every morning. Mode banner, quests, quick actions
// treat and screen budgets, and the day's log. The day before shows the same way, to complete it
import { useState } from "preact/hooks";
import type { Entree, Etat, Jour as JourIso, NiveauRepas, TacheJour } from "../core/types";
import { ACTIVITES, MODES, TACHES } from "../config";
import { aNePasRater, budget, catalogue } from "../core/bilan";
import { essentielsManquants, veilleAOuvrir } from "../core/objectif";
import { modeDu, periodeDu, reglages } from "../core/etat";
import { duJour, minutesTache } from "../core/regles";
import { CONSOMMATION } from "../core/reglement";
import { supprimable } from "../core/defis";
import { ajouterJours, joli } from "../core/dates";
import { aujour, noter, supprimer, useEtat } from "./store";
import { BoutonIcone, Carte, Choix, Feuille, Info, Pastilles } from "./composants";
import { FormPesee, FormPlaisir, FormSport, FormTache } from "./formulaires";
import { CarteEcrans } from "./Ecrans";

type Vue = "aujourdhui" | "hier";

// The last day this device opened the Day screen, screen state that never syncs
const CLE_OUVERTURE = "saga-jour-ouvert";


// At the 1st opening of a day, the day before comes first when it misses an essential
function vueInitiale(etat: Etat, j: JourIso): Vue
{
    let deja: string | null = null;
    try
    {
        deja = localStorage.getItem(CLE_OUVERTURE);
        localStorage.setItem(CLE_OUVERTURE, j);
    }
    catch { /* storage refused : the day opens on itself */ }
    return deja !== j && veilleAOuvrir(etat, j) ? "hier" : "aujourdhui";
}


type Ouvert = null | "pesee" | "sport" | "trek" | "plaisir" | "repas" | TacheJour;

function libelleEntree(e: Entree, etat: Etat): string
{
    switch (e.type)
    {
        case "pesee": return "Pesée";
        case "sport": return `${ACTIVITES[e.activite]} ${e.minutes} min`;
        case "tache": return `${TACHES[e.quoi].libelle} +${e.minutes} min`;
        case "repas": return `Repas : ${{ oui: "dans le cadre", plutot: "plutôt", non: "hors cadre" }[e.niveau]}`;
        case "plaisir": return catalogue(etat).find((p) => { return p.id === e.plaisir; })?.libelle ?? "Plaisir";
        case "joker": return "Joker du mois";
        case "pomodoro": return "Pomodoro";
        case "ponctuel": return "À l'heure";
        case "cafe": return e.sorte === "expresso" ? "Expresso" : "Cappuccino";
        case "ecran": return `${e.quoi === "jeu" ? "Jeu" : "Webnovel"} ${e.minutes} min`;
        case "yeux": return "Pause 20-20-20";
        case "dehors": return `Dehors ${e.minutes} min`;
        case "etape": return "Étape de projet";
        case "projet_clos": return "Projet clos";
        case "defi":
        {
            const saga = etat.sagas.find((s) => { return s.numero === e.saga; });
            return `Défi : ${saga?.defis.find((d) => { return d.id === e.defi; })?.titre ?? "saga"}`;
        }
        case "bonus": return e.raison;
        // A line synced from a newer version of the app, its type unknown here
        default: return "Entrée";
    }
}

// One meal answer a day : a new one replaces the previous
function ReponseRepas({ etat, date, fini }: { etat: Etat; date: JourIso; fini?: () => void })
{
    const deja = duJour(etat, date, "repas")[0];
    const choix: [NiveauRepas, string][] = [["oui", "Oui"], ["plutot", "Plutôt"], ["non", "Non"]];
    return (
        <div class="grille-choix">
            {choix.map(([v, l]) => { return (
                <button type="button" onClick={() =>
                {
                    if (deja)
                    {
                        supprimer(deja.id);
                    }
                    noter({ type: "repas", date, niveau: v });
                    fini?.();
                }}>{l}</button>
            ); })}
        </div>
    );
}


// Mounted again at each new day : the opening choice runs again, and a Hier view left open overnight
// never slides onto another day. The app redraws at midnight
export function Jour()
{
    const auj = aujour();
    return <JourOuvert key={auj} auj={auj} />;
}


function JourOuvert({ auj }: { auj: JourIso })
{
    const etat = useEtat();
    const [vue, setVue] = useState<Vue>(() => { return vueInitiale(etat, auj); });
    const estAuj = vue === "aujourdhui";
    const ceJour = estAuj ? auj : ajouterJours(auj, -1);
    const [ouvert, setOuvert] = useState<Ouvert>(null);
    const fermer = () => { setOuvert(null); };

    const mode = modeDu(etat, ceJour);
    const periode = periodeDu(etat, ceJour);
    // A quest still open today and not yet rewarded
    const quete = estAuj ? etat.quetes.find((q) =>
    {
        const recompensee = etat.entrees.some((ligne) => { return ligne.type === "bonus" &&
                                                          ligne.cle === `quete:${q.id}`; });
        return q.debut <= ceJour && ceJour <= q.fin && !recompensee;
    }) : undefined;
    // Count real gestures toward the quest (excluding screen slots, treats and bonuses)
    let gestesQuete = 0;
    if (quete)
    {
        for (const ligne of etat.entrees)
        {
            if (ligne.date >= quete.debut && ligne.date <= quete.fin && !CONSOMMATION.has(ligne.type))
            {
                gestesQuete++;
            }
        }
    }
    const rater = estAuj ? aNePasRater(etat, ceJour) : [];
    const veille = estAuj ? veilleAOuvrir(etat, ceJour) : null;
    const budgetSemaine = budget(etat, ceJour);
    const pesee = etat.pesees.find((p) => { return p.date === ceJour; });
    const repas = duJour(etat, ceJour, "repas")[0];
    const pomodoros = duJour(etat, ceJour, "pomodoro").length;
    const ponctuel = duJour(etat, ceJour, "ponctuel").length > 0;
    // Each profile sets its own hour, a fixed one in the code would be one person's
    const arrivee = reglages(etat).heureArrivee?.replace(":", "h");
    let dehors = 0;
    let sport = 0;
    for (const sortie of duJour(etat, ceJour, "dehors"))
    {
        dehors += sortie.minutes;
    }
    for (const seance of duJour(etat, ceJour, "sport"))
    {
        sport += seance.minutes;  
    }
    const journal = etat.entrees.filter((ligne) => { return ligne.date === ceJour; }).reverse();


    const tache = (q: TacheJour) =>
    {
        const minutes = minutesTache(etat, ceJour, q);
        return (
            <button type="button" class={`action ${minutes >= 30 ? "fait" : minutes >= 10 ? "valide" : ""}`} onClick={() => setOuvert(q)}>
                <strong>{TACHES[q].libelle}</strong>
                <span>{minutes ? `${minutes} min` : "10 min suffisent"}</span>
            </button>
        );
    };

    return (
        <div class="pile">
            <h1 class="date-jour">{joli(ceJour, true)}</h1>
            <Choix valeur={vue} onChange={setVue} options={[{ v: "aujourdhui", l: "Aujourd'hui" },
                                                            { v: "hier", l: "Hier" }]} />
            {!estAuj && <p class="aide">Ce que tu as oublié de noter hier, avec les mêmes points.</p>}

            {mode !== "normal" && (
                <Carte titre={`Mode ${MODES[mode].libelle}`} rune={MODES[mode].icone}>
                    <p class="aide">Jusqu'au {joli(periode!.fin)}. Les séries sont en pause, rien ne se casse. Le minimum :</p>
                    <ul class="liste">{MODES[mode].minimum.map((consigne) => { return <li>{consigne}</li>; })}</ul>
                    {mode === "trek" && (
                        <button type="button" class="principal" onClick={() => setOuvert("trek")}>
                            {sport ? `Marche notée : ${sport} min, en ajouter` : "Noter la marche du jour"}
                        </button>
                    )}
                </Carte>
            )}


            {quete && (
                <Carte titre="Quête de retour" rune="ᚠ">
                    <p>{quete.raison}. Trois petits gestes d'ici le {joli(quete.fin)}, n'importe lesquels.</p>
                    <Pastilles n={gestesQuete} total={3} label="Gestes" />
                </Carte>
            )}


            {rater.length > 0 && (
                <div class="bandeau">
                    Jamais deux fois de suite : {rater.join(", ").toLowerCase()}. Reprendre aujourd'hui rapporte un bonus.
                </div>
            )}

            {veille && (
                <Carte titre="Hier" rune="ᚢ">
                    <p class="aide">{joli(veille, true)}, il manque : {essentielsManquants(etat, veille).join(", ")}.</p>
                    {!duJour(etat, veille, "repas").length && (
                        <div>
                            <p class="aide">La journée était-elle dans ton cadre ?</p>
                            <ReponseRepas etat={etat} date={veille} />
                        </div>
                    )}
                    <button type="button" class="lien" onClick={() => setVue("hier")}>Compléter hier</button>
                </Carte>
            )}


            <div class="actions">
                <button type="button" class={`action ${pesee ? "fait" : ""}`} onClick={() => setOuvert("pesee")}>
                    <strong>Pesée</strong>
                    <span>{pesee ? `${pesee.poids.toLocaleString("fr-FR")} kg` : "au réveil"}</span>
                </button>
                <button type="button" class={`action ${sport ? "fait" : ""}`} onClick={() => setOuvert("sport")}>
                    <strong>Sport</strong>
                    <span>{sport ? `${sport} min` : "type, durée, difficulté"}</span>
                </button>
                {tache("menage")}
                {tache("admin")}
                {tache("projet")}
                <button type="button" class={`action ${repas ? (repas.niveau === "non" ? "valide" : "fait") : ""}`} onClick={() => setOuvert("repas")}>
                    <strong>Repas du jour</strong>
                    <span>{repas ? { oui: "dans le cadre", plutot: "plutôt",
                                    non: "hors cadre, c'est noté" }[repas.niveau] : "le soir"}</span>
                </button>
                <button type="button" class={`action ${ponctuel ? "fait" : ""}`}
                        onClick={() => ponctuel || noter({ type: "ponctuel", date: ceJour })}>
                    <strong>À l'heure</strong>
                    <span>{arrivee ? `arrivée avant ${arrivee}` : "arrivée prévue"}</span>
                </button>
                <button type="button" class="action" onClick={() => noter({ type: "pomodoro", date: ceJour })}>
                    <strong>Pomodoro</strong>
                    <span>{pomodoros} {estAuj ? "aujourd'hui" : "hier"}</span>
                </button>
            </div>

            <Carte titre="Café" rune="ᚲ">
                <div class="grille-choix">
                    <button type="button" onClick={() => noter({ type: "cafe", date: ceJour, sorte: "expresso" })}>
                        Expresso - libre
                    </button>
                    <button type="button" onClick={() => noter({ type: "cafe", date: ceJour, sorte: "cappuccino" })}>
                        Cappuccino - 1 plaisir
                    </button>
                </div>
            </Carte>

            <Carte titre="Plaisirs de la semaine" rune="ᚷ"
                   action={<BoutonIcone nom="plus" label="Noter un plaisir" onClick={() => setOuvert("plaisir")} />}>
                <Pastilles n={budgetSemaine.utilises} total={budgetSemaine.total} label="Plaisirs utilisés" />
                <p class="aide">
                    {budgetSemaine.utilises} / {budgetSemaine.total} utilisés
                    (plancher {budgetSemaine.plancher}, plafond {budgetSemaine.plafond}).
                    {budgetSemaine.xpProchain > 0 ? ` Encore ${budgetSemaine.xpProchain} XP cette semaine pour en gagner un.` : " Plafond atteint."} 
                    {budgetSemaine.jokerUtilise ? " Joker du mois utilisé." : " Joker du mois disponible."}
                </p>
            </Carte>

            <CarteEcrans etat={etat} date={ceJour} aujourdhui={estAuj} />

            <Carte titre="Yeux et dehors" rune="ᛇ">
                <div class="ligne-boutons">
                    <span>Pause 20-20-20</span>
                    <Info label="Qu'est-ce que le 20-20-20 ?">
                        <strong>Règle 20-20-20</strong> : toutes les <strong>20 minutes</strong> d'écran, regarder un point
                        à au moins <strong>20 pieds (6 m)</strong> pendant <strong>20 secondes</strong>. Les muscles qui
                        font la mise au point de près se relâchent, et on recommence à cligner. Une fenêtre, un couloir
                        ou le fond de la pièce suffisent.
                    </Info>
                    <button type="button" class="petit" onClick={() => noter({ type: "yeux", date: ceJour })}>+1</button>
                    <span class="aide">{duJour(etat, ceJour, "yeux").length} {estAuj ? "aujourd'hui" : "hier"}</span>
                </div>
                <div class="ligne-boutons">
                    <span>Dehors</span>
                    {[15, 30, 60].map((duree) => { return (
                        <button type="button" class="petit" onClick={() => noter({ type: "dehors", date: ceJour,
                            minutes: duree })}>
                            +{duree}
                        </button>
                    ); })}
                    <span class="aide">{dehors} min</span>
                </div>
            </Carte>

            <Carte titre="Journal du jour" rune="ᛃ">
                {journal.length === 0 && <p class="aide">Rien encore. Un seul geste suffit pour commencer.</p>}  
                <ul class="journal">
                    {journal.map((ligne) => { return (
                        <li>
                            <span class="heure">{ligne.heure}</span>
                            <span class="quoi">{libelleEntree(ligne, etat)}</span>
                            <span class="gain">{ligne.xp ? `+${ligne.xp}` : ""}</span> 
                            {supprimable(ligne, etat) && (
                                <button type="button" class="discret" aria-label="Supprimer" onClick={() => supprimer(ligne.id)}>✕</button>
                            )}
                        </li>
                    ); })}
                </ul>
            </Carte>

            <Feuille titre="Pesée du matin" ouverte={ouvert === "pesee"} fermer={fermer}>
                <FormPesee date={ceJour} fini={fermer} />
            </Feuille>
            <Feuille titre="Sport" ouverte={ouvert === "sport"} fermer={fermer}>
                <FormSport date={ceJour} fini={fermer} />
            </Feuille>
            <Feuille titre="Marche du jour" ouverte={ouvert === "trek"} fermer={fermer}>
                <FormSport date={ceJour} fini={fermer} activite="randonnee" minutes={240} />
            </Feuille>
            <Feuille titre="Plaisir" ouverte={ouvert === "plaisir"} fermer={fermer}>
                <FormPlaisir date={ceJour} fini={fermer} />
            </Feuille>
            {(["menage", "admin", "projet"] as TacheJour[]).map((q) => { return (
                <Feuille titre={TACHES[q].libelle} ouverte={ouvert === q} fermer={fermer}>
                    <FormTache date={ceJour} quoi={q} fini={fermer} />
                </Feuille>
            ); })}
            <Feuille titre="Repas du jour" ouverte={ouvert === "repas"} fermer={fermer}>
                <p class="aide">
                    Une seule question : la journée était-elle dans ton cadre ? "Non" ne coûte rien. Oubliée ce
                    soir, elle reviendra demain matin.
                </p>
                <ReponseRepas etat={etat} date={ceJour} fini={fermer} />
            </Feuille>
        </div>
    );
}


export { libelleEntree };
