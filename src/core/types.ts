// Data model of the whole application state. Everything the user records lives
// in one serialisable object so it can be exported, synced and merged by id

export type Jour = string; // ISO date YYYY-MM-DD, local time

export type Domaine = "corps" | "foyer" | "esprit" | "forge";

export type Mode = "normal" | "voyage" | "famille" | "rush" | "malade" | "trek";

export type Difficulte = "faible" | "moderee" | "intense";

export type Activite =
    | "natation" | "salle" | "marche" | "randonnee" | "escalade" | "trajet" | "autre";


export type TacheJour = "menage" | "admin" | "projet";

export type NiveauRepas = "oui" | "plutot" | "non";


export type Ecran = "webnovel" | "jeu";


// Fields shared by every journal line. xp, or (gold in euro cents) and screen
// minutes are frozen at creation so later rule tweaks never rewrite the past
interface Base
{
    id: string;
    date: Jour;
    heure: string;
    xp: number;
    or: number;
    gainEcran: number;
    domaine: Domaine;
    note?: string;
    // Epoch ms it was typed, on the lines the daily goal reads : one typed the next day carries an
    // earlier date than its own moment
    saisie?: number;
}

export type Entree = Base & (
    | { type: "pesee" }
    | { type: "sport"; activite: Activite; minutes: number; difficulte: Difficulte }
    | { type: "tache"; quoi: TacheJour; minutes: number }
    | { type: "repas"; niveau: NiveauRepas }
    | { type: "plaisir"; plaisir: string; cout: number }
    | { type: "joker" }
    | { type: "pomodoro" }
    | { type: "ponctuel" }
    | { type: "cafe"; sorte: "expresso" | "cappuccino" }
    | { type: "ecran"; quoi: Ecran; minutes: number }
    | { type: "yeux" }
    | { type: "dehors"; minutes: number }
    | { type: "etape"; projet: string; etape: string }
    | { type: "projet_clos"; projet: string }
    | { type: "defi"; saga: number; defi: string }
    | { type: "bonus"; cle: string; raison: string }
);

export type TypeEntree = Entree["type"];


export interface Pesee
{
    date: Jour;
    poids: number;
    fat?: number;
    eau?: number; 
    muscles?: number;
    os?: number;
    maj: number;          // Epoch ms of last edit, newest wins on merge
    // The csv destination this exact value was written to (repository, branch, path). Another
    // destination, or a value changed since, means it still has to go
    exporteeVers?: string;
}


export interface Mensuration
{
    date: Jour;
    taille?: number;
    hanches?: number;
    cuisse?: number;
    bras?: number;
    poitrine?: number;
    maj: number;
}

export interface PeriodeMode
{
    id: string;
    mode: Mode;
    debut: Jour;
    fin: Jour;
    planifie: boolean;    // Declared before it started
    libelle?: string;
    maj?: number;
}

// A deleted pesée - visee is the maj of the deleted copy so older copies stay dead while a newer
// edit on another device survives. Without visee, any copy edited before maj. horsCsv once
// its app line has leaved the Snotra journal
export interface PeseeRetiree { date: Jour; maj: number; horsCsv?: boolean; visee?: number }


export interface Etape { id: string; titre: string; faite?: Jour; maj?: number }


export interface Projet
{
    id: string;
    titre: string;
    domaine: "forge" | "esprit";
    etapes: Etape[];
    clos?: Jour;
    maj?: number;         // Epoch ms of last edit, newest wins on merge
}


// One person's tick on a shared step, written by that profile alone. Unticking drops faite and keeps
// the rest, an absent tick may just not have arrived yet
export interface Coche { profil: string; faite?: Jour; maj: number }

export interface EtapeCommune { id: string; titre: string; maj: number; coches: Coche[]; retiree?: true }

// A project every profile sees and edits. maj covers the title and the domain, the closing has its
// own. A removal is final, for a step as for the project
export interface ProjetCommun
{
    depot: string;        // Where it's shared, kept on the device and out of the file
    id: string;
    titre: string;
    domaine: Projet["domaine"];
    maj: number;
    etapes: EtapeCommune[];
    cloture?: { jour?: Jour; maj: number };
    retire?: true;
}


export interface Recompense
{
    id: string;
    titre: string;
    prix: number;         // Gold cents
    monetaire: boolean;   // Costs real money set aside in the savings account
}

export interface Achat { id: string; date: Jour; recompense: string; titre: string; prix: number }

// Catalogue challenge id checked automatically from the journal
export interface Defi { id: string; titre: string; auto?: string }


export interface Saga { numero: number; defis: Defi[] }

export interface Revision
{
    date: Jour;
    plancher: number;
    plafond: number;
    raison: string;
}

export interface Quete { id: string; debut: Jour; fin: Jour; raison: string }


export interface SyncGithub
{
    jeton: string;
    depot: string;          // owner/name of the private data repository
    branche: string;
    cheminEtat: string;
    cheminCsv: string;      // Snotra journal, empty to disable the export
    derniere?: number;
    auto?: boolean;         // sync by itself after changes, on by default
    profil?: string;        // Whose state this is, several people share one private repository
}

export interface Plaisir { id: string; libelle: string; cout: number }

// Same kinds as the Snotra events journal. A marker only explains the curve, no point nor
// trend reads it
export type TypeRepere = "hydrique" | "inflammatoire" | "posture" | "autre";

export interface Repere
{
    id: string;
    debut: Jour;
    fin: Jour;
    type: TypeRepere;
    libelle?: string;
    maj: number;
}

// Free text kept with the profile, read by no rule
export interface NotesProfil { texte: string; maj: number }

export interface Etat
{
    version: 1;
    creeLe: Jour;
    entrees: Entree[];
    pesees: Pesee[];
    mensurations: Mensuration[];
    modes: PeriodeMode[];
    projets: Projet[];
    recompenses: Recompense[];
    achats: Achat[];
    sagas: Saga[];
    budget: { plancher: number; plafond: number; revisions: Revision[]; maj?: number };
    succes: { id: string; date: Jour }[];
    quetes: Quete[];
    supprimes: string[];      // Tombstones so a deletion survives a merge
    peseesRetirees?: PeseeRetiree[];
    reglages: Partial<Reglages>;
    reglagesMaj?: number;     // Epoch ms of the last settings change, the newest set wins
    plaisirs?: Plaisir[];     // Treats added by the user on top of the catalogue
    reperes?: Repere[];
    notes?: NotesProfil;
    profil?: string;          // The person this state belongs to, set once by the sync settings
    communs?: ProjetCommun[]; // Local copy of the shared projects, never pushed with the profile
    sync?: SyncGithub;
}


// User-tunable knobs. Defaults live in config.ts
export interface Reglages
{
    ecranBase: number; // Free screen minutes per day
    ecranPlafondGain: number; // Max earned screen minutes per day
    xpParPlaisir: number; // Weekly XP needed to earn one extra terat
    xpParCentime: number; // XP per gold cent
    plafondOrMois: number; // Gold cents per month at most
    dehorsObjectif: number; // minutes outside per day
    poidsCible: number | null; // Weight aimed at by dateCible, empty until the profile sets it
    poidsCibleLong: number | null;
    dateCible: Jour | null;
    debutSagas: Jour | null; // Empty : the Monday of the week the app was installed
    accord: "f" | "m"; // Grammatical gender of ranks, achievements and a few sentences
    heureArrivee: string | null; // HH:MM the punctuality habit aims at, empty until set
    finLectureLibre: string | null; // HH:MM the free reading of a day stops, empty is midnight
}
