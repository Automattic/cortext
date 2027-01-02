import { TEMPLATE_META_FIELD_VALUES } from '../templates/constants';
import isSame from '../utils/isSame';
import { changedMetaEntries } from './fieldIds';

const rawValue = ( value ) => value?.raw ?? value;

const changedEntries = ( values, base ) =>
	changedMetaEntries(
		values,
		( key, value ) => ! isSame( value, base?.[ key ] )
	);

// A template has the values of its properties in one meta.
const joinMeta = ( meta, base, latest ) => ( {
	...latest,
	...Object.fromEntries(
		changedEntries( meta, base ).map( ( [ key, value ] ) => [
			key,
			key === TEMPLATE_META_FIELD_VALUES
				? joinMeta( value, base?.[ key ], latest?.[ key ] )
				: value,
		] )
	),
} );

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
			next = joinMeta( value, base?.meta, latest.meta );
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

/**
 * Whether unsaved edits fit in a newer version of a template without asking:
 * they only set properties that nobody else changed. Properties of a document
 * are stored apart, so this never comes up there.
 *
 * @param {Object} edits  Edits, as `rebaseEdits` gives them.
 * @param {Object} base   Record they were made on.
 * @param {Object} latest Record as it's stored now.
 * @return {boolean} Whether they do.
 */
export function canJoinEdits( edits, base, latest ) {
	const valuesOf = ( record ) => record?.meta?.[ TEMPLATE_META_FIELD_VALUES ];
	return (
		isSame( Object.keys( edits ), [ 'meta' ] ) &&
		changedEntries( edits.meta, latest.meta ).every(
			( [ key ] ) => key === TEMPLATE_META_FIELD_VALUES
		) &&
		changedEntries( valuesOf( edits ), valuesOf( latest ) ).every(
			( [ key ] ) =>
				isSame( valuesOf( latest )?.[ key ], valuesOf( base )?.[ key ] )
		)
	);
}
