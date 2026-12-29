// The list as it was left, on screen before the page has any code of its own or has asked for anything (src/shell/phone/lastList.ts, which keeps it and
// takes it away). It is only looked at. Not over what the page is loaded again on, if that is not the list.
try {
  const { name, wide, html } = JSON.parse(localStorage.getItem("crew:last-list"));
  if (name === document.querySelector('meta[name="crew-release"]').content && wide === innerWidth && !(history.state?.way?.length > 1)) {
    document.documentElement.setAttribute("data-phone", "");
    const last = document.createElement("div");
    last.id = "last-list";
    last.inert = true;
    last.ariaHidden = "true";
    last.innerHTML = html;
    document.body.append(last);
  }
} catch {
  // None was kept.
}
