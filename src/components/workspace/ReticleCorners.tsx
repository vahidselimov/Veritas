import React from 'react';

/** The four amber corners that lock onto a cited passage. */
export const ReticleCorners: React.FC<{ active: boolean; inset?: boolean }> = ({
  active,
  inset = false,
}) => {
  if (!active) return null;
  const posOffset = inset ? '1px' : '-2px';
  return (
    <span
      data-testid="optical-reticle"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-30 animate-reticle-lock"
    >
      <span
        style={{ top: posOffset, left: posOffset }}
        className="absolute w-2.5 h-2.5 border-t-2 border-l-2 border-accent"
      />
      <span
        style={{ top: posOffset, right: posOffset }}
        className="absolute w-2.5 h-2.5 border-t-2 border-r-2 border-accent"
      />
      <span
        style={{ bottom: posOffset, left: posOffset }}
        className="absolute w-2.5 h-2.5 border-b-2 border-l-2 border-accent"
      />
      <span
        style={{ bottom: posOffset, right: posOffset }}
        className="absolute w-2.5 h-2.5 border-b-2 border-r-2 border-accent"
      />
    </span>
  );
};
