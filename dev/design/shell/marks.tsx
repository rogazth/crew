import { useId } from "react";

/** Coloured marks: the brand of the workspace, flags and the apps the search palette names. Drawn by hand, simplified. */

export function BrandMark() {
  return (
    <svg width={8} height={8} viewBox="0 0 8 8" fill="currentColor" aria-hidden>
      <circle cx="4" cy="4" r="3" />
    </svg>
  );
}

const flags = {
  en: (
    <>
      <path fill="#012169" d="M0 0h16v11H0z" />
      <path stroke="#fff" strokeWidth="2.2" d="m0 0 16 11M16 0 0 11" />
      <path stroke="#c8102e" strokeWidth="0.9" d="m0 0 16 11M16 0 0 11" />
      <path stroke="#fff" strokeWidth="3.6" d="M8 0v11M0 5.5h16" />
      <path stroke="#c8102e" strokeWidth="2.1" d="M8 0v11M0 5.5h16" />
    </>
  ),
  de: <><path fill="#222" d="M0 0h16v3.7H0z" /><path fill="#d00" d="M0 3.7h16v3.6H0z" /><path fill="#ffce00" d="M0 7.3h16V11H0z" /></>,
  fr: <><path fill="#002395" d="M0 0h5.4v11H0z" /><path fill="#fff" d="M5.4 0h5.2v11H5.4z" /><path fill="#ed2939" d="M10.6 0H16v11h-5.4z" /></>,
  es: <><path fill="#aa151b" d="M0 0h16v11H0z" /><path fill="#f1bf00" d="M0 2.8h16v5.4H0z" /></>,
};
export type Flag = keyof typeof flags;

export function FlagMark({ of }: { of: Flag }) {
  return <svg className="flag" width={16} height={11} viewBox="0 0 16 11" aria-hidden>{flags[of]}</svg>;
}

type Gradient = (id: string) => string;
const apps = {
  gmail: () => (
    <>
      <path fill="#4285f4" d="M9 4.2 12 2v8.5a.7.7 0 0 1-.7.7H9z" />
      <path fill="#34a853" d="M9 4.2 12 2v3.6L9 8z" />
      <path fill="#fbbc04" d="M9 1.9 10.3 1c.8-.5 1.7 0 1.7 1v1.3L9 5.5z" />
      <path fill="#ff4335" d="M3 4.3 6 6.6l3-2.3V1.9L6 4.1 3 1.9 1.7 1C.9.5 0 1 0 2v8.5c0 .4.3.7.7.7H3z" />
    </>
  ),
  assistant: (ref: Gradient, id: string) => (
    <>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#7a5cff" /><stop offset="1" stopColor="#2f86ff" /></linearGradient>
      <path fill={ref(id)} d="M6 .4c.6 3.5 2.1 5 5.6 5.6-3.5.6-5 2.1-5.6 5.6C5.4 8.1 3.9 6.6.4 6 3.9 5.4 5.4 3.9 6 .4Z" />
    </>
  ),
  clickup: (ref: Gradient, id: string) => (
    <>
      <linearGradient id={`${id}a`}><stop stopColor="#ff02f0" /><stop offset="1" stopColor="#ffc800" /></linearGradient>
      <linearGradient id={`${id}b`}><stop stopColor="#8930fd" /><stop offset="1" stopColor="#49ccf9" /></linearGradient>
      <path fill="none" stroke={ref(`${id}a`)} strokeWidth="2.2" d="M2.2 5.3 6 1.9l3.8 3.4" />
      <path fill="none" stroke={ref(`${id}b`)} strokeWidth="2.2" d="M2 8.2c2.3 2.8 5.7 2.8 8 0" />
    </>
  ),
  hubspot: () => (
    <g fill="none" stroke="#ff7a59">
      <circle cx="8.4" cy="7" r="2.5" strokeWidth="1.6" />
      <path strokeWidth="1" d="M8.4 4.5V1.8M1.5 1.4l5 3.9M6.6 8.8l-2 2" />
      <g fill="#ff7a59" stroke="none"><circle cx="1.5" cy="1.3" r="1.2" /><circle cx="8.4" cy="1.6" r="1.1" /><circle cx="4.5" cy="11" r="0.9" /></g>
    </g>
  ),
  calendar: () => (
    <>
      <path fill="#4285f4" d="M0 0h12v9.2L9.2 12H0z" />
      <path fill="#fff" d="M2.8 2.8h6.4v6.4H2.8z" />
      <path fill="none" stroke="#4285f4" strokeWidth="0.8" d="M4 4.2h1.5v1.7H4.4h1.1v1.9H4M6.9 4.6l1-.5v3.9" />
    </>
  ),
  slack: () => (
    <g strokeWidth="2.5" strokeLinecap="round">
      <path stroke="#36c5f0" d="M1.2 4.4h3.2M4.4 1.2v.01" />
      <path stroke="#2eb67d" d="M7.6 1.2v3.2M10.8 4.4v.01" />
      <path stroke="#ecb22e" d="M7.6 7.6h3.2M7.6 10.8v.01" />
      <path stroke="#e01e5a" d="M4.4 7.6v3.2M1.2 7.6v.01" />
    </g>
  ),
  notion: () => (
    <>
      <path fill="#fff" stroke="#000" strokeWidth="1" strokeLinejoin="round" d="M.7 1.2 8.6.6l2.7 1.9v8.2l-8.7.7L.7 9z" />
      <path fill="none" stroke="#000" strokeWidth="0.9" d="M.8 1.4 2.8 3l8.3-.5M2.8 3v8.2" />
      <path fill="none" stroke="#000" strokeWidth="1.1" d="M4.9 9.6V5l3.7 4.5V4.7" />
    </>
  ),
};
export type App = keyof typeof apps;

export function AppMark({ of }: { of: App }) {
  const id = useId();
  return <svg width={12} height={12} viewBox="0 0 12 12" fill="none" aria-hidden>{apps[of]((ref) => `url(#${ref})`, id)}</svg>;
}
