import { describe, expect, it } from "vitest";
import { Pacer } from "../main/access-pace";

describe("Pacer", () => {
  it("lets the first fetch from a publisher start at once", () => {
    expect(new Pacer(() => 1000).wait("elsevier")).toBe(0);
  });
  it("spaces fetches from one publisher by a random time within the range", () => {
    let now = 10_000;
    const low = new Pacer(() => now, () => 0);
    low.done("elsevier", { min: 5, max: 7 });
    expect(low.wait("elsevier")).toBe(5000);
    const high = new Pacer(() => now, () => 0.999);
    high.done("elsevier", { min: 5, max: 7 });
    expect(high.wait("elsevier")).toBeGreaterThan(6990);
    expect(high.wait("elsevier")).toBeLessThanOrEqual(7000);
    now += 4000;
    expect(low.wait("elsevier")).toBe(1000);
    now += 4000;
    expect(low.wait("elsevier")).toBe(0);
  });
  it("paces each publisher on its own", () => {
    const pacer = new Pacer(() => 0, () => 0.5);
    pacer.done("elsevier", { min: 5, max: 7 });
    expect(pacer.wait("wiley")).toBe(0);
  });
  it("treats a range given backwards or below zero as its lower bound", () => {
    const pacer = new Pacer(() => 0, () => 0.5);
    pacer.done("x", { min: 3, max: 1 });
    expect(pacer.wait("x")).toBe(3000);
    pacer.done("y", { min: -2, max: -1 });
    expect(pacer.wait("y")).toBe(0);
  });
  it("leaves a publisher alone for a while after it refused, then asks again", () => {
    let now = 0;
    const pacer = new Pacer(() => now);
    pacer.rest("elsevier", 10, "It refused the last request");
    expect(pacer.restingBecause("elsevier")).toBe("It refused the last request");
    expect(pacer.restingBecause("wiley")).toBeUndefined();
    now = 10 * 60_000 + 1;
    expect(pacer.restingBecause("elsevier")).toBeUndefined();
  });
  it("can be told to ask again", () => {
    const pacer = new Pacer(() => 0);
    pacer.rest("elsevier", 10, "x");
    pacer.clear("elsevier");
    expect(pacer.restingBecause("elsevier")).toBeUndefined();
  });
});
