import React from 'react';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md' }) => {
  const dim =
    size === 'lg'
      ? 'w-12 h-12'
      : size === 'sm'
      ? 'w-8 h-8'
      : 'w-9 h-9';
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      className={`${dim} shrink-0 drop-shadow-xs`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id="dailygrid-bg"
          x1="0"
          y1="0"
          x2="64"
          y2="64"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#7C3AED" />
          <stop offset="100%" stopColor="#4C1D95" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#dailygrid-bg)" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="14.5"
        stroke="#DDD6FE"
        strokeOpacity="0.45"
        strokeWidth="2"
      />
      {/* Top-left tile */}
      <rect x="13" y="13" width="17" height="17" rx="4.5" fill="#FFFFFF" />
      <path
        d="M17.5 21.8l2.6 2.6 5.2-5.4"
        stroke="#5B21B6"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Top-right tile (amber highlight) */}
      <rect x="34" y="13" width="17" height="17" rx="4.5" fill="#FCD34D" />
      <circle cx="42.5" cy="21.5" r="2.8" fill="#4C1D95" />
      {/* Bottom-left tile */}
      <rect x="13" y="34" width="17" height="17" rx="4.5" fill="#DDD6FE" fillOpacity="0.65" />
      {/* Bottom-right tile */}
      <rect x="34" y="34" width="17" height="17" rx="4.5" fill="#FFFFFF" fillOpacity="0.95" />
    </svg>
  );
};
