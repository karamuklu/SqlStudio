import { useState, type FormEvent } from "react";
import { Star, Trash2 } from "lucide-react";
import { useStudioStore } from "../../store/studio-store";

interface Favorite {
  id: string;
  name: string;
  sql: string;
}

const storageKey = "sqlstudio.query-favorites.v1";

function loadFavorites(): Favorite[] {
  const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(stored)) throw new Error("Invalid favorites");
  return stored.filter((item): item is Favorite => item && typeof item.id === "string"
    && typeof item.name === "string" && typeof item.sql === "string");
}

export function QueryFavorites() {
  const activeQuery = useStudioStore((state) => state.queryTabs.find((tab) => tab.id === state.activeQueryTab));
  const [initial] = useState(() => {
    try {
      return { favorites: loadFavorites(), error: "" };
    } catch {
      return { favorites: [], error: "Kayıtlı favoriler okunamadı." };
    }
  });
  const [favorites, setFavorites] = useState(initial.favorites);
  const [error, setError] = useState(initial.error);
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [pendingRemoval, setPendingRemoval] = useState<string>();
  const term = search.trim().toLocaleLowerCase("tr");
  const visible = favorites.filter((favorite) =>
    favorite.name.toLocaleLowerCase("tr").includes(term) || favorite.sql.toLocaleLowerCase("tr").includes(term));

  function save(next: Favorite[]) {
    if (initial.error) return false;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setFavorites(next);
      setError("");
      return true;
    } catch {
      setError("Favoriler kaydedilemedi.");
      return false;
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeQuery?.content.trim() || !name.trim()) return;
    if (save([{ id: crypto.randomUUID(), name: name.trim(), sql: activeQuery.content }, ...favorites])) setName("");
  }

  function open(favorite: Favorite) {
    const id = crypto.randomUUID();
    useStudioStore.setState((state) => ({
      queryTabs: [...state.queryTabs, { id, title: favorite.name, content: favorite.sql, dirty: false, database: state.activeConnectionRequest ? state.activeDatabase : undefined, connectionId: state.activeConnectionRequest?.profile.id }],
      activeQueryTab: id,
    }));
  }

  return <details className="relative mb-1 ml-auto shrink-0 pr-2">
    <summary className="flex cursor-pointer list-none items-center gap-1 rounded px-2 py-1 text-xs hover:bg-elevated">
      <Star className="h-3.5 w-3.5" /> Favoriler
    </summary>
    <div className="absolute right-2 top-full z-30 w-80 space-y-2 rounded-md border border-border bg-panel p-3 shadow-lg">
      <form onSubmit={add} className="flex gap-2">
        <input aria-label="Favori adı" placeholder="Favori adı" value={name} onChange={(event) => setName(event.target.value)} className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs" />
        <button type="submit" disabled={Boolean(initial.error) || !activeQuery?.content.trim() || !name.trim()} className="rounded border border-border px-2 text-xs disabled:opacity-50">Kaydet</button>
      </form>
      {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
      <input aria-label="Favorilerde ara" placeholder="Favorilerde ara" value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded border border-border bg-background px-2 py-1 text-xs" />
      <ul className="max-h-56 overflow-auto">
        {visible.map((favorite) => <li key={favorite.id} className="flex items-center gap-2 border-b border-border py-1 text-xs">
          <button type="button" onClick={(event) => {
            open(favorite);
            const panel = event.currentTarget.closest("details");
            if (panel) panel.open = false;
          }} className="min-w-0 flex-1 truncate p-1 text-left hover:bg-elevated" title={favorite.name}>{favorite.name}</button>
          {pendingRemoval === favorite.id ? <>
            <button type="button" className="text-red-400" onClick={() => {
              if (save(favorites.filter((item) => item.id !== favorite.id))) setPendingRemoval(undefined);
            }}>Sil</button>
            <button type="button" onClick={() => setPendingRemoval(undefined)}>İptal</button>
          </> : <button type="button" onClick={() => setPendingRemoval(favorite.id)} aria-label={favorite.name + " favorisini sil"} className="p-1 text-muted hover:text-foreground"><Trash2 className="h-3.5 w-3.5" /></button>}
        </li>)}
      </ul>
      {!visible.length && <p className="text-xs text-muted">{favorites.length ? "Eşleşen favori bulunamadı." : "Henüz favori sorgu yok."}</p>}
    </div>
  </details>;
}
