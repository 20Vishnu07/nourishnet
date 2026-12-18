interface NourishNetLogoProps {
  size?: number;
  accentColor?: string;
  secondaryColor?: string;
  highlightColor?: string;
  bgStart?: string;
  bgEnd?: string;
  borderColor?: string;
}

export default function NourishNetLogo({
  size = 42,
  accentColor = "#0d7a5f",
  secondaryColor = "#085c47",
  highlightColor = "#c26d1f",
  bgStart = "#ecfdf7",
  bgEnd = "#d1fae5",
  borderColor = "#a7f3d0",
}: NourishNetLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="16"
        fill={bgStart}
        stroke={borderColor}
        strokeWidth="2.5"
      />
      <rect
        x="4"
        y="4"
        width="56"
        height="56"
        rx="14"
        fill={bgEnd}
        fillOpacity="0.45"
      />
      {/* Twin botanical nourishment leaves */}
      <path
        d="M32 34C32 23 24 15 15 16C15 26 22 34 32 34Z"
        fill={accentColor}
      />
      <path
        d="M32 34C32 20 41 13 50 15C49 26 42 34 32 34Z"
        fill={secondaryColor}
      />
      {/* Warm harvest seed accent */}
      <circle cx="32" cy="15.5" r="3.8" fill={highlightColor} />
      {/* Minimalist community sharing bowl */}
      <path
        d="M13 38.5C13 48.2 21.5 54 32 54C42.5 54 51 48.2 51 38.5H13Z"
        fill={accentColor}
      />
      <path
        d="M19 42.5C22.5 46.8 27 48.5 32 48.5C37 48.5 41.5 46.8 45 42.5"
        stroke="#ffffff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeOpacity="0.92"
      />
    </svg>
  );
}
