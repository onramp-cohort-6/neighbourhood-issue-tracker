/* eslint-disable @next/next/no-img-element -- Photos are resized data URLs chosen by the user; next/image cannot optimize them. */
export function Photo(props: React.ImgHTMLAttributes<HTMLImageElement> & { alt: string }) {
  return <img {...props} alt={props.alt}/>;
}
