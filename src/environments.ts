import { assetUrl } from "./assets";
// The light the 3D model is looked at in. The studio is the room three.js builds for reflections. The others are
// skies: each is one picture of all there is to see from a spot outdoors (an HDRI), which lights the model and can
// stand behind it. The pictures come from Poly Haven and are CC0; each is 1024×512, with a small tonemapped
// preview for the menu that picks it.
export type Environment = {
  id: string;
  label: string;
  note: string;
  // The picture and its preview, under /hdri/; the studio has neither.
  file?: string;
  preview?: string;
  // The picture has one very bright light in it (the sun, the moon). The picture is then turned so that light
  // stands where the key light does, and the key light stands in for it: the model keeps its shadow on the floor.
  sun?: boolean;
  // How strongly the picture lights the model. 1 is as shot; the room is kept at half.
  light: number;
  // The exposure the picture is looked at with; 1 is as shot.
  exposure: number;
  // How bright the picture stands behind the model when it is shown, and how soft it is there.
  backdrop: number;
  blur: number;
  // The direct lights, as fractions of the studio's: the key light from the front left (1.95), the rim from
  // behind right (1.15), the fill from the front (0.4) and the sky's bounce (0.6). The key light's colour is
  // daylight unless said otherwise.
  key: number;
  keyColor?: string;
  rim: number;
  fill: number;
  bounce: number;
  // The colour of the floor grid over the picture: light lines on a dark ground, dark lines on a bright one.
  inkDark: boolean;
};

export const environments: Environment[] = [
  {
    id: "studio", label: "摄影棚", note: "中性的柔光，默认",
    light: 0.5, exposure: 1, backdrop: 0, blur: 0,
    key: 1.95, rim: 1.15, fill: 0.4, bounce: 0.6, inkDark: false,
  },
  {
    id: "sunny", label: "晴天 · 室外", note: "正午的直射光和蓝天",
    file: assetUrl("/hdri/kloofendal_43d_clear_1k.hdr"), preview: assetUrl("/hdri/kloofendal_43d_clear-thumb.jpg"), sun: true,
    light: 1, exposure: 1, backdrop: 1, blur: 0.08,
    key: 1.4, rim: 0.1, fill: 0, bounce: 0.1, inkDark: true,
  },
  {
    id: "overcast", label: "阴天 · 室外", note: "柔和的漫射光，看颜色最准",
    file: assetUrl("/hdri/kloofendal_overcast_1k.hdr"), preview: assetUrl("/hdri/kloofendal_overcast-thumb.jpg"),
    light: 1, exposure: 1, backdrop: 1, blur: 0.08,
    key: 0.45, rim: 0, fill: 0.1, bounce: 0.2, inkDark: true,
  },
  {
    id: "night", label: "夜晚 · 室外", note: "星空和淡淡的月光",
    file: assetUrl("/hdri/moonless_golf_1k.hdr"), preview: assetUrl("/hdri/moonless_golf-thumb.jpg"), sun: true,
    // The night is dark: the exposure goes up to keep the model readable, and the key light stands in for a moon.
    light: 1, exposure: 1.8, backdrop: 1, blur: 0.08,
    key: 1.2, keyColor: "#d6e4ff", rim: 0, fill: 0, bounce: 0.3, inkDark: false,
  },
];
