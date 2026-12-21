// The product's public name and price, as the marketing pages show them. The
// company behind it (legal pages, invoices) is PLATFORM in
// @leadgen/core/privacy/platform. Testimonials and figures are in lib/proof.ts,
// demo videos in lib/demos.ts. No personal email on the public site: the
// contact form sends to CONTACT_EMAIL (contact/actions.ts).

import { PRODUCT_NAME } from "@leadgen/core/brand";

export { PRODUCT_NAME };

// The one plan. Keep in step with the Stripe price new businesses subscribe
// to (STRIPE_SUBSCRIPTION_PRICE_ID).
//
// We are not VAT registered (2026-12-21), so the price shown is the whole
// price. On registering, change `vat` to say whether VAT is included.
export const PRICE = { monthly: "£49", yearlyPounds: 49 * 12, trialDays: 14, vat: "No VAT to add" };

// The name the public site and sign-up page show: the same one the dashboard
// and emails use, so nobody signs up to one name and hears from another.
export const SITE_NAME = PRODUCT_NAME;
