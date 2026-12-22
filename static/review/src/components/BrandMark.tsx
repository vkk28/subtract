import { useState } from 'react';

interface BrandMarkProps {
  size?: number;
  decorative?: boolean;
  className?: string;
}

/**
 * Renders the canonical Subtract logo (./subtract-logo.svg).
 * If image loading ever fails, degrades to a neutral text label ("Subtract")
 * rather than a standalone "S" initial or broken-image icon.
 */
export function BrandMark({ size = 28, decorative = true, className }: BrandMarkProps) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    if (decorative) return null;
    return (
      <span className={className} style={{ fontWeight: 600, fontSize: Math.max(12, Math.round(size * 0.52)), letterSpacing: '-0.02em' }}>
        Subtract
      </span>
    );
  }

  return (
    <img
      src="./subtract-logo.svg"
      alt={decorative ? '' : 'Subtract'}
      width={size}
      height={size}
      aria-hidden={decorative ? true : undefined}
      className={className}
      onError={() => setFailed(true)}
      style={{ display: 'block', flexShrink: 0, width: size, height: size }}
    />
  );
}
