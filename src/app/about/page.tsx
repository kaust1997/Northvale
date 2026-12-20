import { brand } from "@/lib/brand";
export const metadata = { title: "About us" };
export default function About() {
  return (
    <div className="prose-nv mx-auto max-w-2xl px-4 py-12">
      <h1 className="font-serif text-3xl text-pine">About {brand.name}</h1>
      <p className="mt-4">{brand.name} is a Canadian online shop for practical home essentials: kitchen tools, storage, and the things that make winter easier. We keep our range small and only list products we can describe accurately and deliver reliably.</p>
      <h2>How we work</h2>
      <p>We partner with vetted suppliers who ship directly to you. That lets us keep prices fair without holding a warehouse full of stock. It also means we&apos;re upfront about it: delivery estimates on every product page come from our suppliers&apos; real processing and carrier times, and we update them if anything changes.</p>
      <p>We use software, including AI tools, to keep stock levels, prices and order updates current around the clock. People set the rules it follows and review anything unusual — refunds above a set amount, safety concerns, and disputes always go to a person.</p>
      <h2>Our promise</h2>
      <ul>{brand.promises.map((p) => <li key={p}>{p}</li>)}</ul>
      <p>We will never post fake reviews, invent discounts or make claims we can&apos;t back up. If we get something wrong, tell us and we&apos;ll fix it.</p>
    </div>
  );
}
