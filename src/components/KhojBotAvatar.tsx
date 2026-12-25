export type BotVisualState = 'idle' | 'listening' | 'thinking' | 'speaking';

interface KhojBotAvatarProps {
  state?: BotVisualState;
  size?: number;
  className?: string;
}

/**
 * Geometric robotic AI assistant emblem for KHOJ.
 * Calm, institutional aesthetic with subtle state-driven eye/signal geometry
 * (honoring prefers-reduced-motion via Tailwind motion-safe classes).
 */
export function KhojBotAvatar({ state = 'idle', size = 28, className = '' }: KhojBotAvatarProps) {
  const eyeColor =
    state === 'listening'
      ? '#64C2BD'
      : state === 'thinking'
        ? '#D99B52'
        : state === 'speaking'
          ? '#8BD6D2'
          : '#A8DDD9';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {/* Subtle antenna node */}
      <line x1="18" y1="4.5" x2="18" y2="8.5" stroke="#64C2BD" strokeWidth="1.7" strokeLinecap="round" />
      <circle
        cx="18"
        cy="4"
        r="2"
        fill={eyeColor}
        className={state === 'thinking' || state === 'listening' ? 'motion-safe:animate-pulse' : ''}
      />

      {/* Rounded geometric chassis */}
      <rect
        x="6.5"
        y="8.5"
        width="23"
        height="19"
        rx="6"
        fill="#1F4549"
        stroke="#64C2BD"
        strokeWidth="1.7"
      />

      {/* Side acoustic sensors */}
      <rect x="3.5" y="14.5" width="3" height="7" rx="1.5" fill="#163236" stroke="#64C2BD" strokeWidth="1.2" />
      <rect x="29.5" y="14.5" width="3" height="7" rx="1.5" fill="#163236" stroke="#64C2BD" strokeWidth="1.2" />

      {/* Visor screen */}
      <rect x="10" y="12.5" width="16" height="9" rx="3" fill="#0F2427" />

      {/* State-driven optic eyes */}
      {state === 'thinking' ? (
        <>
          <rect x="12.5" y="16" width="3" height="2" rx="1" fill={eyeColor} />
          <rect x="16.5" y="16" width="3" height="2" rx="1" fill={eyeColor} opacity="0.65" />
          <rect x="20.5" y="16" width="3" height="2" rx="1" fill={eyeColor} opacity="0.4" />
        </>
      ) : state === 'listening' ? (
        <>
          <circle cx="14.2" cy="17" r="2.2" fill={eyeColor} />
          <circle cx="21.8" cy="17" r="2.2" fill={eyeColor} />
        </>
      ) : state === 'speaking' ? (
        <>
          <rect x="12.6" y="15.3" width="3.2" height="3.4" rx="1.2" fill={eyeColor} />
          <rect x="20.2" y="15.3" width="3.2" height="3.4" rx="1.2" fill={eyeColor} />
        </>
      ) : (
        <>
          <circle cx="14.2" cy="17" r="1.8" fill={eyeColor} />
          <circle cx="21.8" cy="17" r="1.8" fill={eyeColor} />
        </>
      )}

      {/* Voice indicator bar */}
      {state === 'speaking' ? (
        <rect x="13" y="23.5" width="10" height="1.8" rx="0.9" fill="#8BD6D2" />
      ) : (
        <line x1="14.5" y1="24.2" x2="21.5" y2="24.2" stroke="#64C2BD" strokeWidth="1.4" strokeLinecap="round" opacity="0.7" />
      )}

      {/* Base collar */}
      <rect x="12" y="29.5" width="12" height="2.6" rx="1.3" fill="#1F4549" stroke="#64C2BD" strokeWidth="1.2" />
    </svg>
  );
}
