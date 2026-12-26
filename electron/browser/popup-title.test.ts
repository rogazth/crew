import { expect, it } from "vitest";
import { popupTitle } from "./popup-title";

it("says whose a window is before what it calls itself", () => {
  expect(popupTitle("https://accounts.google.com/o/oauth2", "Sign in")).toBe("accounts.google.com: Sign in");
  expect(popupTitle("http://127.0.0.1:4000/x", "Sign in - Google Accounts")).toBe("127.0.0.1:4000: Sign in - Google Accounts");
  expect(popupTitle("https://a.com/", "")).toBe("a.com");
  expect(popupTitle("about:blank", "")).toBe("");
});

it("keeps the end of a long one, and turns nothing around", () => {
  expect(popupTitle(`https://accounts.google.com.${"signin.".repeat(8)}evil.io/`, "x")).toMatch(/^….*signin\.evil\.io: x$/);
  expect(popupTitle("https://a.com/", "\u202Emoc.elgoog")).toBe("a.com: moc.elgoog");
});
