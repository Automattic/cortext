// Reads a row's properties (the fields of every collection it belongs to,
// plus the system fields) straight from core-data, for code that runs outside
// React, such as a block bindings source. Uses the same queries as
// `useCollectionFields`, so both share one cache. A row template has the
// properties of the collection it makes rows for.
import { store as coreStore } from '@wordpress/core-data';

import {
	DOCUMENT_POST_TYPE as POST_TYPE,
	buildFieldListQuery,
	collectionFieldIds,
} from '../collections';
import { propertyField, systemPropertyFields } from './propertyFields';
import {
	TEMPLATE_META_COLLECTION_ID,
	TEMPLATE_POST_TYPE,
} from '../templates/actions';

const TRAIT_TAXONOMY = 'crtxt_trait';
const RETIRED_STATUSES = new Set( [ 'trash', 'crtxt_archived' ] );

// Mapped fields per field-record list, so repeated selects return the same
// array until core-data hands back new records or the collections change.
const mappedFieldsByRecords = new WeakMap();
const NO_FIELDS = [];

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
 * Returns the row's property fields, and whether they're all of them: a
 * collection the user can't read, or that failed to load, is left out. Null
 * while they load. Like `Documents::find_visible_traits_for_document`, a row
 * shows its live collections, or all of them once every one is retired.
 *
 * @param {Function} select     Registry `select`.
 * @param {number}   postId     Row or template post ID.
 * @param {string}   [postType] Post type of `postId`.
 * @return {{fields: Object[], isPartial: boolean}|null} Properties from
 * `propertyField`, followed by `systemPropertyFields()`.
 */
export function selectRowPropertyState( select, postId, postType = POST_TYPE ) {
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
	const record = getEditedEntityRecord( 'postType', postType, postId );
	if ( ! record?.id ) {
		return null;
	}

	let isPartial = false;
	const collectionIds = [];
	if ( postType === TEMPLATE_POST_TYPE ) {
		// Page templates have no collection, so no properties.
		const collectionId = Number(
			record.meta?.[ TEMPLATE_META_COLLECTION_ID ]
		);
		if ( ! ( collectionId > 0 ) ) {
			return { fields: NO_FIELDS, isPartial: false };
		}
		collectionIds.push( collectionId );
	} else {
		const termIds = ( record.crtxt_trait ?? [] )
			.map( Number )
			.filter( Boolean );
		// Pages have no properties. A row whose collections can't be read
		// still has the system ones.
		if ( termIds.length === 0 ) {
			return { fields: NO_FIELDS, isPartial: false };
		}
		for ( const termId of termIds ) {
			// The mirror term's slug is the collection's post ID.
			const term = getEntityRecord( 'taxonomy', TRAIT_TAXONOMY, termId );
			if ( ! term ) {
				if ( isUnreadable( 'taxonomy', TRAIT_TAXONOMY, termId ) ) {
					isPartial = true;
					continue;
				}
				return null;
			}
			collectionIds.push( Number( term.slug ) );
		}
	}

	const collections = [];
	for ( const collectionId of collectionIds ) {
		const collection = getEntityRecord(
			'postType',
			POST_TYPE,
			collectionId
		);
		if ( ! collection ) {
			if ( isUnreadable( 'postType', POST_TYPE, collectionId ) ) {
				isPartial = true;
				continue;
			}
			return null;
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
		return null;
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
					...records.map( ( fieldRecord ) =>
						propertyField( fieldRecord )
					),
					...systemPropertyFields(),
				],
				collections
			),
		} );
	}
	return {
		fields: mappedFieldsByRecords.get( records ).fields,
		isPartial,
	};
}

/**
 * Returns the row's property fields: an empty list when the document isn't a
 * row, and null while they load.
 *
 * @param {Function} select     Registry `select`.
 * @param {number}   postId     Row or template post ID.
 * @param {string}   [postType] Post type of `postId`.
 * @return {Object[]|null} Properties from `propertyField`, followed by `systemPropertyFields()`.
 */
export function selectRowPropertyFields( select, postId, postType ) {
	return selectRowPropertyState( select, postId, postType )?.fields ?? null;
}
