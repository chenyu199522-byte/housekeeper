import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import ReminderHome from "./ReminderHome";
import type { CalendarEvent, User } from "../types";
import { takeNavigation } from "../services/navigation";
import { dueReferences, orderedDueItems } from "../services/reminderTimeline";
import { createOccurrences } from "../services/calendarRecurrence";
import { localDateKey } from "../services/localDate";
import { dateShift } from "../services/ub-ledger/view";

const today = localDateKey();
const user: User = {
  id: "local-test", username: "demo",
  financeReminders: [
    {id: "daily", text: "检查报价", date: today},
    {id: "outside", text: "上期报价", date: dateShift(today, -40), completedAt: today},
  ],
  reminderBoard: {
    countdowns: [{id:"board-1", title:"换证", date:today, time:"", repeat:"daily", pinned:false}],
  },
  financeAccounts: [{id:"card", name:"测试卡", accountType:"credit", repaymentDay:15, active:true, openingBalanceCents:0, openingDate:"2024-01-01"}],
};
function event(id: string, day: string, userId = user.id): CalendarEvent {
  return { id, title: id, userId, start: day+"T09:00", end: day+"T10:00", type:"work", color:"#000000" };
}
function seed(profile = user) {
  localStorage.setItem("chronos_users", JSON.stringify([profile]));
  localStorage.setItem("chronos_current_user", JSON.stringify(profile));
  localStorage.setItem("chronos_events", JSON.stringify([
    event("评审", dateShift(today, 1)), event("私有", today, "other"), event("远期", dateShift(today, 31)),
  ]));
}

beforeEach(() => { localStorage.clear(); seed(); });
afterEach(() => { cleanup(); localStorage.clear(); takeNavigation("agenda"); takeNavigation("todo"); });

describe("reminder source links", () => {
  it("shows current owner's nearby originals with counts and opens each without creating reminders", async () => {
    const original = JSON.stringify(localStorage);
    const { container } = render(<ReminderHome user={user}/>);
    const ids = () => Array.from(container.querySelectorAll("[data-reminder-id]"), el => el.getAttribute("data-reminder-id"));
    expect(ids()).toEqual(expect.arrayContaining(["agenda:评审", "countdown:board-1", "manual:daily"]));
    expect(ids()).not.toContain("manual:outside");
    expect(container.textContent).not.toMatch(/私有|远期/);
    fireEvent.click(screen.getByRole("button", {name:/^日程\s*1$/}));
    expect(ids()).toEqual(["agenda:评审"]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "打开日程 · 评审" })); });
    expect(takeNavigation("agenda")).toEqual({page:"agenda", recordId:"评审"});
    fireEvent.click(screen.getByRole("button", {name:/^倒计时\s*1$/}));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "打开倒计时" })); });
    expect(takeNavigation("todo")).toEqual({page:"todo", countdownId:"board-1"});
    expect(JSON.stringify(localStorage)).toEqual(original);
  });

  it("respects inactive modules including management while keeping direct links to completed manual reminders", () => {
    const profile = {...user, modulesConfig:{calendar:false, finance:false}};
    seed(profile);
    const onHandled = vi.fn();
    const { container } = render(<ReminderHome user={profile} reminderId="outside" onHandled={onHandled}/>);
    expect(container.textContent).not.toMatch(/评审|测试卡|信用卡还款/);
    expect(screen.getByRole("dialog", {name:"处理提醒"}).textContent).toContain("上期报价");
    expect(onHandled).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", {name:"关闭"}));
    fireEvent.click(screen.getByRole("button", {name:"管理提醒"}));
    expect(screen.getByRole("dialog").textContent).not.toMatch(/评审|测试卡|信用卡还款/);
  });

  it("picks the actual occurrence id, keeps long events once, and drops cancelled or out-of-range entries", () => {
    const now = new Date("2026-12-02T08:00");
    let seq = 0;
    const recurring = createOccurrences(event("meeting","2026-12-01"), "daily", 5, () => "slot-" + seq++);
    const spanning = {...event("overnight","2026-12-01"), end:"2026-12-03T01:00"};
    const rows = dueReferences(user.id, [...recurring.slice(0,3), spanning, event("other","2026-12-02","other"),
      event("deadline","2027-01-01"), event("beyond","2027-01-02")], [], now);
    expect(rows.map(row => row.id)).toEqual(["agenda:slot-2","agenda:slot-3","agenda:overnight","agenda:deadline"]);
    expect(rows[1].request).toEqual({page:"agenda",recordId:recurring[2].id});
    expect(orderedDueItems(rows, true)[0].text).toBe("deadline");
  });

  it("reuses the board's next timed occurrence even after today's boundary and updates from its source", () => {
    const timer = {...user.reminderBoard!.countdowns![0], date:"2026-01-31", time:"10:00", repeat:"monthly" as const};
    const before = dueReferences(user.id, [], [timer], new Date("2026-04-30T09:59"));
    expect(before.map(row => row.date)).toEqual(["2026-04-30"]);
    expect(dueReferences(user.id, [], [timer], new Date("2026-04-30T10:01"))).toHaveLength(0);
    expect(dueReferences(user.id, [], [timer], new Date("2026-05-01T00:01"))[0].date).toBe("2026-05-31");
    const {container} = render(<ReminderHome user={user}/>);
    expect(container.textContent).toContain("换证");
    act(() => {
      localStorage.setItem("chronos_current_user", JSON.stringify({...user, reminderBoard:{countdowns:[]}}));
      localStorage.setItem("chronos_events", "[]");
      window.dispatchEvent(new Event("katanos:profile-changed"));
    });
    expect(container.textContent).not.toMatch(/换证|评审/);
  });
});
