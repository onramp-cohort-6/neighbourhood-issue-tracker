/**
 * A label for a Leaflet tooltip or pop-up. Leaflet reads a string as HTML, and a name is
 * a person's text, so it goes in as the text of an element and can never run as markup.
 */
export function textLabel(text: string) {
  const label = document.createElement("span");
  label.textContent = text;
  return label;
}
