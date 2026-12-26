import { permanentRedirect } from "next/navigation";

// How it works now lives on the home page. Kept so saved and search-engine links land there.
export default function HowItWorksMoved() {
  permanentRedirect("/#how");
}
