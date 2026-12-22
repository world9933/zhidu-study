import { createRoot } from "react-dom/client";
import "../app/globals.css";
import StudyApp from "../app/study-app";

createRoot(document.getElementById("root")!).render(<StudyApp signedIn={false} storageMode="local"/>);
