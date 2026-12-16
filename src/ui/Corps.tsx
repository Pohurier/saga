// Body : weight trend and targets, measurements, treat budget
import { useState } from "preact/hooks";
import { aujour, muter, useEtat } from "./store";
import { retirerRepere } from "./actionsProfil";
import { fenetreCourbe, moyenne7, pente, projection, zone, LIBELLE_ZONE } from "../core/tendance";
import { budget, catalogue } from "../core/bilan";
import { dureeEnSemaines, ecartJours, joli } from "../core/dates";
import { nouvelId, reglages, reperesEntre } from "../core/etat";
import { REPERES } from "../config";
import { BoutonIcone, Carte, Choix, Feuille, fr1, LONGUEUR_TITRE } from "./composants";
import { Graphique } from "./Graphique";
import { FormMensurations, FormPesee, FormPlaisir, FormRepere } from "./formulaires";


const COUTS = [1, 2, 3].map((n) => { return { v: n, l: `${n} pl.` }; });

function retirer(id: string)
{
    muter((e) => 
    {
        return { ...e, plaisirs: (e.plaisirs ?? []).filter((x) => { return x.id !== id; }),
                supprimes: [...e.supprimes, id] };
    }, ["Plaisir retiré"]);
}


export function Corps()
{
    const etat = useEtat();
    const ceJour = aujour();
    const parametres = reglages(etat);
    const [periode, setPeriode] = useState(28);
    const [ouvert, setOuvert] = useState<null | "pesee" | "mens" | "plaisir" | "repere">(null);
    const [nouveau, setNouveau] = useState("");
    const [cout, setCout] = useState(1);
    const fermer = () => { setOuvert(null); };

    const m7 = moyenne7(etat.pesees, ceJour);
    const p14 = pente(etat.pesees, ceJour, 14);
    const p28 = pente(etat.pesees, ceJour, 28, 10);
    const z = zone(p14);
    // The target is the profile's own, absent until it sets one
    const cible = parametres.poidsCible;
    const jours = parametres.dateCible ? ecartJours(ceJour, parametres.dateCible) : 0;
    const requis = m7 !== null && cible !== null && jours > 0 ? ((cible - m7) / jours) * 7 : null;
    // Only project a straight trend line while weight is going down because stretching
    // a short rise over 7 months would be both wrong and discouraging
    const proj = m7 !== null && p28 !== null && p28 < 0 && jours > 0 ? projection(m7, p28, jours) : null;
    const budgetSemaine = budget(etat, ceJour);
    const mens = [...etat.mensurations].reverse().slice(0, 6);
    const fenetre = fenetreCourbe(etat.pesees, periode);
    const reperes = fenetre ? reperesEntre(etat, fenetre.debut, fenetre.fin) : [];

    return (
        <div class="pile">
            <Carte titre="Poids" rune="ᚢ" action={<BoutonIcone nom="plus" label="Noter la pesée" onClick={() => setOuvert("pesee")} />}>
                <Choix valeur={periode} onChange={setPeriode}
                       options={[{ v: 28, l: "4 sem." }, { v: 90, l: "3 mois" }, { v: 365, l: "1 an" }]} />
                <Graphique pesees={etat.pesees} jours={periode} cible={cible ?? undefined} reperes={reperes} />
                <div class="chiffres">
                    <div><span class="grand-chiffre">{m7 !== null ? fr1(m7) : "-"}</span><span>moyenne 7 j (kg)</span></div>
                    <div>
                        <span class="grand-chiffre">{p14 !== null ? (p14 > 0 ? "+" : "") + fr1(p14) : "-"}</span>
                        <span>kg/sem sur 14 j</span>
                    </div>
                </div>
                <p class={`zone zone-${z}`}>{LIBELLE_ZONE[z]}</p>
                <p class="aide">Une pesée isolée ne dit rien (+/-0,45 kg de bruit). Seules la moyenne et la pente comptent.</p>
                {reperes.length > 0 && (
                    <ul class="journal">
                        {reperes.map((r) => { return (
                            <li>
                                <span class="quoi">{r.libelle ?? REPERES[r.type]}</span>
                                <span class="aide">{r.debut === r.fin ? joli(r.debut) : `${joli(r.debut)} au ${joli(r.fin)}`}</span>
                                <button type="button" class="discret" aria-label="Retirer le repère" onClick={() => retirerRepere(r.id)}>✕</button>
                            </li>
                        ); })}
                    </ul>
                )}
                <button type="button" class="lien" onClick={() => setOuvert("repere")}>Ajouter un repère</button>
            </Carte>

            <Carte titre="Objectif" rune="ᛏ">
                {cible === null || !parametres.dateCible ? (
                    <p class="aide">Aucune cible. Choisis un poids et une date dans l'onglet Plus, si tu le souhaites.</p>
                ) : (
                    <p>
                        Cible du {joli(parametres.dateCible)} : <strong>{fr1(cible)} kg</strong>
                        {parametres.poidsCibleLong !== null ? `, puis ${fr1(parametres.poidsCibleLong)} kg à long terme` : ""}.
                    </p>
                )}
                {requis !== null && (
                    // Format weight delta in words because a minus sign read as a loss when the target is higher
                    <p class="aide">
                        Rythme nécessaire : {requis <= 0 ? "perte" : "prise"} de {fr1(Math.abs(requis))} kg/sem pendant
                        {" "}{dureeEnSemaines(jours)}.
                    </p>
                )}
                {proj !== null && parametres.dateCible && (
                    <p class="aide">Au rythme des 4 dernières semaines : environ {fr1(proj)} kg le {joli(parametres.dateCible)}.</p>
                )}
                <p class="aide">
                    Prendre du muscle fait monter la balance. Le tour de taille et les défis "forme"
                    (randonnée longue, séances de salle) racontent la vraie progression.
                </p>
            </Carte>

            <Carte titre="Mensurations" rune="ᛗ" action={<BoutonIcone nom="plus" label="Prendre les mensurations" onClick={() => setOuvert("mens")} />}>
                {mens.length === 0 ? <p class="aide">Une fois par semaine,
                 le même jour. Le tour de taille est le plus parlant.</p> : (
                    <table class="tableau">
                        <thead><tr><th>Date</th><th>Taille</th><th>Hanches</th><th>Cuisse</th><th>Bras</th><th>Poitr.</th></tr></thead>
                        <tbody>
                            {mens.map((m) => { return (
                                <tr><td>{joli(m.date)}</td><td>{m.taille ?? "-"}</td><td>{m.hanches ?? "-"}</td> 
                                    <td>{m.cuisse ?? "-"}</td><td>{m.bras ?? "-"}</td><td>{m.poitrine ?? "-"}</td></tr>
                            ); })}
                        </tbody>
                    </table>
                )}
            </Carte>

            <Carte titre="Budget plaisir" rune="ᚷ" action={<BoutonIcone nom="plus" label="Noter un plaisir" onClick={() => setOuvert("plaisir")} />}>
                <p>
                    Cette semaine : <strong>{budgetSemaine.total}</strong> plaisirs ({budgetSemaine.plancher} offerts
                    + {budgetSemaine.gagnes} gagnés, plafond {budgetSemaine.plafond}), {budgetSemaine.utilises} utilisés.
                    {budgetSemaine.xpProchain > 0 ? ` Encore ${budgetSemaine.xpProchain} XP cette semaine pour en gagner un.` : " Plafond atteint."}
                </p>
                <p class="aide">
                    Le plancher est garanti quoi que dise la balance. Les gestes de la semaine en ajoutent un tous les
                    {" "}{parametres.xpParPlaisir} XP. Le plancher et le plafond se revoient à la fin de chaque saga selon la tendance.
                </p>
                <h3>Catalogue</h3>
                <ul class="catalogue">
                    {catalogue(etat).map((p) =>
                    {
                        // Allow deleting only custom user treats while keeping the built-in catalogue
                        const perso = etat.plaisirs?.some((x) => { return x.id === p.id; });
                        return (
                            <li>
                                <span>{p.libelle}</span>
                                <span class="aide">{p.cout} pl.</span>
                                {perso && <BoutonIcone nom="fermer" discret label={`Retirer ${p.libelle}`} onClick={() => retirer(p.id)} />}
                            </li>
                        );
                    })}
                </ul>
                <form class="ligne-saisie plaisir-neuf" onSubmit={(ev) =>
                {
                    ev.preventDefault();
                    const libelle = nouveau.trim();
                    if (!libelle)
                    {
                        return;
                    }
                    const neuf = { id: nouvelId(), libelle, cout };
                    muter((e) => { return { ...e, plaisirs: [...(e.plaisirs ?? []), neuf] }; },
                          [`Plaisir ajouté : ${libelle}`]);
                    setNouveau("");
                }}>
                    <input placeholder="Nouveau plaisir (ex. burger)" value={nouveau} required maxLength={LONGUEUR_TITRE}
                           onInput={(e) => setNouveau(e.currentTarget.value)} />
                    <Choix valeur={cout} onChange={setCout} options={COUTS} />
                    <BoutonIcone nom="plus" label="Ajouter ce plaisir" type="submit" />
                </form>
            </Carte>

            <Feuille titre="Pesée du matin" ouverte={ouvert === "pesee"} fermer={fermer}>
                <FormPesee date={ceJour} fini={fermer} />
            </Feuille>
            <Feuille titre="Mensurations" ouverte={ouvert === "mens"} fermer={fermer}>
                <FormMensurations date={ceJour} fini={fermer} />
            </Feuille>
            <Feuille titre="Plaisir" ouverte={ouvert === "plaisir"} fermer={fermer}>
                <FormPlaisir date={ceJour} fini={fermer} />
            </Feuille>
            <Feuille titre="Repère" ouverte={ouvert === "repere"} fermer={fermer}>
                <FormRepere date={ceJour} fini={fermer} />
            </Feuille>
        </div>
    );
}
