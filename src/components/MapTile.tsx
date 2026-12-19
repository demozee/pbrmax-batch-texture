import React, { useState, useEffect } from "react";
import {
  Loader2,
  AlertCircle,
  RefreshCw,
  Download,
  ZoomIn,
  Play,
  X,
} from "lucide-react";
import { PBRMapStatus } from "../types";
import { api } from "../api";

interface MapTileProps {
  mapId: string;
  mapDef: { id: string; name: string };
  mapStatus: PBRMapStatus | undefined;
  isSelected: boolean;
  canSelect: boolean;
  hasReconstructedImage: boolean;
  taskStatus: string;
  taskId: string;
  onToggle: (taskId: string, mapId: string) => void;
  onPreview: (src: string, title: string) => void;
  onDownload: (src: string, filename: string) => void;
  onGenerate: (taskId: string, mapId: string) => void;
  onRetry: (taskId: string, mapId: string) => void;
  onCancel: (taskId: string, mapId: string) => void;
}

export const MapTile = React.memo(function MapTile({
  mapId,
  mapDef,
  mapStatus,
  isSelected,
  canSelect,
  hasReconstructedImage,
  taskStatus,
  taskId,
  onToggle,
  onPreview,
  onDownload,
  onGenerate,
  onRetry,
  onCancel,
}: MapTileProps) {
  const imageUrl = mapStatus?.resultId ? api.images.url(taskId, mapId, mapStatus.resultId) : null;
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setImgSize(null);
  }, [mapStatus?.resultId]);

  const handleClick = () => {
    if (imageUrl) {
      onPreview(imageUrl, mapDef.name);
    } else if (canSelect) {
      onToggle(taskId, mapId);
    }
  };

  const showGenerateButton =
    hasReconstructedImage &&
    mapStatus?.status !== "generating" &&
    mapStatus?.status !== "error" &&
    !imageUrl;

  return (
    <div className="group relative">
      <div
        onClick={handleClick}
        className={`aspect-square rounded-lg border overflow-hidden relative flex flex-col transition-colors cursor-pointer ${
          imageUrl
            ? "bg-black/50 border-white/5 hover:border-white/20"
            : canSelect
              ? isSelected
                ? "bg-black/50 border-emerald-400/50 hover:bg-emerald-400/10"
                : "bg-black/20 border-white/5 hover:border-white/20 opacity-50"
              : "bg-black/50 border-white/5"
        }`}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={mapDef.name}
            className="w-full h-full object-contain"
            loading="lazy"
            decoding="async"
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth && img.naturalHeight) {
                setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
              }
            }}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center gap-1">
            {mapStatus?.status === "generating" ? (
              <>
                <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancel(taskId, mapId);
                  }}
                  className="text-[9px] font-mono px-2 py-0.5 bg-red-400/20 text-red-400 rounded hover:bg-red-400/30 transition-colors flex items-center gap-1"
                >
                  <X className="w-2.5 h-2.5" /> CANCEL
                </button>
              </>
            ) : mapStatus?.status === "error" ? (
              <>
                <AlertCircle className="w-5 h-5 text-red-400" />
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetry(taskId, mapId);
                  }}
                  className="text-[9px] font-mono px-2 py-0.5 bg-red-400/20 text-red-400 rounded hover:bg-red-400/30 transition-colors flex items-center gap-1"
                >
                  <RefreshCw className="w-2.5 h-2.5" /> RETRY
                </button>
              </>
            ) : mapStatus?.status === "pending" && hasReconstructedImage ? (
              <>
                <div className="w-5 h-5 rounded-full border-2 border-white/20" />
                <span className="text-[8px] text-white/30">PENDING</span>
              </>
            ) : taskStatus === "awaiting_confirmation" ? (
              <div
                className={`w-8 h-8 rounded-lg border-2 flex items-center justify-center transition-all ${
                  isSelected
                    ? "bg-emerald-500/30 border-emerald-400 text-emerald-400"
                    : "bg-white/5 border-white/20 text-transparent hover:border-white/40"
                }`}
              >
                <svg
                  className="w-5 h-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
            ) : (
              <div
                className={`w-6 h-6 rounded-full border-2 ${
                  isSelected ? "border-emerald-400/50" : "border-white/10"
                }`}
              />
            )}
          </div>
        )}

        {imageUrl && (
          <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onPreview(imageUrl, mapDef.name);
              }}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors"
              title="View Full Size"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDownload(imageUrl, `${mapDef.id}.png`);
              }}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-full text-white transition-colors"
              title="Download"
            >
              <Download className="w-4 h-4" />
            </button>
            {mapStatus?.status !== "generating" && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onGenerate(taskId, mapId);
                }}
                className="p-2 bg-emerald-500/20 hover:bg-emerald-500/30 rounded-full text-emerald-400 transition-colors"
                title="Regenerate"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {showGenerateButton && (
          <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onGenerate(taskId, mapId);
              }}
              className="px-3 py-1.5 bg-emerald-500/30 hover:bg-emerald-500/50 rounded-lg text-emerald-300 text-[10px] font-mono transition-colors flex items-center gap-1"
              title="Generate this map now"
            >
              <Play className="w-3 h-3" /> GENERATE
            </button>
          </div>
        )}

        {imageUrl && imgSize && (
          <span className="absolute top-1 right-1 text-[8px] font-mono bg-black/70 text-white/60 px-1 py-0.5 rounded">
            {imgSize.w}×{imgSize.h}
          </span>
        )}
      </div>
      <div className="mt-1.5 text-center">
        <span
          className={`text-[10px] font-mono uppercase tracking-wider ${
            isSelected ? "text-white/60" : "text-white/30"
          }`}
        >
          {mapDef.name}
        </span>
      </div>
    </div>
  );
});
