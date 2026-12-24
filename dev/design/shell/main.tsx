import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./tokens.css";
import "./base.css";
import "./layout.css";
import "./sidebar.css";
import "./guide.css";
import "./center.css";
import "./panel.css";
import "./menu.css";
import "./search.css";
import "./picker.css";
import { Picker } from "./Picker";
import { Shell } from "./Shell";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Shell />
    <Picker />
  </StrictMode>,
);
