import { humanTimeDiff } from '@wordpress/date';
import { __ } from '@wordpress/i18n';

// Names apps give themselves when they connect, as people know them.
const NAMES = [
	[ /^claude-code/, 'Claude Code' ],
	[ /^claude/, 'Claude' ],
	[ /^codex/, 'Codex' ],
	[ /^cursor/, 'Cursor' ],
];

/**
 * @param {?Object} connection Connection.
 * @return {string} The app's name. It chose it, so it proves nothing.
 */
export function toolName( connection ) {
	const client = connection?.client ?? '';
	return (
		NAMES.find( ( [ pattern ] ) => pattern.test( client ) )?.[ 1 ] ||
		client ||
		__( 'An AI app', 'cortext' )
	);
}

/**
 * @param {?Object} connection Connection.
 * @return {string} Which app it is among the ones Cortext knows how to connect.
 */
export function appOf( connection ) {
	return /^(claude|codex)/.exec( connection?.client ?? '' )?.[ 0 ] ?? 'other';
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
