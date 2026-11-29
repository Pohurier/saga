import { render } from "preact";
import { App } from "./ui/App"; 
import { ecouterInstallation } from "./ui/installation";
import "./ui/tokens.css";
import "./ui/styles.css";

const racine = document.getElementById("app")!;
// Break out of iframes in JS because a meta CSP can't enforce frame-ancestors
// and offer a link to open Saga in its own tab
if (window.top !== window.self)
{
    racine.replaceChildren(Object.assign(document.createElement("a"), { href: location.href, target: "_blank",
        rel: "noopener noreferrer", textContent: "Ouvrir Saga dans son propre onglet" }));
}
else
{
    ecouterInstallation();
    render(<App />, racine);
}

// offline support, only in the built app so development never serves stale code
if ("serviceWorker" in navigator && import.meta.env.PROD)
{
    navigator.serviceWorker.register("./sw.js").catch(() => { /* offline mode is optionnal */ });
}

// Ask the browser for persistent storage because the state and sync setings
// live in localStorage, and installed apps are usually granted this
navigator.storage?.persist?.().catch(() => { /* best effort */ });
