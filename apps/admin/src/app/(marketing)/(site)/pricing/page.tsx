import { permanentRedirect } from "next/navigation";

// Pricing now lives on the home page. Kept so saved and search-engine links land there.
export default function PricingMoved() {
  permanentRedirect("/#pricing");
}
