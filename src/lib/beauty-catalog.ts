import { editorialPhotos, type EditorialPhoto } from "./editorial-photography";

export const categories = [
  { slug: "hair", name: "Hair & braids", terms: /hair|braid|twist|loc|silk press|weave/i, image: editorialPhotos.braids, description: "Braids, protective styles and hair styling." },
  { slug: "skin", name: "Skin & beauty", terms: /skin|facial|makeup|lash|brow/i, image: editorialPhotos.lashes, description: "Skin care, makeup, lashes and brows." },
  { slug: "wellness", name: "Body & wellness", terms: /body|wellness|massage|wax/i, image: null, description: "Body care, massage and wellness appointments." },
  { slug: "nails", name: "Nails", terms: /nail|manicure|pedicure/i, image: editorialPhotos.nails, description: "Manicures, pedicures and nail art." },
] as const;

export function categoryForService(name: string, description: string) {
  return categories.find(category => category.terms.test(name)) ??
    categories.find(category => category.terms.test(description));
}

export const lashesFocus = {
  slug: "lashes",
  name: "Lashes",
  description: "Lash services from independent beauty professionals.",
  terms: /\b(?:eyelash(?:es)?|lash(?:es)?|lashlift)\b/i,
  image: editorialPhotos.lashes,
};

const illustrations: [RegExp, EditorialPhoto][] = [
  [/\b(?:locs?|dreadlocks?|sisterlocks?|microlocs?|retwist)\b/i, editorialPhotos.locs],
  [/\b(?:wigs?|lace front|wig install)\b/i, editorialPhotos.wigs],
  [/\b(?:braids?|braiding|cornrows?|knotless|twists?)\b/i, editorialPhotos.braids],
  [/\b(?:nails?|manicure|pedicure|press[- ]ons?)\b/i, editorialPhotos.nails],
  [lashesFocus.terms, editorialPhotos.lashes],
  [/\b(?:makeup|make.up|bridal glam)\b/i, editorialPhotos.makeup],
  [/\b(?:natural hair|hair|silk press|blowout|curl(?:s|y)?|wash and go)\b/i, editorialPhotos.naturalHair],
];

export function illustrationForService(name: string, description: string) {
  const named = illustrations.find(([terms]) => terms.test(name))?.[1];
  if (named) return named;
  if (categoryForService(name, "")?.slug === "wellness") return null;
  return illustrations.find(([terms]) => terms.test(description))?.[1] ?? null;
}
