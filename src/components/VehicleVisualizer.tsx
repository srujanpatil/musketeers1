import { useEffect, useRef, useState } from 'react';
import { RotateCw, Compass } from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Vehicle } from '../types/ev';
import { buildVehicleModel, type BuiltVehicleModel } from '../three/buildVehicleModel';

interface VehicleVisualizerProps {
  vehicle: Vehicle;
  startSocPct: number;
  usableRangeKm: number;
  realFullRangeKm: number;
  arrivalBufferPct: number;
  stabilityStatus: 'stable' | 'caution' | 'critical';
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      (canvas.getContext('webgl2') as WebGL2RenderingContext | null) ||
      (canvas.getContext('webgl') as WebGLRenderingContext | null);
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = ext
      ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));
    const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSoftware;
  } catch {
    return true;
  }
}

function createStudioFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;

  // Radial brushed studio turntable gradient
  const grad = ctx.createRadialGradient(cx, cy, 12, cx, cy, cx);
  grad.addColorStop(0, '#1B2029');
  grad.addColorStop(0.45, '#12161D');
  grad.addColorStop(0.82, '#0B0E13');
  grad.addColorStop(1, '#080A0D');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Fine concentric brushed turntable rings
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let r = 36; r < cx - 10; r += 26) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Subtle cross-axis studio alignment ticks
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * 48, cy + Math.sin(angle) * 48);
    ctx.lineTo(cx + Math.cos(angle) * (cx - 24), cy + Math.sin(angle) * (cx - 24));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, maxAnisotropy || 1);
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.42)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

function computeHeroCameraPose(
  object: THREE.Object3D,
  camera: THREE.PerspectiveCamera
): { target: THREE.Vector3; position: THREE.Vector3; minDistance: number; maxDistance: number } {
  const box = new THREE.Box3().setFromObject(object);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const fovRad = THREE.MathUtils.degToRad(camera.fov);
  const horizFov = 2 * Math.atan(Math.tan(fovRad / 2) * Math.max(1.2, camera.aspect));

  const maxSpanX = Math.max(size.x, 1.8);
  const maxSpanY = Math.max(size.y, 0.9);
  const distH = (maxSpanX * 0.62) / Math.tan(horizFov / 2);
  const distV = (maxSpanY * 0.85) / Math.tan(fovRad / 2);
  const distance = Math.max(distH, distV, 3.1) * 1.18;

  // Classic front-3/4 Tesla showroom angle (facing +X)
  const azimuth = 0.56;
  const elevation = 0.27;
  const target = new THREE.Vector3(center.x, Math.max(center.y * 0.82, 0.42), center.z);
  const position = new THREE.Vector3(
    target.x + distance * Math.cos(elevation) * Math.cos(azimuth),
    target.y + distance * Math.sin(elevation),
    target.z + distance * Math.cos(elevation) * Math.sin(azimuth)
  );

  return {
    target,
    position,
    minDistance: Math.max(1.8, distance * 0.62),
    maxDistance: distance * 1.9,
  };
}

interface SceneHandles {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  shadowPlane: THREE.Mesh;
  isSoftwareGl: boolean;
  heroPose: { target: THREE.Vector3; position: THREE.Vector3 };
  requestRender: () => void;
}

/**
 * Tesla-inspired OLED interactive 3D EV showroom & live battery readout.
 * Procedurally renders a distinct Three.js model for every vehicle in the fleet.
 */
export function VehicleVisualizer({
  vehicle,
  startSocPct,
  usableRangeKm,
  realFullRangeKm,
  arrivalBufferPct,
  stabilityStatus,
}: VehicleVisualizerProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const handlesRef = useRef<SceneHandles | null>(null);
  const modelRef = useRef<BuiltVehicleModel | null>(null);

  const initialPropsRef = useRef({ vehicleId: vehicle.id, startSocPct, arrivalBufferPct, stabilityStatus });
  const [autoSpin, setAutoSpin] = useState(true);
  const [webglFailed, setWebglFailed] = useState(false);

  const accent =
    startSocPct <= arrivalBufferPct + 5 || stabilityStatus === 'critical'
      ? '#F43F5E'
      : startSocPct <= 35 || stabilityStatus === 'caution'
      ? '#F59E0B'
      : '#10F5A0';

  const accentRef = useRef(accent);
  accentRef.current = accent;
  const socRef = useRef(startSocPct);
  socRef.current = startSocPct;

  // Initialize Three.js renderer, studio lighting, turntable floor, and OrbitControls once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    if (isSoftwareGl) {
      setAutoSpin(false);
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(container.clientWidth, 240);
    const height = Math.max(container.clientHeight, 150);

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#080A0D');
    scene.fog = new THREE.Fog('#080A0D', 8.5, 19);

    // Environment map for crisp automotive clearcoat reflections on all devices
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);

    // Studio lighting rig
    const hemi = new THREE.HemisphereLight('#DCE8F8', '#14171F', 0.9);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFF7EB', 2.4);
    keyLight.position.set(5.2, 7.2, 4.8);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      const s = 3.2;
      keyLight.shadow.camera.left = -s;
      keyLight.shadow.camera.right = s;
      keyLight.shadow.camera.top = s;
      keyLight.shadow.camera.bottom = -s;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.025;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#8EB8F0', 1.15);
    fillLight.position.set(-5.0, 3.2, -3.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight('#D8F7EC', 1.35);
    rimLight.position.set(-3.5, 4.4, 5.2);
    scene.add(rimLight);

    // Procedural brushed-graphite studio turntable disc
    const floorTex = createStudioFloorTexture(renderer.capabilities.getMaxAnisotropy());
    const floorGeo = new THREE.CircleGeometry(6.8, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.42,
      metalness: 0.32,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.receiveShadow = true;
    scene.add(floor);

    // Soft radial contact shadow under vehicle chassis (always crisp even on software GL)
    const shadowTex = createContactShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(4.2, 2.2);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.58,
    });
    const shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    shadowPlane.position.y = 0.004;
    scene.add(shadowPlane);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.075;
    controls.autoRotate = !isSoftwareGl;
    controls.autoRotateSpeed = 0.9;
    controls.minPolarAngle = 0.24;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;

    // Pause auto-spin smoothly when user manually drags
    const onControlStart = () => {
      if (controls.autoRotate) {
        controls.autoRotate = false;
        setAutoSpin(false);
      }
    };
    controls.addEventListener('start', onControlStart);

    // Build initial vehicle model
    const initModel = buildVehicleModel(
      initialPropsRef.current.vehicleId,
      socRef.current,
      accentRef.current
    );
    scene.add(initModel.group);
    modelRef.current = initModel;

    const initPose = computeHeroCameraPose(initModel.group, camera);
    camera.position.copy(initPose.position);
    controls.target.copy(initPose.target);
    controls.minDistance = initPose.minDistance;
    controls.maxDistance = initPose.maxDistance;
    controls.update();

    let disposed = false;
    let rafId = 0;
    let needsRender = true;

    const requestRender = () => {
      needsRender = true;
    };
    controls.addEventListener('change', requestRender);

    const handles: SceneHandles = {
      renderer,
      scene,
      camera,
      controls,
      shadowPlane,
      isSoftwareGl,
      heroPose: {
        target: initPose.target.clone(),
        position: initPose.position.clone(),
      },
      requestRender,
    };
    handlesRef.current = handles;

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !mountRef.current) return;
      const w = Math.max(mountRef.current.clientWidth, 160);
      const h = Math.max(mountRef.current.clientHeight, 120);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      needsRender = true;
    });
    resizeObserver.observe(container);

    const renderFrame = () => {
      if (disposed) return;
      rafId = requestAnimationFrame(renderFrame);
      if (controls.autoRotate || controls.enableDamping) {
        controls.update();
      }
      if (!isSoftwareGl || needsRender) {
        renderer.render(scene, camera);
        needsRender = false;
      }
    };
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', requestRender);
      controls.dispose();
      if (modelRef.current) {
        scene.remove(modelRef.current.group);
        modelRef.current.dispose();
        modelRef.current = null;
      }
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      shadowGeo.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      handlesRef.current = null;
    };
  }, []);

  const lastVehicleIdRef = useRef(vehicle.id);

  // Swap 3D vehicle model cleanly when selected vehicle changes
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || lastVehicleIdRef.current === vehicle.id) return;
    lastVehicleIdRef.current = vehicle.id;

    if (modelRef.current) {
      h.scene.remove(modelRef.current.group);
      modelRef.current.dispose();
    }

    const nextModel = buildVehicleModel(vehicle.id, socRef.current, accentRef.current);
    h.scene.add(nextModel.group);
    modelRef.current = nextModel;

    // Fit contact shadow scale to vehicle footprint
    const box = new THREE.Box3().setFromObject(nextModel.group);
    const size = new THREE.Vector3();
    box.getSize(size);
    h.shadowPlane.scale.set(
      Math.max(0.55, size.x / 3.2),
      1,
      Math.max(0.55, size.z / 1.55)
    );

    const pose = computeHeroCameraPose(nextModel.group, h.camera);
    h.heroPose = { target: pose.target.clone(), position: pose.position.clone() };
    h.camera.position.copy(pose.position);
    h.controls.target.copy(pose.target);
    h.controls.minDistance = pose.minDistance;
    h.controls.maxDistance = pose.maxDistance;
    h.controls.update();
    h.requestRender();
  }, [vehicle.id]);

  // Live glowing underbody battery pack update (zero geometry rebuild)
  useEffect(() => {
    modelRef.current?.updateBattery(startSocPct, accent);
    handlesRef.current?.requestRender();
  }, [startSocPct, accent]);

  // Sync OrbitControls auto-spin toggle
  useEffect(() => {
    const h = handlesRef.current;
    if (!h || h.isSoftwareGl) return;
    h.controls.autoRotate = autoSpin;
    h.requestRender();
  }, [autoSpin]);

  const handleResetView = () => {
    const h = handlesRef.current;
    if (!h) return;
    h.camera.position.copy(h.heroPose.position);
    h.controls.target.copy(h.heroPose.target);
    h.controls.update();
    h.requestRender();
  };

  return (
    <div className="border-b border-white/[0.07] bg-[#080A0D]">
      {/* Tesla-style compact range & battery header */}
      <div className="px-4 pt-3.5 pb-2 flex items-end justify-between gap-3 bg-gradient-to-b from-[#0E1117] to-[#080A0D]">
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-[#9AA3B2] truncate">
            {vehicle.brand} {vehicle.name}
          </div>
          <div className="mt-0.5 flex items-baseline gap-1.5">
            <span className="font-display text-3xl font-semibold tracking-tight text-[#F5F7FA] tabular-nums leading-none">
              {usableRangeKm}
            </span>
            <span className="text-xs font-medium text-[#9AA3B2]">km range</span>
          </div>
        </div>

        <div className="flex flex-col items-end shrink-0">
          <span
            className="font-mono text-sm font-semibold tabular-nums leading-none mb-1.5"
            style={{ color: accent }}
          >
            {startSocPct}%
          </span>
          <div className="flex items-center gap-0.5">
            <div className="w-12 h-4 rounded-[4px] border border-white/25 p-[2px] bg-black/40">
              <div
                className="h-full rounded-[2px] transition-all duration-200"
                style={{ width: `${Math.max(4, startSocPct)}%`, backgroundColor: accent }}
              />
            </div>
            <div className="w-[2px] h-2 rounded-r-[1px] bg-white/30" />
          </div>
        </div>
      </div>

      {/* Isolated 3D WebGL EV Showroom Viewport (zero backdrop-filter over canvas) */}
      <div className="relative w-full h-[172px] bg-[#080A0D] overflow-hidden select-none">
        {webglFailed ? (
          <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center bg-[#0B0E13]">
            <div
              className="w-14 h-1 rounded-full mb-2.5"
              style={{ backgroundColor: accent }}
            />
            <div className="text-xs font-medium text-[#D6DCE5]">
              {vehicle.brand} {vehicle.name}
            </div>
            <div className="text-[11px] text-[#6E7786] mt-0.5">
              3D preview unavailable on this device
            </div>
          </div>
        ) : (
          <div
            ref={mountRef}
            className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
            aria-label={`Interactive 3D model of ${vehicle.brand} ${vehicle.name}`}
          />
        )}

        {/* Solid/semi-opaque corner controls (no backdrop-filter over WebGL) */}
        {!webglFailed && (
          <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setAutoSpin((s) => !s)}
              className={`pointer-events-auto flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-medium border transition-colors ${
                autoSpin
                  ? 'bg-[#111917] text-[#10F5A0] border-[#10F5A0]/35'
                  : 'bg-[#0C0F15] text-[#9AA3B2] border-white/10 hover:text-[#F5F7FA]'
              }`}
              title={autoSpin ? 'Pause 360° orbit' : 'Start 360° orbit'}
              aria-label={autoSpin ? 'Pause 360 degree rotation' : 'Start 360 degree rotation'}
            >
              <RotateCw className={`w-3 h-3 ${autoSpin ? 'animate-spin' : ''}`} style={{ animationDuration: '5s' }} />
              <span>360°</span>
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="pointer-events-auto p-1 rounded-md bg-[#0C0F15] text-[#9AA3B2] border border-white/10 hover:text-[#F5F7FA] transition-colors"
              title="Reset camera angle"
              aria-label="Reset 3D camera angle"
            >
              <Compass className="w-3 h-3" />
            </button>
          </div>
        )}

        {!webglFailed && (
          <div className="pointer-events-none absolute bottom-1.5 left-3 text-[10px] text-[#667080] tracking-wide">
            Drag to rotate · Scroll to zoom
          </div>
        )}
      </div>

      {/* Quiet inline metadata footer */}
      <div className="px-4 py-2 flex items-center justify-between text-[11px] text-[#667080] font-mono tabular-nums bg-[#080A0D]">
        <span>{vehicle.batteryKwh} kWh · {vehicle.connector}</span>
        <span>{realFullRangeKm} km full</span>
      </div>
    </div>
  );
}
