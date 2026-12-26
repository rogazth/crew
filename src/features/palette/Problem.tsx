/** Why what was picked could not be done. */
export function Problem({ children }: { children: string }) {
  return (
    <p role="alert" className="px-4 py-2.5 text-label wrap-anywhere text-bad">
      {children}
    </p>
  );
}
