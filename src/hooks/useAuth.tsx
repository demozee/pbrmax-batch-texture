import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api, AUTH_EXPIRED_EVENT } from "../api";
import type { PublicUser } from "../types";
import { LoginPage } from "../components/LoginPage";

interface AuthContextValue {
  user: PublicUser | null;
  loading: boolean;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  refresh: async () => {},
  logout: async () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { user: u } = await api.auth.me();
      setUser(u);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await api.auth.logout().catch(() => {});
    setUser(null);
  }, []);

  useEffect(() => {
    refresh();
    const onExpired = () => setUser(null);
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [refresh]);

  return (
    <AuthContext.Provider value={{ user, loading, refresh, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

/** Renders children only when logged in; shows the login page otherwise. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading, refresh } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) return <LoginPage onLoggedIn={refresh} />;
  // Bootstrapped credentials must be changed before the app unlocks
  if (user.mustChangePassword) return <ForceChangePassword onDone={refresh} />;
  return <>{children}</>;
}

function ForceChangePassword({ onDone }: { onDone: () => Promise<void> }) {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api.auth.changePassword(oldPw, newPw);
      await onDone();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-black p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm bg-white/5 border border-white/10 rounded-xl p-6 space-y-4"
      >
        <h1 className="text-lg font-mono text-white text-center">
          CHANGE PASSWORD
        </h1>
        <p className="text-xs font-mono text-white/40 text-center">
          Initial credential must be replaced before continuing
        </p>
        <input
          type="password"
          value={oldPw}
          onChange={(e) => setOldPw(e.target.value)}
          placeholder="current password"
          autoFocus
          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-emerald-400/50"
        />
        <input
          type="password"
          value={newPw}
          onChange={(e) => setNewPw(e.target.value)}
          placeholder="new password (6+)"
          className="w-full bg-black/50 border border-white/10 rounded-lg px-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-emerald-400/50"
        />
        {err && (
          <p className="text-red-400 text-xs font-mono bg-red-500/10 border border-red-400/20 rounded-lg px-3 py-2">
            {err}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || !oldPw || newPw.length < 6}
          className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black font-medium text-sm rounded-lg py-2.5 transition-colors"
        >
          {busy ? "Saving..." : "Set New Password"}
        </button>
      </form>
    </div>
  );
}
