import { createRoot } from "react-dom/client";
import type { Initial } from "../shared/types.js";
import { App } from "../ui/App.js";
import "./styles.css";

// The page starts from what the server put in it (the member's state and
// the route's content) and renders in the browser.
const initial = JSON.parse(document.getElementById("initial")?.textContent ?? "null") as Initial;
createRoot(document.getElementById("app")!).render(<App initial={initial} />);
