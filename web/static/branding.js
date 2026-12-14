import { $, imageURL } from "./core.js";

const previews = new WeakMap();
export async function picture(element, key) {
  if (!element) return;
  const previous = previews.get(element);
  if (previous?.key === key) return;
  const entry = { key, url: "" };
  previews.set(element, entry);
  if (previous?.url) URL.revokeObjectURL(previous.url);
  element.style.removeProperty("background-image");
  if (!key) return;
  try {
    const url = await imageURL(key);
    if (previews.get(element) !== entry) {
      URL.revokeObjectURL(url);
      return;
    }
    entry.url = url;
    element.style.backgroundImage = 'url("' + url + '")';
  } catch {
    if (previews.get(element) !== entry) return;
    element.style.removeProperty("background-image");
  }
}
