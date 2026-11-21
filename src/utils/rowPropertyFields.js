// Reads a row's properties (the fields of every collection it belongs to,
// plus the system fields) straight from core-data, for code that runs outside
// React, such as a block bindings source. Uses the same queries as
// `useCollectionFields`, so both share one cache.
import { store as coreStore } from '@wordpress/core-data';

import {
	DOCUMENT_POST_TYPE as POST_TYPE,
	buildFieldListQuery,
	collectionFieldIds,
} from '../collections';
import { mapField, systemFields } from '../hooks/fieldMapping';

const TRAIT_TAXONOMY = 'crtxt_trait';
const RETIRED_STATUSES = new Set( [ 'trash', 'crtxt_archived' ] );

// Mapped fields per field-record list, so repeated selects return the same
// array until core-data hands back new records or the collections change.
const mappedFieldsByRecords = new WeakMap();

// Two collections of a row can each have a property with the same name.
// Those properties carry their collection (`propertyTrait`, its title and
// icon) so lists can tell them apart.
function withTraitsOnCollidingNames( fields, collections ) {
	const ownerOf = new Map();
	collections.forEach( ( collection ) => {
		collectionFieldIds( collection ).forEach( ( id ) => {
			if ( ! ownerOf.has( id ) ) {
				ownerOf.set( id, collection );
			}
		} );
	} );
	const count = new Map();
	fields.forEach( ( field ) => {
		const name = field.label.trim().toLowerCase();
		count.set( name, ( count.get( name ) ?? 0 ) + 1 );
	} );
	return fields.map( ( field ) => {
		const owner = ownerOf.get( field.recordId );
		if ( ! owner || count.get( field.label.trim().toLowerCase() ) < 2 ) {
			return field;
		}
		return {
			...field,
			propertyTrait: {
				title: owner.title?.raw || owner.title?.rendered || '',
				icon: owner.meta?.cortext_document_icon ?? '',
			},
		};
	} );
}

/**
 * Returns the row's property fields, or an empty list while they resolve or
 * when the document isn't a row. Like `Documents::find_visible_traits_for_document`,
 * a row shows its live collections, or all of them once every one is retired.
 *
 * @param {Function} select Registry `select`.
 * @param {number}   postId Row post ID.
 * @return {Object[]} Fields from `mapField`, followed by `systemFields()`.
 */
export function selectRowPropertyFields( select, postId ) {
	const {
		getEditedEntityRecord,
		getEntityRecord,
		getEntityRecords,
		hasFinishedResolution,
	} = select( coreStore );
	// A record that finished resolving without data is one the user can't
	// read: skip it instead of waiting for it forever.
	const isUnreadable = ( ...args ) =>
		hasFinishedResolution( 'getEntityRecord', args );
	const row = getEditedEntityRecord( 'postType', POST_TYPE, postId );
	const termIds = ( row?.crtxt_trait ?? [] ).map( Number ).filter( Boolean );
	if ( termIds.length === 0 ) {
		return [];
	}

	const collections = [];
	for ( const termId of termIds ) {
		// The mirror term's slug is the collection's post ID.
		const term = getEntityRecord( 'taxonomy', TRAIT_TAXONOMY, termId );
		if ( ! term ) {
			if ( isUnreadable( 'taxonomy', TRAIT_TAXONOMY, termId ) ) {
				continue;
			}
			return [];
		}
		const collectionId = Number( term.slug );
		const collection = getEntityRecord(
			'postType',
			POST_TYPE,
			collectionId
		);
		if ( ! collection ) {
			if ( isUnreadable( 'postType', POST_TYPE, collectionId ) ) {
				continue;
			}
			return [];
		}
		collections.push( collection );
	}
	const live = collections.filter(
		( collection ) => ! RETIRED_STATUSES.has( collection.status )
	);

	const fieldIds = [
		...new Set(
			( live.length > 0 ? live : collections ).flatMap(
				collectionFieldIds
			)
		),
	].filter( Boolean );
	const records =
		fieldIds.length > 0
			? getEntityRecords(
					'postType',
					'crtxt_field',
					buildFieldListQuery( fieldIds )
			  )
			: [];
	if ( ! Array.isArray( records ) ) {
		return [];
	}
	const owners = collections
		.map(
			( collection ) =>
				`${ collection.id }:${ collection.title?.raw ?? '' }:${
					collection.meta?.cortext_document_icon ?? ''
				}`
		)
		.join( '|' );
	const cached = mappedFieldsByRecords.get( records );
	if ( cached?.owners !== owners ) {
		mappedFieldsByRecords.set( records, {
			owners,
			fields: withTraitsOnCollidingNames(
				[
					...records.map( ( record ) => mapField( record ) ),
					...systemFields(),
				],
				collections
			),
		} );
	}
	return mappedFieldsByRecords.get( records ).fields;
}
