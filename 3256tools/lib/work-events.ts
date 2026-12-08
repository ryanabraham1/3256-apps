/**
 * On a phone, Work's navigation and search buttons sit in the app header (components/header.tsx),
 * outside the workspace. They ask the workspace to open its drawer or command menu with these events.
 */
export const WORK_NAV_EVENT = "work:open-navigation";
export const WORK_COMMAND_EVENT = "work:open-command";
/** The workspace reports whether its phone drawer is open (detail: boolean), for the header button's aria-expanded. */
export const WORK_NAV_STATE_EVENT = "work:navigation-state";
