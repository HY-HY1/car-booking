// The switch for pricing a car's condition from the customer's photos
// (assess.ts, condition.ts). Off since 2026-12-21: the code is all kept, but
// no photos are sent to be checked and nothing says they are.
//
// While it's off, customers can still add photos for the business to look at,
// and condition levels still work: the owner picks one when adding a booking
// by hand, and online bookings are marked for the price to be confirmed.
//
// To switch it on: set this to true and set ANTHROPIC_API_KEY. The booking
// form, dashboard, docs and privacy notices follow this switch. The marketing
// copy doesn't, so add the claim back there (features-section.tsx,
// how-it-works-sections.tsx, faq.tsx and customise-section.tsx in
// apps/admin/src/components/landing), and tell businesses first that
// Anthropic is a new subprocessor.
export const PHOTO_PRICING: boolean = false;
