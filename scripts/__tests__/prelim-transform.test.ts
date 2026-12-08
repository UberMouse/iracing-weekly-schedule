import { describe, it, expect } from "vitest";
import {
  buildSeriesIdRemap,
  parseRaceSchedule,
  syntheticSeriesId,
  transformPrelimToSeries,
  type PriorSeries,
} from "../prelim-transform";
import type { PrelimSeries, PrelimWeek } from "../pdf-schedule";

const cars = [
  { car_id: 1, car_name: "Mini Stock" },
  { car_id: 2, car_name: "Caterham 420R" },
  { car_id: 3, car_name: "Cadillac V-Series.R GTP" },
];

const tracks = [
  { track_id: 10, track_name: "Charlotte Motor Speedway", config_name: "Oval" },
  { track_id: 11, track_name: "Langley Speedway" },
  { track_id: 12, track_name: "Circuit des 24 Heures du Mans", config_name: "24 Heures du Mans" },
  { track_id: 13, track_name: "Nürburgring Nordschleife", config_name: "Industriefahrten" },
];

const week = (overrides: Partial<PrelimWeek> = {}): PrelimWeek => ({
  weekNumber: 1,
  startDate: "2026-09-15",
  detailLines: ["Charlotte Motor Speedway - Oval", "(2026-09-19 13:40 1x)"],
  conditions: "84F/29C, Rain chance None, Rolling start",
  raceLength: "15 laps",
  ...overrides,
});

const series = (overrides: Partial<PrelimSeries> = {}): PrelimSeries => ({
  seriesName: "Mini Stock Rookie Series - 2026 Season 4",
  category: "oval",
  licenseClass: "R",
  carLines: ["Mini Stock"],
  isCarRotation: false,
  racesDescription: "Races every 30 minutes at :15 and :45",
  // Twelve weeks so the season start resolves from a full-length series.
  weeks: Array.from({ length: 12 }, (_, i) =>
    week({
      weekNumber: i + 1,
      startDate: new Date(Date.UTC(2026, 8, 15 + i * 7)).toISOString().slice(0, 10),
    }),
  ),
  ...overrides,
});

const run = (prelim: PrelimSeries[], priorSeries: PriorSeries[] = []) =>
  transformPrelimToSeries({ prelim, cars, tracks, priorSeries });

describe("transformPrelimToSeries", () => {
  it("derives season identity and start date from the PDF", () => {
    const result = run([series()]);
    expect(result.seasonId).toBe("2026-S4");
    expect(result.seasonName).toBe("2026 Season 4");
    expect(result.seasonStartDate).toBe("2026-09-15T00:00:00.000Z");
  });

  it("resolves tracks to catalogue ids and strips the config from the name", () => {
    const [entry] = run([series()]).series;
    expect(entry.scheduleWeeks[0]).toMatchObject({
      trackId: 10,
      trackName: "Charlotte Motor Speedway",
      trackConfig: "Oval",
      seasonWeek: 1,
    });
  });

  it("rejoins a track name wrapped across lines", () => {
    const result = run([
      series({
        weeks: [
          week({
            detailLines: [
              "Circuit des 24 Heures du Mans - 24 Heures du",
              "Mans",
              "(2026-10-31 14:50 1x)",
            ],
          }),
        ],
      }),
    ]);
    expect(result.series[0].scheduleWeeks[0].trackId).toBe(12);
    expect(result.diagnostics.unresolvedTracks).toEqual([]);
  });

  it("splits per-week cars from the track name for car-rotation series", () => {
    const result = run([
      series({
        isCarRotation: true,
        carLines: [],
        weeks: [
          week({
            detailLines: [
              "Nürburgring Nordschleife - Industriefahrten",
              "Caterham 420R",
              "(2026-09-19 13:45 1x)",
            ],
          }),
        ],
      }),
    ]);
    const [entry] = result.series;
    expect(entry.scheduleWeeks[0].trackId).toBe(13);
    expect(entry.scheduleWeeks[0].cars).toEqual([{ carId: 2, carName: "Caterham 420R" }]);
  });

  it("lists every week's cars, once each, as a rotation series' cars", () => {
    const result = run([
      series({
        isCarRotation: true,
        carLines: [],
        weeks: [
          week({ detailLines: ["Charlotte Motor Speedway - Oval", "Mini Stock, Caterham 420R", "(2026-09-19 13:45 1x)"] }),
          week({ weekNumber: 2, startDate: "2026-09-22", detailLines: ["Langley Speedway", "Caterham 420R", "(2026-09-26 13:45 1x)"] }),
        ],
      }),
    ]);
    expect(result.series[0].cars.map((car) => car.carId)).toEqual([1, 2]);
  });

  it("resolves car names broken by a line-wrapped hyphen", () => {
    const result = run([series({ carLines: ["Cadillac V-", "Series.R GTP"] })]);
    expect(result.series[0].cars).toEqual([{ carId: 3, carName: "Cadillac V-Series.R GTP" }]);
    expect(result.diagnostics.unresolvedCars).toEqual([]);
  });

  it("reads rain chance and treats a chance as rain being enabled", () => {
    const result = run([
      series({
        weeks: [
          week({ conditions: "68F/20C, Rain chance 29%, Grid by class" }),
          week({ weekNumber: 2, startDate: "2026-09-22", conditions: "68F/20C, Rain chance None" }),
        ],
      }),
    ]);
    const [wet, dry] = result.series[0].scheduleWeeks;
    expect(wet).toMatchObject({ rainChance: 29, rainEnabled: true });
    expect(dry).toMatchObject({ rainChance: 0, rainEnabled: false });
  });

  it("treats 'Grid by class' as the multiclass marker", () => {
    const multi = run([
      series({ weeks: [week({ conditions: "68F/20C, Rain chance None, Grid by class" })] }),
    ]);
    expect(multi.series[0].isMulticlass).toBe(true);
    expect(run([series()]).series[0].isMulticlass).toBe(false);
  });

  it("counts a named race day as scheduled rather than repeating", () => {
    const scheduled = run([
      series({ racesDescription: "Races every other Saturday at 2, 7, 18 GMT and Sunday at 14 GMT" }),
    ]);
    expect(scheduled.series[0].isRepeating).toBe(false);
    expect(run([series()]).series[0].isRepeating).toBe(true);
  });

  it("takes the race duration from a time-limited race", () => {
    const timed = run([series({ weeks: [week({ raceLength: "40 mins" })] })]);
    expect(timed.series[0].raceTimeMinutes).toBe(40);
  });

  it("drops weeks outside the twelve-week season window", () => {
    // Year-long series (e.g. the NASCAR tours) print all 39 of their races.
    const longSeason = series({
      weeks: Array.from({ length: 20 }, (_, i) =>
        week({
          weekNumber: i + 1,
          startDate: new Date(Date.UTC(2026, 8, 15 + i * 7)).toISOString().slice(0, 10),
        }),
      ),
    });
    const result = transformPrelimToSeries({
      prelim: [series(), longSeason],
      cars,
      tracks,
      priorSeries: [],
    });
    expect(result.series[1].scheduleWeeks).toHaveLength(12);
    // totalWeeks still reports the series' real length.
    expect(result.series[1].totalWeeks).toBe(20);
  });

  it("honours an explicit season id override", () => {
    const result = transformPrelimToSeries({
      prelim: [series()],
      cars,
      tracks,
      priorSeries: [],
      seasonId: "2027-S1",
    });
    expect(result.seasonId).toBe("2027-S1");
    expect(result.seasonName).toBe("2027 Season 1");
  });
});

describe("series identity matching", () => {
  const prior: PriorSeries[] = [
    {
      seriesId: 519,
      seriesName: "Renault Clio Cup",
      category: "sports_car",
      licenseClass: "D",
      setupType: "fixed",
      isRepeating: true,
      raceTimeMinutes: 25,
    },
    {
      seriesId: 399,
      seriesName: "Supercars Series",
      category: "sports_car",
      licenseClass: "C",
      setupType: "open",
      isRepeating: true,
      raceTimeMinutes: 30,
    },
    {
      seriesId: 405,
      seriesName: "Supercars Series - Australian Server Only",
      category: "sports_car",
      licenseClass: "C",
      setupType: "open",
      isRepeating: true,
      raceTimeMinutes: 30,
    },
  ];

  const sportsCar = (name: string, licenseClass: "C" | "D" = "D") =>
    series({ seriesName: name, category: "sports_car", licenseClass, carLines: ["Mini Stock"] });

  it("matches a renamed series and inherits its setup type", () => {
    const result = run([sportsCar("Clio Cup - 2026 Season 4")], prior);
    const [entry] = result.series;
    expect(entry.seriesId).toBe(519);
    // The PDF never states setup type; it comes from the matched series.
    expect(entry.setupType).toBe("fixed");
    expect(result.diagnostics.fuzzyMatches).toHaveLength(1);
  });

  it("inherits race duration for a lap-limited race", () => {
    // "15 laps" gives no duration, so sprint/endurance classification would
    // otherwise be lost.
    const result = run([sportsCar("Clio Cup - 2026 Season 4")], prior);
    expect(result.series[0].raceTimeMinutes).toBe(25);
  });

  it("never lets two series claim the same id", () => {
    const result = run(
      [
        sportsCar("Supercars Series - 2026 Season 4", "C"),
        sportsCar("Supercars Series - Australian Servers - 2026 Season 4", "C"),
      ],
      prior,
    );
    expect(result.series.map((s) => s.seriesId)).toEqual([399, 405]);
  });

  it("will not match across a licence class", () => {
    const result = run([sportsCar("Clio Cup - 2026 Season 4", "C")], prior);
    expect(result.series[0].seriesId).toBeLessThan(0);
  });

  it("gives an unmatched series a stable synthetic id", () => {
    const result = run([sportsCar("Track Day - 2026 Season 4")], prior);
    const [entry] = result.series;
    expect(entry.seriesId).toBeLessThan(0);
    expect(entry.seriesId).toBe(syntheticSeriesId("Track Day - 2026 Season 4"));
    expect(result.diagnostics.newSeries).toEqual(["Track Day - 2026 Season 4"]);
    // Falls back to the title when there is nothing to inherit from.
    expect(entry.setupType).toBe("open");
  });

  it("keeps synthetic ids stable across season-suffix spellings", () => {
    expect(syntheticSeriesId("Track Day - 2026 Season 4")).toBe(
      syntheticSeriesId("Track Day 2026 Season 4"),
    );
  });

  it("ignores a sponsor tag the PDF leaves off", () => {
    const legends: PriorSeries = {
      seriesId: 32,
      seriesName: "Legends Cup by Go Motorsports Shop",
      category: "oval",
      licenseClass: "C",
    };
    const result = run(
      [series({ seriesName: "Legends Cup - 2027 Season 1", licenseClass: "C" })],
      [legends],
    );
    expect(result.series[0].seriesId).toBe(32);
  });

  it("keeps the qualifier after a sponsor tag apart", () => {
    const regional = (seriesId: number, region: string): PriorSeries => ({
      seriesId,
      seriesName: `iRacing GT3 Regional Tour by Sensit!- ${region}`,
      category: "sports_car",
      licenseClass: "D",
    });
    const result = run(
      [
        sportsCar("GT3 Regional Tour by SensitHaptics - Europe - 2027 Season 1"),
        sportsCar("GT3 Regional Tour by SensitHaptics - Americas - 2027 Season 1"),
      ],
      [regional(595, "Americas"), regional(596, "Europe")],
    );
    expect(result.series.map((s) => s.seriesId)).toEqual([596, 595]);
  });

  it("strips the season suffix from the stored series name", () => {
    const result = run([sportsCar("Clio Cup - 2026 Season 4")], prior);
    expect(result.series[0].seriesName).toBe("Clio Cup");
  });

  it("inherits the category for an unranked series", () => {
    const unranked = series({
      seriesName: "NASCAR Pickup Cup - 2026 Season 4",
      category: null,
      licenseClass: "R",
    });
    const result = run([unranked], [
      {
        seriesId: 259,
        seriesName: "NASCAR Pickup Cup",
        category: "oval",
        licenseClass: "R",
      },
    ]);
    expect(result.series[0]).toMatchObject({ seriesId: 259, category: "oval" });
    expect(result.diagnostics.uncategorisedSeries).toEqual([
      { name: "NASCAR Pickup Cup - 2026 Season 4", category: "oval", inherited: true },
    ]);
  });
});

describe("buildSeriesIdRemap", () => {
  const provisional = [
    { seriesId: -42, seriesName: "Track Day", category: "sports_car", licenseClass: "D" },
    { seriesId: 519, seriesName: "Clio Cup", category: "sports_car", licenseClass: "D" },
  ] as const;

  it("maps a synthetic id onto the official one", () => {
    const remap = buildSeriesIdRemap([...provisional], [
      { seriesId: 612, seriesName: "Track Day", category: "sports_car", licenseClass: "D" },
      { seriesId: 519, seriesName: "Renault Clio Cup", category: "sports_car", licenseClass: "D" },
    ]);
    expect(remap).toEqual({ "-42": 612 });
  });

  it("corrects an id the import matched to the wrong series", () => {
    const remap = buildSeriesIdRemap(
      [{ seriesId: 311, seriesName: "DIRTcar Class C Dirt Street Stock", category: "dirt_oval", licenseClass: "C" }],
      [{ seriesId: 640, seriesName: "DIRTcar Class C Dirt Street Stock", category: "dirt_oval", licenseClass: "C" }],
    );
    expect(remap).toEqual({ "311": 640 });
  });

  it("is one-to-one, so no two provisional ids collapse onto one official id", () => {
    const remap = buildSeriesIdRemap(
      [
        { seriesId: -1, seriesName: "Supercars Series", category: "sports_car", licenseClass: "C" },
        { seriesId: -2, seriesName: "Supercars Series - Australian Servers", category: "sports_car", licenseClass: "C" },
      ],
      [
        { seriesId: 399, seriesName: "Supercars Series", category: "sports_car", licenseClass: "C" },
        { seriesId: 405, seriesName: "Supercars Series - Australian Server Only", category: "sports_car", licenseClass: "C" },
      ],
    );
    expect(new Set(Object.values(remap)).size).toBe(Object.keys(remap).length);
    expect(remap).toEqual({ "-1": 399, "-2": 405 });
  });

  it("maps a synthetic id onto an official name carrying a sponsor tag", () => {
    const remap = buildSeriesIdRemap(
      [{ seriesId: -7, seriesName: "Legends Cup", category: "oval", licenseClass: "C" }],
      [{ seriesId: 32, seriesName: "Legends Cup by Go Motorsports Shop", category: "oval", licenseClass: "C" }],
    );
    expect(remap).toEqual({ "-7": 32 });
  });

  it("leaves out series whose id was already right", () => {
    const remap = buildSeriesIdRemap(
      [{ seriesId: 519, seriesName: "Clio Cup", category: "sports_car", licenseClass: "D" }],
      [{ seriesId: 519, seriesName: "Renault Clio Cup", category: "sports_car", licenseClass: "D" }],
    );
    expect(remap).toEqual({});
  });
});

describe("parseRaceSchedule", () => {
  const cases: [string, { firstSessionTime: string; repeatMinutes: number } | undefined][] = [
    ["Races every 2 hours on the hour", { firstSessionTime: "00:00", repeatMinutes: 120 }],
    ["Races every hour at :45 past", { firstSessionTime: "00:45", repeatMinutes: 60 }],
    ["Races every 2 hours at :15 past", { firstSessionTime: "00:15", repeatMinutes: 120 }],
    ["Races every hour at :30 past", { firstSessionTime: "00:30", repeatMinutes: 60 }],
    ["Races every 2 hours at :30 past", { firstSessionTime: "00:30", repeatMinutes: 120 }],
    ["Races every 2 hours at :45 past", { firstSessionTime: "00:45", repeatMinutes: 120 }],
    ["Races every hour on the hour", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races hourly at :15", { firstSessionTime: "00:15", repeatMinutes: 60 }],
    ["Races every hour at :15 past", { firstSessionTime: "00:15", repeatMinutes: 60 }],
    ["Races hourly at :45", { firstSessionTime: "00:45", repeatMinutes: 60 }],
    ["Races every hour at :30", { firstSessionTime: "00:30", repeatMinutes: 60 }],
    ["Races every 2 hours at :45", { firstSessionTime: "00:45", repeatMinutes: 120 }],
    ["Races every hour at :00", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races every hour at :45", { firstSessionTime: "00:45", repeatMinutes: 60 }],
    ["Races hourly at :30", { firstSessionTime: "00:30", repeatMinutes: 60 }],
    ["Races hourly at :00", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races every 30 minutes", { firstSessionTime: "00:00", repeatMinutes: 30 }],
    ["Races hourly at :45 past", { firstSessionTime: "00:45", repeatMinutes: 60 }],
    ["Races at 15 past every 2 hours", { firstSessionTime: "00:15", repeatMinutes: 120 }],
    ["Races hourly at the top of the hour", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races every 2 hours at :30", { firstSessionTime: "00:30", repeatMinutes: 120 }],
    ["Races every 30 minutes at :15 & :45", { firstSessionTime: "00:15", repeatMinutes: 30 }],
    ["Races every hour at :15 after", { firstSessionTime: "00:15", repeatMinutes: 60 }],
    ["Races every hour at :15", { firstSessionTime: "00:15", repeatMinutes: 60 }],
    [
      "Races every other Saturday at 4 & 15 GMT and Sunday at 0 GMT, 20 GMT",
      undefined,
    ],
    ["Races every 2 hours at :00", { firstSessionTime: "00:00", repeatMinutes: 120 }],
    ["Races every 30 minutes at :15 and :45", { firstSessionTime: "00:15", repeatMinutes: 30 }],
    ["Races 45 past every 2 hours", { firstSessionTime: "00:45", repeatMinutes: 120 }],
    ["Races on the hour every hour", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races every 2 hours at the :30", { firstSessionTime: "00:30", repeatMinutes: 120 }],
    ["Races every odd 2 hours on the hour", { firstSessionTime: "01:00", repeatMinutes: 120 }],
    ["Races every even 2 hours at :30 past", { firstSessionTime: "00:30", repeatMinutes: 120 }],
    ["Races every even 2 hours on the hour", { firstSessionTime: "00:00", repeatMinutes: 120 }],
    ["Races every 30 minutes at :00 & :30", { firstSessionTime: "00:00", repeatMinutes: 30 }],
    [
      "Races on Saturday at 7 & 17:00 GMT & Sunday at 0 & 13 GMT",
      undefined,
    ],
    ["Races Friday at 19 GMT, Saturday at 7 GMT, Sunday at 18 GMT", undefined],
    [
      "Races every 30 minutes at :15 and :45 past",
      { firstSessionTime: "00:15", repeatMinutes: 30 },
    ],
    ["Races on Saturday at 1 & 13 GMT", undefined],
    ["Races Saturdays 9 and 19 GMT and Sundays 17 GMT", undefined],
    [
      "Races on every hour on the hour | Qualifying every hour at :30",
      { firstSessionTime: "00:00", repeatMinutes: 60 },
    ],
    [
      "Races every other Saturday at 7, 18 GMT and Sunday at 14 GMT",
      undefined,
    ],
    [
      "Races every other Saturday at 2, 7, 18 GMT and Sunday at 14 GMT",
      undefined,
    ],
    ["Races Thursday at 10 & 18 GMT and Friday at 00 & 3 GMT", undefined],
    ["Races every 30 minutes at :00 & 30", { firstSessionTime: "00:00", repeatMinutes: 30 }],
    ["Races at every hour at :15", { firstSessionTime: "00:15", repeatMinutes: 60 }],
    ["Races Thur & Sat at 10, 19 GMT & Fri & Sun at 1,4 GMT", undefined],
    ["Races Fri & Sun at 10, 19 GMT & Sat & Mon at 1, 4 GMT", undefined],
    ["Races Weds 2 GMT, Sat 8 GMT, Sun 19 GMT, & Mon at 18 GMT", undefined],
    ["Races every hour at half past", { firstSessionTime: "00:30", repeatMinutes: 60 }],
    ["Races hourly on the 00", { firstSessionTime: "00:00", repeatMinutes: 60 }],
    ["Races at :15 and :45", { firstSessionTime: "00:15", repeatMinutes: 30 }],
    [
      "Races every thirty minutes on the hour and :30 past",
      { firstSessionTime: "00:00", repeatMinutes: 30 },
    ],
    ["", undefined],
  ];

  it.each(cases)("%s", (racesDescription, expected) => {
    expect(parseRaceSchedule(racesDescription)).toEqual(expected);
  });
});

describe("provisional raceTimes", () => {
  it("sets raceTimes on every week of an interval series", () => {
    const result = run([series({ racesDescription: "Races every 2 hours on the hour" })]);
    const [entry] = result.series;
    expect(entry.scheduleWeeks).toHaveLength(12);
    for (const week of entry.scheduleWeeks) {
      expect(week.raceTimes).toMatchObject({
        kind: "repeating",
        firstSessionTime: "00:00",
        repeatMinutes: 120,
      });
    }
  });

  it("leaves raceTimes unset for a day-specific series", () => {
    const result = run([
      series({ racesDescription: "Races every other Saturday at 2, 7, 18 GMT and Sunday at 14 GMT" }),
    ]);
    expect(result.series[0].scheduleWeeks[0].raceTimes).toBeUndefined();
  });

  it("takes sessionMinutes from a time-limited week's length plus 15", () => {
    const result = run([
      series({
        racesDescription: "Races every 2 hours on the hour",
        weeks: [week({ raceLength: "40 mins" })],
      }),
    ]);
    expect(result.series[0].scheduleWeeks[0].raceTimes).toMatchObject({ sessionMinutes: 55 });
  });

  it("falls back to the matched prior series' raceTimeMinutes for a lap-limited week", () => {
    const prior: PriorSeries = {
      seriesId: 519,
      seriesName: "Mini Stock Rookie Series",
      category: "oval",
      licenseClass: "R",
      raceTimeMinutes: 25,
    };
    const result = run(
      [
        series({
          racesDescription: "Races every 2 hours on the hour",
          weeks: [week({ raceLength: "15 laps" })],
        }),
      ],
      [prior],
    );
    expect(result.series[0].seriesId).toBe(519);
    expect(result.series[0].scheduleWeeks[0].raceTimes).toMatchObject({ sessionMinutes: 25 });
  });

  it("is null when the week has no time limit and there is no matched prior duration", () => {
    const result = run([
      series({
        racesDescription: "Races every 2 hours on the hour",
        weeks: [week({ raceLength: "15 laps" })],
      }),
    ]);
    expect(result.series[0].scheduleWeeks[0].raceTimes).toMatchObject({ sessionMinutes: null });
  });
});
