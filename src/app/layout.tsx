import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "./globals.css";
import { Logo } from "@/components/Logo";
import { brand } from "@/lib/brand";
import { readCart } from "@/lib/cart";
import { getSettings } from "@/lib/controls";
import { currentCustomer } from "@/lib/auth";
import { listCategories } from "@/lib/catalog";

export const metadata: Metadata = {
  title: { default: `${brand.name} — ${brand.tagline}`, template: `%s | ${brand.name}` },
  description: "Useful, well-made home essentials shipped across Canada. Prices in CAD, real delivery estimates and 30-day returns.",
};
export const viewport: Viewport = { themeColor: brand.colors.pine };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [cart, s, me, cats] = await Promise.all([readCart(), getSettings(), currentCustomer(), listCategories()]);
  const count = cart.reduce((a, l) => a + l.qty, 0);
  const testMode = s.mode.payments !== "live";
  return (
    <html lang="en-CA">
      <body className="flex min-h-screen flex-col antialiased">
        {testMode && (
          <div className="bg-maple px-4 py-1.5 text-center text-sm text-white">
            Test mode: this store is not taking real orders. Payments, suppliers and emails are simulated.
          </div>
        )}
        <header className="border-b border-stone bg-birch/95 backdrop-blur">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4">
            <Link href="/" aria-label={`${brand.name} home`}><Logo /></Link>
            <nav className="hidden gap-6 text-sm md:flex">
              <Link href="/shop" className="hover:text-pine">Shop all</Link>
              {cats.slice(0, 3).map((c) => <Link key={c.slug} href={`/shop/${c.slug}`} className="hover:text-pine">{c.name}</Link>)}
            </nav>
            <div className="flex items-center gap-4 text-sm">
              <Link href="/track" className="hidden sm:inline hover:text-pine">Track order</Link>
              <Link href={me ? "/account" : "/account/login"} className="hover:text-pine">{me ? "Account" : "Sign in"}</Link>
              <Link href="/cart" className="rounded-full bg-pine px-3 py-1.5 text-birch">Cart ({count})</Link>
            </div>
          </div>
          <nav className="flex gap-4 overflow-x-auto px-4 pb-3 text-sm md:hidden">
            <Link href="/shop" className="shrink-0">Shop all</Link>
            {cats.map((c) => <Link key={c.slug} href={`/shop/${c.slug}`} className="shrink-0">{c.name}</Link>)}
            <Link href="/track" className="shrink-0">Track order</Link>
          </nav>
        </header>
        {s.pause.orders && (
          <div className="bg-stone px-4 py-2 text-center text-sm">We&apos;ve paused new orders for a short while. Existing orders are unaffected.</div>
        )}
        <main className="flex-1">{children}</main>
        <footer className="mt-16 bg-pine text-birch/90">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 text-sm sm:grid-cols-2 md:grid-cols-4">
            <div>
              <p className="font-serif text-xl text-birch">{brand.name}</p>
              <p className="mt-2 text-birch/70">{brand.tagline}</p>
            </div>
            <div className="space-y-2">
              <p className="font-medium text-birch">Shop</p>
              {cats.map((c) => <Link key={c.slug} href={`/shop/${c.slug}`} className="block hover:underline">{c.name}</Link>)}
            </div>
            <div className="space-y-2">
              <p className="font-medium text-birch">Help</p>
              <Link href="/track" className="block hover:underline">Track an order</Link>
              <Link href="/returns" className="block hover:underline">Start a return</Link>
              <Link href="/faq" className="block hover:underline">FAQ</Link>
              <Link href="/contact" className="block hover:underline">Contact us</Link>
            </div>
            <div className="space-y-2">
              <p className="font-medium text-birch">Company</p>
              <Link href="/about" className="block hover:underline">About us</Link>
              <Link href="/policies/shipping" className="block hover:underline">Shipping policy</Link>
              <Link href="/policies/returns" className="block hover:underline">Returns &amp; refunds</Link>
              <Link href="/policies/privacy" className="block hover:underline">Privacy policy</Link>
              <Link href="/policies/terms" className="block hover:underline">Terms of service</Link>
            </div>
          </div>
          <p className="border-t border-birch/15 py-4 text-center text-xs text-birch/60">© {new Date().getFullYear()} {brand.name}. Prices in Canadian dollars.</p>
        </footer>
      </body>
    </html>
  );
}
