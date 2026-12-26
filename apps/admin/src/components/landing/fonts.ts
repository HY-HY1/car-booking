import { Inter } from "next/font/google";

// The marketing site and sign-up page (app/(marketing)/(site)/site.css): one plain
// sans, until the new brand picks its type.
const sans = Inter({ subsets: ["latin"], variable: "--font-sans" });
export const siteFont = sans.variable;
