import { useEffect, useRef, useState } from "react";
import {
  CircleGeometry, Color, DirectionalLight, DoubleSide, EquirectangularReflectionMapping, FloatType, Group,
  HemisphereLight, LatheGeometry, Mesh, MeshStandardMaterial, NeutralToneMapping, NoColorSpace, PCFSoftShadowMap,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, RepeatWrapping, Scene, ShaderMaterial, ShadowMaterial,
  SphereGeometry, SRGBColorSpace, Texture, TextureLoader, Vector2, WebGLRenderTarget, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { type Environment } from "../environments";

export type PreviewShape = "cylinder" | "sphere" | "tile";
// Why the model gave way to the flat image: the browser cannot draw it, or the colour would not load.
export type FlatReason = "webgl" | "image";

type ViewportProps = {
  color: string;
  hideColor: boolean;
  normal?: string;
  height?: string;
  roughness?: string;
  ao?: string;
  normalY: number;
  shape: PreviewShape;
  repeat: number;
  reset: number;
  label: string;
  // The light the model is looked at in, and whether the sky of it stands behind the model.
  environment: Environment;
  environmentBackground: boolean;
  // Told when a sky is lighting the model, and when one would not load; the light in use before it stays.
  onEnvironmentReady?: (id: string) => void;
  onEnvironmentError?: (label: string) => void;
  // Told when the model gives way to the flat image and when it is back, since the model controls do nothing
  // in between.
  onFlat?: (reason: FlatReason | null) => void;
};

// The direct lights of the studio, named by what each does.
type Lights = { key: DirectionalLight; rim: DirectionalLight; front: DirectionalLight; bounce: HemisphereLight };
// A sky once it is on the graphics card: what lights and stands behind the model (the picture, filtered for
// roughness), and the picture itself.
type Sky = { env: WebGLRenderTarget; pano: Texture };

type Engine = {
  renderer: WebGLRenderer;
  scene: Scene;
  controls: OrbitControls;
  camera: PerspectiveCamera;
  material: MeshStandardMaterial;
  object: Group | null;
  textures: Texture[];
  grid: ShaderMaterial;
  studio: WebGLRenderTarget;
  lights: Lights;
  skies: Map<string, Sky>;
  // Puts a light on the model, loading its sky the first time; false when that could not be loaded.
  setEnvironment: (preset: Environment, shown: boolean, wanted: () => boolean) => Promise<boolean>;
  render: () => void;
};

const materialSlots = ["map", "normalMap", "bumpMap", "roughnessMap", "aoMap"] as const;
// Just under the lowest point of every shape, so all three cast their shadow onto the same floor.
const FLOOR_Y = -1.18;
// Where the key light stands: the direction a sky's one bright light is turned to.
const KEY_AT = new Vector2(-2.7, 3.8);
// The skies that have been read, by file. They are kept for as long as the page lives: the viewport is rebuilt
// whenever the texture changes, and a sky on the card cannot outlive the card's context, but the picture can.
const panoramas = new Map<string, Texture>();

// A floor grid drawn per fragment: the lines stay one pixel wide at any zoom and thin out with distance.
const floorGrid = {
  vertexShader: /* glsl */ `
    varying vec3 vWorld;
    void main() {
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: /* glsl */ `
    uniform vec3 uCamera;
    uniform vec2 uFade;
    uniform vec3 uInk;
    varying vec3 vWorld;
    float gridLine(vec2 cell) {
      vec2 distanceToLine = abs(fract(cell - 0.5) - 0.5) / fwidth(cell);
      return 1.0 - min(min(distanceToLine.x, distanceToLine.y), 1.0);
    }
    void main() {
      vec2 cell = vWorld.xz / 0.5;
      float minor = gridLine(cell);
      float major = gridLine(cell / 5.0);
      float fade = 1.0 - smoothstep(uFade.x, uFade.y, distance(vWorld.xz, uCamera.xz));
      float alpha = max(minor * 0.17, major * 0.32) * fade;
      if (alpha < 0.002) discard;
      gl_FragColor = vec4(uInk, alpha);
    }`,
};

// Where the picture's one bright light is, as a turn about the vertical that brings it to where the key light
// stands. It is the brightest spot of the picture; left to right in the picture is a turn about the model.
function sunTurn(pano: Texture) {
  const { data, width, height } = pano.image as { data: Float32Array; width: number; height: number };
  let best = -1, brightest = 0;
  for (let index = 0; index < width * height; index++) {
    const value = data[index * 4] + data[index * 4 + 1] + data[index * 4 + 2];
    if (value > brightest) { brightest = value; best = index; }
  }
  if (best < 0) return 0;
  return ((best % width + 0.5) / width - 0.5) * Math.PI * 2 - Math.atan2(KEY_AT.y, KEY_AT.x);
}

function previewMesh(shape: PreviewShape, material: MeshStandardMaterial, aspect: number) {
  const group = new Group();
  if (shape === "sphere") {
    group.add(new Mesh(new SphereGeometry(1.15, 96, 64), material));
    return group;
  }
  if (shape === "tile") {
    group.add(new Mesh(new RoundedBoxGeometry(2.16, 2.16, 0.24, 6, 0.09), material));
    group.rotation.y = -0.12;
    return group;
  }

  const radius = 0.99;
  const halfHeight = 1.12;
  const rim = 0.095;
  const profile = Array.from({ length: 73 }, (_, index) => {
    const y = (index / 72 * 2 - 1) * halfHeight;
    const bevel = Math.max(Math.abs(y) - (halfHeight - rim), 0);
    return new Vector2(radius - rim + Math.sqrt(Math.max(rim * rim - bevel * bevel, 0)), y);
  });
  // Fit whole tiles around the circumference and preserve the source aspect ratio.
  const wall = new LatheGeometry(profile, 128);
  const uv = wall.getAttribute("uv");
  const ratio = Math.PI * radius / halfHeight;
  const across = Math.max(1, Math.round(ratio / aspect));
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * across, uv.getY(i) * across * aspect / ratio);
  }
  group.add(new Mesh(wall, material));
  for (const side of [-1, 1]) {
    const cap = new Mesh(new CircleGeometry(radius - rim, 96), material);
    cap.rotation.x = -side * Math.PI / 2;
    cap.position.y = side * halfHeight;
    group.add(cap);
  }
  return group;
}

function clearMesh(engine: Engine) {
  if (!engine.object) return;
  engine.object.traverse(object => {
    if (object instanceof Mesh) object.geometry.dispose();
  });
  engine.scene.remove(engine.object);
}

export default function MaterialViewport({
  color, hideColor, normal, height, roughness, ao, normalY, shape, repeat, reset, label, environment,
  environmentBackground, onEnvironmentReady, onEnvironmentError, onFlat,
}: ViewportProps) {
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const repeatValue = useRef(repeat);
  const frame = useRef({ width: 0, height: 0 });
  const [aspect, setAspect] = useState(1);
  const [noWebgl, setNoWebgl] = useState(false);
  const [fallback, setFallback] = useState(false);
  // A colour that failed to load is not held against the next one.
  useEffect(() => setFallback(false), [color]);
  // The picture of the flat fallback could not be read either.
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [color]);
  useEffect(() => { onFlat?.(noWebgl ? "webgl" : fallback ? "image" : null); }, [noWebgl, fallback, onFlat]);

  // Where the model sits in the canvas: a little above the middle, clear of the toolbar at the foot. The versions
  // panel floats over the canvas and the model stays where it is, whatever is open over it.
  function frameView(state: Engine) {
    const { width, height } = frame.current;
    if (!width || !height) return;
    state.renderer.setSize(width, height, false);
    state.camera.aspect = width / height;
    // Keep the same material readable in the narrower mobile viewport.
    state.camera.fov = state.camera.aspect < 1 ? Math.min(46, 31 / state.camera.aspect) : 31;
    // On a phone the toolbar sits under the canvas instead, so the model stays in the middle.
    const lift = window.matchMedia("(max-width: 760px)").matches ? 0 : Math.round(Math.min(44, height * 0.065));
    state.camera.setViewOffset(width, height, 0, lift, width, height);
    state.render();
  }

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    let renderer;
    try {
      renderer = new WebGLRenderer({ alpha: true, antialias: true });
    } catch {
      setNoWebgl(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    const scene = new Scene();
    // Studio reflections: without them roughness and metal read as flat. The generator stays: the skies are
    // filtered through it as they come.
    const pmrem = new PMREMGenerator(renderer);
    const studio = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = studio.texture;
    scene.environmentIntensity = 0.5;
    const camera = new PerspectiveCamera(31, 1, 0.1, 30);
    // Far enough back that the model clears the toolbars floating over the top and the foot of the canvas.
    camera.position.set(3.91, 1.155, 5.11);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enablePan = false;
    controls.minDistance = 3.8;
    controls.maxDistance = 13;
    controls.minPolarAngle = 0.1;
    controls.maxPolarAngle = Math.PI * 0.88;
    controls.update();
    controls.saveState();

    const key = new DirectionalLight(0xffffff, 1.95);
    key.position.set(-2.7, 4.6, 3.8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = key.shadow.camera.bottom = -4.5;
    key.shadow.camera.right = key.shadow.camera.top = 4.5;
    key.shadow.camera.near = 0.5;
    key.shadow.camera.far = 20;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    const rim = new DirectionalLight(0xffffff, 1.15);
    rim.position.set(3.4, 2.3, -3.4);
    const front = new DirectionalLight(0xffffff, 0.4);
    front.position.set(2.0, 0.8, 5);
    const bounce = new HemisphereLight(0xffffff, 0x555555, 0.6);
    scene.add(bounce, key, rim, front);
    const lights = { key, rim, front, bounce };

    // The floor takes the model's shadow and carries the grid.
    const catcher = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ opacity: 0.32 }));
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = FLOOR_Y;
    catcher.receiveShadow = true;
    catcher.material.depthWrite = false;
    const grid = new ShaderMaterial({
      ...floorGrid, uniforms: {
        uCamera: { value: camera.position.clone() }, uFade: { value: new Vector2(4.3, 9.7) },
        uInk: { value: new Color(0.82, 0.84, 0.88) },
      },
      transparent: true, depthWrite: false, side: DoubleSide,
    });
    const floor = new Mesh(new PlaneGeometry(80, 80), grid);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR_Y + 0.001;
    floor.renderOrder = 1;
    scene.add(catcher, floor);

    const material = new MeshStandardMaterial({ color: new Color(0xffffff), roughness: 0.72 });
    const render = () => {
      const reach = camera.position.distanceTo(controls.target);
      grid.uniforms.uCamera.value.copy(camera.position);
      // The floor is brightest around the model and dies out behind it, whatever the zoom.
      grid.uniforms.uFade.value.set(reach - 2.2, reach + 3.2);
      renderer.render(scene, camera);
    };

    // The skies on the card, by preset. Each is read once and kept; the light in use stays until the new one is
    // on the card, so the model is never seen unlit between the two. `wanted` says whether this is still the
    // light asked for once the reading is done.
    const skies = new Map<string, Sky>();
    const setEnvironment = async (preset: Environment, shown: boolean, wanted: () => boolean) => {
      let sky: Sky | undefined;
      if (preset.file) {
        sky = skies.get(preset.id);
        if (!sky) {
          try {
            let pano = panoramas.get(preset.file);
            if (!pano) {
              pano = await new RGBELoader().setDataType(FloatType).loadAsync(preset.file);
              pano.mapping = EquirectangularReflectionMapping;
              panoramas.set(preset.file, pano);
            }
            if (!wanted()) return false;
            sky = { env: pmrem.fromEquirectangular(pano), pano };
            skies.set(preset.id, sky);
          } catch {
            return false;
          }
        }
      }
      if (!wanted()) return false;
      const turn = sky && preset.sun ? sunTurn(sky.pano) : 0;
      scene.environment = (sky?.env ?? studio).texture;
      scene.environmentIntensity = preset.light;
      scene.environmentRotation.set(0, turn, 0);
      scene.background = sky && shown ? sky.env.texture : null;
      scene.backgroundIntensity = preset.backdrop;
      scene.backgroundBlurriness = preset.blur;
      scene.backgroundRotation.set(0, turn, 0);
      renderer.toneMappingExposure = preset.exposure;
      lights.key.intensity = preset.key;
      lights.key.color.set(preset.keyColor ?? 0xffffff);
      lights.rim.intensity = preset.rim;
      lights.front.intensity = preset.fill;
      lights.bounce.intensity = preset.bounce;
      // Dark lines over a bright sky behind the model, light ones otherwise.
      grid.uniforms.uInk.value.set(preset.inkDark && shown ? 0.1 : 0.82, preset.inkDark && shown ? 0.1 : 0.84, preset.inkDark && shown ? 0.12 : 0.88);
      render();
      return true;
    };

    const state = { renderer, scene, controls, camera, material, object: null, textures: [], grid, studio, lights, skies, setEnvironment, render };
    engine.current = state;
    controls.addEventListener("change", render);
    const observer = new ResizeObserver(() => {
      const { width, height } = host.getBoundingClientRect();
      if (!width || !height) return;
      frame.current = { width, height };
      frameView(state);
    });
    observer.observe(host);
    const onContextLost = (event: Event) => {
      event.preventDefault();
      setNoWebgl(true);
    };
    renderer.domElement.addEventListener("webglcontextlost", onContextLost);

    return () => {
      observer.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      clearMesh(state);
      for (const slot of materialSlots) state.material[slot]?.dispose();
        for (const object of [catcher, floor]) { object.geometry.dispose(); object.material.dispose(); }
        // The skies go with the card; the pictures read for them stay for the next viewport.
        for (const sky of skies.values()) sky.env.dispose();
        skies.clear();
        studio.dispose();
        pmrem.dispose();
      material.dispose();
      // The key light's shadow map is its own, and the context is given back at once: the viewport is rebuilt
      // for every texture and every version, and a browser keeps only so many contexts.
      key.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    const state = engine.current;
    if (!state) return;
    clearMesh(state);
    state.object = previewMesh(shape, state.material, aspect);
    state.object.traverse(object => { if (object instanceof Mesh) object.castShadow = true; });
    state.scene.add(state.object);
    state.render();
  }, [shape, aspect]);

  useEffect(() => {
    const state = engine.current;
    if (!state) return;
    let alive = true;
    const loader = new TextureLoader();
    const urls = [color, normal, normal ? undefined : height, roughness, ao];
    // The textures on the material stay until the ones replacing them have loaded, so going from one view of a
    // texture to another never shows the model untextured. These are the ones on their way out.
    const retired = new Set(state.textures);
    const put = (slot: (typeof materialSlots)[number], texture: Texture | null) => {
      const previous = state.material[slot];
      state.material[slot] = texture;
      if (previous && retired.delete(previous)) previous.dispose();
      // Always what is on the model now, so repeating reaches these very textures and the next load knows
      // what to retire.
      state.textures = materialSlots.flatMap(name => state.material[name] ? [state.material[name]] : []);
    };
    // A model that already wears a colour keeps it until the next one has been read; only a viewport that has
    // nothing to show yet stays empty until then.
    state.material.visible = hideColor || !state.material.map;
    state.material.needsUpdate = true;
    state.material.normalScale.set(0.85, normalY * 0.85);
    state.material.bumpScale = 0.035;
    state.material.roughness = roughness ? 0.94 : 0.72;
    state.material.aoMapIntensity = 0.8;

    materialSlots.forEach((slot, index) => {
      const url = urls[index];
      if (!url) return;
      loader.load(url, texture => {
        if (!alive) return;
        if (slot === "map") {
          const image = texture.image as HTMLImageElement;
          setAspect(image.naturalWidth / image.naturalHeight);
          // 原始贴图 brings no maps: the ones left from the view before go with the colour they belonged to.
          materialSlots.forEach((other, at) => { if (!urls[at]) put(other, null); });
          if (hideColor) return;
        }
        texture.colorSpace = slot === "map" ? SRGBColorSpace : NoColorSpace;
        texture.wrapS = RepeatWrapping;
        texture.wrapT = RepeatWrapping;
        texture.anisotropy = Math.min(8, state.renderer.capabilities.getMaxAnisotropy());
        texture.repeat.setScalar(repeatValue.current);
        put(slot, texture);
        if (slot === "map") state.material.visible = true;
        state.material.needsUpdate = true;
        state.render();
      }, undefined, () => {
        if (alive && slot === "map") setFallback(true);
      });
    });
    state.render();

    return () => {
      // What is on the material stays there for the next load to replace.
      alive = false;
    };
  }, [color, hideColor, normal, height, roughness, ao, normalY]);

  useEffect(() => {
    repeatValue.current = repeat;
    const state = engine.current;
    if (!state) return;
    for (const texture of state.textures) texture.repeat.setScalar(repeat);
    state.render();
  }, [repeat]);

  // The light in use changes when the chosen one does. A sky that cannot be read is reported once; the light
  // that was in use stays.
  const environmentRequest = useRef(0);
  useEffect(() => {
    const state = engine.current;
    if (!state) return;
    const request = ++environmentRequest.current;
    const wanted = () => request === environmentRequest.current && engine.current === state;
    void state.setEnvironment(environment, environmentBackground, wanted).then(applied => {
      if (!applied) { if (wanted()) onEnvironmentError?.(environment.label); return; }
      onEnvironmentReady?.(environment.id);
    });
  }, [environment, environmentBackground, onEnvironmentReady, onEnvironmentError]);

  useEffect(() => {
    engine.current?.controls.reset();
  }, [reset]);

  return (
    <div className="material-viewport">
      <div ref={container} className="material-canvas" aria-label={`${label} · 3D 材质模型`} role="img" />
      {(noWebgl || fallback) && <div className="material-fallback">
        {broken ? <span role="alert">这张图加载不出来</span> : <>
          <img src={color} alt={label} onError={() => setBroken(true)} />
          <span>平面预览</span>
        </>}
      </div>}
    </div>
  );
}
