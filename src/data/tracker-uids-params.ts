import { Async } from "domain/entities/Async";
import { Id } from "domain/entities/Base";
import { D2Api } from "types/d2-api";

type UidsParam = "event" | "trackedEntity";

const pluralParams = { event: "events", trackedEntity: "trackedEntities" } as const;

/* Build the query param to filter GET /tracker/{events,trackedEntities} by UIDs:

    - DHIS2 < 2.41: event=ID1;ID2
    - DHIS2 >= 2.41: events=ID1,ID2

   DHIS2 2.42 silently ignores the old params and returns unfiltered objects. */
export async function getTrackerUidsParams(
    api: D2Api,
    param: UidsParam,
    ids: Id[]
): Async<Record<string, string>> {
    const { version } = await api.system.info.getData();
    return buildTrackerUidsParams(version, param, ids);
}

export function buildTrackerUidsParams(version: string, param: UidsParam, ids: Id[]): Record<string, string> {
    const mainVersion = Number(version.match(/^(?:2\.)?(\d{2})\b/)?.[1]);
    if (!mainVersion) throw new Error(`Cannot parse DHIS2 version: ${version}`);

    return mainVersion >= 41 ? { [pluralParams[param]]: ids.join(",") } : { [param]: ids.join(";") };
}
