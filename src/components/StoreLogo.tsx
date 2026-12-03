import { useEffect, useState } from 'react';
import defaultLogoImg from '../assets/images/rc_logo_badge_1796258842153.jpg';

interface StoreLogoProps {
  logoUrl?: string;
  alt?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  shimmerAlways?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<StoreLogoProps['size']>, string> = {
  sm: 'w-9 h-9 rounded-lg',
  md: 'w-11 h-11 rounded-xl',
  lg: 'w-12 h-12 rounded-xl',
  xl: 'w-20 h-20 rounded-2xl',
};

export function StoreLogo({
  logoUrl,
  alt = 'Logo Rental PS',
  size = 'md',
  shimmerAlways = false,
}: StoreLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  const hasCustomLogo = Boolean(logoUrl && !failed);
  const showShimmer = hasCustomLogo || shimmerAlways;
  const boxClass = SIZE_CLASSES[size];

  return (
    <div className={`relative shrink-0 ${boxClass}`}>
      {showShimmer && (
        <div
          className={`absolute -inset-0.5 ${boxClass} rc-logo-aura-ring`}
          style={{
            background:
              'linear-gradient(135deg, rgba(56,189,248,0.65), rgba(168,85,247,0.55), rgba(251,191,36,0.55))',
            filter: 'blur(4px)',
          }}
          aria-hidden="true"
        />
      )}

      <div
        className={`relative w-full h-full overflow-hidden border ${boxClass} ${
          showShimmer
            ? 'rc-logo-shimmer-frame border-sky-300/60 bg-[#091024]'
            : 'border-sky-400/40 bg-[#091024] shadow-lg shadow-sky-500/20'
        }`}
      >
        <img
          src={hasCustomLogo ? logoUrl : defaultLogoImg}
          alt={alt}
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover"
        />

        {showShimmer && <div className="rc-logo-sheen" aria-hidden="true" />}
      </div>

      {/* Subtle corner sparkles when custom logo is active */}
      {showShimmer && (
        <>
          <svg
            viewBox="0 0 16 16"
            className={`absolute -top-1 -right-1 ${size === 'xl' ? 'w-4 h-4' : 'w-3 h-3'} text-amber-200 drop-shadow-[0_0_6px_rgba(253,224,71,0.9)] rc-sparkle-star`}
            aria-hidden="true"
          >
            <path
              fill="currentColor"
              d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z"
            />
          </svg>
          <svg
            viewBox="0 0 16 16"
            className={`absolute -bottom-1 -left-1 ${size === 'xl' ? 'w-3.5 h-3.5' : 'w-2.5 h-2.5'} text-sky-200 drop-shadow-[0_0_6px_rgba(125,211,252,0.9)] rc-sparkle-star-delay`}
            aria-hidden="true"
          >
            <path
              fill="currentColor"
              d="M8 0 L9.8 6.2 L16 8 L9.8 9.8 L8 16 L6.2 9.8 L0 8 L6.2 6.2 Z"
            />
          </svg>
        </>
      )}
    </div>
  );
}
