export function LogoMark({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="23" fill="#1F3D33" />
      <path d="M24 9 L33 23 H28.5 L35 33 H13 L19.5 23 H15 Z" fill="#F6F3EC" />
      <rect x="22.2" y="33" width="3.6" height="6" rx="1" fill="#B5452B" />
    </svg>
  );
}
export function Logo() {
  return (
    <span className="flex items-center gap-2">
      <LogoMark />
      <span className="font-serif text-2xl tracking-tight text-pine">Northvale</span>
    </span>
  );
}
