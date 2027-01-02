import { store as coreStore } from '@wordpress/core-data';
import { useSelect } from '@wordpress/data';
import { store as editorStore } from '@wordpress/editor';
import { useLayoutEffect, useMemo, useState } from '@wordpress/element';
import { VisuallyHidden } from '@wordpress/components';
import { addFilter } from '@wordpress/hooks';
import { __, sprintf } from '@wordpress/i18n';

import { DOCUMENT_POST_TYPE } from '../../collections';
import { COLLECTION_ICON } from '../../documents/icons';
import { propertyKey, SYSTEM_PROPERTY_KEYS } from '../../utils/propertyText';
import { countFeature } from '../../usageStats';
import DocumentIcon from '../DocumentIcon';
import { FieldTypeIcon, SystemFieldIcon } from '../fields/fieldTypes';
import { selectRowPropertyFields } from '../../utils/rowPropertyFields';
import { TEMPLATE_POST_TYPE } from '../../templates/actions';
import { fetchCortextLinkSuggestions } from '../fetchCortextLinkSuggestions';
import {
	getMentionCompletion,
	getMentionOptionKeywords,
	getMentionOptionLabel,
} from './options';
import { PROPERTY_CLASS } from './constants';
import { watchMentionMenu } from './menuShape';
import { searchPeople } from './peopleDirectory';
import { propertyPlaceholder, propertySnapshot } from './propertySnapshot';
import { titleText } from '../../documents/title';

export const MENTION_COMPLETER_NAME = 'cortext/mention';

const DOCUMENTS_PER_PAGE = 10;
const DEBOUNCE_MS = 250;
// A bare `@` shows a few properties and leaves room for documents and
// people; a search shows more.
const BARE_PROPERTY_LIMIT = 3;
const PROPERTY_LIMIT = 5;
const ICON_SIZE = 18;
const NO_ITEMS = [];
// Results not fetched yet for any search.
const NOT_LOADED = { search: null, documents: NO_ITEMS, people: NO_ITEMS };
const PLACE_QUERY = { context: 'edit', _fields: 'id,title' };

function withoutAccents( value ) {
	return value.normalize( 'NFD' ).replace( /[\u0300-\u036f]/g, '' );
}

// Like Gutenberg's own filter: the search matches the start of any word in
// the text, or the whole text, ignoring case and accents.
export function matchesWordStart( text, search ) {
	if ( ! search ) {
		return true;
	}
	const needle = withoutAccents( search ).replace(
		/[.*+?^${}()|[\]\\]/g,
		'\\$&'
	);
	return new RegExp( `(?:\\b|\\s|^)${ needle }`, 'i' ).test(
		withoutAccents( String( text ) )
	);
}

export async function fetchMentionOptions( search ) {
	const documents = await fetchCortextLinkSuggestions( search, {
		perPage: DOCUMENTS_PER_PAGE,
	} );

	return documents.map( ( document ) => {
		const option = {
			...document,
			kind: 'document',
		};
		return {
			...option,
			key: `document-${ document.id }`,
			value: option,
			label: document.title || __( '(untitled)', 'cortext' ),
		};
	} );
}

export async function fetchPersonOptions( search, documentId ) {
	const people = await searchPeople( search, documentId );
	return people.map( ( person ) => {
		const option = { ...person, kind: 'person' };
		return {
			...option,
			key: `person-${ person.id }`,
			value: option,
			label: person.name,
		};
	} );
}

// Document search also matches body text, so keep only documents whose title
// has a word, or the whole title, starting with what was typed. The full title
// keeps `@Project Pl` matching.
export function filterDocumentItems( filterValue, items ) {
	return items
		.filter( ( item ) =>
			[
				...getMentionOptionKeywords( item.value ),
				getMentionOptionLabel( item.value ),
			].some( ( keyword ) => matchesWordStart( keyword, filterValue ) )
		)
		.slice( 0, DOCUMENTS_PER_PAGE );
}

// One line per option: icon, name, and on the right the property's value or
// where the document lives, faded and cut short when it doesn't fit. The first
// option of each group carries the group's heading above it.
function MentionOptionLabel( {
	icon,
	label,
	value,
	kind,
	group,
	isDivided,
	isOpening,
} ) {
	return (
		<span
			className={ `cortext-mention-option${
				isOpening ? ' is-opening' : ''
			}` }
			ref={ watchMentionMenu }
		>
			{ group ? (
				<span
					className={ `cortext-mention-option__group${
						isDivided ? ' is-divided' : ''
					}` }
					aria-hidden="true"
				>
					{ group }
				</span>
			) : null }
			<VisuallyHidden>{ kind }</VisuallyHidden>
			{ icon }
			<span className="cortext-mention-option__label">{ label }</span>
			{ value ? (
				<span className="cortext-mention-option__value">{ value }</span>
			) : null }
		</span>
	);
}

// While a search runs, a group with nothing to show yet holds a row saying so,
// so a menu that's already showing something keeps every group in place. On
// the first search the menu opens at its full height, and shrinks once if the
// results take less room.
function loadingItem( group, kind, isOpening ) {
	return {
		key: `loading-${ group }`,
		value: null,
		isDisabled: true,
		labelProps: {
			icon: <span className="cortext-mention-option__icon-space" />,
			label: __( 'Loading…', 'cortext' ),
			kind,
			isOpening,
		},
	};
}

// A property whose name another collection of the row also uses gets its
// collection: "Status (<icon>Tasks)".
function propertyName( field ) {
	const trait = field.propertyTrait;
	if ( ! trait ) {
		return field.label;
	}
	return (
		<>
			{ field.label } (
			<span className="cortext-mention-option__trait">
				<DocumentIcon
					icon={ trait.icon || COLLECTION_ICON }
					size={ ICON_SIZE - 4 }
				/>
				{ trait.title }
			</span>
			)
		</>
	);
}

// The value the way it'll look in the text: chips, the check, a link. A
// template has no values, so it previews none.
function propertyPreview( snapshot, hasValues ) {
	if ( ! hasValues ) {
		return null;
	}
	if ( snapshot.empty ) {
		return __( 'Empty', 'cortext' );
	}
	return (
		<span
			className={ PROPERTY_CLASS }
			// Markup built by `propertyMarkup`, which escapes values.
			dangerouslySetInnerHTML={ { __html: snapshot.html } }
		/>
	);
}

function propertyIcon( field ) {
	return SYSTEM_PROPERTY_KEYS.includes( field.id ) ? (
		<SystemFieldIcon fieldId={ field.id } />
	) : (
		<FieldTypeIcon type={ field.cortextFieldType } />
	);
}

// The open document's properties matching the search, when it's a row or a
// row template. A template has no values of its own, so it gets placeholders.
function usePropertyItems( search ) {
	const { fields, record } = useSelect( ( select ) => {
		const { getCurrentPostId, getCurrentPostType } = select( editorStore );
		const postId = getCurrentPostId();
		const postType = getCurrentPostType();
		const rowFields = postId
			? selectRowPropertyFields( select, postId, postType )
			: null;
		if ( ! rowFields?.length ) {
			return { fields: NO_ITEMS, record: null };
		}
		return {
			fields: rowFields,
			record:
				postType === TEMPLATE_POST_TYPE
					? null
					: select( coreStore ).getEditedEntityRecord(
							'postType',
							postType,
							postId
					  ),
		};
	}, [] );

	const properties = useMemo(
		() =>
			fields
				.filter( ( field ) => matchesWordStart( field.label, search ) )
				.slice( 0, search ? PROPERTY_LIMIT : BARE_PROPERTY_LIMIT )
				.map( ( field ) => {
					const key = propertyKey( field );
					const snapshot = record
						? propertySnapshot( field, record )
						: propertyPlaceholder( field );
					return {
						key: `property-${ key }`,
						value: { kind: 'property', key, ...snapshot },
						labelProps: {
							icon: propertyIcon( field ),
							label: propertyName( field ),
							value: propertyPreview(
								snapshot,
								Boolean( record )
							),
							kind: __( 'Property:', 'cortext' ),
						},
					};
				} ),
		[ fields, record, search ]
	);
	return { properties, hasProperties: fields.length > 0 };
}

function PersonAvatar( { person } ) {
	return person.avatar ? (
		<img
			className="cortext-mention-option__avatar"
			src={ person.avatar }
			alt=""
			width={ 20 }
			height={ 20 }
		/>
	) : (
		<span className="cortext-mention-option__avatar" aria-hidden="true" />
	);
}

// Documents and people, fetched together after a pause in typing, so the menu
// changes once when both arrive. Until then it keeps the results of the last
// search. People already match on their name only, on the server.
// Documents are filtered with what's typed now, not with the search they came
// from: until the next search lands, older results that no longer match must
// not stay pickable.
//
// Gutenberg calls `options( search )` with nothing else, but people depend on
// the document being edited. `useItems` runs inside that editor's tree, so it
// reads the canvas or the peek document from the right registry.
function useSearchItems( filterValue ) {
	const documentId = useSelect(
		( select ) => select( editorStore ).getCurrentPostId(),
		[]
	);
	const [ results, setResults ] = useState( NOT_LOADED );

	useLayoutEffect( () => {
		let canceled = false;
		const timer = setTimeout( () => {
			Promise.all( [
				fetchMentionOptions( filterValue ),
				fetchPersonOptions( filterValue, documentId ),
			] ).then( ( [ documents, people ] ) => {
				if ( ! canceled ) {
					setResults( { search: filterValue, documents, people } );
				}
			} );
		}, DEBOUNCE_MS );

		return () => {
			canceled = true;
			clearTimeout( timer );
		};
	}, [ filterValue, documentId ] );

	// Where each document lives, as the sidebar shows it: its parent page when
	// it's in the page tree, even if it carries a trait, else its collection.
	// Only the title is read, so the sidebar tree, which loads titles the same
	// way, answers it for pages and collections.
	const places = useSelect(
		( select ) => {
			const { getEntityRecord } = select( coreStore );
			return results.documents.map( ( option ) => {
				const id = option.cortext_in_tree
					? option.parent
					: option.collectionId;
				const record = id
					? getEntityRecord(
							'postType',
							DOCUMENT_POST_TYPE,
							id,
							PLACE_QUERY
					  )
					: null;
				return titleText( record?.title );
			} );
		},
		[ results.documents ]
	);

	const documentItems = useMemo( () => {
		const matching = new Set(
			filterDocumentItems( filterValue, results.documents ).map(
				( item ) => item.key
			)
		);
		return results.documents
			.map( ( option, index ) => ( {
				...option,
				labelProps: {
					icon: (
						<DocumentIcon
							icon={
								option.icon ||
								( option.cortext_defines_trait
									? COLLECTION_ICON
									: '' )
							}
							size={ ICON_SIZE }
						/>
					),
					label: getMentionOptionLabel( option ),
					value: places[ index ]
						? sprintf(
								/* translators: %s: title of the page or collection a document is in. */
								__( 'in %s', 'cortext' ),
								places[ index ]
						  )
						: '',
					kind: __( 'Document:', 'cortext' ),
				},
			} ) )
			.filter( ( option ) => matching.has( option.key ) );
	}, [ results.documents, places, filterValue ] );

	const personItems = useMemo(
		() =>
			results.people.map( ( option ) => ( {
				...option,
				labelProps: {
					icon: <PersonAvatar person={ option.value } />,
					label: option.value.name,
					kind: __( 'Person:', 'cortext' ),
				},
			} ) ),
		[ results.people ]
	);

	return {
		documentItems,
		personItems,
		isSearching: results.search !== filterValue,
		hasSearched: results.search !== null,
		hadResults: results.documents.length > 0 || results.people.length > 0,
	};
}

// A row's own properties come first, then documents, then people, each group
// under its own heading once there's more than one.
//
// In a row, the first search shows loading rows, under the properties while
// any match what's typed. In a document without properties it shows nothing,
// so the menu opens once, whole, and Enter still starts a new line meanwhile.
// Later searches keep the last results until the new ones land; loading rows
// only stand in when the text filtered all of them out, so the menu doesn't
// close and open again.
export function useMentionItems( filterValue ) {
	const { properties, hasProperties } = usePropertyItems( filterValue );
	const { documentItems, personItems, isSearching, hasSearched, hadResults } =
		useSearchItems( filterValue );
	const hasOptions =
		properties.length > 0 ||
		documentItems.length > 0 ||
		personItems.length > 0;
	const showLoading =
		isSearching &&
		( hasSearched ? ! hasOptions && hadResults : hasProperties );
	const documentsLoading = showLoading && ! documentItems.length;
	const peopleLoading = showLoading && ! personItems.length;
	return [
		useMemo( () => {
			const groups = [
				[ __( 'Properties', 'cortext' ), properties ],
				[
					__( 'Documents', 'cortext' ),
					documentsLoading
						? [
								loadingItem(
									'documents',
									__( 'Documents:', 'cortext' ),
									! hasSearched
								),
						  ]
						: documentItems,
				],
				[
					__( 'People', 'cortext' ),
					peopleLoading
						? [
								loadingItem(
									'people',
									__( 'People:', 'cortext' ),
									! hasSearched
								),
						  ]
						: personItems,
				],
			].filter( ( [ , items ] ) => items.length > 0 );
			const showHeadings = groups.length > 1;
			return groups.flatMap( ( [ heading, items ], groupIndex ) =>
				items.map( ( { labelProps, ...item }, index ) => ( {
					...item,
					label: (
						<MentionOptionLabel
							{ ...labelProps }
							group={
								showHeadings && index === 0 ? heading : null
							}
							isDivided={ groupIndex > 0 }
						/>
					),
				} ) )
			);
		}, [
			properties,
			documentItems,
			personItems,
			documentsLoading,
			peopleLoading,
			hasSearched,
		] ),
	];
}

export const mentionCompleter = {
	name: MENTION_COMPLETER_NAME,
	triggerPrefix: '@',
	useItems: useMentionItems,
	getOptionCompletion: ( option ) => {
		countFeature(
			option?.kind === 'property' ? 'property-in-text' : 'mention'
		);
		return getMentionCompletion( option );
	},
};

// Cortext uses `@` for properties and for document and person mentions. Remove the other `@`
// completers (usually core user mentions), then add ours once.
export function withCortextMentionCompleter( completers ) {
	const withoutMentionPrefix = completers.filter(
		( completer ) =>
			completer?.name !== MENTION_COMPLETER_NAME &&
			completer?.triggerPrefix !== '@'
	);
	return [ mentionCompleter, ...withoutMentionPrefix ];
}

addFilter(
	'editor.Autocomplete.completers',
	'cortext/mention-completer',
	withCortextMentionCompleter
);
