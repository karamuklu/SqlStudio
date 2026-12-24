import { useEffect } from "react";
import { DesktopShell } from "./components/layout/DesktopShell";
import { ConnectionManagerDialog } from "./components/connections/ConnectionManagerDialog";
import { useStudioStore } from "./store/studio-store";

export function App() {
  const theme = useStudioStore((state) => state.theme);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const suppressBrowserMenu = (event: MouseEvent) => event.preventDefault();
    window.addEventListener("contextmenu", suppressBrowserMenu, true);
    return () => window.removeEventListener("contextmenu", suppressBrowserMenu, true);
  }, []);

  return <><DesktopShell /><ConnectionManagerDialog /></>;
}
