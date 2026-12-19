import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Task } from "../types";
import { api } from "../api";

const POLL_ACTIVE = 2000;
const POLL_IDLE = 15000;
const MIN_POLL_GAP = 500;

function tasksEqual(a: Task[], b: Task[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].id !== b[i].id || a[i].status !== b[i].status || a[i].progress !== b[i].progress) return false;
    const aKeys = Object.keys(a[i].maps);
    const bKeys = Object.keys(b[i].maps);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      const am = a[i].maps[k], bm = b[i].maps[k];
      if (!bm || am.status !== bm.status || am.error !== bm.error) return false;
    }
  }
  return true;
}

export function useTaskManager() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const isMountedRef = useRef(true);
  const pollingRef = useRef(false);
  const lastPollTimeRef = useRef(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const hasActiveTasks = useMemo(
    () =>
      tasks.some(
        (t) =>
          t.status === "analyzing" ||
          t.status === "reconstructing" ||
          t.status === "awaiting_confirmation" ||
          t.status === "generating_maps" ||
          t.status === "paused",
      ),
    [tasks],
  );

  // Poll tasks and queue status
  useEffect(() => {
    isMountedRef.current = true;

    const poll = async () => {
      if (!isMountedRef.current) return;
      if (pollingRef.current) return;

      const now = Date.now();
      if (now - lastPollTimeRef.current < MIN_POLL_GAP) return;

      pollingRef.current = true;
      lastPollTimeRef.current = now;

      try {
        const [taskList, queueStatus] = await Promise.all([
          api.tasks.list(),
          api.queue.status(),
        ]);
        if (!isMountedRef.current) return;
        setTasks((prev) => (tasksEqual(prev, taskList) ? prev : taskList));
        setIsProcessing((prev) => (prev === queueStatus.isProcessing ? prev : queueStatus.isProcessing));
        setIsPaused((prev) => (prev === queueStatus.isPaused ? prev : queueStatus.isPaused));
      } catch {
        // Server not available, keep current state
      } finally {
        pollingRef.current = false;
      }
    };

    poll();
    const intervalMs = hasActiveTasks ? POLL_ACTIVE : POLL_IDLE;
    intervalRef.current = setInterval(poll, intervalMs);

    return () => {
      isMountedRef.current = false;
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [hasActiveTasks]);

  const addTask = useCallback(
    async (
      originalImage: string,
      detectedRatio: string,
      selectedMaps: Record<string, boolean>,
      material?: string,
    ) => {
      await api.tasks.create({
        originalImage,
        detectedRatio,
        selectedMaps,
        material,
      });
    },
    [],
  );

  const removeTask = useCallback(async (id: string) => {
    await api.tasks.delete(id);
  }, []);

  const startTask = useCallback(async (id: string) => {
    await api.tasks.start(id);
  }, []);

  const toggleTaskMap = useCallback(async (id: string, mapId: string) => {
    await api.tasks.updateMaps(id, { toggle: mapId });
  }, []);

  const setAllTaskMaps = useCallback(async (id: string, selected: boolean) => {
    await api.tasks.updateMaps(id, { selectAll: selected });
  }, []);

  const retryTask = useCallback(async (id: string, full?: boolean) => {
    await api.tasks.retry(id, full);
  }, []);

  const retryMap = useCallback(async (id: string, mapId: string) => {
    await api.tasks.retryMap(id, mapId);
  }, []);

  const generateSingleMap = useCallback(async (id: string, mapId: string) => {
    await api.tasks.generateMap(id, mapId);
  }, []);

  const confirmReconstruction = useCallback(async (id: string) => {
    await api.tasks.confirm(id);
  }, []);

  const stopGeneration = useCallback(async () => {
    await api.queue.pause();
  }, []);

  const resumeGeneration = useCallback(async () => {
    await api.queue.resume();
  }, []);

  const cancelTask = useCallback(async (id: string) => {
    await api.tasks.cancel(id);
  }, []);

  const resumeTask = useCallback(async (id: string) => {
    await api.tasks.resume(id);
  }, []);

  const retryAllMaps = useCallback(async (id: string) => {
    await api.tasks.retryAllMaps(id);
  }, []);

  return {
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
    retryAllMaps,
    isProcessing,
    isPaused,
  };
}
