import { brand } from "./brand";

/**
 * DRAFT policies. They are written to be accurate for how this system actually works, but they must be
 * reviewed by a Canadian lawyer and completed with the owner's legal entity, address and province before launch.
 */
type Section = [heading: string, paragraphs: string[]];
export const policies: Record<string, { title: string; updated: string; sections: Section[] }> = {
  shipping: {
    title: "Shipping policy", updated: "2026-12-20",
    sections: [
      ["Where we ship", ["We currently ship to addresses in all Canadian provinces and territories. Remote and northern addresses may take longer; the estimate at checkout accounts for this where our carriers provide it."]],
      ["Cost", ["Shipping is a flat $8.99 per order and free for orders of $75 or more before tax. The exact amount is always shown before you pay."]],
      ["Delivery estimates", ["Every product page shows an estimated delivery window. It combines the supplier's current processing time with the carrier's transit time, and it is updated automatically when those change.",
        "Orders are fulfilled by our partner suppliers, who ship directly to you. Items from the same order may arrive in separate packages."]],
      ["Tracking", ["You'll receive tracking details by email as soon as your order ships, and you can follow it any time on our Track order page."]],
      ["Delays and lost parcels", ["If a parcel is significantly delayed or the carrier reports a problem, we contact you proactively. If a parcel is confirmed lost, we will send a replacement or give a full refund — your choice."]],
      ["Duties and taxes", ["Prices are in Canadian dollars. GST/HST and any applicable provincial sales tax are calculated at checkout. You will not be asked to pay duties or brokerage fees on delivery; if a carrier ever charges you, contact us and we'll reimburse you."]],
    ],
  },
  returns: {
    title: "Returns & refunds", updated: "2026-12-20",
    sections: [
      ["30-day returns", ["You can return unused items in their original condition within 30 days of delivery. Start a return on our Returns page or by contacting us."]],
      ["Damaged, defective or wrong items", ["If something arrives damaged, defective, or isn't what you ordered, tell us within 30 days with a photo if you can. We'll send a replacement or a full refund including shipping, and you won't pay for return postage. Sometimes we won't need the item back."]],
      ["Return shipping", ["For change-of-mind returns we'll email instructions and a return address. Return shipping for change-of-mind returns is paid by the customer unless the law in your province says otherwise."]],
      ["Refunds", ["Refunds go back to your original payment method as soon as the return is approved. Your bank may take 5–10 business days to show it. We'll email you at every step."]],
      ["Out-of-stock and backorders", ["If an item becomes unavailable after you order, we'll tell you promptly and you can choose to wait, choose an alternative, or receive a full refund. We will never substitute a different product without your consent."]],
      ["Cancellations", ["You can cancel free of charge any time before your order is sent to our supplier. After that, you can return it under this policy."]],
    ],
  },
  privacy: {
    title: "Privacy policy", updated: "2026-12-20",
    sections: [
      ["Who we are", [`${brand.legalName} ("${brand.name}", "we") operates this store. Our privacy officer can be reached at ${brand.supportEmail}.`]],
      ["What we collect", ["Information you give us: name, email, shipping address, order details, messages to our support team, and your marketing preferences.",
        "Payment information is collected directly by our payment provider. We never receive or store your full card number.",
        "Technical information: basic logs (IP address, browser type, pages visited) used for security and to keep the site working."]],
      ["How we use it", ["To process and deliver your orders, provide customer support, prevent fraud, meet our legal and tax obligations, and — only if you opt in — to send you marketing emails."]],
      ["Who we share it with", ["Only the service providers needed to run the store: the supplier fulfilling your order (name, shipping address, items), shipping carriers, our payment provider, our email provider, and our hosting provider. Some providers may store data outside Canada, including in the United States, where it may be subject to local laws. We do not sell your personal information."]],
      ["AI tools", ["We use AI software to help answer support messages and to analyse aggregated sales trends. Our support assistant can see your order details only to answer your question. Decisions with a significant effect on you, such as refusing a refund or a dispute, are reviewed by a person."]],
      ["Marketing", ["We send marketing emails only if you've given express consent, and every email includes a one-click unsubscribe, in line with Canada's Anti-Spam Legislation (CASL)."]],
      ["Retention", ["We keep order records for as long as needed for tax and accounting purposes (generally six years under Canadian law) and delete or anonymise other information when it's no longer needed."]],
      ["Your rights", ["You can ask to access, correct, or delete your personal information, or withdraw consent, by contacting us. We'll respond within 30 days. You may also contact the Office of the Privacy Commissioner of Canada, or in Quebec, the Commission d'accès à l'information."]],
      ["Security", ["Passwords are stored as one-way hashes, data is encrypted in transit, administrative access requires multi-factor authentication, and every automated action is logged."]],
    ],
  },
  terms: {
    title: "Terms of service", updated: "2026-12-20",
    sections: [
      ["About these terms", [`These terms apply when you use this website or buy from ${brand.name}. By placing an order you agree to them.`]],
      ["Products and pricing", ["We work hard to describe products accurately using information verified with our suppliers. Prices are in Canadian dollars and may change, but the price shown at checkout is the price you pay. If we make an obvious pricing error we'll contact you before shipping and you can cancel for a full refund."]],
      ["Orders", ["Your order is an offer to buy. We accept it when we confirm payment. We may cancel and fully refund an order if an item is unavailable, if we suspect fraud, or if we cannot deliver to your address."]],
      ["Shipping, returns and refunds", ["Our Shipping policy and Returns & refunds policy form part of these terms."]],
      ["Your rights under consumer law", ["Nothing in these terms limits any rights you have under the consumer protection laws of your province or territory."]],
      ["Liability", ["To the extent permitted by law, our liability for any order is limited to the amount you paid for it. This does not apply to liability that cannot be limited by law."]],
      ["Governing law", ["These terms are governed by the laws of the owner's province and the federal laws of Canada that apply there. (To be completed before launch.)"]],
      ["Contact", [`Questions about these terms? Email ${brand.supportEmail}.`]],
    ],
  },
};
