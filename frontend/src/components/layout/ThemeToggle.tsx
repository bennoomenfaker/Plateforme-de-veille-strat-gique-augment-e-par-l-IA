import { useState } from "react";

export default function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("va-theme", next);
        } catch {
          /* stockage indisponible : le choix vaut pour la session */
        }
        setTheme(next);
      }}
      className="rounded-lg px-3 py-1.5 text-sm font-semibold cursor-pointer"
      style={{ border: "1px solid var(--va-border)", color: "var(--va-text)", background: "var(--va-surface)" }}
    >
      {theme === "dark" ? "Mode clair" : "Mode sombre"}
    </button>
  );
}
