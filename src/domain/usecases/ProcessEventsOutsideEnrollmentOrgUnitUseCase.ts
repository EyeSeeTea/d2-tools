import _ from "lodash";
import { promiseMap } from "data/dhis2-utils";
import { Id, NamedRef } from "domain/entities/Base";
import logger from "utils/log";
import { Maybe } from "utils/ts-utils";
import { ProgramsRepository } from "domain/repositories/ProgramsRepository";
import { NotificationsRepository } from "domain/repositories/NotificationsRepository";
import { ProgramEventsRepository } from "domain/repositories/ProgramEventsRepository";
import { TrackedEntityRepository } from "domain/repositories/TrackedEntityRepository";
import { Enrollment, TrackedEntity } from "domain/entities/TrackedEntity";
import { ProgramEvent, ProgramEventToSave } from "domain/entities/ProgramEvent";
import { OrgUnitRepository } from "domain/repositories/OrgUnitRepository";
import { Result } from "domain/entities/Result";

export class DetectExternalOrgUnitUseCase {
    constructor(
        private programRepository: ProgramsRepository,
        private trackedEntityRepository: TrackedEntityRepository,
        private eventsRepository: ProgramEventsRepository,
        private orgUnitRepository: OrgUnitRepository,
        private notificationRepository: NotificationsRepository
    ) {}

    async execute(options: {
        programIds?: Id[];
        post: boolean;
        notification: Maybe<{ subject: string; recipients: string[] }>;
    }) {
        const programs = await this.getPrograms(options);

        const reports = await promiseMap(programs, async (program): Promise<Report> => {
            const { report, mismatchRecords } = await this.getEventsOutsideEnrollment({ program: program });

            if (_(mismatchRecords).isEmpty()) {
                logger.debug(`No events outside its enrollment orgUnit`);
                return { ...report, status: "detected" };
            } else if (!options.post) {
                logger.info(`Add --post to update events (${mismatchRecords.length})`);
                return { ...report, status: "detected" };
            } else {
                const result = await this.fixMismatchEvents(mismatchRecords);
                return { ...report, status: result.type === "success" ? "fixed" : "fix failed" };
            }
        });

        const reportsWithEvents = reports.filter(report => report.events > 0);

        if (reportsWithEvents.length > 0 && options.notification) {
            await this.notify(reportsWithEvents, options.notification);
        }

        const eventsNotFixed = _(reports)
            .filter(report => report.status === "fix failed")
            .sumBy(report => report.events);

        if (eventsNotFixed > 0) throw new Error(`Events could not be fixed: ${eventsNotFixed}`);
    }

    private async notify(reports: Report[], options: { subject: string; recipients: string[] }) {
        const sections = _(reports)
            .groupBy(report => report.status)
            .map((reportsForStatus, status) => {
                const total = _.sumBy(reportsForStatus, report => report.events);

                return [
                    `${total} events outside its enrollment organisation unit [${status}]`,
                    "",
                    ...reportsForStatus.map(report => report.contents),
                ].join("\n");
            })
            .value();

        await this.notificationRepository.send({
            recipients: options.recipients,
            subject: options.subject,
            body: { type: "text", contents: sections.join("\n\n") },
            attachments: [],
        });
    }

    private async getPrograms(options: { programIds?: Id[] }) {
        logger.info(`Get tracker programs`);
        const programs = await this.programRepository.get({
            programTypes: ["WITH_REGISTRATION"],
            ids: options.programIds,
        });
        logger.info(`Total tracker programs: ${programs.length}`);
        return programs;
    }

    async getEventsOutsideEnrollment(options: {
        program: NamedRef;
    }): Promise<{ report: MismatchReport; mismatchRecords: MismatchRecord[] }> {
        logger.debug(`Get tracked entities for program: ${options.program.id}`);
        const trackedEntities = await this.trackedEntityRepository.getAll({ programId: options.program.id });
        const mismatchRecords = await this.addOrgUnitNames(this.getMismatchRecords(trackedEntities));
        const reportContents = this.getMismatchRecordsInfo(mismatchRecords);
        logger.info(`Events outside its enrollment orgUnit: ${mismatchRecords.length}`);
        logger.info(reportContents);
        const report: MismatchReport = { contents: reportContents, events: mismatchRecords.length };

        return { report: report, mismatchRecords: mismatchRecords };
    }

    /* DHIS2 >= 2.42 does not return orgUnitName in the tracker endpoints */
    private async addOrgUnitNames(mismatchRecords: MismatchRecord[]): Promise<MismatchRecord[]> {
        const orgUnitIds = _(mismatchRecords)
            .flatMap(({ enrollment, event }) => [enrollment.orgUnit.id, event.orgUnit.id])
            .uniq()
            .value();
        if (_.isEmpty(orgUnitIds)) return mismatchRecords;

        const orgUnits = await this.orgUnitRepository.getByIds(orgUnitIds);
        const orgUnitsById = _.keyBy(orgUnits, orgUnit => orgUnit.id);
        const withName = (orgUnit: NamedRef): NamedRef => ({
            id: orgUnit.id,
            name: orgUnitsById[orgUnit.id]?.name ?? orgUnit.name ?? "-",
        });

        return mismatchRecords.map(record => ({
            ...record,
            enrollment: { ...record.enrollment, orgUnit: withName(record.enrollment.orgUnit) },
            event: { ...record.event, orgUnit: withName(record.event.orgUnit) },
        }));
    }

    private async fixMismatchEvents(mismatchRecords: MismatchRecord[]): Promise<Result> {
        const events = mismatchRecords.map(obj => obj.event);
        const mismatchRecordsByEventId = _.keyBy(mismatchRecords, obj => obj.event.id);

        const fixedEvents = events.map((event): ProgramEventToSave => {
            const obj = mismatchRecordsByEventId[event.id];
            if (!obj) throw new Error(`Event not found: ${event.id}`);
            return { ...event, orgUnit: obj.enrollment.orgUnit };
        });

        return this.saveEvents(fixedEvents);
    }

    private async saveEvents(events: ProgramEventToSave[]): Promise<Result> {
        logger.info(`Post events: ${events.length}`);
        const response = await this.eventsRepository.save(events);
        logger.info(`Post result: ${JSON.stringify(response)}`);
        return response;
    }

    private getMismatchRecordsInfo(mismatchRecords: MismatchRecord[]): string {
        return mismatchRecords
            .map(obj => {
                const { trackedEntity: tei, enrollment: enrollment, event } = obj;

                const msg = [
                    `trackedEntity: id=${tei.id} orgUnit="${enrollment.orgUnit.name}" [${enrollment.orgUnit.id}]`,
                    `event: id=${event.id} orgUnit="${event.orgUnit.name}" [${event.orgUnit.id}]`,
                ];

                return msg.join(" - ");
            })
            .join("\n");
    }

    private getMismatchRecords(trackedEntities: TrackedEntity[]): MismatchRecord[] {
        return _(trackedEntities)
            .flatMap(trackedEntity => {
                return _(trackedEntity.enrollments)
                    .flatMap(enrollment => {
                        return enrollment.events.map(event => {
                            if (event.orgUnit.id !== enrollment.orgUnit.id) {
                                return {
                                    trackedEntity: trackedEntity,
                                    enrollment: enrollment,
                                    event: event,
                                };
                            }
                        });
                    })
                    .compact()
                    .value();
            })
            .value();
    }
}

type MismatchRecord = {
    trackedEntity: TrackedEntity;
    enrollment: Enrollment;
    event: ProgramEvent;
};

type MismatchReport = {
    contents: string;
    events: number;
};

type Report = MismatchReport & { status: "detected" | "fixed" | "fix failed" };
