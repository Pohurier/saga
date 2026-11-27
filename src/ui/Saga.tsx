// Saga : progression, runes, weekly streaks, current saga challenges and treat
// budget review, gold and rewards shop, achievements
import { useState } from "preact/hooks";
import type { Recompense, Revision, Saga } from "../core/types";
import { aujour, muter, noter, toast, useEtat } from "./store";
import { accorde, bornesSaga, euros, niveau, orDisponible, orDuMois, rang, sagaDu, series, xpParDomaine,
        xpTotal } from "../core/bilan";
import { CATALOGUE_DEFIS, defCatalogue } from "../core/defis";
import { propositionRevision } from "../core/reglement";
import { SUCCES, titreSucces } from "../core/succes";
import { nouvelId, reglages } from "../core/etat";
import { joli } from "../core/dates";
import { RANGS, RUNES, XP } from "../config";
import { Barre, BoutonIcone, Carte, Icone, LONGUEUR_TITRE, MOTIF_NOMBRE, Pastilles, nombre } from "./composants";


function Progression()
{
    const etat = useEtat();
    const xp = xpTotal(etat);  
    const n = niveau(xp);
    const dom = xpParDomaine(etat);
    const prochain = RANGS.find((r) => { return r.niveau > n.niveau; });
    const suivant = prochain ? ` Rang suivant : ${accorde(etat, prochain.titre)} au niveau ${prochain.niveau}.` : "";
    return (
        <Carte titre={`${rang(etat, n.niveau)} - niveau ${n.niveau}`} rune="ᛋ">
            <Barre valeur={n.dans} max={n.pour} />
            <p class="aide">{n.pour - n.dans} XP avant le niveau {n.niveau + 1}.{suivant} L'XP ne baisse jamais.</p>
            <div class="runes">
                {(Object.keys(RUNES) as (keyof typeof RUNES)[]).map((d) => { return (
                    <div class="rune-domaine">
                        <span class="rune grande">{RUNES[d].rune}</span>
                        <strong>{RUNES[d].nom}</strong>
                        <span>niv. {niveau(dom[d]).niveau}</span>
                        <span class="aide">{dom[d]} XP</span>
                    </div>
                ); })}
            </div>
        </Carte>
    );
}


function Series()
{
    const etat = useEtat();
    const s = series(etat, aujour());
    return (
        <Carte titre="Séries de la semaine" rune="ᛃ">
            <ul class="series">
                {s.map((x) => { return (
                    <li>
                        <span>{x.libelle}</span>
                        <Pastilles n={x.courante.faits} total={x.courante.attendus} label={x.libelle} />
                        <span class="aide">{x.semaines ? `${x.semaines} sem.` : ""}{x.total ? ` - ${x.total} au total` : ""}</span>
                    </li>
                ); })}
            </ul>
            <p class="aide">Une semaine réussit si la cible est atteinte sur les jours normaux. Une semaine en mode perturbation est neutre : elle ne casse rien.</p>
        </Carte>
    );
}

// The proposed floor and ceiling replace the budget, the review is kept in its history
function accepter(revision: Revision)
{
    muter((e) =>
    {
        const budget = { plancher: revision.plancher, plafond: revision.plafond, revisions: [...e.budget.revisions,
            revision], maj: Date.now() };
        return { ...e, budget };
    }, ["Budget révisé"]);
}


// Declining still records the review, with the current values : the same saga doesn't ask twice
function garder(revision: Revision)
{
    muter((e) =>
    {
        const refus = { ...revision, plancher: e.budget.plancher, plafond: e.budget.plafond, raison: "Budget conservé" };
        return { ...e, budget: { ...e.budget, revisions: [...e.budget.revisions, refus] } };
    }, ["Budget conservé"]);
}

function SagaCourante()
{
    const etat = useEtat();
    const ceJour = aujour();
    const enCours = sagaDu(etat, ceJour);
    const numero = enCours.numero;
    const cetteSaga = (x: Saga) => { return x.numero === numero; };
    const saga = etat.sagas.find(cetteSaga);
    const [libre, setLibre] = useState("");
    const revision = propositionRevision(etat, ceJour);
    const fait = (id: string) =>
    {
        return etat.entrees.some((ligne) => { return ligne.type === "defi" && ligne.saga === numero &&
                                             ligne.defi === id; });
    };
    // The picker disappears at 3 challenges, this bound only absorbs a double tap
    // FIXME : 2 devices each picking a 3rd one merge into 4, all kept. Let the user drop one?
    const ajouterDefi = (titre: string, auto?: string) =>
    {
        muter((e) =>
        {
            const existante = e.sagas.find(cetteSaga) ?? { numero, defis: [] };
            let suite = e;
            if (existante.defis.length < 3)
            {
                const defi = { id: nouvelId(), titre, ...(auto ? { auto } : {}) };
                const maj = { ...existante, defis: [...existante.defis, defi] };
                suite = { ...e, sagas: [...e.sagas.filter((x) => { return !cetteSaga(x); }), maj] };
            }
            return suite;
        });
    };
    const retirerDefi = (id: string) =>  
    {
        muter((e) =>
        {
            const sagas = e.sagas.map((x) =>
            {
                return cetteSaga(x) ? { ...x, defis: x.defis.filter((d) => { return d.id !== id; }) } : x;
            });
            // The tombstone keeps the other device's copy from bringing it back
            return { ...e, sagas, supprimes: [...e.supprimes, id] };
        });
    };
    const defis = saga?.defis ?? [];
    const { debut } = bornesSaga(etat, numero);
    // Catalogue challenges not already picked for this saga
    const pris = new Set(defis.map((d) => { return defCatalogue(d)?.id; }));
    const proposables = CATALOGUE_DEFIS.filter((c) => { return !pris.has(c.id); });


    return (
        <Carte titre={`Saga ${numero}`} rune="ᚱ">
            {enCours.avant ? (
                <p class="aide">
                    La première saga commence le {joli(enCours.debut)}. Choisis déjà trois défis, +{XP.defi} XP chacun.
                </p>
            ) : (
                <>
                    <p class="aide">
                        Du {joli(enCours.debut)} au {joli(enCours.fin)}, jour {enCours.jour}/{enCours.duree}.
                        Trois défis à choisir, +{XP.defi} XP chacun.
                    </p>
                    <Barre valeur={enCours.jour} max={enCours.duree} ton="givre" />
                </>
            )}
            {revision && (
                <div class="revision">
                    <strong>Révision du budget plaisir</strong>
                    <p>{revision.raison}.</p>
                    <p>Proposition : plancher {revision.plancher}, plafond {revision.plafond} (actuellement {etat.budget.plancher} / {etat.budget.plafond}).</p>
                    <div class="grille-choix">
                        <button type="button" class="principal" onClick={() => accepter(revision)}>Accepter</button>
                        <button type="button" onClick={() => garder(revision)}>Garder l'actuel</button>
                    </div>
                </div>
            )}
            <ul class="defis">
                {defis.map((d) =>
                {
                    const suivi = defCatalogue(d)?.suivi;
                    const ok = fait(d.id);
                    return (
                        <li class={ok ? "fait" : ""}>
                            {suivi ? (
                                // Auto-validated from the journal, no manual checkbox
                                <div class="defi-auto">
                                    <span class={`temoin ${ok ? "ok" : ""}`}>{ok ? <Icone nom="valider" /> : null}</span>
                                    <span>
                                        <span class="defi-titre">{d.titre}</span>
                                        <span class="aide"> - suivi auto - {ok ? "accompli" : suivi(etat, debut,
                                            ceJour).progres}</span>
                                    </span>
                                </div>
                            ) : (
                                <label>
                                    <input type="checkbox" checked={ok} disabled={ok || enCours.avant}
                                           onChange={() => noter({ type: "defi", date: ceJour, saga: numero,
                                                                  defi: d.id })} />
                                    <span class="defi-titre">{d.titre}</span>
                                </label>
                            )}
                            {!ok && <BoutonIcone nom="fermer" discret label={`Retirer ${d.titre}`} onClick={() => retirerDefi(d.id)} />} 
                        </li>
                    );
                })}
            </ul>
            {defis.length < 3 && (
                <div>
                    <h3>Choisir un défi ({defis.length}/3)</h3>
                    <div class="suggestions">  
                        {proposables.map((c) => { return (
                            <button type="button" class="puce" onClick={() => ajouterDefi(c.titre,
                                c.suivi ? c.id : undefined)}>
                                {c.suivi && <span class="rune" aria-label="suivi automatique">ᛉ</span>}{c.titre}
                            </button>
                        ); })}
                    </div>
                    <p class="aide">ᛉ suivi automatique à partir de ce que tu notes : il se coche tout seul et ne peut pas l'être à la main.</p>
                    <form class="ligne-saisie" onSubmit={(e) => { e.preventDefault(); if (libre.trim()) { ajouterDefi(libre.trim()); setLibre(""); } }}>
                        <input placeholder="Ou ton propre défi" value={libre} required maxLength={LONGUEUR_TITRE}
                               onInput={(e) => setLibre(e.currentTarget.value)} />
                        <BoutonIcone nom="plus" label="Ajouter ce défi" type="submit" />
                    </form>
                </div>
            )}
        </Carte>
    );
}


function Cagnotte()
{
    const etat = useEtat();
    const j = aujour();
    const r = reglages(etat);
    const dispo = orDisponible(etat);
    const [titre, setTitre] = useState("");
    const [prix, setPrix] = useState("");
    const [monetaire, setMonetaire] = useState(true);
    const prendre = (x: Recompense) =>
    {
        const achat = { id: nouvelId(), date: j, recompense: x.id, titre: x.titre, prix: x.prix };
        // The balance is checked again on the state the change applies to, not on the rendered one
        let pris = false;
        muter((e) =>
        {
            pris = orDisponible(e) >= x.prix;
            return pris ? { ...e, achats: [...e.achats, achat] } : e;
        });
        toast(pris ? `Récompense prise : ${x.titre}` : "Cagnotte insuffisante pour cette récompense");
    };
    const retirer = (id: string) =>
    {
        muter((e) =>
        {
            return { ...e, recompenses: e.recompenses.filter((y) => { return y.id !== id; }), supprimes: [...e.supprimes,
                id] };
        });
    };
    return (
        <Carte titre="Cagnotte" rune="ᚠ">
            <div class="chiffres">
                <div><span class="grand-chiffre">{euros(dispo)}</span><span>disponible</span></div>
                <div>
                    <span class="grand-chiffre">{euros(orDuMois(etat, j))}</span>
                    <span>gagné ce mois (max {euros(r.plafondOrMois)})</span>
                </div>
            </div>
            <p class="aide">Vire réellement cette somme sur un compte dédié à chaque fin de mois : c'est ce qui donne de la valeur à la cagnotte.</p>
            {dispo < 0 && (
                // 2 devices each took a reward the pot paid once : said, never hidden
                <p class="bandeau">
                    Deux récompenses prises sur deux appareils dépassent la cagnotte de {euros(-dispo)}. Les prochains
                    gains la rembourseront d'abord.
                </p>
            )}
            <ul class="boutique">
                {etat.recompenses.map((x) => { return (
                    <li>
                        <span>{x.titre}<span class="aide"> - {x.monetaire ? "achat" : "sans argent"}</span></span>
                        <button type="button" class="petit" disabled={dispo < x.prix} onClick={() => prendre(x)}>{euros(x.prix)}</button>
                        <button type="button" class="discret" aria-label="Retirer" onClick={() => retirer(x.id)}>✕</button>
                    </li>
                ); })}
            </ul>
            <form class="nouveau-projet" onSubmit={(e) =>
            {
                e.preventDefault();
                const p = nombre(prix);
                if (!titre.trim() || p === undefined)
                {
                    return;
                }
                const neuve = { id: nouvelId(), titre: titre.trim(), prix: Math.round(p * 100), monetaire };
                muter((x) => { return { ...x, recompenses: [...x.recompenses, neuve] }; });
                setTitre(""); setPrix("");
            }}>
                <input placeholder="Nouvelle récompense" value={titre} required maxLength={LONGUEUR_TITRE}
                       onInput={(e) => setTitre(e.currentTarget.value)} />
                <input inputMode="decimal" placeholder="Prix en €" value={prix} required pattern={MOTIF_NOMBRE} maxLength={7}
                       onInput={(e) => setPrix(e.currentTarget.value)} />   
                <label class="case"><input type="checkbox" checked={monetaire} onChange={() => setMonetaire(!monetaire)} /> coûte de l'argent réel</label>
                <button class="secondaire">Ajouter</button>
            </form>
            {etat.achats.length > 0 && (
                <details>
                    <summary>Récompenses prises ({etat.achats.length})</summary>
                    <ul class="liste-compacte">
                        {[...etat.achats].reverse().map((a) => { return <li>{joli(a.date)} - {a.titre} -
                                                                {euros(a.prix)}</li>; })}
                    </ul>
                </details>
            )}
        </Carte>
    );
}

function HautsFaits()
{
    const etat = useEtat();
    const obtenus = new Map<string, string>();
    for (const s of etat.succes)
    {
        obtenus.set(s.id, s.date);
    }
    return (
        <Carte titre={`Hauts faits (${obtenus.size}/${SUCCES.length})`} rune="ᛉ">
            <ul class="succes">
                {SUCCES.map((s) => { return (
                    <li class={obtenus.has(s.id) ? "obtenu" : ""}>
                        <strong>{titreSucces(etat, s)}</strong>
                        <span class="aide">{s.detail}{obtenus.has(s.id) ? ` - ${joli(obtenus.get(s.id)!)}` : ""}</span>
                    </li>
                ); })}
            </ul>
        </Carte>
    );
}

export function SagaVue()
{
    return (
        <div class="pile">
            <Progression />
            <SagaCourante />
            <Series /> 
            <Cagnotte />
            <HautsFaits />
        </div>
    );
}
