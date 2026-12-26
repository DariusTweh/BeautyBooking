# Aveeya booking review

The booking wizard uses the purchased Aveeya Next.js components and typography with Favored’s local Supabase sandbox. The public and invite-only booking routes share the wizard. The local app runs at http://127.0.0.1:3000, the origin configured for the sandbox email confirmation callback.

- Open the seeded test profile at http://127.0.0.1:3000/p/desert-braid-studio or search for the full business name **Desert Braid Studio** or professional name **Mara Vale**. Lookup matches the full name case-insensitively. Partial names do not return profiles.
- Local customer and stylist sign-in were exercised through the application with confirmed sandbox accounts. Credentials are in the checkout’s ignored `.local/booking-qa.json`.
- The ignored `.local/aveeya-parity/index.html` compares the four stages at 1440 × 1000 and 390 × 844. The reference is the unmodified purchased template. The Favored side reads actual sandbox service and schedule records.
- A stylist profile supplies a single professional. Days, time slots, and add-ons depend on the chosen service. The review uses the signed-in email and collects optional notes. Submitting it creates a request in the existing booking lifecycle.
- The default Aveeya palette retains the source’s low-contrast labels. The booking route honors the browser’s increased-contrast preference with darker labels and borders.

The comparison is for booking approval. The full Stripe sandbox payment lifecycle and any additional customer route rollout follow that approval.
