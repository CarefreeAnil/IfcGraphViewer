/**
 * 3D IFC Viewer - Simple Three.js implementation
 * Shows IFC entities as colored boxes with proper interaction
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AlertCircle } from 'lucide-react';
import { useUIState } from '@/contexts/UIStateContext';
import {
  animateCameraToDirection,
  animateCameraToView,
  dragCameraForViewCube,
  ViewCube,
  type ViewCubeDirection,
  type ViewCubeFace,
  type ViewCubeHandle,
} from './viewer/ViewCube';

// Local mirror of the worker's MeshPayload shape — kept here (not imported from the
// worker file) to prevent the bundler from pulling web-ifc WASM into the main bundle.
interface MeshPayload {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  color: number;
  opacity: number;
  colorRgb?: { r: number; g: number; b: number; a: number };
  transforms: Float32Array;
  expressIds: Int32Array;
  ifcType: string;
  instanceCount: number;
  geometryId?: number;
  colorSource?: number | null;
  worldSpace?: boolean;
}

interface Viewer3DProps {
  selectedNodeId?: string;
  onSelectNode?: (nodeId: string) => void;
  ifcFileBuffer?: ArrayBuffer;
  isContextOnly?: boolean;  // OPTIMIZATION: Skip costly overlays for context-only view
}

export default function Viewer3D({ selectedNodeId, onSelectNode, ifcFileBuffer, isContextOnly = true }: Viewer3DProps) {
  const { theme } = useUIState();
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const meshesRef = useRef<THREE.Mesh[]>([]);
  const selectedMeshRef = useRef<THREE.Mesh | THREE.InstancedMesh | null>(null);
  const originalMaterialRef = useRef<THREE.Material | null>(null);
  const selectedInstanceRef = useRef<{ mesh: THREE.InstancedMesh; id: number; color: THREE.Color } | null>(null);
  const selectedHighlightMeshRef = useRef<THREE.Mesh | null>(null);
  const expressIdLookupRef = useRef<Map<number, { mesh: THREE.Mesh; range: { expressId: number; start: number; count: number; bbox: { min: [number,number,number]; max: [number,number,number] } } }>>(new Map());
  // Demand rendering: only call renderer.render() when something changed.
  // Saves GPU/CPU on idle frames; use markDirty() whenever scene or camera changes.
  const framesRemainingRef = useRef(90);
  
  const [error, setError] = useState<string | null>(null);
  const [geometryLoad, setGeometryLoad] = useState<{
    phase: 'initializing' | 'streaming' | 'ready' | 'failed';
    items: number;
    error?: string;
  }>({ phase: 'initializing', items: 0 });
  const animationFrameIdsRef = useRef<Set<number>>(new Set());
  const renderFrameIdRef = useRef<number | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const viewCubeRef = useRef<ViewCubeHandle | null>(null);
  const viewAnimationRef = useRef<(() => void) | null>(null);
  const viewAnimationActiveRef = useRef(false);

  const selectView = useCallback((face: ViewCubeFace) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    viewAnimationRef.current?.();
    controls.update();
    viewAnimationActiveRef.current = true;

    let cancelAnimation = () => {};
    cancelAnimation = animateCameraToView(
      camera,
      controls,
      face,
      new THREE.Vector3(0, 1, 0),
      () => {
        viewCubeRef.current?.syncFromCamera(camera);
        framesRemainingRef.current = Math.max(framesRemainingRef.current, 2);
        scheduleRenderRef.current();
      },
      () => {
        if (viewAnimationRef.current === cancelAnimation) {
          viewAnimationRef.current = null;
          viewAnimationActiveRef.current = false;
        }
      },
    );
    viewAnimationRef.current = cancelAnimation;
  }, []);

  const selectDirection = useCallback((direction: ViewCubeDirection) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;

    viewAnimationRef.current?.();
    controls.update();
    viewAnimationActiveRef.current = true;

    let cancelAnimation = () => {};
    cancelAnimation = animateCameraToDirection(
      camera,
      controls,
      direction,
      new THREE.Vector3(0, 1, 0),
      () => {
        viewCubeRef.current?.syncFromCamera(camera);
        framesRemainingRef.current = Math.max(framesRemainingRef.current, 2);
        scheduleRenderRef.current();
      },
      () => {
        if (viewAnimationRef.current === cancelAnimation) {
          viewAnimationRef.current = null;
          viewAnimationActiveRef.current = false;
        }
      },
    );
    viewAnimationRef.current = cancelAnimation;
  }, []);

  const dragViewCube = useCallback((deltaX: number, deltaY: number) => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    dragCameraForViewCube(camera, controls, deltaX, deltaY);
    viewCubeRef.current?.syncFromCamera(camera);
    framesRemainingRef.current = Math.max(framesRemainingRef.current, 2);
    scheduleRenderRef.current();
  }, []);

  useEffect(() => {
    console.log('[Viewer3D] Mounted with ifcFileBuffer:', ifcFileBuffer ? `${ifcFileBuffer.byteLength} bytes` : 'undefined');
  }, [ifcFileBuffer]);  // Read debug flag at component initialization so it's available everywhere
  const COLOR_DEBUG_MODE = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('colorDebug') ?? null : null;
  const workerRef = useRef<Worker | null>(null);
  const workerReadyRef = useRef<boolean>(false); // true when worker has model loaded and can inspect
  const pendingInspectsRef = useRef<number[]>([]); // queue inspect IDs requested before model load
  const pendingGeometryRef = useRef<number | null>(null); // single queued getGeometry ID (only one selection active at a time)
  const pendingWorkerRejectRef = useRef<((error: Error) => void) | null>(null);

  const requestTrackedFrame = useCallback((callback: FrameRequestCallback) => {
    let frameId = 0;
    frameId = requestAnimationFrame((time) => {
      animationFrameIdsRef.current.delete(frameId);
      callback(time);
    });
    animationFrameIdsRef.current.add(frameId);
    return frameId;
  }, []);

  // Handle selection from other components or internal clicks
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    const scene = sceneRef.current;

    // --- Cleanup previous highlight overlay ---
    framesRemainingRef.current = Math.max(framesRemainingRef.current, 60);
    scheduleRenderRef.current();
    if (selectedHighlightMeshRef.current && scene) {
      scene.remove(selectedHighlightMeshRef.current);
      selectedHighlightMeshRef.current.geometry.dispose();
      (selectedHighlightMeshRef.current.material as THREE.Material).dispose();
      selectedHighlightMeshRef.current = null;
    }

    // Restore all meshes to normal opacity
    meshesRef.current.forEach(m => {
      if (m.material instanceof THREE.Material) {
        const origOpacity = m.userData.originalOpacity;
        const origTransparent = m.userData.originalTransparent;
        if (origOpacity !== undefined) {
          m.material.transparent = origTransparent ?? m.material.transparent;
          m.material.opacity = origOpacity;
          m.material.needsUpdate = true;
          delete m.userData.originalOpacity;
          delete m.userData.originalTransparent;
        }
      }
    });

    // Restore single-mesh selection state if set
    if (selectedMeshRef.current && originalMaterialRef.current && selectedMeshRef.current.material instanceof THREE.MeshStandardMaterial) {
      const orig = originalMaterialRef.current as THREE.MeshStandardMaterial;
      selectedMeshRef.current.material.emissive.copy(orig.emissive);
      selectedMeshRef.current.material.emissiveIntensity = orig.emissiveIntensity;
      selectedMeshRef.current.material.needsUpdate = true;
      selectedMeshRef.current = null;
      originalMaterialRef.current = null;
    }

    if (!selectedNodeId || !meshesRef.current.length) return;

    const nodeIdMatch = selectedNodeId.match(/node_(\d+)/);
    if (!nodeIdMatch) return;
    const expressId = parseInt(nodeIdMatch[1]);

    // ── Shared helpers (used by both normal-mesh and hidden-type highlight paths) ──

    const ghostOtherMeshes = () => {
      meshesRef.current.forEach(m => {
        if (m.material instanceof THREE.Material) {
          if (m.userData.originalOpacity === undefined) {
            m.userData.originalTransparent = m.material.transparent;
            m.userData.originalOpacity = m.material.opacity;
          }
          m.material.transparent = true;
          m.material.opacity = 0.06;
          m.material.needsUpdate = true;
        }
      });
    };

    const animateCamera = (center: THREE.Vector3, maxDim: number) => {
      if (!camera || !controls || maxDim <= 0) return;
      const fov = camera.fov * (Math.PI / 180);
      const dist = Math.abs(maxDim / Math.tan(fov / 2)) * 1.5;
      const dir = camera.position.clone().sub(controls.target).normalize();
      const targetPos = center.clone().add(dir.multiplyScalar(dist));
      const startPos = camera.position.clone();
      const startTarget = controls.target.clone();
      const duration = 800;
      const startTime = Date.now();
      const step = () => {
        if (cameraRef.current !== camera || controlsRef.current !== controls) return;
        const t = Math.min((Date.now() - startTime) / duration, 1);
        const e = 1 - Math.pow(1 - t, 3);
        camera.position.lerpVectors(startPos, targetPos, e);
        controls.target.lerpVectors(startTarget, center, e);
        controls.update();
        framesRemainingRef.current = Math.max(framesRemainingRef.current, 5);
        if (t < 1) requestTrackedFrame(step);
      };
      step();
    };

    // ── Lookup & dispatch ────────────────────────────────────────────────────────

    const result = expressIdLookupRef.current.get(expressId);
    if (!result) {
      // Element not in streamed set (IFCSPACE etc. — skipped during streaming because
      // their geometry computation is expensive). Request on-demand from the worker;
      // the geometryResult handler will create the highlight mesh.
      if (workerRef.current && workerReadyRef.current) {
        workerRef.current.postMessage({ type: 'getGeometry', id: expressId });
      } else {
        pendingGeometryRef.current = expressId;
      }
      return;
    }

    const { mesh, range } = result;

    if (mesh.userData.isBatchMesh && scene) {
      // Create highlight overlay from the element's triangle range
      const batchGeo = mesh.geometry as THREE.BufferGeometry;
      const highlightGeo = new THREE.BufferGeometry();
      highlightGeo.setAttribute('position', batchGeo.getAttribute('position'));
      highlightGeo.setAttribute('normal', batchGeo.getAttribute('normal'));
      highlightGeo.setIndex(batchGeo.getIndex());
      highlightGeo.setDrawRange(range.start * 3, range.count * 3);

      const highlightMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0.15, 0.45, 1.0),
        emissive: new THREE.Color(0.05, 0.25, 0.8),
        emissiveIntensity: 0.6,
        side: THREE.DoubleSide,
        transparent: false,
      });

      const highlightMesh = new THREE.Mesh(highlightGeo, highlightMat);
      scene.add(highlightMesh);
      selectedHighlightMeshRef.current = highlightMesh;
      scheduleRenderRef.current();

      ghostOtherMeshes();

      // Camera zoom using pre-computed bbox
      const [minX, minY, minZ] = range.bbox.min;
      const [maxX, maxY, maxZ] = range.bbox.max;
      const center = new THREE.Vector3((minX+maxX)/2, (minY+maxY)/2, (minZ+maxZ)/2);
      const maxDim = Math.max(maxX-minX, maxY-minY, maxZ-minZ);
      animateCamera(center, maxDim);
    } else {
      // Single transparent mesh — emissive highlight
      if (mesh.material instanceof THREE.MeshStandardMaterial) {
        originalMaterialRef.current = mesh.material.clone();
        mesh.material.emissive = new THREE.Color(0x0066ff);
        mesh.material.emissiveIntensity = 0.6;
        mesh.material.needsUpdate = true;
        selectedMeshRef.current = mesh;
      }

      ghostOtherMeshes();

      const box = new THREE.Box3().setFromObject(mesh);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        animateCamera(center, Math.max(size.x, size.y, size.z));
      }
    }
  }, [selectedNodeId, geometryLoad.items, requestTrackedFrame]);

  useEffect(() => {
    if (!containerRef.current) return;

    let cancelled = false;
    let fitTimeoutId: number | null = null;
    let handleClick: ((event: MouseEvent) => void) | null = null;
    let handlePointerDown: ((event: PointerEvent) => void) | null = null;
    let handlePointerMove: ((event: PointerEvent) => void) | null = null;
    let handlePointerUp: (() => void) | null = null;
    let handlePointerCancel: (() => void) | null = null;
    let handleControlsChange: (() => void) | null = null;
    let handleResize: (() => void) | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let meshes: THREE.Mesh[] = [];

    const cleanup = () => {
      cancelled = true;
      viewAnimationRef.current?.();
      viewAnimationRef.current = null;
      viewAnimationActiveRef.current = false;
      if (fitTimeoutId !== null) window.clearTimeout(fitTimeoutId);
      animationFrameIdsRef.current.forEach((frameId) => cancelAnimationFrame(frameId));
      animationFrameIdsRef.current.clear();
      renderFrameIdRef.current = null;
      scheduleRenderRef.current = () => {};
      resizeObserver?.disconnect();
      if (handleResize) window.removeEventListener('resize', handleResize);

      const renderer = rendererRef.current;
      if (renderer) {
        if (handleClick) renderer.domElement.removeEventListener('click', handleClick);
        if (handlePointerDown) renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
        if (handlePointerMove) renderer.domElement.removeEventListener('pointermove', handlePointerMove);
        if (handlePointerUp) renderer.domElement.removeEventListener('pointerup', handlePointerUp);
        if (handlePointerCancel) renderer.domElement.removeEventListener('pointercancel', handlePointerCancel);
      }
      if (handleControlsChange) controlsRef.current?.removeEventListener('change', handleControlsChange);

      meshesRef.current.forEach((mesh) => {
        mesh.geometry?.dispose();
        const material = mesh.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      });
      meshesRef.current = [];
      expressIdLookupRef.current.clear();
      originalMaterialRef.current?.dispose();
      originalMaterialRef.current = null;
      selectedMeshRef.current = null;
      selectedInstanceRef.current = null;

      if (selectedHighlightMeshRef.current) {
        sceneRef.current?.remove(selectedHighlightMeshRef.current);
        selectedHighlightMeshRef.current.geometry.dispose();
        (selectedHighlightMeshRef.current.material as THREE.Material).dispose();
        selectedHighlightMeshRef.current = null;
      }

      sceneRef.current?.traverse((object) => {
        if (!(object instanceof THREE.GridHelper || object instanceof THREE.AxesHelper)) return;
        object.geometry.dispose();
        const material = object.material;
        if (Array.isArray(material)) material.forEach((item) => item.dispose());
        else material.dispose();
      });

      controlsRef.current?.dispose();
      renderer?.dispose();
      if (renderer && containerRef.current?.contains(renderer.domElement)) {
        containerRef.current.removeChild(renderer.domElement);
      }
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      rendererRef.current = null;

      pendingWorkerRejectRef.current?.(new Error('3D viewer was unloaded'));
      pendingWorkerRejectRef.current = null;
      if (workerRef.current) {
        workerRef.current.onmessage = null;
        workerRef.current.onerror = null;
        workerRef.current.terminate();
        workerRef.current = null;
      }
      workerReadyRef.current = false;
    };

    const init = async () => {
      try {
        setError(null);
        setGeometryLoad({ phase: 'initializing', items: 0 });
        // Scene setup
        const scene = new THREE.Scene();
        scene.background = new THREE.Color(theme === 'dark' ? 0x101318 : 0xf8fafc);
        sceneRef.current = scene;

        // Camera setup
        const width = containerRef.current!.clientWidth;
        const height = containerRef.current!.clientHeight;
        const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 5000);
        camera.position.set(50, 50, 50);
        camera.lookAt(0, 0, 0);
        cameraRef.current = camera;

        // Renderer setup
        const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        renderer.setSize(width, height);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // cap at 1.5× saves ~44% GPU fill vs 2×
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        // Shadows disabled: IFC viewers don't benefit from ray-traced shadows and
        // a 2048² shadow map wastes 16 MB of GPU VRAM with no visible quality gain.
        containerRef.current!.appendChild(renderer.domElement);
        rendererRef.current = renderer;

        // Lighting - Multi-directional for even illumination
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
        scene.add(ambientLight);

        // Primary directional light (top-right-front) — no shadow casting
        const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight.position.set(100, 100, 100);
        scene.add(directionalLight);
        
        // Secondary light (back-left, reduces harsh shadows)
        const directionalLight2 = new THREE.DirectionalLight(0xffffff, 0.4);
        directionalLight2.position.set(-80, 40, -80);
        scene.add(directionalLight2);
        
        // Tertiary light (bottom-front for fill)
        const directionalLight3 = new THREE.DirectionalLight(0xffffff, 0.25);
        directionalLight3.position.set(50, -50, 60);
        scene.add(directionalLight3);
        
        // Use ACES Filmic tone mapping and slightly reduce exposure for a softer, more cinematic look
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.85;

        // Grid - Better spatial reference (inspired by IFC3DViewer reference)
        const gridHelper = new THREE.GridHelper(500, 50, 0x666688, 0x333344);
        gridHelper.position.y = -1;
        scene.add(gridHelper);

        // Setup OrbitControls
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.05;
        controls.screenSpacePanning = true;
        controls.minDistance = 5;
        controls.maxDistance = 500;
        controls.mouseButtons = {
          LEFT: THREE.MOUSE.ROTATE,
          MIDDLE: THREE.MOUSE.DOLLY,
          RIGHT: THREE.MOUSE.PAN
        };
        controlsRef.current = controls;

        renderer.domElement.setAttribute('aria-label', '3D IFC model viewport');

        const scheduleRender = () => {
          if (cancelled || renderFrameIdRef.current !== null) return;
          renderFrameIdRef.current = requestTrackedFrame(() => {
            renderFrameIdRef.current = null;
            if (cancelled) return;
            if (!viewAnimationActiveRef.current) controls.update();
            if (framesRemainingRef.current > 0) {
              renderer.render(scene, camera);
              framesRemainingRef.current--;
            }
            if (framesRemainingRef.current > 0) scheduleRender();
          });
        };
        scheduleRenderRef.current = scheduleRender;

        const markDirty = (frames = 60) => {
          framesRemainingRef.current = Math.max(framesRemainingRef.current, frames);
          scheduleRender();
        };
        handleControlsChange = () => {
          viewCubeRef.current?.syncFromCamera(camera);
          markDirty(30);
        };
        controls.addEventListener('change', handleControlsChange);
        viewCubeRef.current?.syncFromCamera(camera);
        framesRemainingRef.current = 2;
        scheduleRender();

        // Load IFC if provided
        if (ifcFileBuffer) {
          console.log('[Viewer3D] Loading IFC from buffer:', ifcFileBuffer.byteLength, 'bytes');
          meshes = await loadIFC(scene, ifcFileBuffer, () => cancelled);
          if (cancelled) return;
          console.log('[Viewer3D] IFC first batch received, got', meshes.length, 'meshes so far');
          meshesRef.current = meshes;

          const fitCamera = () => {
            if (cancelled) return;
            const bounds = new THREE.Box3();
            meshesRef.current.forEach((mesh) => bounds.expandByObject(mesh));
            if (bounds.isEmpty()) return;
            const size = bounds.getSize(new THREE.Vector3());
            const center = bounds.getCenter(new THREE.Vector3());
            const maxDimension = Math.max(size.x, size.y, size.z);
            if (maxDimension <= 0) return;
            controls.maxDistance = maxDimension * 10;
            controls.minDistance = Math.max(maxDimension * 0.01, 0.01);
            const fov = camera.fov * (Math.PI / 180);
            const cameraDistance = Math.abs(maxDimension / 2 / Math.tan(fov / 2));
            camera.position.copy(center);
            camera.position.z += cameraDistance * 1.5;
            camera.lookAt(center);
            camera.updateProjectionMatrix();
            controls.target.copy(center);
            controls.update();
            markDirty(30);
          };

          // Fit on first batch, then re-fit after 1 s once more geometry has streamed in
          fitCamera();
          fitTimeoutId = window.setTimeout(fitCamera, 1000);

          console.log('[Viewer3D] Colors loaded during geometry parsing');
        } else {
          // Demo cube fallback when no IFC file is provided
          const geometry = new THREE.BoxGeometry(10, 10, 10);
          const material = new THREE.MeshPhongMaterial({ color: 0xfbbf24 });
          const cube = new THREE.Mesh(geometry, material);
          scene.add(cube);
          meshes = [cube];
          meshesRef.current = meshes;
          setGeometryLoad({ phase: 'ready', items: 1 });
        }

        // Add click selection
        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();
        let pointerStart: { x: number; y: number } | null = null;
        let pointerMoved = false;

        handlePointerDown = (event) => {
          if (event.button !== 0) return;
          pointerStart = { x: event.clientX, y: event.clientY };
          pointerMoved = false;
        };
        handlePointerMove = (event) => {
          if (!pointerStart) return;
          pointerMoved = pointerMoved || Math.hypot(
            event.clientX - pointerStart.x,
            event.clientY - pointerStart.y
          ) > 4;
        };
        handlePointerUp = () => {
          pointerStart = null;
        };
        handlePointerCancel = () => {
          pointerStart = null;
          pointerMoved = false;
        };
        handleClick = (e: MouseEvent) => {
          if (pointerMoved) {
            pointerMoved = false;
            return;
          }
          const rect = renderer.domElement.getBoundingClientRect();
          mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
          mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

          raycaster.setFromCamera(mouse, camera);
          const intersects = raycaster.intersectObjects(meshes);

          if (intersects.length > 0) {
            const hit = intersects[0];
            const mesh = hit.object as THREE.Mesh;
            let resolvedId: number | undefined;

            if (mesh.userData.isBatchMesh) {
              // Batch mesh: binary-search triangle ranges to find the expressId
              const faceIndex = hit.faceIndex;
              if (typeof faceIndex === 'number') {
                const range = findEntityByFace(mesh.userData.triangleRanges as TriangleRange[], faceIndex);
                if (range) resolvedId = range.expressId;
              }
            } else {
              resolvedId = mesh.userData.ifcExpressId;
            }

            // Debug: when colorDebug is set, log mesh/payload material details for clicked object
            try {
              if (COLOR_DEBUG_MODE) {
                const info: Record<string, unknown> = { resolvedId, userData: mesh.userData };
                if (mesh.material && 'color' in mesh.material) {
                  info.materialColor = (mesh.material as THREE.MeshStandardMaterial).color;
                }
                console.log('[Viewer3D] click debug', info);
              }
            } catch (e) {
              // ignore
            }
            
            // Just notify parent - the useEffect will handle highlighting
            if (resolvedId && onSelectNode) {
              onSelectNode(`node_${resolvedId}`);
            }
          } else {
            // Clicked empty space - deselect
            if (onSelectNode) {
              onSelectNode('');
            }
          }
        };
        
        renderer.domElement.addEventListener('pointerdown', handlePointerDown);
        renderer.domElement.addEventListener('pointermove', handlePointerMove);
        renderer.domElement.addEventListener('pointerup', handlePointerUp);
        renderer.domElement.addEventListener('pointercancel', handlePointerCancel);
        renderer.domElement.addEventListener('click', handleClick);

        // Resize handler
        handleResize = () => {
          if (!containerRef.current) return;
          const w = containerRef.current.clientWidth;
          const h = containerRef.current.clientHeight;
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          framesRemainingRef.current = Math.max(framesRemainingRef.current, 5);
          scheduleRender();
        };
        resizeObserver = typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(handleResize)
          : null;
        if (containerRef.current && resizeObserver) {
          resizeObserver.observe(containerRef.current);
        }
        window.addEventListener('resize', handleResize);
      } catch (err) {
        if (!cancelled) {
          console.error('[Viewer3D] Error:', err);
          const message = err instanceof Error ? err.message : 'Failed to initialize viewer';
          cleanup();
          setError(message);
        }
      }
    };

    void init();
    return cleanup;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ifcFileBuffer]);

  useEffect(() => {
    if (sceneRef.current && cameraRef.current) {
      sceneRef.current.background = new THREE.Color(theme === 'dark' ? 0x101318 : 0xf8fafc);
      framesRemainingRef.current = Math.max(framesRemainingRef.current, 2);
      rendererRef.current?.render(sceneRef.current, cameraRef.current);
    }
  }, [theme]);

  interface TriangleRange {
    expressId: number;
    start: number;
    count: number;
    bbox: { min: [number, number, number]; max: [number, number, number] };
  }

  function findEntityByFace(ranges: TriangleRange[], faceIndex: number): TriangleRange | undefined {
    let lo = 0, hi = ranges.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const r = ranges[mid];
      if (faceIndex < r.start) {
        hi = mid - 1;
      } else if (faceIndex >= r.start + r.count) {
        lo = mid + 1;
      } else {
        return r;
      }
    }
    return undefined;
  }

  const loadIFC = async (
    scene: THREE.Scene,
    buffer: ArrayBuffer,
    isCancelled: () => boolean
  ): Promise<THREE.Mesh[]> => {
        
    const meshes: THREE.Mesh[] = [];
    let resolved = false;

    return new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL('../workers/ifcGeometryWorker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;

      pendingWorkerRejectRef.current = reject;
      worker.onmessage = (event: MessageEvent) => {
        if (isCancelled()) return;
        const data = event.data as Record<string, unknown>;
        if (data?.type === 'debug') {
          // Log compact debug info from worker to help diagnose style/color mapping
          console.log('[Viewer3D] IFC worker debug:', data);
          return;
        }
        if (data?.type === 'modelLoaded') {
          // Worker indicates the model is loaded and we can now inspect
          console.log('[Viewer3D] Received modelLoaded, setting workerReadyRef to true');
          workerReadyRef.current = true;
          setGeometryLoad((current) => ({ ...current, phase: 'streaming' }));
          // flush pending inspect requests
          if (pendingInspectsRef.current.length > 0) {
            console.log('[Viewer3D] Flushing', pendingInspectsRef.current.length, 'pending inspects');
            for (const pid of pendingInspectsRef.current) {
              try { workerRef.current?.postMessage({ type: 'inspect', id: pid }); } catch { /* ignore */ }
            }
            pendingInspectsRef.current = [];
          }
          // flush pending on-demand geometry request (e.g. IFCSPACE selected before model loaded)
          if (pendingGeometryRef.current !== null) {
            try { workerRef.current?.postMessage({ type: 'getGeometry', id: pendingGeometryRef.current }); } catch { /* ignore */ }
            pendingGeometryRef.current = null;
          }
          console.log('[Viewer3D] worker modelLoaded:', data.modelId);
          return;
        }
        if (data?.type === 'disposed') {
          // Worker self-terminated after 60s keepAlive timeout — mark it as no longer ready.
          // Future getGeometry requests will be silently dropped (worker is gone).
          workerReadyRef.current = false;
          console.log('[Viewer3D] worker self-disposed after inactivity:', data.reason);
          return;
        }
        if (data?.type === 'inspectResult') {
          if (data.error === 'Model not loaded' && !workerReadyRef.current) {
            console.warn('[Viewer3D] Inspect returned "Model not loaded" — the worker model is not yet ready. This may occur if you clicked before loading finished.');
          }
          console.log('[Viewer3D] inspect result:', data);
          return;
        }
        if (data?.type === 'geometryResult') {
          // On-demand geometry for hidden element types (IFCSPACE etc.) requested from
          // the selectedNodeId effect when the element isn't in expressIdLookupRef.
          const onDemandPayloads = data.payloads as MeshPayload[] | null;
          if (!onDemandPayloads || onDemandPayloads.length === 0) return;
          if (!sceneRef.current) return;

          // Clean up any previous highlight first
          if (selectedHighlightMeshRef.current) {
            sceneRef.current.remove(selectedHighlightMeshRef.current);
            selectedHighlightMeshRef.current.geometry.dispose();
            (selectedHighlightMeshRef.current.material as THREE.Material).dispose();
            selectedHighlightMeshRef.current = null;
          }

          // Merge geometry parts into one highlight mesh
          let totalVerts = 0;
          for (const p of onDemandPayloads) totalVerts += p.positions.length / 3;
          if (totalVerts === 0) return;

          const allPos = new Float32Array(totalVerts * 3);
          const allNor = new Float32Array(totalVerts * 3);
          const idxParts: number[] = [];
          let vOff = 0;
          for (const p of onDemandPayloads) {
            const vc = p.positions.length / 3;
            allPos.set(p.positions, vOff * 3);
            allNor.set(p.normals, vOff * 3);
            for (let i = 0; i < p.indices.length; i++) idxParts.push(p.indices[i] + vOff);
            vOff += vc;
          }
          const allIdx = new Uint32Array(idxParts);

          const isSpace = onDemandPayloads[0].ifcType === 'IFCSPACE' || onDemandPayloads[0].ifcType === 'IFCSPACESTANDARDCASE';
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(allPos, 3));
          geo.setAttribute('normal',   new THREE.BufferAttribute(allNor, 3));
          geo.setIndex(new THREE.BufferAttribute(allIdx, 1));

          const mat = new THREE.MeshStandardMaterial({
            color: isSpace ? new THREE.Color(0.6, 0.85, 1.0) : new THREE.Color(0.15, 0.45, 1.0),
            emissive: new THREE.Color(0.05, 0.2, 0.6),
            emissiveIntensity: 0.5,
            transparent: true,
            opacity: isSpace ? 0.3 : 0.8,
            side: THREE.DoubleSide,
            depthWrite: false,
          });

          const onDemandMesh = new THREE.Mesh(geo, mat);
          sceneRef.current.add(onDemandMesh);
          selectedHighlightMeshRef.current = onDemandMesh;

          // Ghost all streaming meshes
          meshesRef.current.forEach(m => {
            if (m.material instanceof THREE.Material) {
              if (m.userData.originalOpacity === undefined) {
                m.userData.originalTransparent = m.material.transparent;
                m.userData.originalOpacity = m.material.opacity;
              }
              m.material.transparent = true;
              m.material.opacity = 0.06;
              m.material.needsUpdate = true;
            }
          });

          // Camera zoom to the on-demand geometry's bounding box
          geo.computeBoundingBox();
          const box = geo.boundingBox;
          if (box && !box.isEmpty() && cameraRef.current && controlsRef.current) {
            const center = box.getCenter(new THREE.Vector3());
            const size = box.getSize(new THREE.Vector3());
            const maxDim = Math.max(size.x, size.y, size.z);
            if (maxDim > 0) {
              const fov = cameraRef.current.fov * (Math.PI / 180);
              const dist = Math.abs(maxDim / Math.tan(fov / 2)) * 1.5;
              const dir  = cameraRef.current.position.clone().sub(controlsRef.current.target).normalize();
              const targetPos = center.clone().add(dir.multiplyScalar(dist));
              const startPos   = cameraRef.current.position.clone();
              const startTarget = controlsRef.current.target.clone();
              const dur = 800, t0 = Date.now();
              const step = () => {
                if (isCancelled() || !cameraRef.current || !controlsRef.current) return;
                const t = Math.min((Date.now() - t0) / dur, 1);
                const e = 1 - Math.pow(1 - t, 3);
                cameraRef.current!.position.lerpVectors(startPos, targetPos, e);
                controlsRef.current!.target.lerpVectors(startTarget, center, e);
                controlsRef.current!.update();
                framesRemainingRef.current = Math.max(framesRemainingRef.current, 5);
                if (t < 1) requestTrackedFrame(step);
              };
              step();
            }
          }
          framesRemainingRef.current = Math.max(framesRemainingRef.current, 60);
          scheduleRenderRef.current();
          return;
        }
        const { type, meshes: payloads, error } = data as {
          type: 'batch' | 'complete' | 'error';
          meshes?: MeshPayload[];
          error?: string;
          processedGroups?: number;
          totalGroups?: number;
        };

        if (type === 'error') {
          pendingWorkerRejectRef.current = null;
          worker.terminate();
          workerRef.current = null;
          const failure = new Error(error || 'IFC geometry worker failed');
          if (resolved) {
            setGeometryLoad((current) => ({ ...current, phase: 'failed', error: failure.message }));
          }
          else reject(failure);
          return;
        }

        const appendPayloadsToScene = (batch: MeshPayload[]) => {
          if (!batch || batch.length === 0) return;

          const HIDDEN_TYPES = new Set(['IFCOPENINGELEMENT', 'IFCSPACE', 'IFCSPACESTANDARDCASE', 'IFCVIRTUALELEMENT']);
          const visible = batch.filter(p => !HIDDEN_TYPES.has(p.ifcType));

          // Separate opaque from transparent — opaque gets merged into a single batch
          // mesh (drastically fewer draw calls), transparent stays as individual meshes
          // so blend order and material settings can vary per element.
          const opaque      = visible.filter(p => p.opacity >= 0.85);
          const transparent = visible.filter(p => p.opacity < 0.85);

          // ── Opaque batch mesh (vertex-colour merged geometry) ───────────────────
          if (opaque.length > 0) {
            let totalVerts = 0, totalTris = 0;
            for (const p of opaque) {
              totalVerts += p.positions.length / 3;
              totalTris  += p.indices.length / 3;
            }

            const allPos = new Float32Array(totalVerts * 3);
            const allNor = new Float32Array(totalVerts * 3);
            const allCol = new Float32Array(totalVerts * 3);
            const allIdx = new Uint32Array(totalTris * 3);
            const ranges: TriangleRange[] = [];

            let vOff = 0, iOff = 0, triOff = 0;
            for (const p of opaque) {
              const vc = p.positions.length / 3;
              const tc = p.indices.length / 3;

              allPos.set(p.positions, vOff * 3);
              allNor.set(p.normals,   vOff * 3);

              // Per-vertex colour (linear) from payload colorRgb
              const raw = p.colorRgb;
              const c = raw
                ? new THREE.Color(raw.r, raw.g, raw.b).convertSRGBToLinear()
                : new THREE.Color(p.color).convertSRGBToLinear();
              for (let v = 0; v < vc; v++) {
                const off3 = (vOff + v) * 3;
                allCol[off3]     = c.r;
                allCol[off3 + 1] = c.g;
                allCol[off3 + 2] = c.b;
              }

              // Compute AABB for camera zoom
              let minX = Infinity, minY = Infinity, minZ = Infinity;
              let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
              for (let v = 0; v < vc; v++) {
                const x = p.positions[v*3], y = p.positions[v*3+1], z = p.positions[v*3+2];
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
                if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
              }

              ranges.push({
                expressId: p.expressIds[0],
                start: triOff,
                count: tc,
                bbox: { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] },
              });

              for (let i = 0; i < p.indices.length; i++) {
                allIdx[iOff + i] = p.indices[i] + vOff;
              }
              vOff  += vc;
              iOff  += p.indices.length;
              triOff += tc;
            }

            const bGeo = new THREE.BufferGeometry();
            bGeo.setAttribute('position', new THREE.BufferAttribute(allPos, 3));
            bGeo.setAttribute('normal',   new THREE.BufferAttribute(allNor, 3));
            bGeo.setAttribute('color',    new THREE.BufferAttribute(allCol, 3));
            bGeo.setIndex(new THREE.BufferAttribute(allIdx, 1));

            const bMat = new THREE.MeshStandardMaterial({
              vertexColors: true,
              side: THREE.DoubleSide,
              metalness: 0.0,
              roughness: 0.5,
            });

            const batchMesh = new THREE.Mesh(bGeo, bMat);
            batchMesh.frustumCulled = true;
            batchMesh.userData.triangleRanges = ranges;
            batchMesh.userData.isBatchMesh = true;
            bGeo.computeBoundingSphere(); // compute once eagerly — Three.js caches it
            scene.add(batchMesh);
            meshes.push(batchMesh);

            // Register all elements for O(log n) selection lookup
            for (const r of ranges) {
              expressIdLookupRef.current.set(r.expressId, { mesh: batchMesh, range: r });
            }
          }

          // ── Transparent elements (glass, windows) — individual meshes ───────────
          for (const payload of transparent) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(payload.positions, 3));
            geo.setAttribute('normal',   new THREE.Float32BufferAttribute(payload.normals,   3));
            if (payload.indices.length > 0) geo.setIndex(new THREE.BufferAttribute(payload.indices, 1));

            const rgb = payload.colorRgb;
            const baseRaw    = rgb ? new THREE.Color(rgb.r, rgb.g, rgb.b) : new THREE.Color(payload.color);
            const baseLinear = baseRaw.clone().convertSRGBToLinear();
            const opacity    = rgb?.a ?? payload.opacity;

            const mat = new THREE.MeshPhysicalMaterial({
              color: baseLinear,
              side: THREE.DoubleSide,
              metalness: 0.0,
              roughness: 0.05,
              transparent: true,
              opacity: Math.max(0.15, opacity),
              depthWrite: false,
              envMapIntensity: 0.6,
              emissive: baseLinear.clone(),
              emissiveIntensity: 0.15,
            });

            const mesh = new THREE.Mesh(geo, mat);
            mesh.frustumCulled = true;
            mesh.userData.ifcExpressId = payload.expressIds[0];
            mesh.userData.ifcType      = payload.ifcType;
            scene.add(mesh);
            meshes.push(mesh);

            // Register for selection lookup
            expressIdLookupRef.current.set(payload.expressIds[0], {
              mesh,
              range: {
                expressId: payload.expressIds[0],
                start: 0,
                count: payload.indices.length / 3,
                bbox: { min: [0,0,0], max: [0,0,0] },
              },
            });
          }

          meshesRef.current = meshes;
          framesRemainingRef.current = Math.max(framesRemainingRef.current, 30); // ensure new geometry renders
          scheduleRenderRef.current();
        };

        if (type === 'batch' && payloads) {
          appendPayloadsToScene(payloads);
          setGeometryLoad({
            phase: 'streaming',
            items: typeof data.processedGroups === 'number' ? data.processedGroups : meshes.length,
          });
          // Resolve the promise on first batch so init() can continue with viewport setup.
          // while geometry keeps streaming in the background
          if (!resolved) {
            resolved = true;
            pendingWorkerRejectRef.current = null;
            resolve(meshes);
          }
          return;
        }

        if (type === 'complete') {
          // Backward compatibility: support old worker behavior where all payloads
          // arrive in the final complete event.
          if (payloads && payloads.length > 0) {
            appendPayloadsToScene(payloads);
          }

          // Resolve if not already resolved (no batch events were emitted)
          if (!resolved) {
            resolved = true;
            pendingWorkerRejectRef.current = null;
            resolve(meshes);
          }

          // OPTIMIZATION: For context-only view, dispose worker immediately after loading (saves 200-300 MB)
          // For interactive inspection mode, keep worker alive for 60 seconds
          if (isContextOnly) {
            try {
              worker.postMessage({ type: 'dispose' });
              worker.terminate();
            } catch { /* ignore */ }
          }

          setGeometryLoad({
            phase: 'ready',
            items: typeof data.processedGroups === 'number' ? data.processedGroups : meshes.length,
          });
        }
      };

      worker.onerror = (err) => {
        pendingWorkerRejectRef.current = null;
        worker.terminate();
        workerRef.current = null;
        if (isCancelled()) return;
        const failure = new Error(err.message || 'IFC geometry worker failed');
        if (resolved) {
          setGeometryLoad((current) => ({ ...current, phase: 'failed', error: failure.message }));
        }
        else reject(failure);
      };

      const transferBuffer = buffer.slice(0);
      // keepModel: true (when not context-only) keeps _ifcApiGlobal alive after streaming
      // so on-demand getGeometry requests (e.g. IFCSPACE) can be served.
      // The worker auto-terminates after 60s idle via scheduleKeepAlive → self.close().
      worker.postMessage({ type: 'parse', buffer: transferBuffer, keepModel: !isContextOnly }, [transferBuffer]);
    });
  };

  if (error) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-background p-4">
        <div className="flex items-center gap-3 text-destructive">
          <AlertCircle className="w-5 h-5 flex-shrink-0" />
          <div>
            <p className="font-semibold">3D Viewer Error</p>
            <p className="text-sm">{error}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-background">
      <div className="space-y-2 border-b border-border bg-card px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div aria-live="polite" className="min-w-0 text-xs text-muted-foreground">
            {geometryLoad.phase === 'initializing' && 'Preparing 3D geometry'}
            {geometryLoad.phase === 'streaming' && 'Streaming geometry'}
            {geometryLoad.phase === 'ready' && 'Model ready'}
            {geometryLoad.phase === 'failed' && 'Geometry loading failed'}
            {geometryLoad.items > 0 && ` · ${geometryLoad.items.toLocaleString()} geometry items`}
          </div>
          <button
            type="button"
            onClick={() => {
              if (containerRef.current) {
                containerRef.current.requestFullscreen().catch(() => {});
              }
            }}
            className="min-h-9 shrink-0 rounded-md border border-border bg-secondary px-2 text-xs text-secondary-foreground transition-colors hover:bg-muted"
          >
            Fullscreen
          </button>
        </div>
        {geometryLoad.error && <p role="status" className="text-xs text-destructive">{geometryLoad.error}</p>}
      </div>

      <div ref={containerRef} className="graph-surface relative flex-1">
        <ViewCube
          ref={viewCubeRef}
          camera={cameraRef.current}
          disabled={!cameraRef.current}
          onSelect={selectView}
          onDirectionChange={selectDirection}
          onDrag={dragViewCube}
        />
      </div>
    </div>
  );
}
