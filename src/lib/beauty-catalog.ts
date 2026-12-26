export const categories = [
  { slug: "hair", name: "Hair & braids", terms: /hair|braid|twist|loc|silk press|weave/i, image: "/braids-editorial.jpg", description: "Braids, protective styles and hair styling." },
  { slug: "skin", name: "Skin & beauty", terms: /skin|facial|makeup|lash|brow/i, image: "/aveeya/skin.jpg", description: "Skin care, makeup, lashes and brows." },
  { slug: "wellness", name: "Body & wellness", terms: /body|wellness|massage|wax/i, image: "/aveeya/wellness.jpg", description: "Body care, massage and wellness appointments." },
  { slug: "nails", name: "Nails", terms: /nail|manicure|pedicure/i, image: null, description: "Manicures, pedicures and nail art." },
] as const;

export function categoryForService(name: string, description: string) {
  return categories.find(category => category.terms.test(name)) ??
    categories.find(category => category.terms.test(description));
}
