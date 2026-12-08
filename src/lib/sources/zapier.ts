// Fail closed on Zapier. Clause needs Zapier's MCP server in managed mode with exactly the read actions it uses.
// Any agentic meta-tool, or any other action, means a model could be offered a write or a free-form search,
// so Clause skips Zapier for the session instead of filtering around it.
import { config } from '../config';

export const ZAPIER_SKIPPED = 'Zapier skipped: the server must be in managed mode with only Gmail Find Email and Calendar Find Event.';

/** The read actions, by exact tool name. */
export const ZAPIER_TOOLS = {
  gmailFind: /^gmail_find_email$/,
  calendarFind: /^google_calendar_find_events$/,
  driveGet: /^google_drive_retrieve_file_or_folder_by_id$/,
  drivePermissions: /^google_drive_get_file_permissions$/,
};

/** Zapier's schema helpers for the actions above: allowed by exact name, never shown
 *  to a model and never called. */
export const ZAPIER_HELPERS = ['get_dynamic_properties_schema', 'list_dynamic_enum_values', 'get_configuration_url'];

/** Agentic Zapier meta-tools. Any of them on the server means it is not in managed mode. */
export const ZAPIER_META = [
  'inspect_zapier_actions', 'discover_zapier_actions', 'enable_zapier_action', 'disable_zapier_action', 'auto_provision_mcp',
  'execute_zapier_read_action', 'execute_zapier_write_action', 'list_zapier_connections', 'manage_zapier_connections',
  'list_zapier_skills', 'get_zapier_skill', 'create_zapier_skill', 'update_zapier_skill', 'delete_zapier_skill',
  'send_feedback', 'write_code_action',
];

/** Gmail + Calendar, plus Drive only with ZAPIER_DRIVE=1. */
export const expectedZapierTools = (drive = config.zapier.drive) => [
  ZAPIER_TOOLS.gmailFind, ZAPIER_TOOLS.calendarFind, ...(drive ? [ZAPIER_TOOLS.driveGet, ZAPIER_TOOLS.drivePermissions] : []),
];

/** Pass only when the server lists exactly the expected actions, plus at most the known helpers. */
export function checkZapierTools(names: string[], drive = config.zapier.drive) {
  const expected = expectedZapierTools(drive);
  const meta = names.filter((n) => ZAPIER_META.includes(n));
  const extra = names.filter((n) => !ZAPIER_META.includes(n) && !ZAPIER_HELPERS.includes(n) && !expected.some((re) => re.test(n)));
  const missing = expected.filter((re) => !names.some((n) => re.test(n))).map((re) => re.source.slice(1, -1));
  const problems = [
    meta.length ? `meta-tools ${meta.join(', ')}` : '',
    extra.length ? `other tools ${extra.join(', ')}` : '',
    missing.length ? `missing ${missing.join(', ')}` : '',
  ].filter(Boolean);
  return { ok: problems.length === 0, problems };
}
