import { store as coreStore } from '@wordpress/core-data';
import { debounce } from '@wordpress/compose';
import { useRegistry, useSelect } from '@wordpress/data';
import { useEffect, useMemo, useState } from '@wordpress/element';

import { DOCUMENT_POST_TYPE } from '../../collections';

export const TREE_FIELDS = [
	'id',
	'type',
	'parent',
	'menu_order',
	'status',
	'slug',
	'title',
	'meta',
	'cortext_defines_trait',
	'cortext_has_tree_children',
	'cortext_frozen',
	'modified_gmt',
];

const RECORD_CHECK_DELAY = 200;

const ENTITY = [ 'postType', DOCUMENT_POST_TYPE ];

// Always read and receive tree records with this query. Without `_fields`,
// core-data takes them for whole records, and the editor would open a document
// with no content.
const TREE_RECORD_QUERY = { _fields: TREE_FIELDS.join( ',' ) };

// What the tree keeps about each document: where it goes. A move shows here
// before it's saved. The rest of the record lives in core-data.
export function treePlacement( record ) {
	return {
		id: record.id,
		parent: record.parent,
		menu_order: record.menu_order,
		cortext_has_tree_children: record.cortext_has_tree_children,
	};
}

function isSameRecord( a, b ) {
	return TREE_FIELDS.every(
		( field ) =>
			JSON.stringify( a[ field ] ) === JSON.stringify( b[ field ] )
	);
}

/**
 * Call it right before asking for tree records, and the function it returns
 * with the answer, to put them in core-data. A document that was saved or
 * loaded in the meantime keeps what core-data has, since the answer can be
 * from before that. One the branch didn't have yet, such as a document opened
 * in a peek, keeps the most recently modified of the two.
 *
 * It doesn't go through `getEntityRecords` because that holds back every save
 * until the list answers, so closing the tab then would lose the last edit. It
 * would also ask for every open branch again after each save.
 *
 * @param {Object}   registry  Data registry.
 * @param {number[]} loadedIds Documents the branch has loaded.
 * @return {Function} Receives the records in the answer.
 */
export function expectTreeRecords( registry, loadedIds ) {
	const core = registry.select( coreStore );
	const read = ( id ) =>
		core.getEntityRecord( ...ENTITY, id, TREE_RECORD_QUERY );
	const before = new Map( loadedIds.map( ( id ) => [ id, read( id ) ] ) );

	return ( records ) => {
		const { finishResolutions, receiveEntityRecords } =
			registry.dispatch( coreStore );
		const isNews = ( record ) => {
			const { id } = record;
			if ( ! core.hasEntityRecord( ...ENTITY, id, TREE_RECORD_QUERY ) ) {
				return true;
			}
			if ( core.isSavingEntityRecord( ...ENTITY, id ) ) {
				return false;
			}
			const current = read( id );
			const isCurrentOlder = before.has( id )
				? current === before.get( id )
				: record.modified_gmt > current.modified_gmt;
			return isCurrentOlder && ! isSameRecord( record, current );
		};
		registry.batch( () => {
			// They're here already, so reading one doesn't ask for it.
			const unresolved = records
				.map( ( { id } ) => [ ...ENTITY, id, TREE_RECORD_QUERY ] )
				.filter(
					( args ) =>
						! core.hasStartedResolution( 'getEntityRecord', args )
				);
			if ( unresolved.length > 0 ) {
				finishResolutions( 'getEntityRecord', unresolved );
			}
			// Receiving a record counts as a change even when it's the same,
			// and renders the whole sidebar again.
			const news = records.filter( isNews );
			if ( news.length > 0 ) {
				receiveEntityRecords( ...ENTITY, news, TREE_RECORD_QUERY );
			}
		} );
	};
}

function treeRecord( record, [ title, icon, status, slug ], placement ) {
	const shown = {
		...placement,
		status: status ?? record.status,
		slug: slug ?? record.slug,
	};
	if ( typeof title === 'string' && title !== record.title?.raw ) {
		shown.title = { raw: title, rendered: title };
	}
	if (
		typeof icon === 'string' &&
		icon !== record.meta?.cortext_document_icon
	) {
		shown.meta = { ...record.meta, cortext_document_icon: icon };
	}
	// The same object while nothing changes, so its row doesn't either.
	return Object.keys( shown ).some(
		( field ) => shown[ field ] !== record[ field ]
	)
		? { ...record, ...shown }
		: record;
}

// Any change in core-data runs this, each keystroke included, and reading a
// record costs far more than its edits. So a record is read again only when
// its edits change or a save starts or ends.
function readTreeValues( core, id, cache ) {
	const edits = core.getEntityRecordEdits( ...ENTITY, id );
	const isSaving = core.isSavingEntityRecord( ...ENTITY, id );
	const cached = cache.get( id );
	if ( cached && cached.edits === edits && cached.isSaving === isSaving ) {
		return cached.values;
	}
	const values = [
		core.getEntityRecord( ...ENTITY, id, TREE_RECORD_QUERY ),
		edits?.title,
		edits?.meta?.cortext_document_icon,
		edits?.status,
		edits?.slug,
	];
	// The same list while the tree shows the same, so an edit to the content
	// doesn't render the sidebar.
	const next = cached?.values.every( ( value, i ) => value === values[ i ] )
		? cached.values
		: values;
	cache.set( id, { edits, isSaving, values: next } );
	return next;
}

/**
 * Fills the loaded branches with their documents from core-data, unsaved
 * edits included.
 *
 * @param {Map} branches Branch state by parent id, with placements as records.
 * @return {Map} The branches with whole tree records.
 */
export function useTreeRecords( branches ) {
	const registry = useRegistry();
	// By list of placements, so a branch that loads again only reads its own
	// documents again.
	const [ caches, setCaches ] = useState( () => new WeakMap() );

	// Records can also arrive without a save, when something else loads them.
	// Look for those a few times a second at most, also while someone types.
	useEffect( () => {
		const core = registry.select( coreStore );
		const check = debounce(
			() => {
				const isStale = [ ...branches.values() ].some(
					( { records } ) =>
						records.some(
							( { id } ) =>
								core.getEntityRecord(
									...ENTITY,
									id,
									TREE_RECORD_QUERY
								) !==
								caches.get( records )?.get( id )?.values[ 0 ]
						)
				);
				if ( isStale ) {
					setCaches( new WeakMap() );
				}
			},
			RECORD_CHECK_DELAY,
			{ maxWait: RECORD_CHECK_DELAY }
		);
		// The cleanup below may have cancelled a check when a branch changed.
		check();
		const unsubscribe = registry.subscribe( check, coreStore );
		return () => {
			unsubscribe();
			check.cancel();
		};
	}, [ registry, branches, caches ] );

	const values = useSelect(
		( select ) => {
			const core = select( coreStore );
			return [ ...branches.values() ].flatMap( ( { records } ) => {
				if ( ! caches.has( records ) ) {
					caches.set( records, new Map() );
				}
				const cache = caches.get( records );
				return records.map( ( { id } ) =>
					readTreeValues( core, id, cache )
				);
			} );
		},
		[ branches, caches ]
	);

	return useMemo( () => {
		const next = new Map();
		let index = 0;
		branches.forEach( ( branch, key ) => {
			const records = [];
			branch.records.forEach( ( placement ) => {
				const [ record, ...edits ] = values[ index++ ];
				if ( record ) {
					records.push( treeRecord( record, edits, placement ) );
				}
			} );
			next.set( key, { ...branch, records } );
		} );
		return next;
	}, [ branches, values ] );
}
