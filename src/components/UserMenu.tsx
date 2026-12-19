import { useState, useRef, useEffect } from "react";
import { ChevronDown, KeyRound, LogOut, Shield } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { api } from "../api";

interface UserMenuProps {
  onOpenAdmin: () => void;
}

export function UserMenu({ onOpenAdmin }: UserMenuProps) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [showPwForm, setShowPwForm] = useState(false);
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setShowPwForm(false);
        setMsg(null);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  if (!user) return null;

  const changePassword = async () => {
    setMsg(null);
    try {
      await api.auth.changePassword(oldPw, newPw);
      setMsg("Password updated");
      setOldPw("");
      setNewPw("");
      setTimeout(() => setShowPwForm(false), 1200);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Failed");
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-xs font-mono text-white/80 transition-colors"
      >
        <span className="max-w-24 truncate">{user.username}</span>
        {user.role === "admin" && (
          <Shield className="w-3.5 h-3.5 text-emerald-400" />
        )}
        <ChevronDown className="w-3.5 h-3.5 text-white/40" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-64 bg-[#111] border border-white/10 rounded-xl shadow-xl p-3 space-y-2 z-50">
          <div className="px-2 py-1 text-[10px] font-mono text-white/30">
            {user.username} · {user.role}
          </div>

          {user.role === "admin" && (
            <button
              onClick={() => {
                setOpen(false);
                onOpenAdmin();
              }}
              className="w-full flex items-center gap-2 px-2 py-2 text-xs font-mono text-white/70 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            >
              <Shield className="w-4 h-4" /> Admin Panel
            </button>
          )}

          <button
            onClick={() => setShowPwForm(!showPwForm)}
            className="w-full flex items-center gap-2 px-2 py-2 text-xs font-mono text-white/70 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
          >
            <KeyRound className="w-4 h-4" /> Change Password
          </button>

          {showPwForm && (
            <div className="px-2 space-y-2">
              <input
                type="password"
                value={oldPw}
                onChange={(e) => setOldPw(e.target.value)}
                placeholder="current password"
                className="w-full bg-black/50 border border-white/10 rounded px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-400/50"
              />
              <input
                type="password"
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="new password (6+)"
                className="w-full bg-black/50 border border-white/10 rounded px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-400/50"
              />
              <button
                onClick={changePassword}
                disabled={!oldPw || newPw.length < 6}
                className="w-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black text-xs font-medium rounded py-1.5 transition-colors"
              >
                Update
              </button>
              {msg && (
                <p className="text-[10px] font-mono text-white/50">{msg}</p>
              )}
            </div>
          )}

          <button
            onClick={logout}
            className="w-full flex items-center gap-2 px-2 py-2 text-xs font-mono text-red-400/80 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      )}
    </div>
  );
}
