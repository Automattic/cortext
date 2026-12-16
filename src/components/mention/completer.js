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
import { searchPeople } from './peopleDirectory';
import { propertyPlaceholder, propertySnapshot } from './propertySnapshot';

export const MENTION_COMPLETER_NAME = 'cortext/mention';

const DOCUMENTS_PER_PAGE = 10;
const DEBOUNCE_MS = 250;
// A bare `@` shows a few properties and leaves room for documents and
// people; a search shows more.
const BARE_PROPERTY_LIMIT = 3;
const PROPERTY_LIMIT = 5;
const ICON_SIZE = 18;
const NO_ITEMS = [];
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
function MentionOptionLabel( { icon, label, value, kind, group, isDivided } ) {
	return (
		<span className="cortext-mention-option">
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

	return useMemo(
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

// Documents and people, fetched after a pause in typing. Each list shows as
// soon as it arrives. People already match on their name only, on the server.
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
	const [ documents, setDocuments ] = useState( NO_ITEMS );
	const [ people, setPeople ] = useState( NO_ITEMS );

	useLayoutEffect( () => {
		let canceled = false;
		const timer = setTimeout( () => {
			fetchMentionOptions( filterValue ).then( ( options ) => {
				if ( ! canceled ) {
					setDocuments( options );
				}
			} );
			fetchPersonOptions( filterValue, documentId ).then( ( options ) => {
				if ( ! canceled ) {
					setPeople( options );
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
			return documents.map( ( option ) => {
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
				return record?.title?.raw || record?.title?.rendered || '';
			} );
		},
		[ documents ]
	);

	const documentItems = useMemo( () => {
		const matching = new Set(
			filterDocumentItems( filterValue, documents ).map(
				( item ) => item.key
			)
		);
		return documents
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
	}, [ documents, places, filterValue ] );

	const personItems = useMemo(
		() =>
			people.map( ( option ) => ( {
				...option,
				labelProps: {
					icon: <PersonAvatar person={ option.value } />,
					label: option.value.name,
					kind: __( 'Person:', 'cortext' ),
				},
			} ) ),
		[ people ]
	);

	return { documentItems, personItems };
}

// A row's own properties come first, then documents, then people, each group
// under its own heading once there's more than one.
export function useMentionItems( filterValue ) {
	const properties = usePropertyItems( filterValue );
	const { documentItems, personItems } = useSearchItems( filterValue );
	return [
		useMemo( () => {
			const groups = [
				[ __( 'Properties', 'cortext' ), properties ],
				[ __( 'Documents', 'cortext' ), documentItems ],
				[ __( 'People', 'cortext' ), personItems ],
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
		}, [ properties, documentItems, personItems ] ),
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
