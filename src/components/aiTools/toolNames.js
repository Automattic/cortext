import { humanTimeDiff } from '@wordpress/date';
import { __ } from '@wordpress/i18n';

// Names tools give themselves when they connect, as people know them.
const NAMES = [
	[ /^claude-code/, 'Claude Code' ],
	[ /^claude/, 'Claude' ],
	[ /^codex/, 'Codex' ],
	[ /^cursor/, 'Cursor' ],
];

/**
 * @param {?Object} connection Connection.
 * @return {string} The tool's name. It chose it, so it proves nothing.
 */
export function toolName( connection ) {
	const client = connection?.client ?? '';
	return (
		NAMES.find( ( [ pattern ] ) => pattern.test( client ) )?.[ 1 ] ||
		client ||
		__( 'An AI tool', 'cortext' )
	);
}

/**
 * @param {number} seconds Unix time.
 * @return {string} How long ago it was.
 */
export function ago( seconds ) {
	return Date.now() / 1000 - seconds < 60
		? __( 'just now', 'cortext' )
		: humanTimeDiff( new Date( seconds * 1000 ) );
}
