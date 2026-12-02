// What org.key.databases lends other plugins' UI, as types (`import type`, no runtime
// dependency). Consumers draw nothing from a seam while Databases is off.
import type { ComponentType } from "react";
import type UserDatabasePageComponent from "./UserDatabasePage";

/** `org.key.databases.page`: a database's own page, embedded in another plugin's view (the
 *  review's records, extraction and risk-of-bias databases). */
export interface DatabasePages {
  UserDatabasePage: ComponentType<Parameters<typeof UserDatabasePageComponent>[0]>;
}
