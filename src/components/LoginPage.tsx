import { useState } from "react";
import { Loader2, Lock, User } from "lucide-react";
import { api } from "../api";

interface LoginPageProps {
  onLoggedIn: () => Promise<void>;
}

export function LoginPage({ onLoggedIn }: LoginPageProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username || !password) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") {
        await api.auth.login(username, password);
      } else {
        await api.auth.register(username, password);
      }
      await onLoggedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-black p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/20 flex items-center justify-center">
            <Lock className="w-7 h-7 text-emerald-400" />
          </div>
          <h1 className="text-xl font-mono text-white">PBR Texture Generator</h1>
          <p className="text-white/40 text-xs font-mono mt-1">
            {mode === "login" ? "SIGN IN TO CONTINUE" : "CREATE ACCOUNT"}
          </p>
        </div>

        <form
          onSubmit={submit}
          className="bg-white/5 border border-white/10 rounded-xl p-6 space-y-4"
        >
          <div>
            <label className="block text-xs font-mono text-white/50 mb-2">
              USERNAME
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                autoComplete="username"
                className="w-full bg-black/50 border border-white/10 rounded-lg pl-9 pr-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-emerald-400/50"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-mono text-white/50 mb-2">
              PASSWORD
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                className="w-full bg-black/50 border border-white/10 rounded-lg pl-9 pr-3 py-2.5 text-sm font-mono text-white focus:outline-none focus:border-emerald-400/50"
              />
            </div>
          </div>

          {error && (
            <p className="text-red-400 text-xs font-mono bg-red-500/10 border border-red-400/20 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy || !username || !password}
            className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed text-black font-medium text-sm rounded-lg py-2.5 transition-colors"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {mode === "login" ? "Sign In" : "Create Account"}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError(null);
            }}
            className="w-full text-center text-xs font-mono text-white/40 hover:text-white/70 transition-colors"
          >
            {mode === "login"
              ? "No account? Register (if enabled by admin)"
              : "Back to sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
