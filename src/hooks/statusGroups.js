import { __ } from '@wordpress/i18n';

// The three fixed groups of a Status property, in workflow order. People add
// their own options inside each group; the groups themselves never change.
// The ids match `Cortext\\Fields\\OptionGroups::IDS` on the server.
export const STATUS_GROUPS = [
	{ id: 'todo', label: __( 'To-do', 'cortext' ), color: 'gray' },
	{ id: 'in_progress', label: __( 'In progress', 'cortext' ), color: 'blue' },
	{ id: 'done', label: __( 'Done', 'cortext' ), color: 'green' },
];
