import { Renderer } from "./renderer";
import { onSensorEvent, setActivity } from "./sensors";

window.addEventListener("DOMContentLoaded", () => {
  const canvas = document.querySelector<HTMLCanvasElement>("#pet-canvas");
  if (!canvas) throw new Error("#pet-canvas not found");

  const renderer = new Renderer(canvas);
  renderer.setActivityListener(setActivity);
  renderer.start();

  onSensorEvent((event) => {
    if (event.kind !== "CursorMoved") return;
    renderer.setEyeTarget(event.x, event.y);
  });
});
