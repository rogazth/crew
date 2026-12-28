import { create } from "zustand";
import browser from "../assets/things/before/browser.svg";
import chats from "../assets/things/before/chat.svg";
import laptop from "../assets/things/before/laptop.svg";
import library from "../assets/things/before/library.svg";
import routines from "../assets/things/before/routine.svg";
import server from "../assets/things/before/server.svg";
import services from "../assets/things/before/service.svg";
import terminal from "../assets/things/before/terminal.svg";
import usage from "../assets/things/before/usage.svg";

/** Which pictures things have: the ones before, the new ones where there were pictures, or the new ones in the sidebar as well. All are there for the
 *  person to choose: the others go, and with them this, ThingsLook, assets/things/before and where they are used. */
export type ThingsLook = "now" | "new" | "sidebar";

export const useThingsLook = create<{ look: ThingsLook }>()(() => ({ look: "sidebar" }));

const BEFORE = { browser, chats, laptop, library, routines, server, services, terminal, usage };

export const usePictures = <T>(pictures: T) => useThingsLook((state) => (state.look === "now" ? BEFORE : pictures));
export const useInSidebar = () => useThingsLook((state) => state.look === "sidebar");
