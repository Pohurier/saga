// Small building blocks shared by every screen
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";
import type { Projet } from "../core/types";


interface PropsCarte
{
    titre?: string;
    rune?: string;
    children: ComponentChildren;
    action?: ComponentChildren;
}


export function Carte({ titre, rune, children, action }: PropsCarte)
{  
    return (
        <section class="carte">
            {titre && (
                <header class="carte-tete">
                    <h2>{rune && <span class="rune">{rune}</span>}{titre}</h2>
                    {action}
                </header>
            )}
            {children}
        </section>
    );
}


interface PropsChoix<T>
{
    options: { v: T; l: string }[];
    valeur: T;
    onChange: (v: T) => void;
}


export function Choix<T extends string | number>({ options, valeur, onChange }: PropsChoix<T>)
{
    return (
        <div class="choix" role="radiogroup">
            {options.map((o) => { return (
                <button type="button" role="radio" aria-checked={o.v === valeur}
                        class={o.v === valeur ? "actif" : ""} onClick={() => onChange(o.v)}>
                    {o.l}
                </button>
            ); })}
        </div>
    );
}

interface PropsFeuille
{
    titre: string;
    ouverte: boolean;
    fermer: () => void;
    children: ComponentChildren;
}

// Bottom sheet, the phone-friendly modal
export function Feuille({ titre, ouverte, fermer, children }: PropsFeuille)
{
    // Bind Escape in useLayoutEffect before paint to avoid a 1-frame window where Escape is ignored
    useLayoutEffect(() =>
    {
        if (!ouverte)
        {
            return;
        }
        const f = (e: KeyboardEvent) => { if (e.key === "Escape") fermer(); };
        addEventListener("keydown", f);
        return () => { removeEventListener("keydown", f); };
    }, [ouverte]);
    if (!ouverte)
    {
        return null;
    }
    return (
        <div class="voile" onClick={fermer}>
            <div class="feuille" role="dialog" aria-label={titre} onClick={(e) => e.stopPropagation()}>
                <header class="feuille-tete">
                    <h2>{titre}</h2>
                    <button type="button" class="discret" onClick={fermer} aria-label="Fermer">✕</button>
                </header>
                {children}
            </div>
        </div>
    );
}


type Ton = "or" | "givre" | "vert" | "alerte";


export function Barre({ valeur, max, ton = "or" }: { valeur: number; max: number; ton?: Ton })
{
    // A bar with nothing to reach yet (max 0, rien de gagné) is drawn empty
    const p = max > 0 ? Math.max(0, Math.min(100, (valeur / max) * 100)) : 0;
    return <div class="barre"><div class={`barre-remplie ${ton}`} style={{ width: `${p}%` }} /></div>;
}

// Cap rendered dots at PASTILLES_MAX to avoid huge allocations on corrupt counts
const PASTILLES_MAX = 30;

export function Pastilles({ n, total, label }: { n: number; total: number; label: string })
{
    return (
        <div class="pastilles" aria-label={`${label} : ${n} sur ${total}`}>
            {Array.from({ length: Math.min(PASTILLES_MAX, Math.max(total, n, 0)) }, (_, i) =>
            {
                // Past the target a dot still fills, in the bonus colour
                return <span class={i < n ? (i < total ? "pleine" : "pleine bonus") : "vide"} />;
            })}
        </div>
    );
}

export function Champ({ label, children }: { label: string; children: ComponentChildren })
{
    return <label class="champ"><span>{label}</span>{children}</label>;
}

// Bounds every free text field holds, a title is read on one phone line
export const LONGUEUR_TITRE = 80;
// Allow surrounding spaces in the pattern because nombre() trims pasted values like " 78,4"
export const MOTIF_NOMBRE = "\\s*[0-9]+([.,][0-9]+)?\\s*";


export function nombre(v: string): number | undefined
{
    // Validate the full string before Number() because parseFloat silently truncates "2,5,0"
    const t = v.trim();
    if (!/^-?\d+(?:[.,]\d+)?$/.test(t))
    {
        return undefined;
    }
    return Number(t.replace(",", "."));
}

export function fr1(x: number): string
{
    return x.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}


// Line icons drawn on a 24 grid, stroked with the current text colour
const TRACES =
{
    plus: "M12 5v14M5 12h14",
    crayon: "M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4zM13.5 6.5l4 4",
    info: "M12 11v6M12 7.5v.01",
    retour: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
    valider: "M5 12.5l4.5 4.5L19 7",
    fermer: "M6 6l12 12M18 6 6 18",
} as const;


export type NomIcone = keyof typeof TRACES;

export function Icone({ nom }: { nom: NomIcone })
{
    return (
        <svg class="icone" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
             stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            {nom === "info" && <circle cx="12" cy="12" r="9.5" />}
            <path d={TRACES[nom]} />
        </svg>
    );
}


interface PropsBoutonIcone
{
    nom: NomIcone;
    label: string;
    onClick?: () => void;
    discret?: boolean;
    type?: "button" | "submit";
}


// Round icon button, the label is spoken by screen readers and shown on hover
export function BoutonIcone({ nom, label, onClick, discret, type = "button" }: PropsBoutonIcone)
{
    return (
        <button type={type} class={`bouton-icone ${discret ? "discret" : ""}`} aria-label={label} title={label}
                onClick={onClick}>
            <Icone nom={nom} />
        </button>
    );
}

// Inline text editor opened by the pencil, Enter saves and Escape cancels
export function Retouche({ texte, sauver, annuler }: { texte: string; sauver: (t: string) => void; annuler: () => void })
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

interface PropsNouveauProjet
{
    libelle: string;
    depart: Projet["domaine"];
    creer: (titre: string, domaine: Projet["domaine"]) => void;
}


export function NouveauProjet({ libelle, depart, creer }: PropsNouveauProjet)
{
    const [titre, setTitre] = useState("");
    const [domaine, setDomaine] = useState(depart);
    return (
        <form class="nouveau-projet" onSubmit={(ev) =>
        {
            ev.preventDefault();
            if (titre.trim())
            {
                creer(titre.trim(), domaine);
                setTitre("");
            }
        }}>
            <input placeholder={libelle} value={titre} required maxLength={LONGUEUR_TITRE}
                   onInput={(ev) => setTitre(ev.currentTarget.value)} />
            <Choix valeur={domaine} onChange={setDomaine} options={[{ v: "forge", l: "Pro" },
                                                                    { v: "esprit", l: "Perso" }]} />
            <button class="secondaire">Créer</button>
        </form>
    );
}

// Toggleable (i) explanation bubble because hover tooltips don't work on phones
export function Info({ children, label = "Explication" }: { children: ComponentChildren; label?: string })
{
    const [ouvert, setOuvert] = useState(false);
    return (
        <>
            <button type="button" class="info" aria-label={label} aria-expanded={ouvert} title={label}
                    onClick={() => setOuvert(!ouvert)}>
                <Icone nom="info" />
            </button>
            {ouvert && <div class="bulle" role="note" onClick={() => setOuvert(false)}>{children}</div>}
        </>
    );
}
