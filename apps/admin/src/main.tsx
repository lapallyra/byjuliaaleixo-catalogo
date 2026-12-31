import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./admin.css";
import { automationEngine } from "./services/automationEngine";

automationEngine.init();

createRoot(document.getElementById("root")!).render(<App />);
