import isSame from '../utils/isSame';
import { changedMetaEntries } from './fieldIds';

const rawValue = ( value ) => value?.raw ?? value;

/**
 * Moves unsaved edits from the copy of a document they were made on to a newer
 * one. An edit of one property carries all of them, with the values of the old
 * copy, so only the ones that were changed are kept.
 *
 * @param {Object} edits  Unsaved edits.
 * @param {Object} base   Record they were made on.
 * @param {Object} latest Record as it's stored now.
 * @return {Object} The edits that still change something in the newer record.
 */
export default function rebaseEdits( edits, base, latest ) {
	const rebased = {};
	for ( const [ key, value ] of Object.entries( edits ?? {} ) ) {
		let next = value;
		if ( key === 'meta' ) {
			const changed = changedMetaEntries(
				value,
				( metaKey, metaValue ) =>
					! isSame( metaValue, base?.meta?.[ metaKey ] )
			);
			next = { ...latest.meta, ...Object.fromEntries( changed ) };
		}
		if (
			typeof next === 'function' ||
			! (
				isSame( next, rawValue( latest[ key ] ) ) ||
				isSame( value, rawValue( base?.[ key ] ) )
			)
		) {
			rebased[ key ] = next;
		}
	}
	return rebased;
}
