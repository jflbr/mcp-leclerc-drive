import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { GroceryApp } from "./App.js";
import "./styles.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <GroceryApp />
  </StrictMode>,
);
