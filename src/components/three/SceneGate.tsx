'use client';

import React, { useEffect, useState } from 'react';
import { useMediaQuery } from './useMediaQuery';

/** What every scene is given. It calls `onFail` when it cannot go on, and the page keeps its 2D version. */
export interface SceneProps {
  onFail: () => void;
}

/** Phones and readers who asked for less motion never download three.js. */
const SCENE_MEDIA = '(min-width: 640px) and (prefers-reduced-motion: no-preference)';

let webgl: boolean | undefined;

/** Three.js needs WebGL 2. A browser that would draw without a graphics card is refused: it would be slow. */
function hasWebGL(): boolean {
  if (webgl === undefined) {
    const gl = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
    webgl = gl !== null;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
  return webgl;
}

class SceneBoundary extends React.Component<{ onFail: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFail();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

interface SceneGateProps {
  /** Loaded with `next/dynamic`, so three.js stays out of the first load. */
  scene: React.ComponentType<SceneProps>;
  className: string;
}

/** Puts a decorative scene on the page once the page itself is done, and only where it runs well. */
export const SceneGate: React.FC<SceneGateProps> = ({ scene: SceneContent, className }) => {
  const wanted = useMediaQuery(SCENE_MEDIA);
  const [idle, setIdle] = useState(false);
  const [failed, setFailed] = useState(false);
  const enabled = process.env.NEXT_PUBLIC_3D === '1' && wanted && !failed;

  useEffect(() => {
    if (!enabled) return;
    const start = () => (hasWebGL() ? setIdle(true) : setFailed(true));
    // Safari has no requestIdleCallback
    if (typeof window.requestIdleCallback !== 'function') {
      const timer = setTimeout(start, 300);
      return () => clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(start, { timeout: 2000 });
    return () => window.cancelIdleCallback(handle);
  }, [enabled]);

  if (!enabled || !idle) return null;
  const onFail = () => setFailed(true);
  return (
    <div aria-hidden="true" data-testid="scene" className={`pointer-events-none ${className}`}>
      <SceneBoundary onFail={onFail}>
        <SceneContent onFail={onFail} />
      </SceneBoundary>
    </div>
  );
};
