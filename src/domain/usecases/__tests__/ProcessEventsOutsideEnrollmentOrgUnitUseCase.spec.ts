import { beforeEach, describe, expect, it, vi } from "vitest";
import { Result } from "domain/entities/Result";
import { NotificationsRepository } from "domain/repositories/NotificationsRepository";
import { OrgUnitRepository } from "domain/repositories/OrgUnitRepository";
import { ProgramEventsRepository } from "domain/repositories/ProgramEventsRepository";
import { ProgramsRepository } from "domain/repositories/ProgramsRepository";
import { TrackedEntityRepository } from "domain/repositories/TrackedEntityRepository";
import { DetectExternalOrgUnitUseCase } from "domain/usecases/ProcessEventsOutsideEnrollmentOrgUnitUseCase";

const details =
    'trackedEntity: id=tei1 orgUnit="Kinondoni" [ouEnrollment] - event: id=event1 orgUnit="Ilala" [ouEvent]';

const notification = { subject: "Subject", recipients: ["user@example.org"] };

describe("DetectExternalOrgUnitUseCase", () => {
    const send = vi.fn();
    const save = vi.fn();

    beforeEach(() => {
        send.mockReset();
        save.mockReset();
    });

    function getUseCase(options: { eventOrgUnitId: string; saveResult?: Result }) {
        save.mockResolvedValue(options.saveResult);
        const trackedEntity = {
            id: "tei1",
            enrollments: [
                {
                    id: "enrollment1",
                    orgUnit: { id: "ouEnrollment", name: undefined },
                    events: [{ id: "event1", orgUnit: { id: options.eventOrgUnitId, name: undefined } }],
                },
            ],
        };

        return new DetectExternalOrgUnitUseCase(
            { get: async () => [{ id: "program1" }] } as unknown as ProgramsRepository,
            { getAll: async () => [trackedEntity] } as unknown as TrackedEntityRepository,
            { save } as unknown as ProgramEventsRepository,
            {
                getByIds: async () => [
                    { id: "ouEnrollment", name: "Kinondoni" },
                    { id: "ouEvent", name: "Ilala" },
                ],
            } as unknown as OrgUnitRepository,
            { send } as unknown as NotificationsRepository
        );
    }

    function expectBodySent(contents: string) {
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0]?.[0].body.contents).toEqual(contents);
    }

    it("moves the event to the org unit of the enrollment and notifies it as fixed", async () => {
        const useCase = getUseCase({ eventOrgUnitId: "ouEvent", saveResult: { type: "success" } });
        await useCase.execute({ post: true, notification });

        expect(save.mock.calls[0]?.[0]).toMatchObject([{ id: "event1", orgUnit: { id: "ouEnrollment" } }]);
        expectBodySent(`1 events outside its enrollment organisation unit [fixed]\n\n${details}`);
    });

    it("notifies the failure and throws if the events cannot be saved", async () => {
        const saveResult: Result = { type: "error", message: "Conflict" };
        const useCase = getUseCase({ eventOrgUnitId: "ouEvent", saveResult });

        await expect(useCase.execute({ post: true, notification })).rejects.toThrow(
            "Events could not be fixed: 1"
        );
        expectBodySent(`1 events outside its enrollment organisation unit [fix failed]\n\n${details}`);
    });

    it("only notifies the detected events without the post option", async () => {
        await getUseCase({ eventOrgUnitId: "ouEvent" }).execute({ post: false, notification });

        expect(save).not.toHaveBeenCalled();
        expectBodySent(`1 events outside its enrollment organisation unit [detected]\n\n${details}`);
    });

    it("does nothing if all events are in the org unit of their enrollment", async () => {
        await getUseCase({ eventOrgUnitId: "ouEnrollment" }).execute({ post: true, notification });

        expect(save).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();
    });
});
