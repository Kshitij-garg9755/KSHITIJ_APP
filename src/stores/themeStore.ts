import { create } from "zustand";

export type ThemeMode = "dark" | "light" | "system";

type ThemeState = {
  mode: ThemeMode;
  setMode: (mode: ThemeMode) => void;
};

function getInitialMode(): ThemeMode {
  const stored = localStorage.getItem("kshitij-theme");
  return stored === "light" || stored === "dark" || stored === "system" ? stored : "system";
}

function applyTheme(mode: ThemeMode) {
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  const isLight = mode === "light" || (mode === "system" && prefersLight);
  document.documentElement.classList.toggle("light", isLight);
  document.documentElement.style.colorScheme = isLight ? "light" : "dark";
}

export const useThemeStore = create<ThemeState>((set) => ({
  mode: getInitialMode(),
  setMode: (mode) => {
    localStorage.setItem("kshitij-theme", mode);
    applyTheme(mode);
    set({ mode });
  },
}));

applyTheme(getInitialMode());

window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
  if (useThemeStore.getState().mode === "system") {
    applyTheme("system");
  }
});
