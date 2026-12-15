/** A lightweight decorative grocery basket for the sign-in and family screens. */
export function WelcomeMark() {
  return (
    <div className="mb-5 flex items-center justify-between gap-3" aria-hidden="true">
      <div className="flex items-center gap-2">
        <img src="/favicon.svg" width="32" height="32" alt="" />
        <span className="text-xl font-bold tracking-tight">Shopy</span>
      </div>
      <svg viewBox="0 0 116 74" className="h-16 w-24" fill="none">
        <ellipse cx="60" cy="68" rx="50" ry="4" fill="currentColor" opacity=".08" />
        <g transform="rotate(-23 34 31)">
          <rect x="22" y="1" width="20" height="60" rx="10" fill="#ecad4b" />
          <path d="m22 13 9-4m-9 13 9-4m-9 13 9-4" stroke="#ffe0a3" strokeWidth="4" strokeLinecap="round" />
        </g>
        <path d="M66 31C65 16 75 4 87 2c1 10-5 22-21 29Z" fill="#95bc60" />
        <path d="M72 40c7-21 25-32 36-25-3 15-24 21-36 25Z" fill="#419462" />
        <path d="M62 23c-1-8-4-10-7-13" stroke="#73492c" strokeWidth="3" strokeLinecap="round" />
        <path d="M62 21c-6-5-17-1-17 8 0 11 10 18 17 14 7 4 17-3 17-14 0-9-11-13-17-8Z" fill="#f06452" />
        <path d="m17 37 8 25q1 5 7 5h53q6 0 8-5l7-25Z" fill="#218367" />
        <rect x="11" y="32" width="95" height="9" rx="4.5" fill="#125b48" />
        <path d="M37 48l2 11m11-11 1 11m14-11-1 11m15-11-2 11" stroke="#daeed1" strokeWidth="4" strokeLinecap="round" />
      </svg>
    </div>
  );
}
