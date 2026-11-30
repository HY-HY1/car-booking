import { CalendarDays, Camera, CreditCard, Inbox, Mail, Route, Users, type LucideIcon } from "lucide-react";
import Image, { type StaticImageData } from "next/image";
import featureDeposit from "./feature-deposit.webp";
import featureQuote from "./feature-quote.webp";
import { Section } from "./site-ui";

// The home page's feature highlights: the main tools only, as a bento grid.
// The full list lives on /features. What the "how it works" sections already
// cover (domain, branding, qualification steps) isn't repeated here.
//
// Layout (lg, six columns): the two headline features side by side with a
// screenshot each, then three text-only cards per row, route scheduling
// running double width. On md it's two columns, the odd last card full width.
// The screenshots are dark-mode crops of a real booking (ASCND's booking page,
// Full valet, BMW X5, two extras), both the same shape so the row sits level.

type Feature = {
  icon: LucideIcon;
  title: string;
  text: string;
  shot?: { src: StaticImageData; alt: string };
  span: string;
};

const FEATURES: Feature[] = [
  {
    icon: Camera,
    title: "Instant, accurate quotes",
    text: "Prices set by the car's size, the extras and its condition. Customers add photos, and a car that needs more work is priced for it before you arrive.",
    shot: {
      src: featureQuote,
      alt: "A booking page in dark mode: a BMW X5 picked as a large car, and two extras ticked with their prices",
    },
    span: "lg:col-span-3",
  },
  {
    icon: CreditCard,
    title: "Deposits and payment links",
    text: "Deposits on booking and balances by link, paid straight into your Stripe account. We never take a cut.",
    shot: {
      src: featureDeposit,
      alt: "The booking summary: the service, size and extras adding up to £150, with a £30 deposit to secure the booking",
    },
    span: "lg:col-span-3",
  },
  {
    icon: Mail,
    title: "Emails that send themselves",
    text: "Confirmations, reminders and review requests, sent from your own email address.",
    span: "lg:col-span-2",
  },
  {
    icon: Route,
    title: "Route-aware scheduling",
    text: "Times are only offered when there's room to drive from your last job. Each morning's run sheet gives leave-by times from live traffic, with one tap to Waze or Google Maps.",
    span: "lg:col-span-4",
  },
  {
    icon: Inbox,
    title: "Every lead in one place",
    text: "Enquiries from your booking page and Facebook and Instagram lead forms, tracked until they book.",
    span: "lg:col-span-2",
  },
  {
    icon: CalendarDays,
    title: "A diary that keeps up",
    text: "Drag jobs to move them. Two-way sync with Google Calendar keeps your own plans out of the booking times.",
    span: "lg:col-span-2",
  },
  {
    icon: Users,
    title: "Built for a team",
    text: "Each van with its own hours, and each person with their own login and access.",
    span: "md:col-span-2 lg:col-span-2",
  },
];

export function FeaturesSection() {
  return (
    <Section
      id="features"
      eyebrow="Features"
      title="Everything between the enquiry and the payment"
      intro="The tools that do the admin, so you can get on with the car in front of you."
      link={["See every feature", "/features"]}
      center
    >
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-6">
        {FEATURES.map(({ icon: Icon, title, text, shot, span }) => (
          <li
            key={title}
            className={`flex flex-col rounded-xl border border-(--line) bg-(--soft) p-6 transition-colors hover:border-(--accent)/30 ${span}`}
          >
            <span className="flex size-10 items-center justify-center rounded-lg border border-(--line) bg-(--bg)">
              <Icon aria-hidden className="size-5 text-(--accent)" />
            </span>
            <h3 className="mt-5 text-lg font-semibold tracking-tight">{title}</h3>
            <p className="mt-2 text-sm text-pretty text-(--muted)">{text}</p>
            {shot && (
              // Pinned to the card's foot, so both screenshots in the row end level.
              <div className="mt-auto pt-6">
                <div className="overflow-hidden rounded-lg border border-(--line)">
                  <Image
                    src={shot.src}
                    alt={shot.alt}
                    sizes="(min-width: 1152px) 33rem, (min-width: 768px) 50vw, 100vw"
                    placeholder="blur"
                    className="h-auto w-full"
                  />
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}
