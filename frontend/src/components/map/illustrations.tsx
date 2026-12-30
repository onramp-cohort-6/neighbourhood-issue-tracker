"use client";

import { useT } from "@/i18n/provider";
import type { Category } from "@/lib/api/types";

type SceneName = "road" | "waste" | "lighting" | "spaces";
const scenes: Partial<Record<Category, SceneName>> = {
  garbage: "waste", sewage: "waste", streetlight: "lighting", fallen_tree: "spaces", graffiti: "spaces", stray_animals: "spaces",
};

/**
 * The town on the welcome banner. Drawn with the theme's own colours (styles/resident.css,
 * `.town-art`), so it follows the municipality's colour and the dark mode.
 */
export function TownIllustration() {
  return (
    <svg viewBox="0 0 520 220" className="town-art" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <circle className="art-sun" cx="430" cy="52" r="30"/>
      <path className="art-cloud" d="M96 52a16 16 0 0 1 31-5 13 13 0 0 1 20 11H92a9 9 0 0 1 4-6Zm210-22a13 13 0 0 1 25-4 11 11 0 0 1 17 9h-46a8 8 0 0 1 4-5Z"/>
      <path className="art-hill-far" d="M0 150c60-42 130-52 200-26 60-40 150-46 220-8 40-18 76-14 100 0v104H0Z"/>
      {/* Houses, a tower and a dome on the hill */}
      <g className="art-wall">
        <rect x="262" y="96" width="46" height="62"/><rect x="316" y="78" width="30" height="80"/><rect x="352" y="104" width="54" height="54"/>
        <rect x="412" y="116" width="40" height="42"/><rect x="222" y="118" width="36" height="40"/><path d="M366 104a13 13 0 0 1 26 0Z"/>
      </g>
      <g className="art-roof">
        <path d="m258 98 27-20 27 20Zm50-22 23-22 23 22Zm100 42 24-18 24 18Zm-190 2 22-17 22 17Z"/><path d="M377 84h4v8h-4Z"/>
      </g>
      <g className="art-window">
        <path d="M272 108h9v12h-9Zm16 0h9v12h-9Zm-16 22h9v12h-9Zm16 0h9v12h-9Zm37-40h10v14h-10Zm0 26h10v14h-10Zm40 6h9v12h-9Zm17 0h9v12h-9Zm37 6h9v11h-9Zm-190 0h9v11h-9Z"/>
        <circle cx="331" cy="70" r="4"/>
      </g>
      <path className="art-hill" d="M0 172c70-30 150-34 230-14 90-26 190-22 290 6v56H0Z"/>
      {/* Trees */}
      <g className="art-trunk"><path d="M468 196v-52h6v52Zm-378 0v-40h5v40Zm52 0v-30h5v30Z"/></g>
      <g className="art-tree">
        <circle cx="471" cy="122" r="32"/><circle cx="447" cy="140" r="20"/><circle cx="494" cy="140" r="20"/>
        <circle cx="92" cy="140" r="22"/><circle cx="144" cy="156" r="16"/>
      </g>
      <g className="art-tree-light"><circle cx="463" cy="112" r="13"/><circle cx="86" cy="133" r="9"/></g>
      {/* A bench and a street lamp */}
      <g className="art-line">
        <path d="M196 196v-78m0 0c0-10 16-10 16 0"/><path d="M246 178h68m-68 9h68m-60-9v18m52-18v18m-60-28h68"/>
      </g>
      <circle className="art-lamp" cx="212" cy="121" r="5"/>
      <path className="art-ground" d="M0 196h520v24H0Z"/>
    </svg>
  );
}

/** The small scene on the "How Baladi works" card. */
export function HowItWorksArt() {
  return (
    <svg viewBox="0 0 200 62" className="town-art" aria-hidden="true">
      <path className="art-hill-far" d="M0 44c40-18 80-20 120-6 30-12 56-10 80 0v24H0Z"/>
      <g className="art-trunk"><path d="M38 56V34h3v22Zm26 0V26h3v30Zm26 0V38h3v18Z"/></g>
      <g className="art-tree"><circle cx="39" cy="28" r="11"/><circle cx="65" cy="20" r="13"/><circle cx="91" cy="32" r="10"/></g>
      <g className="art-wall"><rect x="128" y="28" width="26" height="28"/><rect x="158" y="36" width="20" height="20"/></g>
      <g className="art-roof"><path d="m125 29 16-12 16 12Zm31 8 12-9 12 9Z"/></g>
      <path className="art-ground" d="M0 56h200v6H0Z"/>
    </svg>
  );
}

function Scene({ name }: { name: SceneName }) {
  if (name === "waste") return <><rect x="255" y="134" width="87" height="91" rx="6" fill="#577b69"/><path d="M247 135h102m-80 6 5 70m23-70v70m23-70-5 70" stroke="#365c4c" strokeWidth="8"/><path d="m263 123 23-21 23 17 21-10 15 23" fill="#e3dfce"/><ellipse cx="362" cy="224" rx="27" ry="18" fill="#5a6b62"/><ellipse cx="229" cy="231" rx="23" ry="15" fill="#e4ddc5"/><circle cx="269" cy="228" r="7" fill="#3d4f47"/><circle cx="326" cy="224" r="7" fill="#3d4f47"/></>;
  if (name === "lighting") return <><path d="M320 223V58q0-20 25-20h35" fill="none" stroke="#44595a" strokeWidth="9"/><path d="M358 37h44v13h-44Z" fill="#607877"/><path d="M100 234V88q0-20 25-20h25" fill="none" stroke="#6c8180" strokeWidth="7"/></>;
  if (name === "spaces") return <><path d="M174 214v-90m0 35-30-30m30 10 31-30" stroke="#657b5b" strokeWidth="10"/><circle cx="171" cy="103" r="52" fill="#799a6e"/><circle cx="207" cy="119" r="31" fill="#88a87b"/><path d="M315 184h121m-121 15h121M330 196v34m89-34v30" stroke="#746f54" strokeWidth="10"/></>;
  return <><path d="m240 251 35-30 68-7 39 18-12 32-67 13-58-12Z" fill="#626b67"/><path d="m254 248 27-15 57-9 27 11-14 18-49 9Z" fill="#747e76"/><path d="m245 222-15-11m105 5 11-15m25 45 21 11m-88 16-4 17" stroke="#5f6964" strokeWidth="3"/></>;
}

/** Stands in for the resident's photo, which is not public because it can identify someone. */
export function IssueArtwork({ category }: { category: Category }) {
  const t = useT();
  const scene = scenes[category] ?? "road";
  const lighting = scene === "lighting";
  return (
    <svg viewBox="0 0 600 300" className="issue-art" role="img" aria-label={t("artwork.alt", { category: t(`category.${category}`) })}>
      <rect width="600" height="300" fill={lighting ? "#c3ced2" : "#d7ded8"}/><rect y="172" width="600" height="128" fill="#afb4ae"/>
      <path d="M0 25h135v161H0M150 0h157v177H150M325 43h140v140H325M485 14h115v168H485" fill={lighting ? "#839394" : "#b8c1b6"}/>
      <path d="M15 43h100m-100 42h100m-100 42h100m61-108h110m-110 45h110m-110 45h110m61-44h100m-100 43h100m-100 43h100m59-114h80m-80 44h80m-80 44h80" stroke={lighting ? "#657d7f" : "#8e9d91"} strokeWidth="19" strokeDasharray="20 15"/>
      <path d="M0 223 600 180v120H0Z" fill="#838c88"/><path d="m0 217 600-43v22L0 246Z" fill="#c6c9bd"/><path d="m0 239 600-44" stroke="#e2e1d6" strokeWidth="4"/>
      <Scene name={scene}/>
      <rect x="16" y="264" width="119" height="22" rx="4" fill="#ffffffb8"/>
      <text x="26" y="279" fontFamily="Arial" fontSize="11" fill="#40544a" style={{ direction: "ltr" }}>{t("artwork.sample")}</text>
    </svg>
  );
}
