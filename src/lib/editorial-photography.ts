export type EditorialPhoto = { src: string; alt: string; position?: string };

function photo(file: string, alt: string, position?: string): EditorialPhoto {
  return { src: `/editorial/favored/${file}.jpg`, alt, position };
}

export const editorialPhotos = {
  heroBraids: photo("01-hero-braids", "Editorial portrait of long braids", "50% 27%"),
  heroNails: photo("02-hero-nails", "Burgundy manicure with gold rings on cream fabric", "50% 52%"),
  heroLashes: photo("03-hero-lashes", "Close-up of an eye with defined lashes", "44% 39%"),
  braids: photo("04-category-braids", "Long braids viewed from behind"),
  locs: photo("05-category-locs", "Profile portrait with locs gathered into a low bun"),
  nails: photo("06-category-nails", "Nail technician shaping a soft pink manicure"),
  lashes: photo("07-category-lashes", "Lash technician applying extensions", "50% 42%"),
  wigs: photo("08-category-wigs", "Editorial portrait with a smooth black bob"),
  braider: photo("09-professional-braider", "A braider sectioning and styling hair", "50% 39%"),
  stylist: photo("10-professional-stylist", "A stylist standing next to a salon chair", "50% 27%"),
  naturalHair: photo("11-category-natural-hair", "Smiling editorial portrait with natural curls"),
  makeup: photo("12-category-makeup", "Makeup artist applying color with a brush"),
  community: photo("13-banner-beauty", "Three women with different hairstyles posing together", "50% 38%"),
  professional: photo("14-banner-professional", "A stylist working with a client in a bright salon", "47% 46%"),
  booking: photo("15-banner-booking", "A woman browsing on her phone in a beauty studio", "43% 34%"),
};
