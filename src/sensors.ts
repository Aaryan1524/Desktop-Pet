import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { SensorEvent } from "./protocol";

/** Subscribes to Rust sensor events. Returns the unlisten function. */
export function onSensorEvent(handler: (event: SensorEvent) => void): Promise<() => void> {
  return listen<SensorEvent>("sensor", (e) => handler(e.payload));
}

/** Tells sensors whether the pet is doing something that warrants tighter polling. */
export function setActivity(active: boolean): void {
  void invoke("set_activity", { active });
}
