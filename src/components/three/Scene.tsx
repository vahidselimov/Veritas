'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { SceneProps } from './SceneGate';
import { useInView } from './useInView';

const MAX_DPR = 1.75;
/** Frames in a row to judge the speed by, and the average time of one that is too long. */
const SAMPLE = 30;
const SLOW_MS = 1000 / 40;

/**
 * Lowers the resolution on a weak graphics card, then gives up. drei's PerformanceMonitor counts frames per second,
 * so it would take a scene that draws only when something moves for a slow one.
 */
const SpeedGuard: React.FC<{ dpr: number; onSlow: () => void }> = ({ dpr, onSlow }) => {
  const sample = useRef({ frames: 0, ms: 0 });
  useEffect(() => {
    sample.current = { frames: 0, ms: 0 };
  }, [dpr]);
  useFrame((_, delta) => {
    const run = sample.current;
    // A long gap means that the scene was at rest
    if (delta > 0.25) {
      run.frames = run.ms = 0;
      return;
    }
    run.frames++;
    run.ms += delta * 1000;
    if (run.frames < SAMPLE) return;
    const average = run.ms / run.frames;
    run.frames = run.ms = 0;
    if (average > SLOW_MS) onSlow();
  });
  return null;
};

/** The browser can take the graphics context away, for example when the driver restarts. */
const ContextGuard: React.FC<SceneProps> = ({ onFail }) => {
  const canvas = useThree((state) => state.gl.domElement);
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;
  useEffect(() => {
    const onLost = () => onFailRef.current();
    canvas.addEventListener('webglcontextlost', onLost);
    return () => canvas.removeEventListener('webglcontextlost', onLost);
  }, [canvas]);
  return null;
};

/**
 * The canvas that every scene is drawn in. It draws a frame only when something calls `invalidate()`, and none while
 * it is off screen or the tab is hidden. Colours are drawn exactly as given: no lights, shadows or tone mapping.
 */
export const Scene: React.FC<SceneProps & { children: React.ReactNode }> = ({ onFail, children }) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const inView = useInView(frameRef);
  const [maxDpr, setMaxDpr] = useState(MAX_DPR);

  return (
    <div ref={frameRef} data-drawing={inView} className="w-full h-full">
      <Canvas
        flat
        dpr={[1, maxDpr]}
        frameloop={inView ? 'demand' : 'never'}
        camera={{ fov: 30, position: [0, 0, 10] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
      >
        <ContextGuard onFail={onFail} />
        <SpeedGuard dpr={maxDpr} onSlow={() => (maxDpr > 1 ? setMaxDpr(1) : onFail())} />
        {children}
      </Canvas>
    </div>
  );
};
