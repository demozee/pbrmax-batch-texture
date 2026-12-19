import { Task, TaskStatus, PBRMapStatus, PublicUser, AdminStats } from "./types";

const BASE = "/api";

/** Fired when any request comes back 401 — AuthGate forces back to login. */
export const AUTH_EXPIRED_EVENT = "pbr:auth-expired";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options?.headers,
    },
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
}

export const api = {
  auth: {
    me(): Promise<{ user: PublicUser }> {
      return request("/auth/me");
    },
    login(username: string, password: string): Promise<{ user: PublicUser }> {
      return request("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    },
    logout(): Promise<void> {
      return request("/auth/logout", { method: "POST" });
    },
    register(username: string, password: string): Promise<{ user: PublicUser }> {
      return request("/auth/register", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
    },
    changePassword(oldPassword: string, newPassword: string): Promise<void> {
      return request("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ oldPassword, newPassword }),
      });
    },
  },

  admin: {
    listUsers(): Promise<{ users: PublicUser[] }> {
      return request("/admin/users");
    },
    createUser(username: string, password: string, role: "admin" | "user"): Promise<{ user: PublicUser }> {
      return request("/admin/users", {
        method: "POST",
        body: JSON.stringify({ username, password, role }),
      });
    },
    patchUser(id: string, data: { password?: string; disabled?: boolean; role?: string }): Promise<void> {
      return request(`/admin/users/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      });
    },
    deleteUser(id: string): Promise<void> {
      return request(`/admin/users/${id}`, { method: "DELETE" });
    },
    getSettings(): Promise<{ allowRegistration: boolean }> {
      return request("/admin/settings");
    },
    getStats(): Promise<AdminStats> {
      return request("/admin/stats");
    },
    updateSettings(data: { allowRegistration?: boolean }): Promise<void> {
      return request("/admin/settings", {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
    pauseGlobal(): Promise<void> {
      return request("/queue/pause?scope=global", { method: "POST" });
    },
    resumeGlobal(): Promise<void> {
      return request("/queue/resume?scope=global", { method: "POST" });
    },
  },

  tasks: {
    list(): Promise<Task[]> {
      return request<Task[]>("/tasks");
    },

    get(id: string): Promise<Task> {
      return request<Task>(`/tasks/${id}`);
    },

    create(data: {
      originalImage: string;
      detectedRatio: string;
      selectedMaps: Record<string, boolean>;
      material?: string;
    }): Promise<Task> {
      return request<Task>("/tasks", {
        method: "POST",
        body: JSON.stringify(data),
      });
    },

    delete(id: string): Promise<void> {
      return request(`/tasks/${id}`, { method: "DELETE" });
    },

    start(id: string): Promise<void> {
      return request(`/tasks/${id}/start`, { method: "POST" });
    },

    retry(id: string, full?: boolean): Promise<void> {
      const query = full ? "?full=true" : "";
      return request(`/tasks/${id}/retry${query}`, { method: "POST" });
    },

    retryMap(id: string, mapId: string): Promise<void> {
      return request(`/tasks/${id}/retry-map/${mapId}`, { method: "POST" });
    },

    cancelMap(id: string, mapId: string): Promise<void> {
      return request(`/tasks/${id}/cancel-map/${mapId}`, { method: "POST" });
    },

    generateMap(id: string, mapId: string): Promise<void> {
      return request(`/tasks/${id}/generate-map/${mapId}`, { method: "POST" });
    },

    confirm(id: string): Promise<void> {
      return request(`/tasks/${id}/confirm`, { method: "POST" });
    },

    reconstruct(id: string): Promise<void> {
      return request(`/tasks/${id}/reconstruct`, { method: "POST" });
    },

    cancel(id: string): Promise<void> {
      return request(`/tasks/${id}/cancel`, { method: "POST" });
    },

    batchCancel(): Promise<{ ok: boolean; cancelled: number }> {
      return request("/tasks/batch-cancel", { method: "POST" });
    },

    resetErrors(): Promise<{ ok: boolean; reset: number }> {
      return request("/tasks/reset-errors", { method: "POST" });
    },

    batchResume(): Promise<{ ok: boolean; resumed: number }> {
      return request("/tasks/batch-resume", { method: "POST" });
    },

    resume(id: string): Promise<void> {
      return request(`/tasks/${id}/resume`, { method: "POST" });
    },

    retryAllMaps(id: string): Promise<void> {
      return request(`/tasks/${id}/retry-all-maps`, { method: "POST" });
    },

    updateMaps(
      id: string,
      data: { toggle?: string; selectAll?: boolean },
    ): Promise<void> {
      return request(`/tasks/${id}/maps`, {
        method: "PATCH",
        body: JSON.stringify(data),
      });
    },
  },

  images: {
    url(taskId: string, mapId: string, resultId?: string): string {
      const base = `${BASE}/images/${taskId}/${mapId}`;
      return resultId ? `${base}?v=${resultId}` : base;
    },
    reconstructedUrl(taskId: string): string {
      return `${BASE}/images/${taskId}/reconstructed`;
    },
    originalUrl(taskId: string): string {
      return `${BASE}/images/${taskId}/original`;
    },
    originalThumbUrl(taskId: string): string {
      return `${BASE}/images/${taskId}/original?size=thumb`;
    },
  },

  config: {
    get(): Promise<Record<string, unknown>> {
      return request("/config");
    },
    update(data: Record<string, unknown>): Promise<Record<string, unknown>> {
      return request("/config", {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
  },

  preferences: {
    get(): Promise<Record<string, unknown>> {
      return request("/preferences");
    },
    update(data: Record<string, unknown>): Promise<Record<string, unknown>> {
      return request("/preferences", {
        method: "PUT",
        body: JSON.stringify(data),
      });
    },
  },

  queue: {
    status(): Promise<{ isProcessing: boolean; isPaused: boolean }> {
      return request("/queue/status");
    },
    pause(): Promise<void> {
      return request("/queue/pause", { method: "POST" });
    },
    resume(): Promise<void> {
      return request("/queue/resume", { method: "POST" });
    },
  },

  materials: {
    get(): Promise<{ materials: import("./hooks/useMaterials").MaterialInfo[] }> {
      return request("/materials");
    },
  },
};
