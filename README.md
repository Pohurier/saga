# Saga

Habits turned into a game for a lasting healthy routine : weigh-ins, sport, meals, household chores, pomodoro work sessions, screens, eyes. A mobile web app, installable on the home screen and usable offline.

The specification and its grounds (a research corpus) live in the Snotra repository, which is private and so not visible from here : `docs/CAHIER_DES_CHARGES.md` and `docs/recherche/`.

## Developing

```sh
npm install
npm run dev      # http://localhost:5173, reachable from the phone on the same Wi-Fi
npm run preview  # the built version, http://localhost:4300
npm test         # scoring rules
npm run build    # static version in dist/
npm run icones   # regnerates the PNGs of public/ from the SVGs (rsvg-convert)
```

Every figure the rules use lives in `src/config.ts`. The logic lives in `src/core/` (no interface, tested), the screens in `src/ui/`.

## Installing on the phone

Saga is a PWA : no store and no APK. Once published over HTTPS (see below), open the adress in Chrome on Android, then the Plus tab, card
"Installer sur le téléphone". If Chrome hasn't offered the install yet, the card points to the browser menu ("Install app"). On an iPhone, it's Safari, Share button, "Add to Home Screen". Once instaled, the app opens full screen, starts offline and updates itself at the next launch after a publication.

The service worker and the install only exist over HTTPS or on `localhost` :
`http://<IP>:4300` on the Wi-Fi shows the app but doesn't install it. To try the install before publishing, plug the phone in over USB with debugging enabled, then :

```sh
npm run build && npm run preview
adb reverse tcp:4300 tcp:4300   # the phone then opens http://localhost:4300
```

The icons come from `public/icone.svg` (favicon and "any" icons) and from `icones/` : `icone-maskable.svg` keeps the rune inside the safe circle Android crops to, `icone-plein.svg` is opaque and without corners for iOS.

## Data

Everything is stored on the phone (localStorage). The sync, set in the Plus tab, pushes the state to a **private** GitHub repository that several people may share : each profile has its own file `data/saga/<profile>.json` and its weigh-in journal `data/saga/<profile>.csv`, and a state is never merged with another profile's. Profiles protect nothing from each other, anyone holding a token on that repository can read and rewrite every profile's weigh-ins, so it's only shared between people who trust each other. The weight targets, the target date and the start of the sagas are profile settings, empty by default : nothing personal lives in this public repository. The GitHub token stays on the device.

Shared projects (Forge tab) are the exception to one file per person : each lives in `data/saga/communs/<id>.json`, seen and edited by every profile of the repository. Ticks are kept per person, the points go to the journal of whoever ticked. Others' changes arrive at the next sync, when the app opens or comes back to the foreground.

This repository only holds the code and can be public.

## Publishing on GitHub Pages

The repository doesn't keep `package-lock.json`, only its fingerprint (`package-lock.sha256`). The lock itself is published as a release (`lock-<first 12 characters of the fingerprint>`) by `scripts/publier-lock.sh`. The workflow downloads it, checks the fingerprint, then runs `npm ci`. A lock other than the one tested never builds anything. After each change of dependencies : `npm install`, `scripts/publier-lock.sh`, then commit `package-lock.sha256`.

Push this folder as the root of a public repository, then in Settings -> Pages pick "GitHub Actions". The workflow `.github/workflows/pages.yml` tests, builds and publishes at every push to `main`.

On the 1st push, the lock release doesn't exist yet and the workflow fails : run `scripts/publier-lock.sh`, commit `package-lock.sha256` if it changed, then run the workflow again (`gh workflow run pages.yml --repo Pohurier/saga`).

### Own domain

Saga is published on `saga.pohu.dev` and not on `pohurier.github.io/saga` : the browser shares its local storage between every page of one origin, and the sync token lives there. An origin of its own keeps it out of reach of the account's other projects.

1. DNS of `pohu.dev` : a CNAME record `saga` pointing to `pohurier.github.io`, nothing else on that name.
2. Settings of the Pohurier organisation (not of the profile : a domain verified on a personal account only accepts its own repositories), Pages -> Add a domain : `pohu.dev`, then the TXT record `_github-pages-challenge-pohurier` it gives, to be left in place.
3. A publication by workflow ignores the `CNAME` file : the domain is declared through the API, `gh api -X PUT repos/Pohurier/saga/pages -f cname=saga.pohu.dev`, then `-F https_enforced=true` once the certificate is issued (compulsory on `.dev`).
