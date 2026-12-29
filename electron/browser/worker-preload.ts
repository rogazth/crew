import { contextBridge } from "electron";
import { closeSockets } from "./worker-sockets";

contextBridge.executeInMainWorld({ func: closeSockets });
