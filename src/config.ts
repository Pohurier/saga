// Every number of the game lives here. The specification of the Snotra repository explains
// the choices (section codes such as B10 refer to it). Change values here first
import type { Activite, Difficulte, Mode, Reglages, TacheJour, Recompense, Plaisir, TypeRepere } from "./core/types";


export const REGLAGES_DEFAUT: Reglages = {
    ecranBase: 20,
    ecranPlafondGain: 40,
    xpParPlaisir: 250,
    xpParCentime: 2,          // 200 XP = 1 euro
    plafondOrMois: 3000,      // 30 euros a month
    dehorsObjectif: 60,
    // Leave personal targets empty by default because each profile syncs its own to the private repository
    poidsCible: null,
    poidsCibleLong: null,
    dateCible: null,
    debutSagas: null,
    accord: "f",
    heureArrivee: null,
    finLectureLibre: null,
};

// Accepted range of each setting - a zero XP rate divides by zero, and a negative
// screen quota makes no sense. Personal ones may stay empty (null)
export const BORNES_REGLAGES: Record<keyof Reglages, [number, number] | "date" | "accord" | "heure"> = {
    ecranBase: [0, 600],
    ecranPlafondGain: [0, 600],
    xpParPlaisir: [10, 10000],
    xpParCentime: [1, 1000],
    plafondOrMois: [0, 100000],
    dehorsObjectif: [5, 600],
    poidsCible: [30, 250],
    poidsCibleLong: [30, 250],
    dateCible: "date",
    debutSagas: "date",
    accord: "accord",
    heureArrivee: "heure",
    finLectureLibre: "heure",
};

export const REGLAGES_VIDABLES: ReadonlySet<keyof Reglages> = new Set(["poidsCible", "poidsCibleLong", "dateCible",
                                                                         "debutSagas", "heureArrivee", "finLectureLibre"]);

// Outside time that stands for the sport of the day in the daily goal
export const DEHORS_OBJECTIF_MIN = 30;

// A pesée weight read back from a file outside this range is a typo or a damaged line
export const POIDS_MIN = 20;
export const POIDS_MAX = 400;

export const BUDGET_DEFAUT = { plancher: 3, plafond: 6 };
// XXX : 20 treats a week is a guess at what no real budget reaches. Check it against the
// floors and ceilings actually chosen after a few sagas
export const BUDGET_MAX = 20;
export const BUDGET_MIN_PLANCHER = 2;   // Relaxation is never removed (B10, D6)

export const XP = {
    pesee: 5,
    mensuration: 10,
    repas: { oui: 10, plutot: 5, non: 0 },
    tacheSeuil: 10, // 10 min validate the day
    tachePleine: 25, // 30 min full points
    tacheSeuilMin: 10,
    tachePleineMin: 30,
    pomodoro: 8,
    pomodoroPleins: 8, // Full points up to this many per day
    pomodoroReduit: 3,
    pomodoroMax: 12, // Nothing beyond : no reward for marathon days
    ponctuel: 5,
    ponctuelSemaine: 20, // Bonus for 4 days out of 5
    yeux: 2,
    yeuxMax: 5, // Per day
    dehors: 10,
    etape: 15,
    projetClos: 60,
    defi: 60,
    sportParMinute: { faible: 0.5, moderee: 1, intense: 1.5 } as Record<Difficulte, number>,
    sportMaxJour: 120,
    rattrapage: 5, // "never miss twice" : coming back after a miss
    tendanceBande: 40, // 14 day slope within 0.5-1 kg/week
    tendanceDouce: 15,       // 0.2-0.5 kg/week, still going the right way
    queteRetour: 50,
    modePlanifie: 15,
    palier: 100,
};

// Screen minutes earned by the gestures that matter
export const GAIN_ECRAN = { tache: 10, pomodoro: 5, sport: 15, defi: 20 };


export const ACTIVITES: Record<Activite, string> = {
    natation: "Natation",
    salle: "Salle",
    marche: "Marche",
    randonnee: "Randonnée",
    escalade: "Escalade",
    trajet: "Trajet actif",
    autre: "Autre",
};

export const DIFFICULTES: Record<Difficulte, string> = {
    faible: "Faible",
    moderee: "Modérée",
    intense: "Intense",
};

export const TACHES: Record<TacheJour, { libelle: string; domaine: "foyer" | "esprit" }> = {
    menage: { libelle: "Ménage", domaine: "foyer" },
    admin: { libelle: "Administratif", domaine: "foyer" },
    projet: { libelle: "Projet ou lecture", domaine: "esprit" },   
};


// Treats catalogue, cost in treat units. The cappuccino is wired to the coffee
// button : the espresso stay free
export const PLAISIRS: Plaisir[] = [
    { id: "cappuccino", libelle: "Cappuccino / café au lait", cout: 1 },
    { id: "fromage", libelle: "Fromage gras", cout: 1 },
    { id: "charcuterie", libelle: "Charcuterie", cout: 1 },
    { id: "viande", libelle: "Viande grasse", cout: 1 },
    { id: "alcool", libelle: "Un verre d'alcool", cout: 1 },
    { id: "soda", libelle: "Soda sucré", cout: 1 },
    { id: "friture", libelle: "Friture", cout: 1 },
    { id: "dessert", libelle: "Dessert en plus", cout: 1 },
    { id: "pizza", libelle: "Pizza", cout: 2 },
    { id: "raclette", libelle: "Raclette / fondue", cout: 3 },
];


export interface DefMode
{
    libelle: string;
    icone: string;
    minimum: string[];   // The minimal version of each habit, decided in advance
}

export const MODES: Record<Mode, DefMode> = {
    normal: { libelle: "Normal", icone: "ᛗ", minimum: [] },
    voyage: {
        libelle: "Voyage / trajet long", icone: "ᚱ",
        minimum: [
            "Pas de balance : on reprend la pesée au retour",
            "10 min de marche à une pause, ou se lever toutes les 2 h",
            "Une bouteille d'eau, un en-cas prévu (fruit, noix)",
        ],
    },
    famille: {
        libelle: "Famille / fêtes / festival", icone: "ᛟ",
        minimum: [
            "Une assiette avec des légumes à un repas, le reste librement",
            "Une marche ou une danse, n'importe laquelle compte",
            "Aucune tâche de ménage ou d'admin attendue",
        ],
    },
    rush: {
        libelle: "Rush boulot", icone: "ᚲ",
        minimum: [
            "Pesée du matin",
            "10 min de marche (le trajet compte)",
            "5 min d'admin au maximum, le reste attend",
            "Repas imposé : une assiette avec des légumes, sans se resservir",
        ],
    },
    malade: {
        libelle: "Malade ou blessure", icone: "ᛁ",
        minimum: [
            "Le repos compte comme validé",   
            "Boire, manger simple",
            "Rien d'autre n'est attendu",
        ],
    },
    trek: {
        libelle: "Trek", icone: "ᛖ",
        minimum: [
            "La marche du jour vaut la séance de sport",
            "Pas de pesée, pas de tâches",
            "Note le nombre d'heures de marche au retour",
        ],
    },
};


// A mode declared afterwards may start this many days back. Further, it would only excuse old misses
// and the streaks would be rewritten after the fact
export const MODE_RETRO_JOURS = 3;

export const REPERES: Record<TypeRepere, string> = {
    hydrique: "Rétention d'eau",
    inflammatoire: "Inflammation",
    posture: "Trajet long",
    autre: "Autre",
};

// A marker spans a few days at most, a longer one would hide the whole curve
export const REPERE_MAX_JOURS = 14;

export const NOTES_MAX = 2000;

// Weekly targets of the streaks, counted on normal days only
export const CIBLES_SEMAINE: { id: string; libelle: string; jours: number }[] = [
    { id: "pesee", libelle: "Pesée", jours: 5 },
    { id: "sport", libelle: "Sport", jours: 3 },
    { id: "repas", libelle: "Repas dans le cadre", jours: 5 },
    { id: "menage", libelle: "Ménage", jours: 4 },
    { id: "admin", libelle: "Administratif", jours: 4 },
    { id: "projet", libelle: "Projet ou lecture", jours: 4 },
];

// Gendered word pair picked from the profile's accord setting
export interface Accorde { f: string; m: string }

export const RANGS: { niveau: number; titre: Accorde }[] = [
    { niveau: 1, titre: { f: "Apprentie", m: "Apprenti" } },
    { niveau: 5, titre: { f: "Skald", m: "Skald" } },
    { niveau: 10, titre: { f: "Bouclière", m: "Porte-bouclier" } },
    { niveau: 15, titre: { f: "Valkyrie", m: "Berserker" } },
    { niveau: 20, titre: { f: "Jarl", m: "Jarl" } },
    { niveau: 25, titre: { f: "Völva", m: "Devin" } },
    { niveau: 30, titre: { f: "Légende des sagas", m: "Légende des sagas" } },
];


export const RUNES = { 
    corps: { rune: "ᚢ", nom: "Corps" },
    foyer: { rune: "ᛟ", nom: "Foyer" },
    esprit: { rune: "ᚨ", nom: "Esprit" },
    forge: { rune: "ᚲ", nom: "Forge" },
} as const;

export const SAGA_SEMAINES = 6;

// A weight milestone every 5 kg, whatever the starting weight
export const PAS_PALIER = 5;

export const RECOMPENSES_DEFAUT: Recompense[] = [
    { id: "pub", titre: "30 jours sans pub dans le jeu", prix: 550, monetaire: true },
    { id: "livre", titre: "Un livre papier", prix: 1500, monetaire: true },
    { id: "escalade", titre: "Une séance d'escalade", prix: 1200, monetaire: true },
    { id: "soiree", titre: "Une soirée sans rien prévoir", prix: 300, monetaire: false },
    { id: "bain", titre: "Un long bain et un épisode", prix: 200, monetaire: false },
];

