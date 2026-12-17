import { describe, expect, it } from "vitest";
import { buildTrackerUidsParams } from "data/tracker-uids-params";

const ids = ["Ldq8v0VH6RO", "Q9Um3tdoSFl"];

describe("buildTrackerUidsParams", () => {
    it("uses the singular param separated by semicolons in DHIS2 < 2.41", () => {
        expect(buildTrackerUidsParams("2.40.4.1", "event", ids)).toEqual({
            event: "Ldq8v0VH6RO;Q9Um3tdoSFl",
        });
    });

    it.each(["2.41.0", "2.42.7.2", "2.43-SNAPSHOT"])(
        "uses the plural param separated by commas in DHIS2 %s",
        version => {
            expect(buildTrackerUidsParams(version, "event", ids)).toEqual({
                events: "Ldq8v0VH6RO,Q9Um3tdoSFl",
            });
            expect(buildTrackerUidsParams(version, "trackedEntity", ids)).toEqual({
                trackedEntities: "Ldq8v0VH6RO,Q9Um3tdoSFl",
            });
        }
    );

    it("fails if the version cannot be parsed", () => {
        expect(() => buildTrackerUidsParams("", "event", ids)).toThrow("Cannot parse DHIS2 version");
    });
});
