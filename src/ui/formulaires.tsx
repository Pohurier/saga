// Entry forms shown in bottom sheets. Each one is meant to take 2 taps
import { useState } from "preact/hooks";
import type { Activite, Difficulte, Jour, TacheJour, TypeRepere } from "../core/types";
import { ACTIVITES, DIFFICULTES, POIDS_MAX, POIDS_MIN, REPERE_MAX_JOURS, REPERES, TACHES, XP } from "../config";
import { noter, sauverMensuration, sauverPesee, useEtat } from "./store";
import { ajouterRepere } from "./actionsProfil";
import { repereValide } from "../core/etat";
import { ajouterJours } from "../core/dates";
import { budget, catalogue } from "../core/bilan";
import { bareme, minutesTache } from "../core/regles";
import { Champ, Choix, LONGUEUR_TITRE, MOTIF_NOMBRE, nombre } from "./composants";


export function FormPesee({ date, fini }: { date: Jour; fini: () => void })
{
    const etat = useEtat();
    const existante = etat.pesees.find((p) => { return p.date === date; });
    // Only what was mesured this day fill a field, the previous weigh-in stays greyed in
    // the placeholder. A weight typed alone records a pesée with the weight alone
    const derniere = [...etat.pesees].reverse().find((p) => { return p.date < date; });
    const depart =
    {
        poids: existante?.poids?.toString() ?? "",
        fat: existante?.fat?.toString() ?? "",
        eau: existante?.eau?.toString() ?? "",
        muscles: existante?.muscles?.toString() ?? "",
        os: existante?.os?.toString() ?? "",
    };
    const [v, setV] = useState(depart);
    const [details, setDetails] = useState(false);
    const poids = nombre(v.poids);
    // XXX : the 4 percentages are never checked as a whole, which total would hold ?
    // A percentage is empty or between 0 and 100, like the weight it can't be a typo
    const pourcent = (s: string) => { const x = nombre(s); return s.trim() === "" || (x !== undefined && x >= 0 && x <=
        100); };
    // Match the file parser weight bounds to keep form and import validation consistent
    const ok = poids !== undefined && poids >= POIDS_MIN && poids <= POIDS_MAX
        && pourcent(v.fat) && pourcent(v.eau) && pourcent(v.muscles) && pourcent(v.os);
    const champ = (k: keyof typeof v, label: string) =>
    {
        return (
            <Champ label={label}>
                <input inputMode="decimal" pattern={MOTIF_NOMBRE} maxLength={6} value={v[k]}
                       placeholder={derniere?.[k]?.toString() ?? ""}
                       onInput={(e) => setV({ ...v, [k]: e.currentTarget.value })} />
            </Champ>
        );
    };
    return (
        <form onSubmit={(e) =>
        {
            e.preventDefault();
            if (!ok)
            {
                return;
            }
            sauverPesee({ date, poids: poids!, fat: nombre(v.fat), eau: nombre(v.eau),
                          muscles: nombre(v.muscles), os: nombre(v.os) });
            fini();
        }}>
            <Champ label="Poids (kg)">
                <input class="grand" inputMode="decimal" autoFocus required pattern={MOTIF_NOMBRE} maxLength={6}
                       placeholder={derniere ? String(derniere.poids) : "en kg"}
                       value={v.poids} onInput={(e) => setV({ ...v, poids: e.currentTarget.value })} />
            </Champ>
            <button type="button" class="lien" onClick={() => setDetails(!details)}>
                {details ? "Masquer" : "Ajouter"} graisse, eau, muscles, os
            </button>
            {details && (
                <div class="grille-2">
                    {champ("fat", "Graisse %")}
                    {champ("eau", "Eau %")}
                    {champ("muscles", "Muscles %")}   
                    {champ("os", "Os %")}
                </div>
            )}
            <button class="principal" disabled={!ok}>Enregistrer</button>
        </form>
    );
}


export function FormMensurations({ date, fini }: { date: Jour; fini: () => void })
{
    const etat = useEtat();
    // Redoing the day's measures starts from them, an earlier day only gives examples
    const duJour = etat.mensurations.find((x) => { return x.date === date; });
    const derniere = [...etat.mensurations].reverse().find((x) => { return x.date < date; });
    const cles = [["taille", "Tour de taille"], ["hanches", "Hanches"], ["cuisse", "Cuisse"],
                  ["bras", "Bras"], ["poitrine", "Poitrine"]] as const;
    const [v, setV] = useState<Record<string, string>>(() =>
    {
        const r: Record<string, string> = {};
        for (const [k] of cles)
        {
            r[k] = duJour?.[k]?.toString() ?? "";
        }
        return r;
    });
    // Reject body measurements outside 10-250 cm to catch decimal typos like "4000" for "40,00"
    // and avoid overwriting a valid measure on save
    const m: Record<string, number | undefined> = {};
    const fausses: string[] = [];
    let n = 0;
    for (const [k, l] of cles)
    {
        const cm = nombre(v[k] ?? "");
        m[k] = cm !== undefined && cm >= 10 && cm <= 250 ? cm : undefined;
        if (m[k] !== undefined)
        {
            n++;
        }
        else if ((v[k] ?? "").trim() !== "")
        {
            fausses.push(l);
        }
    }
    return (
        <form onSubmit={(e) =>
        {
            e.preventDefault();
            if (!n || fausses.length > 0)
            {
                return;
            }
            sauverMensuration({ date, ...m });
            fini();
        }}>
            <p class="aide">En centimètres, au même endroit chaque semaine. Une mesure suffit.</p>
            <div class="grille-2">
                {cles.map(([k, l]) => { return (
                    <Champ label={l}>
                        <input inputMode="decimal" pattern={MOTIF_NOMBRE} maxLength={5} placeholder={derniere?.[k]?.toString() ?? ""}
                               value={v[k] ?? ""} onInput={(e) => setV({ ...v, [k]: e.currentTarget.value })} />
                    </Champ>
                ); })}
            </div>
            {fausses.length > 0 && (
                <p class="bandeau">Entre 10 et 250 cm : {fausses.join(", ").toLowerCase()}. Corrige ou vide le champ.</p>
            )}
            <button class="principal" disabled={!n || fausses.length > 0}>
                Enregistrer (+{XP.mensuration} XP)
            </button>
        </form>
    );
}


interface PropsSport
{
    date: Jour;
    fini: () => void;
    activite?: Activite;
    minutes?: number;
}

export function FormSport({ date, fini, activite: init, minutes: initMinutes }: PropsSport)
{
    const etat = useEtat();
    const [activite, setActivite] = useState<Activite>(init ?? "salle");
    const [choix, setChoix] = useState(initMinutes ?? 30);
    const [difficulte, setDifficulte] = useState<Difficulte>("moderee");
    const [libre, setLibre] = useState("");
    // A typed duration of 0, below zero or not a number would leave the previous one recorded
    const nLibre = nombre(libre);
    const libreValide = nLibre !== undefined && nLibre >= 1 && nLibre <= 600;
    const libreOk = libre.trim() === "" || libreValide;
    // Recompute on each render because clearing the field digit by digit falls back to the selected preset
    const minutes = libre.trim() !== "" && libreValide ? Math.round(nLibre!) : choix;
    // Preview the XP actually credited after daily caps and earlier sessions
    const xp = bareme(etat, { type: "sport", date, activite, minutes, difficulte }).xp;
    // A trek opens on long durations, any other session on short ones
    const long = (initMinutes ?? 0) >= 180;
    const durees = [15, 30, 45, 60, 90, 180, 240, 360].filter((m) => { return long ? m >= 60 : m <= 180; });
    const optionsDuree = durees.map((m) => { return { v: m, l: m < 60 ? `${m} min` : `${m / 60} h` }; });
    const optionsDifficulte = (Object.keys(DIFFICULTES) as Difficulte[]).map((d) => { return { v: d,
        l: DIFFICULTES[d] }; });
    return (
        <div>
            <div class="grille-choix">
                {(Object.keys(ACTIVITES) as Activite[]).map((a) => { return (
                    <button type="button" class={a === activite ? "actif" : ""} onClick={() => setActivite(a)}>
                        {ACTIVITES[a]}
                    </button>
                ); })}
            </div>
            <h3>Durée</h3>
            <Choix valeur={minutes} onChange={(m) => { setChoix(m); setLibre(""); }} options={optionsDuree} />
            <Champ label="ou en minutes">
                <input inputMode="numeric" pattern="[0-9]{1,3}" maxLength={3} value={libre} placeholder="ex. 40"
                       onInput={(e) => { setLibre(e.currentTarget.value); }} />
            </Champ>
            <h3>Difficulté</h3>
            <Choix valeur={difficulte} onChange={setDifficulte} options={optionsDifficulte} />
            <button class="principal" disabled={!libreOk} onClick={() => { noter({ type: "sport", date, activite,
                minutes,
                                                              difficulte }); fini(); }}>
                Noter - ~{xp} XP
            </button>
        </div>
    );
}

export function FormTache({ date, quoi, fini }: { date: Jour; quoi: TacheJour; fini: () => void })
{
    const etat = useEtat();
    const deja = minutesTache(etat, date, quoi);
    return (
        <div>
            <p class="aide">
                Déjà {deja} min aujourd'hui. {XP.tacheSeuilMin} min valident la journée,
                {" "}{XP.tachePleineMin} min donnent les points complets. Pas de rattrapage, pas de dette.
            </p>
            <div class="grille-choix">
                {[5, 10, 15, 20, 30].map((m) => { return (
                    <button type="button" onClick={() => { noter({ type: "tache", date, quoi, minutes: m }); fini(); }}>
                        +{m} min
                    </button>
                ); })}
            </div>
            {quoi === "admin" && (
                <p class="aide">Bloquée ? Écris la toute prochaine action concrète, lance un pomodoro de 2 min dans la Forge, et arrête-toi si tu veux.</p>
            )}
            <p class="aide">{TACHES[quoi].libelle}</p>
        </div>
    );
}


export function FormPlaisir({ date, fini }: { date: Jour; fini: () => void })
{ 
    const etat = useEtat();
    const b = budget(etat, date);
    // The cappuccino has its own button on the coffee card
    const plaisirs = catalogue(etat).filter((p) => { return p.id !== "cappuccino"; });
    return (
        <div>
            <p class="aide">
                {b.restants >= 0 ? `Il reste ${b.restants} plaisirs cette semaine.` : `Budget dépassé de ${-b.restants}.`}
                {" "}C'est noté pour la lucidité, sans aucune pénalité.
            </p>
            <div class="grille-choix">
                {plaisirs.map((p) => { return (
                    <button type="button" onClick={() => { noter({ type: "plaisir", date, plaisir: p.id,
                                                                  cout: p.cout }); fini(); }}>
                        {p.libelle}{p.cout > 1 ? ` (${p.cout})` : ""}
                    </button>
                ); })}
            </div>
            <button class={b.jokerUtilise ? "secondaire" : "principal"} disabled={b.jokerUtilise}
                    onClick={() => { noter({ type: "joker", date }); fini(); }}>
                {b.jokerUtilise ? "Joker du mois déjà utilisé" : "Utiliser le joker du mois"}
            </button>
        </div>
    );
}


// A marker set by hand, to remember why the curve jumped
export function FormRepere({ date, fini }: { date: Jour; fini: () => void })
{
    const [debut, setDebut] = useState(ajouterJours(date, -1));
    const [fin, setFin] = useState(date);
    const [type, setType] = useState<TypeRepere>("hydrique");
    const [libelle, setLibelle] = useState("");
    const ok = repereValide(debut, fin);
    const types = (Object.keys(REPERES) as TypeRepere[]).map((t) => { return { v: t, l: REPERES[t] }; });
    return (
        <div>
            <p class="aide">Explique un saut de la courbe. Aucun effet sur la tendance ni sur les points.</p>
            <Choix valeur={type} onChange={setType} options={types} />
            <div class="grille-2">
                <Champ label="Du"><input type="date" value={debut} onInput={(e) => setDebut(e.currentTarget.value)} /></Champ>
                <Champ label="Au"><input type="date" value={fin} min={debut} onInput={(e) => setFin(e.currentTarget.value)} /></Champ>
            </div>
            <Champ label="Libellé (optionnel)">
                <input value={libelle} maxLength={LONGUEUR_TITRE} onInput={(e) => setLibelle(e.currentTarget.value)} />
            </Champ>
            {!ok && <p class="aide">Une période de {REPERE_MAX_JOURS} jours au plus, la fin après le début.</p>}
            <button type="button" class="principal" disabled={!ok} onClick={() =>
            {
                ajouterRepere({ debut, fin, type, ...(libelle.trim() ? { libelle: libelle.trim() } : {}) });
                fini();
            }}>Ajouter</button>
        </div>
    );
}
