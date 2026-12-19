import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource-variable/bodoni-moda/opsz.css";
import "@fontsource-variable/instrument-sans/wght.css";
import App from "./App";
import "./styles/tokens.css";
import "./styles/kit.css";
import "./styles/shell.css";
import "./styles/pots.css";
import "./styles/review.css";
import "./styles/dash.css";
import "./styles/label.css";
import "./styles/auth.css";
import "./index.css";
import "./pwa/install"; // hears the browser offer to install, which comes early
import { startTheme } from "./ui/theme";

startTheme();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
