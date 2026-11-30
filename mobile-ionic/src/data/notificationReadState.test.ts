import { expect, it } from "vitest";
import { createNotificationReadState } from "./notificationReadState";
it("undoes only its own reads, preserving subsequent reads and new messages", () => {
  const state = createNotificationReadState([
    { id: "a", read: false, type: "raid", message: "A", time: "now" },
    { id: "b", read: false, type: "raid", message: "B", time: "now" },
  ]);
  const undo = state.readAll();
  state.read("b");
  state.add({ id: "c", read: false, type: "raid", message: "C", time: "now" });
  undo();
  expect(state.getSnapshot().map((n) => n.read)).toEqual([false, true, false]);
  state.read("a");
  undo();
  expect(state.getSnapshot()[0].read).toBe(true);
});
