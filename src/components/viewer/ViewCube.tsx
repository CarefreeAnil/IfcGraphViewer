import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import './ViewCube.css';

export type ViewCubeFace = 'front' | 'back' | 'top' | 'bottom' | 'right' | 'left';
export type ViewCubeDirection =
  | ViewCubeFace
  | 'front-right' | 'front-left' | 'front-top' | 'front-bottom'
  | 'back-right' | 'back-left' | 'back-top' | 'back-bottom'
  | 'right-top' | 'right-bottom' | 'left-top' | 'left-bottom'
  | 'front-right-top' | 'front-right-bottom' | 'front-left-top' | 'front-left-bottom'
  | 'back-right-top' | 'back-right-bottom' | 'back-left-top' | 'back-left-bottom';

export interface ViewCubeHandle {
  syncFromCamera: (camera: THREE.Camera) => void;
  updateRotation: (x: number, y: number) => void;
}

interface ViewCubeProps {
  camera?: THREE.Camera | null;
  disabled?: boolean;
  upAxis?: 'y' | 'z';
  onSelect: (face: ViewCubeFace) => void;
  onDirectionChange?: (direction: ViewCubeDirection) => void;
  onDrag?: (deltaX: number, deltaY: number) => void;
  labels?: Partial<Record<ViewCubeFace, string>>;
  ariaLabel?: string;
}

const faces: Array<{ face: ViewCubeFace; label: string }> = [
  { face: 'front', label: 'Front' },
  { face: 'back', label: 'Back' },
  { face: 'top', label: 'Top' },
  { face: 'bottom', label: 'Bottom' },
  { face: 'right', label: 'Right' },
  { face: 'left', label: 'Left' },
];

const Y_UP = new THREE.Vector3(0, 1, 0);
const Z_UP = new THREE.Vector3(0, 0, 1);

const cubeFaceNormals: Record<ViewCubeFace, THREE.Vector3> = {
  front: new THREE.Vector3(0, 0, 1),
  back: new THREE.Vector3(0, 0, -1),
  top: new THREE.Vector3(0, -1, 0),
  bottom: new THREE.Vector3(0, 1, 0),
  right: new THREE.Vector3(1, 0, 0),
  left: new THREE.Vector3(-1, 0, 0),
};

type CubeZone = {
  key: string;
  direction: ViewCubeDirection;
  kind: 'face' | 'edge' | 'corner';
  gridArea: string;
};

const zone = (
  key: string,
  direction: ViewCubeDirection,
  kind: CubeZone['kind'],
  gridArea: string,
): CubeZone => ({ key, direction, kind, gridArea });

const ZONES_BY_FACE: Record<ViewCubeFace, CubeZone[]> = {
  front: [
    zone('front-face', 'front', 'face', '2 / 2 / 3 / 3'),
    zone('front-left', 'front-left', 'edge', '2 / 1 / 3 / 2'),
    zone('front-right', 'front-right', 'edge', '2 / 3 / 3 / 4'),
    zone('front-top', 'front-top', 'edge', '1 / 2 / 2 / 3'),
    zone('front-bottom', 'front-bottom', 'edge', '3 / 2 / 4 / 3'),
    zone('front-left-top', 'front-left-top', 'corner', '1 / 1 / 2 / 2'),
    zone('front-right-top', 'front-right-top', 'corner', '1 / 3 / 2 / 4'),
    zone('front-left-bottom', 'front-left-bottom', 'corner', '3 / 1 / 4 / 2'),
    zone('front-right-bottom', 'front-right-bottom', 'corner', '3 / 3 / 4 / 4'),
  ],
  back: [
    zone('back-face', 'back', 'face', '2 / 2 / 3 / 3'),
    zone('back-left', 'back-left', 'edge', '2 / 1 / 3 / 2'),
    zone('back-right', 'back-right', 'edge', '2 / 3 / 3 / 4'),
    zone('back-top', 'back-top', 'edge', '1 / 2 / 2 / 3'),
    zone('back-bottom', 'back-bottom', 'edge', '3 / 2 / 4 / 3'),
    zone('back-left-top', 'back-left-top', 'corner', '1 / 1 / 2 / 2'),
    zone('back-right-top', 'back-right-top', 'corner', '1 / 3 / 2 / 4'),
    zone('back-left-bottom', 'back-left-bottom', 'corner', '3 / 1 / 4 / 2'),
    zone('back-right-bottom', 'back-right-bottom', 'corner', '3 / 3 / 4 / 4'),
  ],
  top: [
    zone('top-face', 'top', 'face', '2 / 2 / 3 / 3'),
    zone('top-front', 'front-top', 'edge', '1 / 2 / 2 / 3'),
    zone('top-back', 'back-top', 'edge', '3 / 2 / 4 / 3'),
    zone('top-left', 'left-top', 'edge', '2 / 1 / 3 / 2'),
    zone('top-right', 'right-top', 'edge', '2 / 3 / 3 / 4'),
    zone('top-front-left', 'front-left-top', 'corner', '1 / 1 / 2 / 2'),
    zone('top-front-right', 'front-right-top', 'corner', '1 / 3 / 2 / 4'),
    zone('top-back-left', 'back-left-top', 'corner', '3 / 1 / 4 / 2'),
    zone('top-back-right', 'back-right-top', 'corner', '3 / 3 / 4 / 4'),
  ],
  bottom: [
    zone('bottom-face', 'bottom', 'face', '2 / 2 / 3 / 3'),
    zone('bottom-front', 'front-bottom', 'edge', '1 / 2 / 2 / 3'),
    zone('bottom-back', 'back-bottom', 'edge', '3 / 2 / 4 / 3'),
    zone('bottom-left', 'left-bottom', 'edge', '2 / 1 / 3 / 2'),
    zone('bottom-right', 'right-bottom', 'edge', '2 / 3 / 3 / 4'),
    zone('bottom-front-left', 'front-left-bottom', 'corner', '1 / 1 / 2 / 2'),
    zone('bottom-front-right', 'front-right-bottom', 'corner', '1 / 3 / 2 / 4'),
    zone('bottom-back-left', 'back-left-bottom', 'corner', '3 / 1 / 4 / 2'),
    zone('bottom-back-right', 'back-right-bottom', 'corner', '3 / 3 / 4 / 4'),
  ],
  right: [
    zone('right-face', 'right', 'face', '2 / 2 / 3 / 3'),
    zone('right-front', 'front-right', 'edge', '1 / 2 / 2 / 3'),
    zone('right-back', 'back-right', 'edge', '3 / 2 / 4 / 3'),
    zone('right-top', 'right-top', 'edge', '2 / 1 / 3 / 2'),
    zone('right-bottom', 'right-bottom', 'edge', '2 / 3 / 3 / 4'),
    zone('right-front-top', 'front-right-top', 'corner', '1 / 1 / 2 / 2'),
    zone('right-back-top', 'back-right-top', 'corner', '3 / 1 / 4 / 2'),
    zone('right-front-bottom', 'front-right-bottom', 'corner', '1 / 3 / 2 / 4'),
    zone('right-back-bottom', 'back-right-bottom', 'corner', '3 / 3 / 4 / 4'),
  ],
  left: [
    zone('left-face', 'left', 'face', '2 / 2 / 3 / 3'),
    zone('left-front', 'front-left', 'edge', '1 / 2 / 2 / 3'),
    zone('left-back', 'back-left', 'edge', '3 / 2 / 4 / 3'),
    zone('left-top', 'left-top', 'edge', '2 / 1 / 3 / 2'),
    zone('left-bottom', 'left-bottom', 'edge', '2 / 3 / 3 / 4'),
    zone('left-front-top', 'front-left-top', 'corner', '1 / 1 / 2 / 2'),
    zone('left-back-top', 'back-left-top', 'corner', '3 / 1 / 4 / 2'),
    zone('left-front-bottom', 'front-left-bottom', 'corner', '1 / 3 / 2 / 4'),
    zone('left-back-bottom', 'back-left-bottom', 'corner', '3 / 3 / 4 / 4'),
  ],
};

export function viewDirectionForFace(face: ViewCubeFace, worldUp: THREE.Vector3): THREE.Vector3 {
  const up = worldUp.clone().normalize();
  const front = Math.abs(up.z) > 0.9
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(0, 0, 1);
  const right = new THREE.Vector3().crossVectors(up, front).normalize();

  switch (face) {
    case 'front': return front;
    case 'back': return front.negate();
    case 'top': return up;
    case 'bottom': return up.negate();
    case 'right': return right;
    case 'left': return right.negate();
  }
}

export function viewDirectionForDirection(
  direction: ViewCubeDirection,
  worldUp: THREE.Vector3,
): THREE.Vector3 {
  if ((['front', 'back', 'top', 'bottom', 'right', 'left'] as string[]).includes(direction)) {
    return viewDirectionForFace(direction as ViewCubeFace, worldUp);
  }

  const directionNames = direction.split('-');
  const result = new THREE.Vector3();
  directionNames.forEach((name) => {
    result.add(viewDirectionForFace(name as ViewCubeFace, worldUp));
  });
  return result.normalize();
}

export function cubeOrientationMatrix(camera: THREE.Camera, worldUp: THREE.Vector3): THREE.Matrix4 {
  const up = worldUp.clone().normalize();
  const front = viewDirectionForFace('front', up);
  const right = new THREE.Vector3().crossVectors(up, front).normalize();
  const cubeToWorld = new THREE.Matrix4().makeBasis(right, up, front);
  const worldToCamera = new THREE.Matrix4().makeRotationFromQuaternion(
    camera.getWorldQuaternion(new THREE.Quaternion()).invert(),
  );
  // CSS 3D uses a downward-positive Y axis; convert both sides of the
  // camera-relative rotation to keep face placement and labels aligned.
  const cssYFlip = new THREE.Matrix4().makeScale(1, -1, 1);
  return cssYFlip.clone().multiply(worldToCamera).multiply(cubeToWorld).multiply(cssYFlip);
}

const directionNormal = (direction: ViewCubeDirection | undefined): THREE.Vector3 => {
  if (!direction) return new THREE.Vector3();
  const normal = new THREE.Vector3();
  direction.split('-').forEach((name) => {
    normal.add(cubeFaceNormals[name as ViewCubeFace]);
  });
  return normal.normalize();
};

function syncCubeFromCamera(
  element: HTMLDivElement | null,
  camera: THREE.Camera,
  worldUp: THREE.Vector3,
): void {
  if (!element) return;
  const matrix = cubeOrientationMatrix(camera, worldUp);
  element.style.transform = `matrix3d(${matrix.elements.join(',')})`;

  element.querySelectorAll<HTMLButtonElement>('[data-view-face], [data-view-direction]').forEach((button) => {
    const face = button.dataset.viewFace as ViewCubeFace | undefined;
    const direction = button.dataset.viewDirection as ViewCubeDirection | undefined;
    const normal = face
      ? cubeFaceNormals[face].clone()
      : directionNormal(direction);
    const cameraNormal = normal.applyMatrix4(matrix);
    const isVisible = cameraNormal.z > 0.25;
    button.dataset.visible = String(isVisible);
    button.tabIndex = isVisible ? 0 : -1;
  });
}

export function animateCameraToDirection(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  direction: ViewCubeDirection,
  worldUp: THREE.Vector3,
  onFrame: () => void,
  onComplete: () => void,
): () => void {
  const target = controls.target.clone();
  const startPosition = camera.position.clone();
  const startDirection = startPosition.sub(target).normalize();
  const endDirection = viewDirectionForDirection(direction, worldUp);
  const distance = THREE.MathUtils.clamp(
    camera.position.distanceTo(target),
    controls.minDistance,
    controls.maxDistance,
  );
  const endPosition = target.clone().addScaledVector(endDirection, distance);
  const axesUp = worldUp.clone().normalize();
  const front = Math.abs(axesUp.z) > 0.9
    ? new THREE.Vector3(0, 1, 0)
    : new THREE.Vector3(0, 0, 1);
  const endUp = direction === 'top' ? front.clone().negate()
    : direction === 'bottom' ? front
      : axesUp;

  camera.updateMatrixWorld(true);
  const startQuaternion = camera.quaternion.clone();
  const targetCamera = new THREE.PerspectiveCamera();
  targetCamera.position.copy(endPosition);
  targetCamera.up.copy(endUp);
  targetCamera.lookAt(target);
  const endQuaternion = targetCamera.quaternion.clone();
  const directionRotation = new THREE.Quaternion().setFromUnitVectors(startDirection, endDirection);
  const startTime = performance.now();
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = prefersReducedMotion ? 0 : 260;
  const controlsEnabled = controls.enabled;
  controls.enabled = false;
  let frameId: number | null = null;
  let settled = false;

  const settle = () => {
    if (settled) return;
    settled = true;
    controls.enabled = controlsEnabled;
    onComplete();
  };

  const animate = (time: number) => {
    const progress = duration === 0 ? 1 : Math.min((time - startTime) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const direction = startDirection.clone().applyQuaternion(
      new THREE.Quaternion().slerp(directionRotation, eased),
    );

    camera.position.copy(target).addScaledVector(direction, distance);
    camera.quaternion.slerpQuaternions(startQuaternion, endQuaternion, eased);
    camera.updateMatrixWorld(true);
    onFrame();

    if (progress < 1) {
      frameId = requestAnimationFrame(animate);
      return;
    }

    camera.position.copy(endPosition);
    camera.up.copy(endUp);
    camera.lookAt(target);
    const enableDamping = controls.enableDamping;
    controls.enableDamping = false;
    try {
      controls.update();
    } finally {
      controls.enableDamping = enableDamping;
      settle();
    }
    onFrame();
  };

  frameId = requestAnimationFrame(animate);

  return () => {
    if (frameId !== null) cancelAnimationFrame(frameId);
    settle();
  };
}

export function animateCameraToView(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  face: ViewCubeFace,
  worldUp: THREE.Vector3,
  onFrame: () => void,
  onComplete: () => void,
): () => void {
  return animateCameraToDirection(camera, controls, face, worldUp, onFrame, onComplete);
}

export function dragCameraForViewCube(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
  deltaX: number,
  deltaY: number,
): void {
  const target = controls.target.clone();
  const offset = camera.position.clone().sub(target);
  const spherical = new THREE.Spherical().setFromVector3(offset);
  spherical.theta -= deltaX * 0.005;
  spherical.phi -= deltaY * 0.005;
  spherical.phi = THREE.MathUtils.clamp(
    spherical.phi,
    controls.minPolarAngle,
    controls.maxPolarAngle,
  );
  camera.position.copy(target).add(new THREE.Vector3().setFromSpherical(spherical));
  camera.lookAt(target);
  controls.update();
}

export const ViewCube = forwardRef<ViewCubeHandle, ViewCubeProps>(function ViewCube(
  {
    camera,
    disabled = false,
    upAxis = 'y',
    onSelect,
    onDirectionChange,
    onDrag,
    labels,
    ariaLabel = 'Choose model view',
  },
  ref,
) {
  const cubeRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const didDragRef = useRef(false);
  const isDraggingRef = useRef(false);
  const [isMouseDown, setIsMouseDown] = useState(false);
  const worldUp = upAxis === 'z' ? Z_UP : Y_UP;

  useImperativeHandle(ref, () => ({
    syncFromCamera: (currentCamera) => syncCubeFromCamera(cubeRef.current, currentCamera, worldUp),
    updateRotation: (x: number, y: number) => {
      if (cubeRef.current) {
        cubeRef.current.style.transform = `rotateX(${x}deg) rotateY(${y}deg)`;
      }
    },
  }), [worldUp]);

  useEffect(() => {
    if (camera) syncCubeFromCamera(cubeRef.current, camera, worldUp);
  }, [camera, worldUp]);

  useEffect(() => {
    if (!isMouseDown) {
      document.body.style.cursor = '';
      return;
    }

    const handleDocumentMouseMove = (event: MouseEvent) => {
      if (!dragStartRef.current) return;
      const deltaX = event.clientX - dragStartRef.current.x;
      const deltaY = event.clientY - dragStartRef.current.y;

      if (!isDraggingRef.current && (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5)) {
        isDraggingRef.current = true;
        didDragRef.current = true;
        document.body.style.cursor = 'grabbing';
      }

      if (isDraggingRef.current) {
        onDrag?.(deltaX * 2, deltaY * 2);
        dragStartRef.current = { x: event.clientX, y: event.clientY };
      }
    };

    const handleDocumentMouseUp = () => {
      setIsMouseDown(false);
      isDraggingRef.current = false;
      dragStartRef.current = null;
      document.body.style.cursor = '';
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 50);
    };

    document.addEventListener('mousemove', handleDocumentMouseMove);
    document.addEventListener('mouseup', handleDocumentMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleDocumentMouseMove);
      document.removeEventListener('mouseup', handleDocumentMouseUp);
      document.body.style.cursor = '';
    };
  }, [isMouseDown, onDrag]);

  const handleMouseDown = useCallback((event: React.MouseEvent) => {
    if (disabled) return;
    event.preventDefault();
    dragStartRef.current = { x: event.clientX, y: event.clientY };
    didDragRef.current = false;
    isDraggingRef.current = false;
    setIsMouseDown(true);
  }, [disabled]);

  const handleZoneClick = useCallback((direction: ViewCubeDirection, kind: CubeZone['kind']) => {
    if (didDragRef.current || disabled) return;
    if (kind === 'face') {
      onSelect(direction as ViewCubeFace);
    } else {
      onDirectionChange?.(direction);
    }
  }, [disabled, onDirectionChange, onSelect]);

  return (
    <div
      className="view-cube-control"
      role="group"
      aria-label={ariaLabel}
      onMouseDown={handleMouseDown}
    >
      <div className="view-cube-stage">
        <div ref={cubeRef} className="view-cube">
          {faces.map(({ face }) => (
            <div
              key={face}
              className={`view-cube-face view-cube-face--${face}`}
              style={{ gridTemplate: '0.625rem 1fr 0.625rem / 0.625rem 1fr 0.625rem' }}
            >
              {ZONES_BY_FACE[face].map((zoneItem) => {
                const isFace = zoneItem.kind === 'face';
                const label = isFace
                  ? (labels?.[face] ?? faces.find((item) => item.face === face)?.label ?? face)
                  : zoneItem.direction.replaceAll('-', ' ');
                return (
                  <button
                    key={zoneItem.key}
                    type="button"
                    data-view-face={isFace ? face : undefined}
                    data-view-direction={isFace ? undefined : zoneItem.direction}
                    className={isFace ? 'view-cube-face-button view-cube-face-button--face' : 'view-cube-zone-button'}
                    style={{ gridArea: zoneItem.gridArea }}
                    aria-label={isFace ? `Set ${label.toLowerCase()} view` : `Set ${label} view`}
                    title={isFace ? `${label} view` : `${label} view`}
                    tabIndex={isFace ? undefined : -1}
                    disabled={disabled}
                    onClick={() => handleZoneClick(zoneItem.direction, zoneItem.kind)}
                  />
                );
              })}
              <span aria-hidden="true" className="view-cube-face-label">
                {labels?.[face] ?? faces.find((item) => item.face === face)?.label ?? face}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

ViewCube.displayName = 'ViewCube';
