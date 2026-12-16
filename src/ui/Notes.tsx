// Free notes of the profile, synced with it and read by no rule
import { useEffect, useRef, useState } from "preact/hooks";
import { NOTES_MAX } from "../config";
import { lireEtat, useEtat } from "./store";
import { sauverNotes } from "./actionsProfil";
import { Carte } from "./composants";

// Milliseconds without a key before the notes are saved
const PAUSE_NOTES = 800;

export function Notes()
{
    const etat = useEtat();
    const enregistre = etat.notes?.texte ?? "";
    const [v, setV] = useState(enregistre);
    const precedent = useRef(enregistre);
    // Text typed and not saved yet. A change event only comes with the blur, and leaving the tab or
    // the app never blurs : it's saved after a pause, and flushed whenever the card or the page goes
    const enAttente = useRef<string | null>(null);
    const minuterie = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const vider = useRef(() =>
    {
        clearTimeout(minuterie.current);
        if (enAttente.current !== null)
        {
            const t = enAttente.current;
            enAttente.current = null;
            if (t !== (lireEtat().notes?.texte ?? ""))
            {
                sauverNotes(t);
            }
        }
    });
    useEffect(() =>
    {
        const avant = precedent.current;
        precedent.current = enregistre;
        setV((x) => { return x === avant ? enregistre : x; });
    }, [enregistre]);
    useEffect(() =>
    {
        const cache = () => { if (document.visibilityState === "hidden") vider.current(); };
        document.addEventListener("visibilitychange", cache);
        return () =>
        {
            document.removeEventListener("visibilitychange", cache);
            vider.current();
        };
    }, []);
    return (
        <Carte titre="Notes" rune="ᚨ">
            <p class="aide">Pour toi : synchronisées avec le profil, lues par aucun calcul.</p>
            <textarea rows={5} maxLength={NOTES_MAX} value={v} onBlur={() => vider.current()} onInput={(e) =>
            {
                const t = e.currentTarget.value;
                setV(t);
                enAttente.current = t;
                clearTimeout(minuterie.current);
                minuterie.current = setTimeout(() => { vider.current(); }, PAUSE_NOTES);
            }} />
        </Carte>
    );
}
