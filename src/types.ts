export type MaterialId = "plant" | "cloth";

export interface AdminStats {
  usage: {
    byModel: Array<{ model: string; calls: number; ok: number; fail: number }>;
    byUser: Array<{ username: string; calls: number; ok: number; fail: number }>;
    byKind: Array<{ kind: string; calls: number }>;
    last7d: Array<{ day: string; calls: number; fail: number }>;
    total: { calls: number; ok: number; fail: number };
  };
  tasks: {
    total: number;
    byStatus: Record<string, number>;
    byOwner: Array<{ username: string; count: number }>;
  };
  queue: {
    total: number;
    perUser: Record<string, number>;
    isProcessing: boolean;
    isPaused: boolean;
    isGlobalPaused: boolean;
  };
  upstream: { balanceSupported: boolean; note: string };
}

export interface PublicUser {
  id: string;
  username: string;
  role: "admin" | "user";
  mustChangePassword: boolean;
  disabled: boolean;
}

export type TaskStatus =
  | "draft"
  | "idle"
  | "analyzing"
  | "reconstructing"
  | "awaiting_confirmation"
  | "generating_maps"
  | "paused"
  | "completed"
  | "error"
  | "unrecoverable";

export interface PBRMapStatus {
  status: "pending" | "generating" | "completed" | "error";
  resultId?: string; // Reference to stored image, used when image is stored separately
  result?: string; // Inline base64 for backwards compatibility
  error?: string;
}

export interface MaterialAnalysis {
  hasSubsurfaceScattering: boolean;
  hasMetallic: boolean;
  scatterColorSuggestion: string;
}

export interface Task {
  id: string;
  createdAt: number;
  originalImage: string;
  material?: MaterialId;
  reconstructedImage: string | null;
  reconstructedImageId?: string; // Reference to stored reconstruction image
  status: TaskStatus;
  progress: number;
  materialAnalysis: MaterialAnalysis | null;
  selectedMaps: Record<string, boolean>;
  maps: Record<string, PBRMapStatus>;
  error?: string;
  detectedRatio: string;
}

// Lightweight task metadata for list view (without images)
export interface TaskMeta {
  id: string;
  createdAt: number;
  originalImage: string;
  status: TaskStatus;
  progress: number;
  detectedRatio: string;
  hasReconstructedImage: boolean;
  completedMapsCount: number;
  totalMapsCount: number;
}
