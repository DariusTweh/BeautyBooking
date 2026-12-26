import { z } from "zod";

export const serviceTemplates = [
  { id: "knotless", specialty: "braiding", name: "Knotless braids", duration: 240, buffer: 15, braid: true },
  { id: "box-braids", specialty: "braiding", name: "Box braids", duration: 210, buffer: 15, braid: true },
  { id: "blowout", specialty: "hair_styling", name: "Blowout", duration: 60, buffer: 10, braid: false },
  { id: "manicure", specialty: "nails", name: "Manicure", duration: 60, buffer: 10, braid: false },
  { id: "brow-shaping", specialty: "lashes_brows", name: "Brow shaping", duration: 30, buffer: 10, braid: false },
  { id: "event-makeup", specialty: "makeup", name: "Event makeup", duration: 75, buffer: 15, braid: false },
] as const;

export type ServiceTemplate = (typeof serviceTemplates)[number];

export const braidSizes = ["Small", "Medium", "Large", "Custom"] as const;
export const braidLengths = ["Shoulder length", "Mid-back length", "Waist length", "Custom length"] as const;
export const hairOptions = ["Client brings hair", "Hair included", "Hair can be added to the quote"] as const;

export const menuDetailsInput = z.object({
  notes: z.string().trim().max(1200),
  size: z.enum(braidSizes).optional(),
  length: z.enum(braidLengths).optional(),
  hair: z.enum(hairOptions).optional(),
  addOn: z.string().trim().max(160),
  addOnMode: z.enum(["included", "quote"]),
});

export type MenuDetails = z.infer<typeof menuDetailsInput>;

export function serviceMenuDescription(details: MenuDetails) {
  const addOn = details.addOn && (details.addOnMode === "included"
    ? `Included add-on: ${details.addOn}`
    : `Ask to add to your quote: ${details.addOn}`);
  return [details.notes, details.size && `${details.size} braids`, details.length, details.hair, addOn]
    .filter(Boolean).join(" · ");
}
