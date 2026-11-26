import { render } from "preact";
import { App } from "./ui/App"; 
import { ecouterInstallation } from "./ui/installation";
import "./ui/tokens.css";
import "./ui/styles.css";

ecouterInstallation();
render(<App />, document.getElementById("app")!);

// offline support, only in the built app so development never serves stale code
if ("serviceWorker" in navigator && import.meta.env.PROD)
{
    navigator.serviceWorker.register("./sw.js").catch(() => { /* offline mode is optionnal */ });
}

// Ask the browser for persistent storage because the state and sync setings
// live in localStorage, and installed apps are usually granted this
navigator.storage?.persist?.().catch(() => { /* best effort */ });
