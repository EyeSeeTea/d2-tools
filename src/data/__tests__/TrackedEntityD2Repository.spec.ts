import fs from "fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackedEntityD2Repository } from "data/TrackedEntityD2Repository";
import { TrackedEntity } from "domain/entities/TrackedEntity";
import { D2Api } from "types/d2-api";

const d2TrackedEntity = {
    trackedEntity: "tei1",
    orgUnit: "orgUnit1",
    trackedEntityType: "type1",
    attributes: [{ attribute: "attribute1", value: "old" }],
    enrollments: [
        {
            enrollment: "enrollment1",
            attributes: [{ attribute: "attribute1", value: "old" }],
            events: [{ event: "event1" }],
        },
    ],
};

const trackedEntity: TrackedEntity = {
    id: "tei1",
    orgUnit: "orgUnit1",
    trackedEntityType: "type1",
    programId: "program1",
    enrollments: [],
    attributes: [{ attributeId: "attribute1", value: "new", storedBy: "user1" }],
};

describe("TrackedEntityD2Repository.save", () => {
    const post = vi.fn();

    const api = {
        system: { info: { getData: async () => ({ version: "2.42.7" }) } },
        tracker: {
            trackedEntities: {
                get: (options: { page: number }) => ({
                    getData: async () => ({ instances: options.page === 1 ? [d2TrackedEntity] : [] }),
                }),
            },
            post,
        },
    } as unknown as D2Api;

    beforeEach(() => {
        vi.spyOn(fs, "writeFileSync").mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        post.mockReset();
    });

    it("posts the new attributes without enrollments, as they contain the old attributes", async () => {
        const stats = { created: 0, updated: 1, ignored: 0, deleted: 0, total: 1 };
        post.mockReturnValue({ getData: async () => ({ status: "OK", stats }) });

        const result = await new TrackedEntityD2Repository(api).save([trackedEntity]);

        expect(post.mock.calls[0]?.[1]).toMatchObject({
            trackedEntities: [
                {
                    trackedEntity: "tei1",
                    attributes: [{ attribute: "attribute1", value: "new" }],
                    enrollments: [],
                },
            ],
        });
        expect(result).toMatchObject({ updated: 1, errorMessage: "", recordsSkipped: [] });
    });

    it("returns the error and the skipped tracked entities if the request is rejected", async () => {
        const stats = { created: 0, updated: 0, ignored: 1, deleted: 0, total: 1 };
        post.mockReturnValue({
            getData: () => Promise.reject({ response: { data: { status: "ERROR", stats } } }),
        });

        const result = await new TrackedEntityD2Repository(api).save([trackedEntity]);

        expect(result).toMatchObject({ ignored: 1, errorMessage: "ERROR", recordsSkipped: ["tei1"] });
    });
});
