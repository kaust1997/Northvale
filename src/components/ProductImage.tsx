/** Placeholder artwork until supplier-licensed photos are imported. Never uses unlicensed images. */
const palettes = [["#1F3D33", "#E4DFD4"], ["#3D6E8A", "#F6F3EC"], ["#B5452B", "#F6F3EC"], ["#2B2F33", "#E4DFD4"]];
export function ProductImage({ title, images, className = "" }: { title: string; images?: { url: string; alt: string }[]; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- supplier images are already sized
  if (images?.length) return <img src={images[0].url} alt={images[0].alt} className={`aspect-square w-full rounded-lg object-cover ${className}`} />;
  const h = [...title].reduce((a, c) => a + c.charCodeAt(0), 0);
  const [bg, fg] = palettes[h % palettes.length];
  const initials = title.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).slice(0, 2).map((w) => w[0]).join("");
  return (
    <div role="img" aria-label={`${title} (sample image)`} className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg ${className}`} style={{ background: bg }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full opacity-15"><path d="M0 80 L25 45 L45 70 L65 35 L100 80 V100 H0 Z" fill={fg} /></svg>
      <span className="font-serif text-5xl" style={{ color: fg }}>{initials}</span>
      <span className="absolute bottom-2 right-2 rounded bg-black/30 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-white">Sample image</span>
    </div>
  );
}
