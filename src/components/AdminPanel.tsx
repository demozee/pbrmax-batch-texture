import { useState, useEffect, useCallback } from "react";
import { Loader2, Plus, Trash2, UserX, UserCheck, X, Shield, BarChart3, RefreshCw } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../hooks/useAuth";
import type { PublicUser, AdminStats } from "../types";

interface AdminPanelProps {
  onClose: () => void;
}

export function AdminPanel({ onClose }: AdminPanelProps) {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [settings, setSettings] = useState({ allowRegistration: false });
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"admin" | "user">("user");

  const load = useCallback(async () => {
    try {
      const [u, s, st] = await Promise.all([
        api.admin.listUsers(),
        api.admin.getSettings(),
        api.admin.getStats().catch(() => null),
      ]);
      setUsers(u.users);
      setSettings(s);
      setStats(st);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createUser = async () => {
    try {
      await api.admin.createUser(newUsername, newPassword, newRole);
      setNewUsername("");
      setNewPassword("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Create failed");
    }
  };

  const toggleDisabled = async (u: PublicUser) => {
    try {
      await api.admin.patchUser(u.id, { disabled: !u.disabled });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    }
  };

  const removeUser = async (u: PublicUser) => {
    try {
      await api.admin.deleteUser(u.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const toggleRegistration = async () => {
    try {
      await api.admin.updateSettings({ allowRegistration: !settings.allowRegistration });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Update failed");
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl max-h-[85vh] overflow-y-auto bg-[#111] border border-white/10 rounded-2xl p-6">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-mono text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-emerald-400" /> ADMIN PANEL
          </h2>
          <button
            onClick={onClose}
            className="p-2 hover:bg-white/10 rounded-lg text-white/50 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <p className="mb-4 text-red-400 text-xs font-mono bg-red-500/10 border border-red-400/20 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Create user */}
            <div className="p-4 bg-white/5 border border-white/10 rounded-xl">
              <h3 className="text-xs font-mono text-white/60 mb-3">CREATE USER</h3>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="username"
                  className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400/50"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="password (6+)"
                  className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400/50"
                />
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as "admin" | "user")}
                  className="bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-400/50"
                >
                  <option value="user">user</option>
                  <option value="admin">admin</option>
                </select>
                <button
                  onClick={createUser}
                  disabled={!newUsername || newPassword.length < 6}
                  className="flex items-center justify-center gap-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-black text-xs font-medium rounded-lg px-4 py-2 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            </div>

            {/* Registration toggle */}
            <div className="p-4 bg-white/5 border border-white/10 rounded-xl flex items-center justify-between">
              <div>
                <h3 className="text-xs font-mono text-white/60">OPEN REGISTRATION</h3>
                <p className="text-[10px] text-white/30 font-mono mt-0.5">
                  Let anyone create an account from the login page
                </p>
              </div>
              <button
                onClick={toggleRegistration}
                className={`px-4 py-2 rounded-lg text-xs font-mono font-medium transition-colors ${
                  settings.allowRegistration
                    ? "bg-emerald-500 text-black"
                    : "bg-white/10 text-white/60 hover:bg-white/20"
                }`}
              >
                {settings.allowRegistration ? "ENABLED" : "DISABLED"}
              </button>
            </div>

            {/* User list */}
            <div className="p-4 bg-white/5 border border-white/10 rounded-xl">
              <h3 className="text-xs font-mono text-white/60 mb-3">
                USERS ({users.length})
              </h3>
              <div className="space-y-2">
                {users.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between bg-black/40 border border-white/5 rounded-lg px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono text-white">{u.username}</span>
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                          u.role === "admin"
                            ? "bg-emerald-500/20 text-emerald-400"
                            : "bg-white/10 text-white/50"
                        }`}
                      >
                        {u.role}
                      </span>
                      {u.disabled && (
                        <span className="text-[10px] font-mono text-red-400">DISABLED</span>
                      )}
                    </div>
                    {u.id !== me?.id && (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => toggleDisabled(u)}
                          title={u.disabled ? "Enable" : "Disable"}
                          className="p-1.5 hover:bg-white/10 rounded text-white/50 hover:text-white"
                        >
                          {u.disabled ? (
                            <UserCheck className="w-4 h-4" />
                          ) : (
                            <UserX className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          onClick={() => removeUser(u)}
                          title="Delete"
                          className="p-1.5 hover:bg-red-500/10 rounded text-red-400/60 hover:text-red-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Usage statistics */}
            {stats && (
              <div className="p-4 bg-white/5 border border-white/10 rounded-xl">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-mono text-white/60 flex items-center gap-1.5">
                    <BarChart3 className="w-3.5 h-3.5 text-emerald-400" /> USAGE STATISTICS
                  </h3>
                  <button
                    onClick={load}
                    title="Refresh"
                    className="p-1.5 hover:bg-white/10 rounded text-white/50 hover:text-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                {!stats.upstream.balanceSupported && (
                  <p className="mb-3 text-[10px] font-mono leading-relaxed text-amber-400/80 bg-amber-500/5 border border-amber-400/20 rounded-lg px-3 py-2">
                    {stats.upstream.note}
                  </p>
                )}

                {/* Summary tiles */}
                <div className="grid grid-cols-4 gap-2 mb-4">
                  {[
                    { label: "CALLS", value: stats.usage.total.calls },
                    { label: "OK", value: stats.usage.total.ok },
                    { label: "FAIL", value: stats.usage.total.fail },
                    { label: "INFLIGHT", value: stats.queue.total },
                  ].map((t) => (
                    <div key={t.label} className="bg-black/40 border border-white/5 rounded-lg px-2 py-2 text-center">
                      <div className="text-lg font-mono text-white leading-none">{t.value}</div>
                      <div className="text-[9px] font-mono text-white/40 mt-1">{t.label}</div>
                    </div>
                  ))}
                </div>

                {/* Last 7 days bars */}
                <div className="mb-4">
                  <h4 className="text-[10px] font-mono text-white/40 mb-2">LAST 7 DAYS</h4>
                  <div className="flex items-end gap-1.5 h-16">
                    {stats.usage.last7d.map((d) => {
                      const max = Math.max(1, ...stats.usage.last7d.map((x) => x.calls));
                      return (
                        <div key={d.day} className="flex-1 flex flex-col items-center gap-1" title={`${d.calls} calls / ${d.fail} fail`}>
                          <div className="w-full bg-black/40 rounded relative" style={{ height: "100%" }}>
                            <div
                              className="absolute bottom-0 left-0 right-0 bg-emerald-500/70 rounded"
                              style={{ height: `${(d.calls / max) * 100}%` }}
                            />
                            {d.fail > 0 && (
                              <div
                                className="absolute bottom-0 left-0 right-0 bg-red-500/80 rounded"
                                style={{ height: `${(Math.min(d.fail, d.calls) / max) * 100}%` }}
                              />
                            )}
                          </div>
                          <span className="text-[8px] font-mono text-white/30">{d.day}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* By model */}
                {stats.usage.byModel.length > 0 && (
                  <div className="mb-4">
                    <h4 className="text-[10px] font-mono text-white/40 mb-2">BY MODEL</h4>
                    <div className="space-y-1.5">
                      {stats.usage.byModel.map((m) => (
                        <div key={m.model} className="flex items-center justify-between bg-black/40 border border-white/5 rounded-lg px-3 py-1.5">
                          <span className="text-[11px] font-mono text-white truncate">{m.model}</span>
                          <span className="text-[10px] font-mono text-white/50 shrink-0 ml-2">
                            {m.calls} calls · <span className="text-emerald-400">{m.ok}</span> / <span className={m.fail > 0 ? "text-red-400" : "text-white/30"}>{m.fail}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* By user */}
                {stats.usage.byUser.length > 0 && (
                  <div className="mb-4">
                    <h4 className="text-[10px] font-mono text-white/40 mb-2">BY USER</h4>
                    <div className="space-y-1.5">
                      {stats.usage.byUser.map((u) => (
                        <div key={u.username} className="flex items-center justify-between bg-black/40 border border-white/5 rounded-lg px-3 py-1.5">
                          <span className="text-[11px] font-mono text-white truncate">{u.username}</span>
                          <span className="text-[10px] font-mono text-white/50 shrink-0 ml-2">
                            {u.calls} calls · <span className="text-emerald-400">{u.ok}</span> / <span className={u.fail > 0 ? "text-red-400" : "text-white/30"}>{u.fail}</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tasks */}
                <div>
                  <h4 className="text-[10px] font-mono text-white/40 mb-2">
                    TASKS ({stats.tasks.total})
                  </h4>
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {Object.entries(stats.tasks.byStatus).map(([status, count]) => (
                      <span key={status} className="text-[10px] font-mono bg-black/40 border border-white/5 rounded px-2 py-1 text-white/60">
                        {status}: <span className="text-white">{count}</span>
                      </span>
                    ))}
                  </div>
                  <div className="space-y-1.5">
                    {stats.tasks.byOwner.map((o) => (
                      <div key={o.username} className="flex items-center justify-between bg-black/40 border border-white/5 rounded-lg px-3 py-1.5">
                        <span className="text-[11px] font-mono text-white truncate">{o.username}</span>
                        <span className="text-[10px] font-mono text-white/50 shrink-0 ml-2">{o.count} tasks</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
