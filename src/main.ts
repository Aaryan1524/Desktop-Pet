import { Renderer } from "./renderer";

window.addEventListener("DOMContentLoaded", () => {
  const canvas = document.querySelector<HTMLCanvasElement>("#pet-canvas");
  if (!canvas) throw new Error("#pet-canvas not found");
  new Renderer(canvas).start();
});
