/** Empty-state mascot from the Sky Floating dashboard mock. */
export function CoinMascot({
  size = 84,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={`coin-mascot ${className}`}
      aria-hidden
    >
      <ellipse cx="50" cy="95" rx="26" ry="4" fill="rgba(0,0,0,.14)" />
      <g className="coin-mascot-arm" style={{ transformOrigin: '86px 62px' }}>
        <path
          d="M86 62 Q99 56 96 40"
          stroke="#e0a800"
          strokeWidth="7"
          strokeLinecap="round"
          fill="none"
        />
        <circle
          cx="96"
          cy="38"
          r="6"
          fill="#ffd23f"
          stroke="#e0a800"
          strokeWidth="3"
        />
      </g>
      <path
        d="M14 62 Q4 66 6 78"
        stroke="#e0a800"
        strokeWidth="7"
        strokeLinecap="round"
        fill="none"
      />
      <circle
        cx="50"
        cy="52"
        r="40"
        fill="#ffd23f"
        stroke="#e0a800"
        strokeWidth="5"
      />
      <circle
        cx="50"
        cy="52"
        r="32"
        fill="none"
        stroke="#f2b705"
        strokeWidth="2.5"
        strokeDasharray="4 5"
      />
      <path
        d="M26 34 Q32 24 44 22"
        stroke="#fff"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
        opacity=".7"
      />
      <text
        x="50"
        y="38"
        textAnchor="middle"
        fontSize="11"
        fontWeight="800"
        fill="#b57e00"
      >
        ₹
      </text>
      <ellipse
        className="coin-mascot-eye"
        cx="38"
        cy="53"
        rx="5"
        ry="7"
        fill="#3a2a00"
      />
      <ellipse
        className="coin-mascot-eye"
        cx="62"
        cy="53"
        rx="5"
        ry="7"
        fill="#3a2a00"
      />
      <circle cx="30" cy="65" r="5" fill="#ff8f7a" opacity=".7" />
      <circle cx="70" cy="65" r="5" fill="#ff8f7a" opacity=".7" />
      <path
        d="M40 66 Q50 78 60 66"
        stroke="#3a2a00"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}
