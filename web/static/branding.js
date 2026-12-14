export function picture(element, key) {
  if (!element || element.dataset.cover === (key || "")) return;
  element.dataset.cover = key || "";
  if (!key) {
    element.style.removeProperty("background-image");
    return;
  }
  const path = "/api/studio/image?path=" + encodeURIComponent(key);
  element.style.backgroundImage =
    'url("' + path + '"), url("/static/sala.jpg")';
}
