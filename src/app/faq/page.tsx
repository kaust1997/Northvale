const faqs: [string, string][] = [
  ["Where do you ship?", "Anywhere in Canada. We plan to add more countries later."],
  ["How long does delivery take?", "Each product page shows an estimated delivery window based on the supplier's current processing time and the carrier. Most orders arrive in 3–8 business days. You'll get tracking by email as soon as your order ships."],
  ["How much is shipping?", "A flat $8.99 per order, and free on orders of $75 or more (before tax)."],
  ["Are prices in Canadian dollars?", "Yes. All prices are in CAD. GST/HST and any applicable provincial tax are shown at checkout before you pay. There are no duties or surprise fees at delivery."],
  ["Who ships my order?", "We work with vetted suppliers that ship directly to you, so items in one order can occasionally arrive in separate packages. We'll tell you if that happens."],
  ["What is your return policy?", "Unused items in original condition can be returned within 30 days of delivery. Damaged, defective or wrong items are always covered at no cost to you. See our Returns & Refunds policy for details."],
  ["When will I get my refund?", "We issue refunds as soon as a return is approved. Your bank may take 5–10 business days to show it."],
  ["Can I change or cancel my order?", "Contact us as soon as possible. If your order hasn't been sent to our supplier yet we can change or cancel it. Once it's with the supplier we'll do our best, and you can always return it."],
  ["What if an item is out of stock after I order?", "We'll tell you right away and let you choose: wait for the restock date, pick an alternative, or get a full refund. We never swap in a different product without asking."],
  ["Is my payment secure?", "Payments are processed by our payment provider. We never see or store your full card number."],
  ["Do I need an account?", "No, you can check out as a guest and track your order with your order number and email. An account lets you see all your orders in one place."],
];
export const metadata = { title: "FAQ" };
export default function Faq() {
  const ld = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faqs.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <h1 className="font-serif text-3xl text-pine">Frequently asked questions</h1>
      <div className="mt-6 divide-y divide-stone rounded-xl border border-stone bg-white">
        {faqs.map(([q, a]) => (
          <details key={q} className="group p-5"><summary className="cursor-pointer font-medium marker:text-pine">{q}</summary><p className="mt-2 text-slate/80">{a}</p></details>
        ))}
      </div>
    </div>
  );
}
