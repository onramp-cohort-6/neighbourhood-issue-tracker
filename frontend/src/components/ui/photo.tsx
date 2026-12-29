/* eslint-disable @next/next/no-img-element -- Previews are local files, and the API already resizes the rest and signs their links. */
export function Photo(props: React.ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  return <img {...props} alt={props.alt}/>;
}
