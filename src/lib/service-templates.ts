import { z } from "zod";

export const serviceTemplates = [
  { id: "knotless", specialty: "braiding", name: "Knotless braids", duration: 240, buffer: 15, braid: true },
  { id: "box-braids", specialty: "braiding", name: "Box braids", duration: 210, buffer: 15, braid: true },
  { id: "cornrows", specialty: "braiding", name: "Cornrows", duration: 120, buffer: 15, braid: true },
  { id: "wig-installation", specialty: "hair_styling", name: "Wig installation", duration: 120, buffer: 20, braid: false },
  { id: "sew-in", specialty: "hair_styling", name: "Sew-in", duration: 180, buffer: 20, braid: false },
  { id: "loc-retwist", specialty: "hair_styling", name: "Loc retwist", duration: 120, buffer: 15, braid: false },
  { id: "natural-style", specialty: "hair_styling", name: "Natural hair styling", duration: 90, buffer: 15, braid: false },
  { id: "classic-lash-set", specialty: "lashes_brows", name: "Classic lash set", duration: 120, buffer: 15, braid: false },
  { id: "blowout", specialty: "hair_styling", name: "Blowout", duration: 60, buffer: 10, braid: false },
  { id: "silk-press", specialty: "hair_styling", name: "Silk press", duration: 120, buffer: 15, braid: false },
  { id: "manicure", specialty: "nails", name: "Manicure", duration: 60, buffer: 10, braid: false },
  { id: "gel-pedicure", specialty: "nails", name: "Gel pedicure", duration: 60, buffer: 10, braid: false },
  { id: "brow-shaping", specialty: "lashes_brows", name: "Brow shaping", duration: 30, buffer: 10, braid: false },
  { id: "lash-fill", specialty: "lashes_brows", name: "Lash fill", duration: 75, buffer: 15, braid: false },
  { id: "event-makeup", specialty: "makeup", name: "Event makeup", duration: 75, buffer: 15, braid: false },
  { id: "bridal-trial", specialty: "makeup", name: "Bridal makeup trial", duration: 90, buffer: 15, braid: false },
] as const;

export type ServiceTemplate = (typeof serviceTemplates)[number];

export const braidSizes = ["Small", "Medium", "Large", "Custom"] as const;
export const braidLengths = ["Shoulder length", "Mid-back length", "Waist length", "Custom length"] as const;
export const hairOptions = ["Client brings hair", "Hair included", "Hair can be added to the quote"] as const;

export const quoteAddOnPrefix = "Ask to add to your quote: ";

function addOnLines(value: string) {
  return [...new Set(value.split(/\r?\n/).map(name => name.trim()).filter(Boolean))];
}

export const menuDetailsInput = z.object({
  addonIds: z.array(z.uuid()).max(12).optional(),
  notes: z.string().trim().max(1200),
  category: z.enum(["braiding", "hair_styling", "nails", "lashes_brows", "makeup", "other"]).optional(),
  preparation: z.string().trim().max(350).optional(),
  bookingRestrictions: z.string().trim().max(350).optional(),
  size: z.enum(braidSizes).optional(),
  length: z.enum(braidLengths).optional(),
  hair: z.enum(hairOptions).optional(),
  addOn: z.string().trim().max(160).refine(value => !value.includes(" · ") && addOnLines(value).length <= 6,
    "Enter up to six add-ons, one per line."),
  addOnMode: z.enum(["included", "quote"]),
});

export type MenuDetails = z.infer<typeof menuDetailsInput>;

export function serviceMenuDescription(details: MenuDetails) {
  const addOns = addOnLines(details.addOn).map(name => details.addOnMode === "included"
    ? `Included add-on: ${name}` : `${quoteAddOnPrefix}${name}`);
  return [details.notes, details.preparation && `Preparation: ${details.preparation}`,
    details.bookingRestrictions && `Booking restrictions: ${details.bookingRestrictions}`,
    details.size && `${details.size} braids`, details.length, details.hair, ...addOns]
    .filter(Boolean).join(" · ");
}
