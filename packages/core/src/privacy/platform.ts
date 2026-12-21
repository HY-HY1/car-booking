import { PHOTO_PRICING } from "../booking/photo-pricing";

// Who is who, and who else touches the data. Shared by the privacy notice on
// every booking page, ASCND's own policies and the data processing terms, so
// they can't drift apart.
//
// ASCND's own details come from the root .env.local (public vars, so both
// apps can show them). Until they're set the pages say "ASCND" and show no
// address or ICO number; fill them in before taking real customers.

export const PLATFORM = {
  name: process.env.NEXT_PUBLIC_LEGAL_NAME || "ASCND",
  address: process.env.NEXT_PUBLIC_LEGAL_ADDRESS || null,
  companyNumber: process.env.NEXT_PUBLIC_COMPANY_NUMBER || null,
  icoRegistration: process.env.NEXT_PUBLIC_ICO_NUMBER || null,
  privacyEmail: process.env.NEXT_PUBLIC_PRIVACY_EMAIL || null,
};

// Bump when the terms or data processing terms change in a way owners must
// re-accept. Stored on the tenant at signup.
export const TERMS_VERSION = "2026-10-23";

export type Subprocessor = { name: string; does: string; data: string };

// Companies that process personal data on the platform's behalf. Add to this
// list (and tell customers) before switching on a new one, such as an email
// or WhatsApp provider or an AI model.
export const SUBPROCESSORS: Subprocessor[] = [
  {
    name: "Supabase",
    does: "Database, file storage and sign-in",
    data: "Everything entered in bookings and the dashboard, including photos",
  },
  {
    name: "Vercel",
    does: "Hosting for the booking pages and dashboard",
    data: "Requests to the sites, including IP addresses in server logs",
  },
  {
    name: "Stripe",
    does: "Card payments and subscription billing",
    data: "Name, email and payment details for deposits and subscriptions. Card numbers go straight to Stripe and are never seen by the business or the platform",
  },
  {
    name: "Resend",
    does: "Sends booking confirmations, reminders and alerts by email",
    data: "Name, email address and booking details in each message",
  },
  {
    name: "Google (Maps)",
    does: "Drive times between jobs for the business's day route",
    data: "Job addresses and postcodes, with no names or contact details",
  },
  {
    name: "Google (Calendar)",
    does: "Puts jobs in the business's own Google Calendar, and reads when it's busy, if the business connects one",
    data: "Each job's customer name, phone, email, address, car and notes. Only the times of the business's other events are read",
  },
  {
    name: "Google (Business Profile)",
    does: "Shows the business's Google reviews in its dashboard and posts its replies, if the business connects it",
    data: "Reviewers' public Google names, photos and reviews. Nothing about customers is sent to Google",
  },
  {
    name: "Meta (Facebook and Instagram)",
    does: "Brings in enquiries from the business's own Facebook and Instagram lead forms, if the business connects them",
    data: "Whatever the person filled in on the business's lead form, usually name, email, phone and answers to its questions. Nothing is sent to Meta",
  },
  {
    name: "postcodes.io",
    does: "Postcode lookups for service area and travel time",
    data: "Postcodes only, with no name or contact details",
  },
  // Only while photos are sent to be checked.
  ...(PHOTO_PRICING
    ? [
        {
          name: "Anthropic",
          does: "Checks photos of the car to work out its condition for the quote",
          data: "The photos the customer adds while booking, with no name or contact details",
        },
      ]
    : []),
];
