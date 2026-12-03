import { __ } from '@wordpress/i18n';

// The three fixed groups of a Status property, in workflow order. People add
// their own options inside each group; the groups themselves never change.
// The ids match `Cortext\Fields\OptionGroups::IDS` on the server.
export const STATUS_GROUPS = [
	{ id: 'todo', label: __( 'To-do', 'cortext' ), color: 'gray' },
	{ id: 'in_progress', label: __( 'In progress', 'cortext' ), color: 'blue' },
	{ id: 'done', label: __( 'Done', 'cortext' ), color: 'green' },
];

// The icons a Status option can pick within its group, in display order.
// The ids match `Cortext\Fields\OptionGroups::ICONS` on the server.
export const STATUS_ICONS = {
	todo: [ { id: 'not_started', label: __( 'Not started', 'cortext' ) } ],
	in_progress: [
		{ id: 'started', label: __( 'Started', 'cortext' ) },
		{ id: 'in_progress', label: __( 'In progress', 'cortext' ) },
		{ id: 'in_review', label: __( 'In review', 'cortext' ) },
		{ id: 'paused', label: __( 'Paused', 'cortext' ) },
	],
	done: [
		{ id: 'done', label: __( 'Done', 'cortext' ) },
		{ id: 'cancelled', label: __( 'Cancelled', 'cortext' ) },
		{ id: 'duplicate', label: __( 'Duplicate', 'cortext' ) },
		{ id: 'archived', label: __( 'Archived', 'cortext' ) },
	],
};

// The icon an option shows when it hasn't picked one.
const DEFAULT_STATUS_ICONS = {
	todo: 'not_started',
	in_progress: 'in_progress',
	done: 'done',
};

// The icon a Status option shows: its own when its group offers it, the
// group's default otherwise.
export function statusIconFor( group, icon ) {
	const icons = STATUS_ICONS[ group ];
	if ( ! icons ) {
		return null;
	}
	return icons.some( ( entry ) => entry.id === icon )
		? icon
		: DEFAULT_STATUS_ICONS[ group ];
}
