import type { OutputMode } from "./batchApi";
import { assetUrl } from "./assets";

// Edit examples for the Home page. Sources are CC0 (ambientCG), results are real output of the image model.
// The images are those textures rendered as material spheres (scripts/render-case-spheres.mjs).
export interface Case {
  id: string;
  title: string;
  prompt: string;
  tags: string[];
  before: string;
  after: string;
  source: string;
  filename: string;
  sourceUrl: string;
  outputMode: OutputMode;
}

const tiles = assetUrl("/samples/tiles066");

export const cases: Case[] = [
  {
    id: "roof", title: "红瓦改青瓦，去掉风化污渍",
    prompt: "把红色屋顶瓦改成青色瓦，去掉表面的风化污渍，保持瓦片排布和形状不变",
    tags: ["换色", "清理"],
    before: assetUrl("/cases/roof-before.webp"), after: assetUrl("/cases/roof-after.webp"),
    source: assetUrl("/samples/RoofingTiles012A_Color.jpg"), filename: "RoofingTiles012A_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/RoofingTiles012A", outputMode: "pbr",
  },
  {
    id: "metal", title: "锈蚀金属除锈，改成拉丝不锈钢",
    prompt: "去掉全部锈迹和剥落的油漆，改成干净的拉丝不锈钢板，保持平整的正射视角",
    tags: ["翻新"],
    before: assetUrl("/cases/metal-before.webp"), after: assetUrl("/cases/metal-after.webp"),
    source: assetUrl("/samples/Metal064_Color.jpg"), filename: "Metal064_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/Metal064", outputMode: "pbr",
  },
  {
    id: "marble", title: "木纹改成白色大理石",
    prompt: "把木纹改成白色大理石，保留板条和接缝的位置与宽度",
    tags: ["材质替换"],
    before: assetUrl("/cases/marble-before.webp"), after: assetUrl("/cases/marble-after.webp"),
    source: assetUrl("/samples/Wood051_Color.jpg"), filename: "Wood051_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/Wood051", outputMode: "pbr",
  },
  {
    id: "aged", title: "六角陶砖做旧成水泥砖",
    prompt: "做成老旧的水泥六角砖，颜色发灰，表面有磨损、污渍和细小裂纹，保持六角排布",
    tags: ["做旧"],
    before: assetUrl("/cases/aged-before.webp"), after: assetUrl("/cases/aged-after.webp"),
    source: `${tiles}/Color.jpg`, filename: "Tiles066_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/Tiles066", outputMode: "pbr",
  },
  {
    id: "fabric", title: "细纹织物染成深靛蓝",
    prompt: "染成深靛蓝色，保留原有的织纹和纹理比例",
    tags: ["换色"],
    before: assetUrl("/cases/fabric-before.webp"), after: assetUrl("/cases/fabric-after.webp"),
    source: assetUrl("/samples/Fabric030_Color.jpg"), filename: "Fabric030_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/Fabric030", outputMode: "pbr",
  },
  {
    id: "wood", title: "深色木纹改成中性冷灰",
    prompt: "将材质改为中性冷灰色，保留原有纹理比例、接缝位置和表面细节，使四边可以连续平铺",
    tags: ["换色"],
    before: assetUrl("/cases/wood-before.webp"), after: assetUrl("/cases/wood-after.webp"),
    source: assetUrl("/samples/Wood051_Color.jpg"), filename: "Wood051_Color.jpg",
    sourceUrl: "https://ambientcg.com/a/Wood051", outputMode: "pbr",
  },
];
