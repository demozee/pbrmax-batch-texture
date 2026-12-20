import { useEffect, useRef, useState } from "react";
import {
  CircleGeometry, Color, DirectionalLight, DoubleSide, Group, HemisphereLight, LatheGeometry, Mesh,
  MeshStandardMaterial, NeutralToneMapping, NoColorSpace, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry,
  PMREMGenerator, RepeatWrapping, Scene, ShaderMaterial, ShadowMaterial, SphereGeometry, SRGBColorSpace, Texture,
  TextureLoader, Vector2, WebGLRenderTarget, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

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
  // How far left the model sits in pixels, so it stays clear of the versions panel while that is open.
  shift: number;
  // Told when the model gives way to the flat image and when it is back, since the model controls do nothing
  // in between.
  onFlat?: (reason: FlatReason | null) => void;
};

type Engine = {
  renderer: WebGLRenderer;
  scene: Scene;
  controls: OrbitControls;
  camera: PerspectiveCamera;
  material: MeshStandardMaterial;
  object: Group | null;
  textures: Texture[];
  grid: ShaderMaterial;
  environment: WebGLRenderTarget;
  render: () => void;
};

const materialSlots = ["map", "normalMap", "bumpMap", "roughnessMap", "aoMap"] as const;
// Just under the lowest point of every shape, so all three cast their shadow onto the same floor.
const FLOOR_Y = -1.18;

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
      gl_FragColor = vec4(0.82, 0.84, 0.88, alpha);
    }`,
};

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
  color, hideColor, normal, height, roughness, ao, normalY, shape, repeat, reset, label, shift, onFlat,
}: ViewportProps) {
  const container = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const repeatValue = useRef(repeat);
  const shiftValue = useRef(shift);
  const frame = useRef({ width: 0, height: 0 });
  const [aspect, setAspect] = useState(1);
  const [noWebgl, setNoWebgl] = useState(false);
  const [fallback, setFallback] = useState(false);
  // A colour that failed to load is not held against the next one.
  useEffect(() => setFallback(false), [color]);
  useEffect(() => { onFlat?.(noWebgl ? "webgl" : fallback ? "image" : null); }, [noWebgl, fallback, onFlat]);

  // Where the model sits in the canvas: a little above the middle, clear of the toolbar at the foot, and to the
  // left of the versions panel while that is open.
  function frameView(state: Engine) {
    const { width, height } = frame.current;
    if (!width || !height) return;
    state.renderer.setSize(width, height, false);
    state.camera.aspect = width / height;
    // Keep the same material readable in the narrower mobile viewport.
    state.camera.fov = state.camera.aspect < 1 ? Math.min(46, 31 / state.camera.aspect) : 31;
    // The floating toolbar covers the foot of the canvas, so the model sits a little above the middle. On a phone
    // the versions panel overlays the whole canvas, so there is nothing to make room for.
    const phone = window.matchMedia("(max-width: 760px)").matches;
    const lift = phone ? 0 : Math.round(Math.min(44, height * 0.065));
    state.camera.setViewOffset(width, height, phone ? 0 : Math.round(shiftValue.current), lift, width, height);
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
    // Studio reflections: without them roughness and metal read as flat.
    const pmrem = new PMREMGenerator(renderer);
    const environment = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = environment.texture;
    scene.environmentIntensity = 0.5;
    pmrem.dispose();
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
    scene.add(new HemisphereLight(0xffffff, 0x555555, 0.6), key, rim, front);

    // The floor takes the model's shadow and carries the grid.
    const catcher = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ opacity: 0.32 }));
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = FLOOR_Y;
    catcher.receiveShadow = true;
    catcher.material.depthWrite = false;
    const grid = new ShaderMaterial({
      ...floorGrid, uniforms: { uCamera: { value: camera.position.clone() }, uFade: { value: new Vector2(4.3, 9.7) } },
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
    const state = { renderer, scene, controls, camera, material, object: null, textures: [], grid, environment, render };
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
      environment.dispose();
      material.dispose();
      renderer.dispose();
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
    state.material.visible = hideColor;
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

  useEffect(() => {
    shiftValue.current = shift;
    if (engine.current) frameView(engine.current);
  }, [shift]);

  useEffect(() => {
    engine.current?.controls.reset();
  }, [reset]);

  return (
    <div className="material-viewport">
      <div ref={container} className="material-canvas" aria-label={`${label} · 3D 材质模型`} role="img" />
      {(noWebgl || fallback) && <div className="material-fallback">
        <img src={color} alt={label} />
        <span>平面预览</span>
      </div>}
    </div>
  );
}
