/** Single source of truth for brand details. Rename the business here. */
export const brand = {
  name: "Northvale",
  legalName: "Northvale Goods (operating name — register before launch)",
  tagline: "Useful things for Canadian homes, honestly sold.",
  supportEmail: "support@northvale.example",   // replace with a real mailbox on your domain
  domain: "northvale.example",
  country: "Canada",
  currency: "CAD",
  colors: {
    pine: "#1F3D33",      // primary
    birch: "#F6F3EC",     // background
    maple: "#B5452B",     // accent / calls to action
    slate: "#2B2F33",     // text
    lake: "#3D6E8A",      // links / info
  },
  promises: [
    "Prices in CAD with taxes shown before you pay",
    "Real delivery estimates, updated from the supplier",
    "30-day returns on unused items",
    "A real person reviews anything our assistant can't resolve",
  ],
} as const;
