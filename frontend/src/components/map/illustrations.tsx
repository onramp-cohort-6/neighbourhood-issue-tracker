"use client";

import { useT } from "@/i18n/provider";
import type { Category } from "@/lib/api/types";

type SceneName = "road" | "waste" | "lighting" | "spaces";
const scenes: Partial<Record<Category, SceneName>> = {
  garbage: "waste", sewage: "waste", streetlight: "lighting", fallen_tree: "spaces", graffiti: "spaces", stray_animals: "spaces",
};

export function CityIllustration() {
  return (
    <svg viewBox="0 0 430 190" className="city-illustration" fill="none" aria-hidden="true">
      <circle cx="331" cy="53" r="36" fill="#d9e6b7"/><path d="M0 169h430M25 180h365" stroke="#9cbb9d"/>
      <path d="M50 168V92h65v76M59 92V80h46v12M130 168V60h56v108M142 60V45h32v15M205 168V95h80v73M215 95V79h60v16M304 168V52h57v116M313 52V40h39v12" fill="#e0ebd6" stroke="#759a7b" strokeWidth="1.5"/>
      <path d="M58 107h48m-48 15h48m-48 15h48M142 75h32m-32 17h32m-32 17h32m-32 17h32M216 108h58m-58 17h58m-58 17h58M316 68h32m-32 18h32m-32 18h32m-32 18h32m-32 18h32" stroke="#8dac8c" strokeWidth="5" strokeDasharray="7 7"/>
      <path d="M72 168v-20h20v20m58 0v-24h17v24m77 0v-16h17v16m63 0v-16h16v16" fill="#8ba98b"/>
      <path d="M389 168v-50m0 19-19-17m19 5 16-13M25 167v-30" stroke="#66876b" strokeWidth="3"/>
      <path d="m389 79-27 43h54Z" fill="#96b78b"/><path d="m389 64-20 37h40Z" fill="#aac69b"/><circle cx="25" cy="127" r="16" fill="#abc69d"/>
      <path d="M193 169v-45" stroke="#779b7c" strokeWidth="2"/><path d="M184 128a9 9 0 0 1 18 0" stroke="#779b7c" strokeWidth="2"/><path d="M367 167h43" stroke="#779b7c" strokeWidth="2"/>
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
