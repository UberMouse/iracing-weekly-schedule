import { describe, it, expect } from "vitest";
import { distinctWeekCars, type Series, type WeekSchedule } from "../index";

const a = { carId: 1, carName: "A" };
const b = { carId: 2, carName: "B" };
const week = (cars?: WeekSchedule["cars"]): WeekSchedule => ({
  weekNumber: 1, seasonWeek: 1, trackId: 10, trackName: "T", rainChance: 0, rainEnabled: false,
  ...(cars ? { cars } : {}),
});
const series = (cars: Series["cars"]): Series => ({
  seriesId: 1, seriesName: "S", category: "oval", licenseClass: "D", setupType: "fixed",
  isMulticlass: false, totalWeeks: 1, raceTimeMinutes: null, isRepeating: true, cars, scheduleWeeks: [],
});

describe("distinctWeekCars", () => {
  it("is undefined when the week names no cars", () => {
    expect(distinctWeekCars(series([a]), week())).toBeUndefined();
    expect(distinctWeekCars(series([a]), week([]))).toBeUndefined();
  });

  it("is undefined when the week runs exactly the series' cars, in any order", () => {
    expect(distinctWeekCars(series([a, b]), week([b, a]))).toBeUndefined();
  });

  it("returns the week's cars when they differ from the series' cars", () => {
    expect(distinctWeekCars(series([a, b]), week([a]))).toEqual([a]);
    expect(distinctWeekCars(series([a]), week([b]))).toEqual([b]);
  });
});
