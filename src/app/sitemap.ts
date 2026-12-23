import type { MetadataRoute } from "next";
import { brand } from "@/content/brand";

const paths = ["/", "/security", "/privacy", "/contact"];

export default function sitemap(): MetadataRoute.Sitemap {
  return paths.map((path) => ({ url: new URL(path, brand.url).href }));
}
