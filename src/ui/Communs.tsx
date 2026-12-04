// Projects shared with the other profiles of the private repository
import { useState } from "preact/hooks";
import type { EtapeCommune, Etat, ProjetCommun } from "../core/types";
import { ajouterEtape, auteurs, closLe, cloreCommun, cocher, communsVisibles, creerCommun, decocher, etapeFaite,
        etapesVisibles, profilDe, renommerCommun, renommerEtape, retirerCommun, retirerEtape,
        rouvrirCommun } from "../core/communs";
import { XP } from "../config";
import { aujour, muter, toast, useEtat } from "./store";
import { BoutonIcone, Carte, LONGUEUR_TITRE, NouveauProjet, Retouche } from "./composants";


function basculer(p: ProjetCommun, e: EtapeCommune, mienne: boolean)
{
    if (mienne)
    {
        muter((x) => { return decocher(x, p.id, e.id, Date.now()); }, ["Étape décochée"]);
        return;
    }
    // The points are known once counted on the state the tick apply to
    let messages: string[] = [];
    muter((x) =>
    {
        const r = cocher(x, p.id, e.id, aujour(), Date.now());
        messages = r.messages;
        return r.etat;
    });
    messages.forEach((m) => { toast(m); });
}   


function LigneEtape({ p, e, qui, fige }: { p: ProjetCommun; e: EtapeCommune; qui: string; fige: boolean })
{
    const [edition, setEdition] = useState(false);
    const noms = auteurs(e);
    const mienne = noms.includes(qui);
    const autres = noms.filter((n) => { return n !== qui; });
    if (edition)
    {
        return (
            <li>
                <Retouche texte={e.titre} annuler={() => setEdition(false)} sauver={(t) =>
                {
                    muter((x) => { return renommerEtape(x, p.id, e.id, t, Date.now()); }, ["Étape corrigée"]);
                    setEdition(false);
                }} />
                <button type="button" class="lien" onClick={() =>
                {
                    muter((x) => { return retirerEtape(x, p.id, e.id); }, ["Étape supprimée"]);
                }}>Supprimer</button>
            </li>
        );
    }
    return (
        <li>
            <label>
                <input type="checkbox" checked={mienne} disabled={fige} onChange={() => basculer(p, e, mienne)} />
                <span>
                    <span class={etapeFaite(e) ? "barre-texte" : ""}>{e.titre}</span>
                    {autres.length > 0 && <span class="aide"> - {autres.join(", ")}</span>}
                </span>
            </label>
            {!fige && (
                <BoutonIcone nom="crayon" discret label={`Corriger ${e.titre}`} onClick={() => setEdition(true)} />
            )}
        </li>
    );
}


function Commun({ p, qui }: { p: ProjetCommun; qui: string })
{
    const [edition, setEdition] = useState(false);
    const [confirmer, setConfirmer] = useState(false);
    const [etape, setEtape] = useState("");
    const etapes = etapesVisibles(p);
    const faites = etapes.filter(etapeFaite).length;
    const clos = closLe(p) !== null;
    const changer = (f: (x: Etat) => Etat, message?: string) => { muter(f, message ? [message] : []); };
    const fermer = () => { setEdition(false); setConfirmer(false); };
    return (
        <div class={`projet ${clos ? "clos" : ""}`}>
            {edition ? (
                <>
                    <Retouche texte={p.titre} annuler={fermer} sauver={(t) =>
                    {
                        changer((x) => { return renommerCommun(x, p.id, t, Date.now()); }, "Projet renommé");
                        fermer();
                    }} />
                    {/* Final, and on everyone's phone : 2 taps */}
                    <button type="button" class="lien" onClick={() =>
                    {
                        if (confirmer)
                        {
                            changer((x) => { return retirerCommun(x, p.id); }, "Projet supprimé");
                        }
                        setConfirmer(true);
                    }}>{confirmer ? "Confirmer : supprimer pour tous" : "Supprimer le projet"}</button>
                </>
            ) : (
                <div class="projet-tete">
                    <strong>{p.titre}</strong>
                    <span class="aide">{p.domaine === "forge" ? "Pro" : "Perso"} - {faites}/{etapes.length}</span>
                    <BoutonIcone nom="crayon" discret label={`Modifier ${p.titre}`} onClick={() => setEdition(true)} />
                </div>
            )}
            <ul class="etapes">
                {etapes.map((e) => { return <LigneEtape key={e.id} p={p} e={e} qui={qui} fige={clos} />; })}
            </ul>
            {!clos && (
                <form class="ligne-saisie" onSubmit={(ev) =>
                {
                    ev.preventDefault();
                    const t = etape.trim();
                    if (t)
                    {
                        changer((x) => { return ajouterEtape(x, p.id, t, Date.now()); });
                        setEtape("");
                    }
                }}>
                    <input placeholder="Prochaine étape concrète" value={etape} required maxLength={LONGUEUR_TITRE}
                           onInput={(ev) => setEtape(ev.currentTarget.value)} />
                    <BoutonIcone nom="plus" label="Ajouter l'étape" type="submit" />
                </form>
            )}
            {!clos && etapes.length > 0 && faites === etapes.length && (
                <button type="button" class="principal" onClick={() =>
                {
                    changer((x) => { return cloreCommun(x, p.id, aujour(), Date.now()); });
                }}>Clore le projet</button>
            )}
            {clos && (
                <button type="button" class="lien" onClick={() =>
                {
                    changer((x) => { return rouvrirCommun(x, p.id, Date.now()); }, "Projet rouvert");
                }}>Rouvrir le projet</button>
            )}
        </div>
    );
}


export function Communs()
{
    const etat = useEtat();
    const [voirClos, setVoirClos] = useState(false);
    const qui = profilDe(etat);
    const tous = communsVisibles(etat);
    if (!qui || !etat.sync?.depot)
    {
        return (
            <Carte titre="Projets communs" rune="ᚷ">
                <p class="aide">Pour partager un projet, règle la synchro et ton profil dans l'onglet Plus.</p>
            </Carte>
        );
    }
    const projets = tous.filter((p) => { return voirClos || !closLe(p); });
    return (
        <Carte titre="Projets communs" rune="ᚷ">
            <p class="aide">
                Visibles par tous les profils du dépôt. +{XP.etape} XP à qui coche une étape, +{XP.projetClos} XP à la
                clôture pour chaque participant.
            </p>
            {projets.map((p) => { return <Commun key={p.id} p={p} qui={qui} />; })}
            <NouveauProjet libelle="Nouveau projet commun" depart="esprit" creer={(titre, domaine) =>
            {
                muter((x) => { return creerCommun(x, titre, domaine, Date.now()); });
            }} />
            {tous.some((p) => { return closLe(p) !== null; }) && (
                <button type="button" class="lien" onClick={() => setVoirClos(!voirClos)}>
                    {voirClos ? "Masquer" : "Voir"} les projets clos
                </button>
            )}
        </Carte>
    );
}
