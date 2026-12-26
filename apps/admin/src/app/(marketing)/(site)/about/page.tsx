import { permanentRedirect } from "next/navigation";

// There is no About page yet. Kept so saved and search-engine links land on the home page.
export default function AboutMoved() {
  permanentRedirect("/");
}
