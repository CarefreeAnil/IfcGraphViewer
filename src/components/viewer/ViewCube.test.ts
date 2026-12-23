import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  cubeOrientationMatrix,
  viewDirectionForDirection,
  viewDirectionForFace,
  type ViewCubeFace,
} from './ViewCube';

const expectDirection = (
  face: Parameters<typeof viewDirectionForFace>[0],
  up: THREE.Vector3,
  expected: THREE.Vector3,
) => {
  expect(viewDirectionForFace(face, up).distanceTo(expected)).toBeCloseTo(0);
};

describe('viewDirectionForFace', () => {
  it('maps all six faces to the Y-up IFC coordinate axes', () => {
    const up = new THREE.Vector3(0, 1, 0);

    expectDirection('top', up, new THREE.Vector3(0, 1, 0));
    expectDirection('bottom', up, new THREE.Vector3(0, -1, 0));
    expectDirection('front', up, new THREE.Vector3(0, 0, 1));
    expectDirection('back', up, new THREE.Vector3(0, 0, -1));
    expectDirection('right', up, new THREE.Vector3(1, 0, 0));
    expectDirection('left', up, new THREE.Vector3(-1, 0, 0));
  });

  it('aligns the IFCX front view with its initial positive-Y camera side', () => {
    const up = new THREE.Vector3(0, 0, 1);

    expectDirection('top', up, new THREE.Vector3(0, 0, 1));
    expectDirection('bottom', up, new THREE.Vector3(0, 0, -1));
    expectDirection('front', up, new THREE.Vector3(0, 1, 0));
    expectDirection('back', up, new THREE.Vector3(0, -1, 0));
    expectDirection('right', up, new THREE.Vector3(-1, 0, 0));
    expectDirection('left', up, new THREE.Vector3(1, 0, 0));
  });
});

describe('viewDirectionForDirection', () => {
  it('normalizes Y-up edge and corner directions', () => {
    const up = new THREE.Vector3(0, 1, 0);
    const edge = viewDirectionForDirection('front-right', up);
    const corner = viewDirectionForDirection('front-right-top', up);

    expect(edge.distanceTo(new THREE.Vector3(1, 0, 1).normalize())).toBeCloseTo(0);
    expect(corner.distanceTo(new THREE.Vector3(1, 1, 1).normalize())).toBeCloseTo(0);
  });

  it('normalizes Z-up edge and corner directions', () => {
    const up = new THREE.Vector3(0, 0, 1);
    const edge = viewDirectionForDirection('front-right', up);
    const corner = viewDirectionForDirection('front-right-top', up);

    expect(edge.distanceTo(new THREE.Vector3(-1, 1, 0).normalize())).toBeCloseTo(0);
    expect(corner.distanceTo(new THREE.Vector3(-1, 1, 1).normalize())).toBeCloseTo(0);
  });
});

describe('cubeOrientationMatrix', () => {
  const cubeFaceNormals: Record<ViewCubeFace, THREE.Vector3> = {
    front: new THREE.Vector3(0, 0, 1),
    back: new THREE.Vector3(0, 0, -1),
    top: new THREE.Vector3(0, -1, 0),
    bottom: new THREE.Vector3(0, 1, 0),
    right: new THREE.Vector3(1, 0, 0),
    left: new THREE.Vector3(-1, 0, 0),
  };

  it.each([
    ['Y-up', new THREE.Vector3(0, 1, 0)],
    ['Z-up', new THREE.Vector3(0, 0, 1)],
  ])('shows the selected %s cube face directly toward the camera', (_axis, worldUp) => {
    const up = worldUp as THREE.Vector3;
    const front = viewDirectionForFace('front', up);
    const faces: ViewCubeFace[] = ['front', 'back', 'top', 'bottom', 'right', 'left'];

    for (const face of faces) {
      const direction = viewDirectionForFace(face, up);
      const camera = new THREE.PerspectiveCamera();
      camera.position.copy(direction);
      camera.up.copy(
        face === 'top'
          ? front.clone().negate()
          : face === 'bottom'
            ? front
            : up,
      );
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      const visibleNormal = cubeFaceNormals[face].clone().applyMatrix4(cubeOrientationMatrix(camera, up));
      expect(visibleNormal.x).toBeCloseTo(0);
      expect(visibleNormal.y).toBeCloseTo(0);
      expect(visibleNormal.z).toBeCloseTo(1);
    }
  });
});
