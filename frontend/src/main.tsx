import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { sendQueued } from "./api/client";
import { startOutboxSync } from "./offline/sync";
import { startScrollHints } from "./scrollHint";
import "./styles/nova-tokens.css";
import "./styles/nova-base.css";
import "./styles/nova-components.css";

// Gửi hàng đợi thao tác lúc mất mạng khi có mạng lại (specs/009).
startOutboxSync(sendQueued);
startScrollHints();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
