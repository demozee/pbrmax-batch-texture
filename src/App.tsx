import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
} from "react";
import {
  Upload,
  Image as ImageIcon,
  Download,
  Loader2,
  Layers,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Settings,
  X,
  Trash2,
  Play,
  Archive,
  Square,
  ZoomIn,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useTaskManager } from "./hooks/useTaskManager";
import { useMaterials, mapsFor } from "./hooks/useMaterials";
import { useAuth } from "./hooks/useAuth";
import { Task, type MaterialId } from "./types";
import { MapTile } from "./components/MapTile";
import { UserMenu } from "./components/UserMenu";
import { AdminPanel } from "./components/AdminPanel";
import { api } from "./api";
import { AVAILABLE_MODELS } from "./config";
import type { UserPreferences, ProviderConfig } from "./config";

declare const __DESKTOP_MODE__: boolean;
const isDesktop = __DESKTOP_MODE__;

// Detect aspect ratio from image dimensions
async function detectAspectRatio(
  dataUrl: string,
): Promise<{ dataUrl: string; ratio: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const imgRatio = img.width / img.height;
      let closest = "1:1";
      const diffs = [
        { r: "1:1", val: 1 },
        { r: "4:3", val: 4 / 3 },
        { r: "3:2", val: 3 / 2 },
        { r: "16:9", val: 16 / 9 },
        { r: "3:4", val: 3 / 4 },
        { r: "2:3", val: 2 / 3 },
        { r: "9:16", val: 9 / 16 },
      ];
      let minDiff = Infinity;
      for (const d of diffs) {
        const diff = Math.abs(imgRatio - d.val);
        if (diff < minDiff) {
          minDiff = diff;
          closest = d.r;
        }
      }
      resolve({ dataUrl, ratio: closest });
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

export default function App() {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>({
    model: "gemini-3.1-flash-image-preview",
    aspectRatio: "auto",
    imageSize: "1K",
    autoGenerate: true,
    concurrency: 3,
  });
  const [providerConfig, setProviderConfig] = useState<ProviderConfig>({
    apiKey: "",
    baseUrl: "",
    model: "gemini-3.1-flash-image-preview",
  });
  const [channels, setChannels] = useState<string[]>([]);

  // Auth + admin — needed by the config/preferences effects below
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [previewImage, setPreviewImage] = useState<{
    src: string;
    title: string;
  } | null>(null);

  const configLoaded = useRef(false);
  const lastSavedPrefs = useRef<string>("");
  const lastSavedConfig = useRef<string>("");

  useEffect(() => {
    // Provider config is admin-only — non-admins never fetch or save it.
    const wantsConfig = user?.role === "admin";
    Promise.all([
      api.preferences.get().catch(() => null),
      wantsConfig ? api.config.get().catch(() => null) : Promise.resolve(null),
    ]).then(([p, c]) => {
      if (p) {
        setPreferences(p as unknown as UserPreferences);
        lastSavedPrefs.current = JSON.stringify(p);
      }
      if (c) {
        const serverConfig = c as unknown as Record<string, unknown>;
        const newConfig = {
          apiKey: "",
          baseUrl: (serverConfig.baseUrl as string) || "",
          model: (serverConfig.model as string) || "",
          activeChannel: (serverConfig.activeChannel as string) || "",
        };
        setProviderConfig(newConfig);
        if (Array.isArray(serverConfig.channels)) {
          setChannels(serverConfig.channels as string[]);
        }
        lastSavedConfig.current = JSON.stringify(newConfig);
      }
      configLoaded.current = true;
    });
  }, [user?.role]);

  useEffect(() => {
    if (!configLoaded.current) return;
    const serialized = JSON.stringify(preferences);
    if (serialized === lastSavedPrefs.current) return;
    lastSavedPrefs.current = serialized;
    api.preferences
      .update(preferences as unknown as Record<string, unknown>)
      .catch(() => {});
  }, [preferences]);

  useEffect(() => {
    if (!configLoaded.current) return;
    if (user?.role !== "admin") return; // provider config is admin-only
    const serialized = JSON.stringify(providerConfig);
    if (serialized === lastSavedConfig.current) return;
    lastSavedConfig.current = serialized;
    if (isDesktop) {
      const { apiKey: _a, baseUrl: _b, ...safeConfig } = providerConfig as unknown as Record<string, unknown>;
      api.config.update(safeConfig).catch(() => {});
    } else {
      api.config
        .update(providerConfig as unknown as Record<string, unknown>)
        .catch(() => {});
    }
  }, [providerConfig, user?.role]);

  const {
    tasks,
    addTask,
    removeTask,
    startTask,
    toggleTaskMap,
    setAllTaskMaps,
    retryTask,
    retryMap,
    generateSingleMap,
    confirmReconstruction,
    stopGeneration,
    resumeGeneration,
    cancelTask,
    resumeTask,
    isProcessing,
    isPaused,
  } = useTaskManager();

  // Material profiles (server-driven map lists)
  const materials = useMaterials();
  const [selectedMaterial, setSelectedMaterial] = useState<MaterialId>("plant");

  const [showAdmin, setShowAdmin] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);

  // Auto-select the first task if none is selected and tasks exist
  useEffect(() => {
    if (tasks.length > 0 && !selectedTaskId) {
      setSelectedTaskId(tasks[0].id);
    } else if (tasks.length === 0) {
      setSelectedTaskId(null);
    }
  }, [tasks.length, selectedTaskId]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId),
    [tasks, selectedTaskId],
  );

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []) as File[];
    if (!files.length) return;

    for (const file of files) {
      try {
        const reader = new FileReader();
        reader.onload = async (event) => {
          const dataUrl = event.target?.result as string;
          const processed = await detectAspectRatio(dataUrl);

          const initialMaps: Record<string, boolean> = {};
          mapsFor(materials, selectedMaterial).forEach(
            (m) => (initialMaps[m.id] = true),
          );

          await addTask(
            processed.dataUrl,
            processed.ratio,
            initialMaps,
            selectedMaterial,
          );
        };
        reader.readAsDataURL(file);
      } catch (err) {
        console.error("Failed to load image", err);
      }
    }

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const downloadImage = useCallback((imageUrl: string, filename: string) => {
    try {
      if (imageUrl.startsWith("data:")) {
        const byteString = atob(imageUrl.split(",")[1]);
        const mimeMatch = imageUrl.match(/data:([^;]+)/);
        const mime = mimeMatch ? mimeMatch[1] : "image/png";
        const ab = new ArrayBuffer(byteString.length);
        const ia = new Uint8Array(ab);
        for (let i = 0; i < byteString.length; i++)
          ia[i] = byteString.charCodeAt(i);
        const blob = new Blob([ab], { type: mime });
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = filename;
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        setTimeout(() => {
          document.body.removeChild(link);
          URL.revokeObjectURL(blobUrl);
        }, 5000);
      } else {
        const baseUrl = imageUrl.split("?")[0];
        window.open(
          `${baseUrl}/download/${encodeURIComponent(filename)}`,
          "_blank",
        );
      }
    } catch (err) {
      console.error("Download failed:", err);
    }
  }, []);

  const downloadAll = async (task: Task) => {
    if (task.reconstructedImage) {
      downloadImage(
        api.images.reconstructedUrl(task.id),
        `task_${task.id.slice(0, 6)}_reconstructed.png`,
      );
    }
    for (const [id, mapStatus] of Object.entries(task.maps)) {
      if (mapStatus.status === "completed") {
        downloadImage(
          api.images.url(task.id, id, mapStatus.resultId),
          `task_${task.id.slice(0, 6)}_${id}.png`,
        );
      }
    }
  };

  const downloadZip = (task: Task) => {
    const filename = `task_${task.id.slice(0, 8)}.zip`;
    window.open(
      `/api/tasks/${task.id}/download/${encodeURIComponent(filename)}`,
      "_blank",
    );
  };

  const handlePreview = useCallback(
    (src: string, title: string) => setPreviewImage({ src, title }),
    [],
  );

  return (
    <div className="min-h-screen p-6 max-w-7xl mx-auto font-sans text-white">
      <header className="mb-8 border-b border-white/10 pb-6 flex justify-between items-end">
        <div>
          <h1 className="text-3xl font-mono font-medium tracking-tight flex items-center gap-3">
            <Layers className="w-8 h-8 text-emerald-400" />
            PBR_GEN_V2
          </h1>
          <p className="text-white/50 mt-2 font-mono text-sm">
            PARALLEL ORTHOGRAPHIC RECONSTRUCTION & PBR TEXTURE SYNTHESIS
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2 text-sm font-mono text-white/50">
            <div
              className={`w-2 h-2 rounded-full ${isProcessing ? "bg-emerald-400 animate-pulse" : isPaused ? "bg-amber-400" : "bg-white/20"}`}
            />
            {isProcessing ? "PROCESSING..." : isPaused ? "PAUSED" : "IDLE"}
          </div>
          {/* Stop/Resume buttons */}
          {isProcessing && !isPaused && (
            <button
              onClick={stopGeneration}
              className="p-2 rounded bg-red-500/20 text-red-400 hover:bg-red-500/30 transition-colors"
              title="Stop Generation"
            >
              <Square className="w-4 h-4" />
            </button>
          )}
          {isPaused && (
            <button
              onClick={resumeGeneration}
              className="p-2 rounded bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30 transition-colors"
              title="Resume Generation"
            >
              <Play className="w-4 h-4" />
            </button>
          )}
          <UserMenu onOpenAdmin={() => setShowAdmin(true)} />
          <button
            onClick={() => setIsDrawerOpen(true)}
            className="p-2 rounded hover:bg-white/10 text-white/70 hover:text-white transition-colors"
          >
            <Settings className="w-6 h-6" />
          </button>
        </div>
      </header>

      <div className="flex flex-col lg:flex-row gap-8">
        {/* Sidebar */}
        <div className="w-full lg:w-80 shrink-0 flex flex-col gap-6">
          {/* Material Selector */}
          <div className="flex gap-1 p-1 bg-white/5 rounded-lg border border-white/10">
            {materials.map((m) => (
              <button
                key={m.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedMaterial(m.id);
                }}
                className={`flex-1 px-3 py-2 rounded-md text-xs font-mono transition-colors ${
                  selectedMaterial === m.id
                    ? "bg-emerald-500 text-black font-medium"
                    : "text-white/60 hover:text-white hover:bg-white/10"
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>

          {/* Upload Area */}
          <div
            onClick={() => fileInputRef.current?.click()}
            className="border-2 border-dashed border-white/20 rounded-xl p-6 flex flex-col items-center justify-center cursor-pointer hover:border-emerald-400/50 hover:bg-emerald-400/5 transition-all group"
          >
            <div className="w-12 h-12 rounded-full bg-white/5 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
              <Upload className="w-6 h-6 text-emerald-400" />
            </div>
            <h3 className="text-sm font-medium mb-1">Upload Images</h3>
            <p className="text-white/50 text-[10px] font-mono text-center">
              Supports multiple files
            </p>
          </div>
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept="image/*"
            multiple
            className="hidden"
          />

          {/* Task List */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-mono font-medium flex items-center gap-2 text-white/70">
                <Layers className="w-4 h-4" />
                TASKS ({tasks.length})
              </h2>
              <div className="flex items-center gap-1">
                {tasks.some((t) => t.status === "draft") && (
                  <button
                    onClick={() =>
                      tasks
                        .filter((t) => t.status === "draft")
                        .forEach((t) => startTask(t.id))
                    }
                    className="text-[10px] font-mono flex items-center gap-1 px-2 py-1 bg-emerald-500 text-black font-medium rounded hover:bg-emerald-400 transition-colors"
                  >
                    <Play className="w-3 h-3" /> START ALL
                  </button>
                )}
                {tasks.some((t) => t.status === "paused") && (
                  <button
                    onClick={() => api.tasks.batchResume().catch(() => {})}
                    className="text-[10px] font-mono flex items-center gap-1 px-2 py-1 bg-blue-500/20 text-blue-400 font-medium rounded hover:bg-blue-500/30 transition-colors"
                  >
                    <Play className="w-3 h-3" /> RESUME ALL
                  </button>
                )}
                {tasks.some((t) => Object.values(t.maps).some((m) => m.status === "error")) && (
                  <button
                    onClick={() => api.tasks.resetErrors().catch(() => {})}
                    className="text-[10px] font-mono flex items-center gap-1 px-2 py-1 bg-orange-500/20 text-orange-400 font-medium rounded hover:bg-orange-500/30 transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" /> RESET ERRORS
                  </button>
                )}
                {tasks.some(
                  (t) =>
                    t.status === "idle" ||
                    t.status === "reconstructing" ||
                    t.status === "generating_maps",
                ) && (
                  <button
                    onClick={() => {
                      stopGeneration();
                      api.tasks.batchCancel().catch(() => {});
                    }}
                    className="text-[10px] font-mono flex items-center gap-1 px-2 py-1 bg-red-500/20 text-red-400 font-medium rounded hover:bg-red-500/30 transition-colors"
                  >
                    <Square className="w-3 h-3" /> CANCEL ALL
                  </button>
                )}
                {tasks.some((t) => Object.values(t.maps).some((m) => m.status === "completed")) && (
                  <button
                    onClick={() =>
                      window.open(
                        "/api/tasks/download-all/pbr_all_tasks.zip",
                        "_blank",
                      )
                    }
                    className="text-[10px] font-mono flex items-center gap-1 px-2 py-1 bg-emerald-600 text-white font-medium rounded hover:bg-emerald-500 transition-colors"
                  >
                    <Archive className="w-3 h-3" /> DOWNLOAD ALL
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-2 max-h-[600px] overflow-y-auto pr-2 custom-scrollbar">
              <AnimatePresence>
                {tasks.length === 0 && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="text-center py-8 text-white/30 font-mono text-xs border border-white/5 rounded-xl bg-black/20"
                  >
                    NO TASKS IN QUEUE
                  </motion.div>
                )}

                {tasks.map((task) => (
                  <motion.div
                    key={task.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    onClick={() => setSelectedTaskId(task.id)}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex items-center gap-3 ${
                      selectedTaskId === task.id
                        ? "bg-white/10 border-white/20"
                        : "bg-black/20 border-white/5 hover:bg-white/5 hover:border-white/10"
                    }`}
                  >
                    <div className="w-12 h-12 rounded bg-black/50 overflow-hidden shrink-0">
                      <img
                        src={task.originalImage || api.images.originalThumbUrl(task.id)}
                        alt="Thumb"
                        className="w-full h-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-mono text-white/50 truncate">
                          ID: {task.id.slice(0, 6)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {Object.keys(task.maps).length > 0 && (
                            <span className="text-[9px] font-mono text-white/50">
                              {Object.values(task.maps).filter((m) => m.status === "completed").length}/{Object.keys(task.maps).length}
                            </span>
                          )}
                          <span
                            className={`text-[9px] uppercase font-mono tracking-wider px-1.5 py-0.5 rounded ${task.status === "draft" ? "bg-amber-500/20 text-amber-400" : task.status === "completed" ? "bg-emerald-500/20 text-emerald-400" : task.status === "error" ? "bg-red-500/20 text-red-400" : task.status === "unrecoverable" ? "bg-gray-500/20 text-gray-400" : "bg-white/10 text-white/70"}`}
                          >
                            {task.status.replace("_", " ")}
                          </span>
                        </div>
                      </div>
                      <div className="h-1 bg-black/50 w-full rounded-full overflow-hidden mt-2">
                        <div
                          className={`h-full transition-all duration-500 ${task.status === "error" ? "bg-red-500" : task.status === "unrecoverable" ? "bg-gray-500" : task.status === "completed" ? "bg-emerald-500" : "bg-emerald-400"}`}
                          style={{ width: `${task.progress}%` }}
                        />
                      </div>
                    </div>
                    {Object.values(task.maps).some((m) => m.status === "completed") && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadZip(task);
                        }}
                        className="p-1.5 text-emerald-400 hover:bg-emerald-400/20 rounded transition-colors shrink-0"
                        title="Download ZIP"
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    )}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Main Content Area */}
        <div className="flex-1">
          {selectedTask ? (
              <div className="bg-[#151619] border border-white/10 rounded-xl overflow-hidden shadow-2xl">
                {/* Task Header */}
                <div className="p-4 border-b border-white/5 flex items-center justify-between bg-black/20">
                  <div className="flex items-center gap-4">
                    <div className="font-mono text-xs text-white/50">
                      TASK ID: {selectedTask.id}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs uppercase font-mono tracking-wider px-2 py-1 rounded ${
                          selectedTask.status === "draft"
                            ? "bg-amber-500/20 text-amber-400"
                            : selectedTask.status === "awaiting_confirmation"
                              ? "bg-blue-500/20 text-blue-400"
                              : selectedTask.status === "completed"
                                ? "bg-emerald-500/20 text-emerald-400"
                                : selectedTask.status === "error"
                                  ? "bg-red-500/20 text-red-400"
                                  : selectedTask.status === "unrecoverable"
                                    ? "bg-gray-500/20 text-gray-400"
                                    : selectedTask.status === "paused"
                                      ? "bg-orange-500/20 text-orange-400"
                                      : "bg-white/5 text-white/70"
                        }`}
                      >
                        {selectedTask.status.replace("_", " ")}
                      </span>
                      {Object.keys(selectedTask.maps).length > 0 && (
                        <span className="text-xs font-mono text-white/50">
                          {Object.values(selectedTask.maps).filter((m) => m.status === "completed").length}/{Object.keys(selectedTask.maps).length} maps
                        </span>
                      )}
                      {selectedTask.status === "error" && (
                        <span className="text-xs text-red-400 font-mono">
                          {selectedTask.error}
                        </span>
                      )}
                      {selectedTask.status === "unrecoverable" && (
                        <span className="text-xs text-gray-400 font-mono">
                          Original image lost — cannot retry
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {/* Awaiting Confirmation - Show Generate PBR Maps button */}
                    {selectedTask.status === "awaiting_confirmation" && (
                      <button
                        onClick={() => confirmReconstruction(selectedTask.id)}
                        className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-blue-500 text-white font-medium rounded hover:bg-blue-400 transition-colors"
                      >
                        <Play className="w-3 h-3" /> GENERATE PBR MAPS
                      </button>
                    )}
                    {selectedTask.status === "error" && (
                      <button
                        onClick={() => retryTask(selectedTask.id, true)}
                        className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-amber-500/20 text-amber-400 rounded hover:bg-amber-500/30 transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" /> RETRY FROM START
                      </button>
                    )}
                    {selectedTask.status === "unrecoverable" && (
                      <span className="text-xs font-mono text-gray-500">Cannot retry — original data lost</span>
                    )}
                    {/* Paused - Show Resume button */}
                    {selectedTask.status === "paused" && (
                      <button
                        onClick={() => {
                          resumeGeneration();
                          resumeTask(selectedTask.id);
                        }}
                        className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-emerald-500 text-black font-medium rounded hover:bg-emerald-400 transition-colors"
                      >
                        <Play className="w-3 h-3" /> RESUME
                      </button>
                    )}
                    {/* Processing - Show Stop button */}
                    {!isPaused &&
                      (selectedTask.status === "reconstructing" ||
                        selectedTask.status === "generating_maps") && (
                        <button
                          onClick={() => cancelTask(selectedTask.id)}
                          className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-red-500/20 text-red-400 rounded hover:bg-red-500/30 transition-colors"
                        >
                          <Square className="w-3 h-3" /> STOP TASK
                        </button>
                      )}
                    {selectedTask.status === "draft" && (
                      <button
                        onClick={() => startTask(selectedTask.id)}
                        className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-emerald-500 text-black font-medium rounded hover:bg-emerald-400 transition-colors"
                      >
                        <Play className="w-3 h-3" /> START TASK
                      </button>
                    )}
                    {selectedTask.status === "completed" && (
                        <button
                          onClick={() => retryTask(selectedTask.id)}
                          className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-amber-500/20 text-amber-400 rounded hover:bg-amber-500/30 transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" /> REGENERATE ALL MAPS
                        </button>
                    )}
                    {Object.values(selectedTask.maps).some((m) => m.status === "completed") && (
                        <button
                          onClick={() => downloadZip(selectedTask)}
                          className="text-xs font-mono flex items-center gap-1 px-3 py-1.5 bg-emerald-500/20 text-emerald-400 rounded hover:bg-emerald-500/30 transition-colors"
                        >
                          <Archive className="w-3 h-3" /> DOWNLOAD ZIP
                        </button>
                    )}
                    <button
                      onClick={() => {
                        removeTask(selectedTask.id);
                        if (selectedTaskId === selectedTask.id)
                          setSelectedTaskId(null);
                      }}
                      className="p-1.5 text-white/40 hover:text-red-400 hover:bg-red-400/10 rounded transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-1 bg-black/50 w-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-500 ${selectedTask.status === "error" ? "bg-red-500" : selectedTask.status === "unrecoverable" ? "bg-gray-500" : selectedTask.status === "completed" ? "bg-emerald-500" : "bg-emerald-400"}`}
                    style={{ width: `${selectedTask.progress}%` }}
                  />
                </div>

                <div className="p-6 flex flex-col xl:flex-row gap-6">
                  {/* Source & Reconstructed */}
                  <div className="flex flex-col gap-4 w-full xl:w-64 shrink-0">
                    <div>
                      <div className="text-[10px] font-mono text-white/40 mb-1">
                        SOURCE
                      </div>
                      <div
                        className="aspect-square rounded-lg bg-black/50 border border-white/5 overflow-hidden relative group cursor-pointer"
                        onClick={() =>
                          setPreviewImage({
                            src: selectedTask.originalImage || api.images.originalUrl(selectedTask.id),
                            title: "Source Image",
                          })
                        }
                      >
                        <img
                          src={selectedTask.originalImage || api.images.originalUrl(selectedTask.id)}
                          alt="Source"
                          className="w-full h-full object-contain"
                        />
                        {/* Overlay for preview */}
                        <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <ZoomIn className="w-6 h-6 text-white" />
                        </div>
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-mono text-white/40 mb-1 flex justify-between">
                        <span>RECONSTRUCTED</span>
                        {selectedTask.status === "reconstructing" && (
                          <Loader2 className="w-3 h-3 animate-spin text-emerald-400" />
                        )}
                      </div>
                      <div
                        className="aspect-square rounded-lg bg-black/50 border border-white/5 overflow-hidden relative group cursor-pointer"
                        onClick={() =>
                          selectedTask.reconstructedImage &&
                          setPreviewImage({
                            src: api.images.reconstructedUrl(selectedTask.id),
                            title: "Reconstructed Image",
                          })
                        }
                      >
                        {selectedTask.reconstructedImage ? (
                          <>
                            <img
                              src={api.images.reconstructedUrl(selectedTask.id)}
                              alt="Reconstructed"
                              className="w-full h-full object-contain"
                            />
                            {/* Overlay buttons */}
                            <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  downloadImage(
                                    api.images.reconstructedUrl(
                                      selectedTask.id,
                                    ),
                                    `task_${selectedTask.id.slice(0, 6)}_reconstructed.jpg`,
                                  );
                                }}
                                className="p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors"
                                title="Download"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                              {selectedTask.reconstructedImage && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    api.tasks.reconstruct(selectedTask.id);
                                  }}
                                  className="p-2 bg-emerald-500/20 hover:bg-emerald-500/30 rounded-full text-emerald-400 transition-colors"
                                  title="Retry Reconstruction"
                                >
                                  <RefreshCw className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </>
                        ) : (
                          <div className="absolute inset-0 flex items-center justify-center text-white/10">
                            <ImageIcon className="w-8 h-8" />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* PBR Maps Grid */}
                  <div className="flex-1">
                    <div className="text-[10px] font-mono text-white/40 mb-3 flex justify-between items-center">
                      <div className="flex items-center gap-3">
                        <span>PBR MAPS</span>
                        {selectedTask.status === "awaiting_confirmation" && (
                          <>
                            <span className="text-emerald-400">
                              {
                                Object.values(selectedTask.selectedMaps).filter(
                                  Boolean,
                                ).length
                              }{" "}
                              SELECTED
                            </span>
                            <button
                              onClick={() =>
                                setAllTaskMaps(selectedTask.id, true)
                              }
                              className="px-2 py-0.5 bg-white/10 hover:bg-white/20 rounded text-white/60 hover:text-white transition-colors"
                            >
                              ALL
                            </button>
                            <button
                              onClick={() =>
                                setAllTaskMaps(selectedTask.id, false)
                              }
                              className="px-2 py-0.5 bg-white/10 hover:bg-white/20 rounded text-white/60 hover:text-white transition-colors"
                            >
                              NONE
                            </button>
                          </>
                        )}
                      </div>
                      {selectedTask.materialAnalysis && (
                        <span className="text-emerald-400/70">
                          METALLIC:{" "}
                          {selectedTask.materialAnalysis.hasMetallic
                            ? "YES"
                            : "NO"}{" "}
                          | SSS:{" "}
                          {selectedTask.materialAnalysis.hasSubsurfaceScattering
                            ? "YES"
                            : "NO"}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                      {mapsFor(materials, selectedTask.material).map((mapDef) => {
                        const isSelected = selectedTask.selectedMaps[mapDef.id];
                        const mapStatus = selectedTask.maps[mapDef.id];
                        const canSelect =
                          selectedTask.status === "awaiting_confirmation";

                        if (
                          !canSelect &&
                          !mapStatus &&
                          !isSelected &&
                          selectedTask.status !== "draft"
                        )
                          return null;

                        return (
                          <MapTile
                            key={mapDef.id}
                            mapId={mapDef.id}
                            mapDef={mapDef}
                            mapStatus={mapStatus}
                            isSelected={isSelected}
                            canSelect={canSelect}
                            hasReconstructedImage={
                              !!selectedTask.reconstructedImage
                            }
                            taskStatus={selectedTask.status}
                            taskId={selectedTask.id}
                            onToggle={toggleTaskMap}
                            onPreview={handlePreview}
                            onDownload={downloadImage}
                            onGenerate={generateSingleMap}
                            onRetry={retryMap}
                            onCancel={api.tasks.cancelMap}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-full min-h-[400px] flex flex-col items-center justify-center text-white/30 border border-white/5 border-dashed rounded-xl bg-black/20">
                <Layers className="w-12 h-12 mb-4 opacity-50" />
                <p className="font-mono text-sm">
                  SELECT A TASK TO VIEW DETAILS
                </p>
              </div>
            )}
        </div>
      </div>

      {/* Admin Panel overlay */}
      {showAdmin && isAdmin && <AdminPanel onClose={() => setShowAdmin(false)} />}

      {/* Settings Drawer */}
      <AnimatePresence>
        {isDrawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDrawerOpen(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40"
            />
            <motion.div
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ type: "spring", damping: 25, stiffness: 200 }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-md bg-[#111] border-l border-white/10 z-50 overflow-y-auto"
            >
              <div className="p-6">
                <div className="flex items-center justify-between mb-8">
                  <h2 className="text-xl font-mono font-medium flex items-center gap-2">
                    <Settings className="w-5 h-5" /> SETTINGS
                  </h2>
                  <button
                    onClick={() => setIsDrawerOpen(false)}
                    className="p-2 hover:bg-white/10 rounded text-white/50 hover:text-white"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="space-y-6">
                  {/* Provider Configuration Section — admin only (key lives server-side) */}
                  {isAdmin && (
                  <div className="p-4 rounded-lg bg-white/5 border border-white/10">
                    <h3 className="text-sm font-mono text-white/70 mb-4 flex items-center gap-2">
                      <Settings className="w-4 h-4" /> PROVIDER CONFIGURATION
                    </h3>

                    {/* API Key — hidden in desktop mode */}
                    {!isDesktop && (
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        API KEY
                      </label>
                      <input
                        type="password"
                        value={providerConfig.apiKey}
                        onChange={(e) =>
                          setProviderConfig({
                            ...providerConfig,
                            apiKey: e.target.value,
                          })
                        }
                        placeholder="Enter your Gemini API key"
                        className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                      />
                    </div>
                    )}

                    {/* Base URL — hidden in desktop mode */}
                    {!isDesktop && (
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        BASE URL (Optional)
                      </label>
                      <input
                        type="text"
                        value={providerConfig.baseUrl}
                        onChange={(e) =>
                          setProviderConfig({
                            ...providerConfig,
                            baseUrl: e.target.value,
                          })
                        }
                        placeholder="https://generativelanguage.googleapis.com"
                        className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                      />
                      <p className="text-[10px] text-white/30 mt-1">
                        Leave empty for default Google endpoint
                      </p>
                    </div>
                    )}

                    {/* Provider Model — moved to per-user Generation Settings */}

                    {/* Channel Selector (desktop only) */}
                    {isDesktop && channels.length > 1 && (
                      <div>
                        <label className="block text-xs font-mono text-white/50 mb-2">
                          API CHANNEL
                        </label>
                        <select
                          value={providerConfig.activeChannel || ""}
                          onChange={(e) =>
                            setProviderConfig({
                              ...providerConfig,
                              activeChannel: e.target.value,
                            })
                          }
                          className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                        >
                          {channels.map((ch) => (
                            <option key={ch} value={ch}>
                              {ch}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Configuration Status */}
                    <div
                      className={`mt-4 p-3 rounded-lg flex items-center gap-2 ${isDesktop || providerConfig.apiKey ? "bg-emerald-500/10 border border-emerald-400/20" : "bg-amber-500/10 border border-amber-400/20"}`}
                    >
                      {isDesktop || providerConfig.apiKey ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          <span className="text-xs font-mono text-emerald-400">
                            Provider Configured
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-4 h-4 text-amber-400" />
                          <span className="text-xs font-mono text-amber-400">
                            API Key Required
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  )}

                  {/* User Preferences Section */}
                  <div className="p-4 rounded-lg bg-white/5 border border-white/10">
                    <h3 className="text-sm font-mono text-white/70 mb-4">
                      GENERATION SETTINGS
                    </h3>

                    {/* Aspect Ratio */}
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        ASPECT RATIO
                      </label>
                      <select
                        value={preferences.aspectRatio}
                        onChange={(e) =>
                          setPreferences({
                            ...preferences,
                            aspectRatio: e.target.value,
                          })
                        }
                        className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                      >
                        <option value="auto">Auto-detect from source</option>
                        <option value="1:1">1:1 Square</option>
                        <option value="16:9">16:9 Landscape</option>
                        <option value="9:16">9:16 Portrait</option>
                        <option value="4:3">4:3 Landscape</option>
                        <option value="3:4">3:4 Portrait</option>
                      </select>
                    </div>

                    {/* Resolution */}
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        RESOLUTION
                      </label>
                      <select
                        value={preferences.imageSize}
                        onChange={(e) =>
                          setPreferences({
                            ...preferences,
                            imageSize: e.target.value,
                          })
                        }
                        className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                      >
                        <option value="512">512px (Fastest)</option>
                        <option value="1K">1K (Default)</option>
                        <option value="2K">2K (High Quality)</option>
                        <option value="4K">4K (Ultra Quality)</option>
                      </select>
                    </div>

                    {/* Model — per-user generation model (empty = server default) */}
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        MODEL
                      </label>
                      <select
                        value={
                          AVAILABLE_MODELS.some((m) => m.id === preferences.model)
                            ? preferences.model
                            : AVAILABLE_MODELS[0].id
                        }
                        onChange={(e) =>
                          setPreferences({
                            ...preferences,
                            model: e.target.value,
                          })
                        }
                        className="w-full bg-black/50 border border-white/10 rounded px-3 py-2 text-sm font-mono focus:outline-none focus:border-emerald-400/50"
                      >
                        {AVAILABLE_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Concurrency — per-user batch size */}
                    <div className="mb-4">
                      <label className="block text-xs font-mono text-white/50 mb-2">
                        CONCURRENCY ({preferences.concurrency || 3})
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={10}
                        step={1}
                        value={preferences.concurrency || 3}
                        onChange={(e) =>
                          setPreferences({
                            ...preferences,
                            concurrency: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-500"
                      />
                      <div className="flex justify-between text-[10px] text-white/30 font-mono">
                        <span>1</span>
                        <span>10</span>
                      </div>
                    </div>

                    {/* Auto-Generate Toggle — per-user batch mode */}
                    <div className="flex items-center justify-between">
                      <div>
                        <label className="text-xs font-mono text-white/70">
                          AUTO-GENERATE PBR MAPS
                        </label>
                        <p className="text-[10px] text-white/40 mt-0.5">
                          Automatically generate all maps after reconstruction
                        </p>
                      </div>
                      <button
                        onClick={() =>
                          setPreferences({
                            ...preferences,
                            autoGenerate: !preferences.autoGenerate,
                          })
                        }
                        className={`relative w-11 h-6 rounded-full transition-colors ${
                          preferences.autoGenerate
                            ? "bg-emerald-500"
                            : "bg-white/20"
                        }`}
                      >
                        <div
                          className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-transform ${
                            preferences.autoGenerate ? "left-6" : "left-1"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Image Preview Modal */}
      <AnimatePresence>
        {previewImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4"
            onClick={() => setPreviewImage(null)}
          >
            <div className="absolute inset-0 bg-black/90 backdrop-blur-sm" />
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="relative max-w-[90vw] max-h-[90vh] flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono text-white/60">
                  {previewImage.title}
                </span>
                <button
                  onClick={() => setPreviewImage(null)}
                  className="p-1 hover:bg-white/10 rounded text-white/50 hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <img
                src={previewImage.src}
                alt={previewImage.title}
                className="max-w-full max-h-[85vh] object-contain rounded-lg border border-white/10"
                decoding="async"
              />
              <div className="flex gap-2 mt-2 justify-end">
                <button
                  onClick={() => {
                    downloadImage(
                      previewImage.src,
                      `preview_${Date.now()}.jpg`,
                    );
                  }}
                  className="px-3 py-1.5 bg-emerald-500/20 hover:bg-emerald-500/30 rounded-lg text-emerald-400 text-xs font-mono transition-colors flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> DOWNLOAD
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
