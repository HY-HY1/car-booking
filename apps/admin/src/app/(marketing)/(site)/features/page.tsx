import { permanentRedirect } from "next/navigation";

// Features now lives on the home page. Kept so saved and search-engine links land there.
export default function FeaturesMoved() {
  permanentRedirect("/#features");
}
