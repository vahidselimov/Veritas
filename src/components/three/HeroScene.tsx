'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EdgesGeometry, MathUtils, PlaneGeometry, type Group } from 'three';
import { paperBack, paperEdge } from './materials';
import { Scene } from './Scene';
import type { SceneProps } from './SceneGate';

/** How far the canvas reaches past the 2D page on each side, in pixels. Same as `-inset-6` in HomeView, and no more than the padding of the page. */
const MARGIN = 24;
const REST = -2.5 * MathUtils.DEG2RAD;
const TILT = 4 * MathUtils.DEG2RAD;

/** One blank sheet that slides out from behind the 2D page and turns a little towards the pointer. */
const BackSheet = () => {
  const sheet = useRef<Group>(null);
  const aim = useRef({ x: 0, y: 0 });
  const invalidate = useThree((state) => state.invalidate);
  const width = useThree((state) => state.viewport.width * (1 - (2 * MARGIN) / state.size.width));
  const height = useThree((state) => state.viewport.height * (1 - (2 * MARGIN) / state.size.height));
  const plane = useMemo(() => new PlaneGeometry(1, 1), []);
  const edges = useMemo(() => new EdgesGeometry(plane), [plane]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      aim.current = { x: (event.clientX / window.innerWidth) * 2 - 1, y: (event.clientY / window.innerHeight) * 2 - 1 };
      invalidate();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, [invalidate]);

  useFrame((_, delta) => {
    const { rotation } = sheet.current!;
    const step = Math.min(delta, 1 / 30); // The first frame after a rest reports the whole rest
    const goal = [aim.current.y * TILT, aim.current.x * TILT, REST];
    const now = [rotation.x, rotation.y, rotation.z].map((value, i) => MathUtils.damp(value, goal[i], 5, step));
    const moving = now.some((value, i) => Math.abs(value - goal[i]) > 0.0002);
    rotation.set(now[0], now[1], now[2]);
    if (moving) invalidate();
  });

  return (
    <group ref={sheet} scale={[width, height, 1]}>
      <mesh geometry={plane} material={paperBack} />
      <lineSegments geometry={edges} material={paperEdge} />
    </group>
  );
};

const HeroScene: React.FC<SceneProps> = ({ onFail }) => (
  <Scene onFail={onFail}>
    <BackSheet />
  </Scene>
);

export default HeroScene;
