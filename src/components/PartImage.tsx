import React, { useState } from 'react';

interface PartImageProps {
  src: string | null | undefined;
  alt: string;
  colorRgb?: string;
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'cover' | 'cover-lg';
}

export const PartImage: React.FC<PartImageProps> = ({
  src,
  alt,
  colorRgb = '94A3B8',
  className = '',
  size = 'md',
}) => {
  const [failed, setFailed] = useState(false);
  const cleanHex = colorRgb.replace(/^#/, '') || '94A3B8';

  const sizeClasses =
    size === 'sm'
      ? 'w-11 h-11 rounded-lg'
      : size === 'lg'
        ? 'w-24 h-24 rounded-xl'
        : size === 'cover'
          ? 'w-32 h-24 sm:w-44 sm:h-32 rounded-xl'
          : size === 'cover-lg'
            ? 'w-full sm:w-64 h-44 sm:h-48 rounded-xl'
            : 'w-14 h-14 rounded-xl';

  if (!src || failed) {
    return (
      <div
        className={`${sizeClasses} shrink-0 flex items-center justify-center bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 ${className}`}
        aria-label={alt}
      >
        <svg
          viewBox="0 0 40 32"
          className="w-7 h-7"
          aria-hidden="true"
        >
          <rect
            x="9"
            y="4"
            width="8"
            height="4"
            rx="1"
            fill={`#${cleanHex}`}
            stroke="currentColor"
            strokeOpacity="0.25"
            strokeWidth="1"
          />
          <rect
            x="23"
            y="4"
            width="8"
            height="4"
            rx="1"
            fill={`#${cleanHex}`}
            stroke="currentColor"
            strokeOpacity="0.25"
            strokeWidth="1"
          />
          <rect
            x="4"
            y="8"
            width="32"
            height="18"
            rx="3"
            fill={`#${cleanHex}`}
            stroke="currentColor"
            strokeOpacity="0.3"
            strokeWidth="1.2"
          />
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`${sizeClasses} shrink-0 overflow-hidden bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/70 flex items-center justify-center p-1 ${className}`}
    >
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="lazy"
        onError={() => setFailed(true)}
        className="w-full h-full object-contain"
      />
    </div>
  );
};
