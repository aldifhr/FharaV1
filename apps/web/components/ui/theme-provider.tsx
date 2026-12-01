
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

/** The palette actually applied to the page: Paper (light), Graphite (dark), Sky (light). */
export type Theme = "light" | "dark" | "sky";
/** What the user picked: a fixed palette, or follow the device (prefers-color-scheme). */
export type ThemePreference = Theme | "system";

const STORAGE_KEY = "fhara-theme";
const LEGACY_STORAGE_KEY = "theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/** Palettes a person picked, as stored. "system" resolves to one of these. */
const FIXED_THEMES: readonly Theme[] = ["light", "dark", "sky"];

const isFixedTheme = (value: string | null): value is Theme =>
  value !== null && (FIXED_THEMES as readonly string[]).includes(value);

/** The mode a theme paints: both Paper and Sky are light; Graphite is dark. */
function isDarkTheme(theme: Theme): boolean {
  return theme === "dark";
}

function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.(DARK_QUERY).matches ? "dark" : "light";
}

function readPreference(): ThemePreference {
  try {
    let stored = localStorage.getItem(STORAGE_KEY);
    if (!isFixedTheme(stored) && stored !== "system") {
      stored = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (isFixedTheme(stored) || stored === "system") {
        localStorage.setItem(STORAGE_KEY, stored);
      }
    }
    if (isFixedTheme(stored) || stored === "system") return stored;
  } catch {
    /* storage denied */
  }
  // The workspace reference and default surface use the light palette.
  return "light";
}

function applyToDocument(theme: Theme) {
  const root = document.documentElement;
  root.style.colorScheme = isDarkTheme(theme) ? "dark" : "light";
  root.classList.toggle("dark", isDarkTheme(theme));
  root.setAttribute("data-theme", isDarkTheme(theme) ? "dark" : "light");
  // The palette token block in app/globals.css. Paper is the default light
  // palette, so it needs no attribute of its own; the attribute is still
  // written so a switch away from Sky cannot leave the block applied.
  root.setAttribute("data-palette", theme === "sky" ? "sky" : "paper");
}

type ThemeContextValue = {
  theme: Theme;
  preference: ThemePreference;
  toggle: () => void;
  setTheme: (next: ThemePreference) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: "light",
  preference: "system",
  toggle: () => {},
  setTheme: () => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemePreference>(() => readPreference());
  const [theme, setThemeState] = useState<Theme>(() =>
    preference === "system" ? systemTheme() : preference
  );

  // Apply the saved preference before the system listener is installed.
  useEffect(() => {
    applyToDocument(theme);
  }, []);

  // "System" follows the device live: re-resolve when the OS setting flips.
  useEffect(() => {
    if (preference !== "system" || !window.matchMedia) return;
    const mql = window.matchMedia(DARK_QUERY);
    const onChange = () => {
      const next: Theme = mql.matches ? "dark" : "light";
      setThemeState(next);
      applyToDocument(next);
    };
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [preference]);

  const setTheme = useCallback((next: ThemePreference) => {
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage denied — theme still applies for this session */
    }
    const resolved = next === "system" ? systemTheme() : next;
    setPreference(next);
    setThemeState(resolved);
    applyToDocument(resolved);
  }, []);

  // The quick toggle flips the visible theme and pins it (leaves "System").
  // From Sky it lands on Graphite, the other half of the pair.
  const toggle = useCallback(() => {
    setTheme(isDarkTheme(theme) ? "light" : "dark");
  }, [setTheme, theme]);

  return <ThemeContext.Provider value={{ theme, preference, toggle, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
