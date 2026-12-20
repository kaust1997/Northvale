import Link from "next/link";
export default function NotFound() {
  return <div className="mx-auto max-w-md px-4 py-20 text-center"><h1 className="font-serif text-3xl text-pine">Page not found</h1><p className="mt-3">That page doesn&apos;t exist or has moved.</p><Link href="/shop" className="btn mt-6">Go to the shop</Link></div>;
}
