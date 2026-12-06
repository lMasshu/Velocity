import { afterEach, describe, expect, it } from "vitest";
import { elasticOffset, installElasticScroll } from "./elasticScroll";

/** Fausse page Ionic : un contenu plus haut que l'écran, à son premier élément. */
function fakePage() {
  const content = document.createElement("ion-content");
  const scroller = document.createElement("div");
  scroller.className = "inner-scroll";
  scroller.style.overflowY = "auto";
  content.attachShadow({ mode: "open" }).append(scroller);
  Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
  Object.defineProperty(scroller, "clientHeight", { value: 500 });
  const inner = document.createElement("div");
  content.append(inner);
  document.body.append(content);
  return { content, inner, scroller };
}

/** touche(clientY) → événement tactile annulable qui remonte jusqu'à la page. */
function touch(type: string, target: Element, clientY: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: [{ clientX: 0, clientY }],
  });
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("défilement élastique", () => {
  it("amortit l'étirement d'un contenu tiré au-delà de son bord", () => {
    expect(elasticOffset(0)).toBe(0);
    // Le contenu suit le doigt, mais moins vite.
    expect(elasticOffset(40)).toBeGreaterThan(0);
    expect(elasticOffset(40)).toBeLessThan(40);
    // La résistance augmente : on approche de la butée sans l'atteindre.
    expect(elasticOffset(200)).toBeGreaterThan(elasticOffset(40));
    expect(elasticOffset(200)).toBeLessThan(72);
    // Tirer de l'autre côté étire dans l'autre sens, autant.
    expect(elasticOffset(-40)).toBe(-elasticOffset(40));
  });

  it("étire la page en haut, puis la relâche au doigt levé", () => {
    const { inner, scroller } = fakePage();
    const stop = installElasticScroll();

    touch("touchstart", inner, 100);
    const move = touch("touchmove", inner, 200);

    expect(move.defaultPrevented).toBe(true);
    expect(scroller.style.transform).toMatch(/^translate3d\(0, [\d.]+px, 0\)$/);

    touch("touchend", inner, 200);
    expect(scroller.style.transform).toBe("");
    stop();
  });

  it("laisse le geste à un rail qui a déjà pris la touche", () => {
    const { inner, scroller } = fakePage();
    const stop = installElasticScroll();
    // Un rail horizontal appelle preventDefault avant l'écouteur de page.
    inner.addEventListener("touchmove", (event) => event.preventDefault());

    touch("touchstart", inner, 100);
    touch("touchmove", inner, 200);

    expect(scroller.style.transform).toBe("");
    stop();
  });

  it("étire la liste imbriquée sous le doigt plutôt que la page", () => {
    const { inner, scroller } = fakePage();
    const list = document.createElement("div");
    list.style.overflowY = "auto";
    Object.defineProperty(list, "scrollHeight", { value: 800 });
    Object.defineProperty(list, "clientHeight", { value: 300 });
    const row = document.createElement("div");
    list.append(row);
    inner.append(list);
    const stop = installElasticScroll();

    touch("touchstart", row, 100);
    touch("touchmove", row, 200);

    expect(list.style.transform).toMatch(/^translate3d\(0, [\d.]+px, 0\)$/);
    expect(scroller.style.transform).toBe("");
    stop();
  });

  it("laisse un champ de saisie garder son défilement", () => {
    const { inner, scroller } = fakePage();
    const field = document.createElement("textarea");
    inner.append(field);
    const stop = installElasticScroll();

    touch("touchstart", field, 100);
    touch("touchmove", field, 200);

    expect(scroller.style.transform).toBe("");
    stop();
  });
});
