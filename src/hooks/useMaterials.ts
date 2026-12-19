import { useState, useEffect } from "react";
import { api } from "../api";
import type { MaterialId } from "../types";

export interface MaterialMapDef {
  id: string;
  name: string;
}

export interface MaterialInfo {
  id: MaterialId;
  name: string;
  maps: MaterialMapDef[];
}

// Module-level cache — materials are static per server build.
let cached: MaterialInfo[] | null = null;

export function useMaterials(): MaterialInfo[] {
  const [materials, setMaterials] = useState<MaterialInfo[]>(cached ?? []);

  useEffect(() => {
    if (cached) return;
    let alive = true;
    api.materials
      .get()
      .then((r) => {
        cached = r.materials;
        if (alive) setMaterials(r.materials);
      })
      .catch(() => {
        // Materials list unavailable — upload falls back to no maps selected
      });
    return () => {
      alive = false;
    };
  }, []);

  return materials;
}

/** Map list for a task's material (default plant for pre-P2 tasks). */
export function mapsFor(
  materials: MaterialInfo[],
  material: MaterialId | undefined,
): MaterialMapDef[] {
  return (
    materials.find((m) => m.id === (material ?? "plant"))?.maps ?? []
  );
}
